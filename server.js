/* ============================================================================
   LA MIA PIZZERIA — eigen bestel-/kassasysteem  (backend)
   Fase 1: centraal menu & prijzen.

   Zero-dependency: draait volledig op Node's ingebouwde modules
   (node:http + node:sqlite). Geen `npm install` nodig.

       node server.js            # start op poort 3000
       PORT=8080 node server.js  # of een andere poort

   Wat er nu is:
     - SQLite database (data/lamia.db), bij eerste start gevuld met de kaart
     - Publieke API:   GET /api/menu           (menu voor site/kassa)
     - Beheer-API:     /api/login /api/logout /api/session
                       CRUD /api/admin/products en /api/admin/categories
     - Statische pagina's: /, /order.html, /pos.html, /beheer.html, /images/*

   Beheer-PIN: standaard 1234 (wijzig via omgeving:  ADMIN_PIN=... node server.js
   of later in het beheerscherm). De sessie is een ondertekende cookie.
   ========================================================================== */
'use strict';

var http = require('node:http');
var https = require('node:https');
var fs = require('node:fs');
var path = require('node:path');
var crypto = require('node:crypto');
var zlib = require('node:zlib');
var { DatabaseSync } = require('node:sqlite');
var catalogue = require('./lib/catalogue');
var reviewbot = require('./lib/reviewbot');

var ROOT = __dirname;
var DATA_DIR = path.join(ROOT, 'data');
var DB_PATH = path.join(DATA_DIR, 'lamia.db');
var PORT = parseInt(process.env.PORT || '3000', 10);
var ADMIN_PIN = String(process.env.ADMIN_PIN || '1234');
var SESSION_HOURS = 12;
var DELIVERY_FEE = parseFloat(process.env.DELIVERY_FEE || '0.00'); // leveringskosten (vervangen door 10% korting bij levering)
var MIN_ORDER = parseFloat(process.env.MIN_ORDER || '20.00');      // minimum bestelbedrag (levering)
var MOLLIE_API_KEY = String(process.env.MOLLIE_API_KEY || '');    // online betalen (Mollie); leeg = uit
// Leveringszone: enkel leveren binnen deze straal (km) rond de zaak (Abdijstraat 226a, 2020 Antwerpen).
var SHOP_LAT = parseFloat(process.env.SHOP_LAT || '51.1861375');
var SHOP_LON = parseFloat(process.env.SHOP_LON || '4.3874416');
var DELIVERY_RADIUS_KM = parseFloat(process.env.DELIVERY_RADIUS_KM || '8');

/* ---- SEO & Google-koppelingen (zie SEO.md) ---- */
// Publiek adres van de site, zonder slash op het einde. Gebruikt in robots.txt en sitemap.xml.
var SITE_URL = String(process.env.SITE_URL || 'https://www.lamiapizzeria.be').replace(/\/+$/, '');
// Google Analytics 4 meet-ID (G-XXXXXXX). Zet GA_MEASUREMENT_ID=uit om Analytics uit te schakelen. Wordt op de publieke
// pagina's in <head> gezet als window.LAMIA_GA; analytics.js doet de rest (met cookie-toestemming).
var GA_MEASUREMENT_ID = String(process.env.GA_MEASUREMENT_ID || 'G-KEFEYWN9YG').trim(); // property 'webmakers' → lamiapizzeria.be
if (/^(uit|off|none|0)$/i.test(GA_MEASUREMENT_ID)) GA_MEASUREMENT_ID = '';
if (GA_MEASUREMENT_ID && !/^G-[A-Z0-9]+$/i.test(GA_MEASUREMENT_ID)) {
  console.warn('GA_MEASUREMENT_ID ziet er niet uit als een GA4-ID (G-XXXXXXX) en wordt genegeerd: ' + GA_MEASUREMENT_ID);
  GA_MEASUREMENT_ID = '';
}
// Google Tag Manager container-ID (GTM-XXXXXXX). Leeg = standaard uit analytics.js; `uit` = geen Tag Manager.
var GTM_CONTAINER_ID = String(process.env.GTM_CONTAINER_ID || '').trim();
if (/^(uit|off|none|0)$/i.test(GTM_CONTAINER_ID)) GTM_CONTAINER_ID = 'uit';
else if (GTM_CONTAINER_ID && !/^GTM-[A-Z0-9]+$/i.test(GTM_CONTAINER_ID)) {
  console.warn('GTM_CONTAINER_ID ziet er niet uit als een Tag Manager-ID (GTM-XXXXXXX) en wordt genegeerd: ' + GTM_CONTAINER_ID);
  GTM_CONTAINER_ID = '';
}
// Google Search Console: de "content"-waarde van de verificatie-metatag.
var GOOGLE_SITE_VERIFICATION = String(process.env.GOOGLE_SITE_VERIFICATION || '').trim();
if (GOOGLE_SITE_VERIFICATION && !/^[A-Za-z0-9_-]+$/.test(GOOGLE_SITE_VERIFICATION)) {
  console.warn('GOOGLE_SITE_VERIFICATION bevat vreemde tekens en wordt genegeerd.');
  GOOGLE_SITE_VERIFICATION = '';
}
// Enkel deze pagina's zijn publiek en krijgen de Google-tags; beheer/kassa/keuken nooit.
var PUBLIC_PAGES = { 'index.html': 1, 'order.html': 1 };
// Buurtpagina's (pizza-hoboken.html, …, halal-pizza-antwerpen.html, take-away-antwerpen.html), gemaakt door
// tools/buurtpaginas.js. Ze worden hier opgezocht, zodat een nieuwe buurt
// vanzelf publiek is en in de sitemap komt.
var AREA_PAGES = fs.readdirSync(__dirname).filter(function (f) {
  return /^(halal-pizza|pizza|take-away)-[a-z0-9-]+\.html$/.test(f);
}).sort();
AREA_PAGES.forEach(function (f) { PUBLIC_PAGES[f] = 1; });

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

/* ---- geheime sleutel voor het ondertekenen van sessies (blijft bewaard) ---- */
var SECRET_PATH = path.join(DATA_DIR, 'secret.key');
var SECRET;
if (fs.existsSync(SECRET_PATH)) {
  SECRET = fs.readFileSync(SECRET_PATH);
} else {
  SECRET = crypto.randomBytes(32);
  fs.writeFileSync(SECRET_PATH, SECRET, { mode: 0o600 });
}

/* ============================================================================
   DATABASE
   ========================================================================== */
var db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec(
  'CREATE TABLE IF NOT EXISTS categories (' +
  '  id TEXT PRIMARY KEY,' +
  '  label TEXT NOT NULL,' +
  '  color TEXT,' +
  "  kind TEXT NOT NULL DEFAULT 'food'," +   // food | drink  (voor BTW)
  '  sort INTEGER DEFAULT 0' +
  ');'
);
db.exec(
  'CREATE TABLE IF NOT EXISTS products (' +
  '  id TEXT PRIMARY KEY,' +
  '  cat TEXT NOT NULL,' +
  "  type TEXT NOT NULL DEFAULT 'simple'," + // simple | pizza | pasta | drink
  '  name TEXT NOT NULL,' +
  "  descr TEXT DEFAULT ''," +
  '  price REAL NOT NULL DEFAULT 0,' +
  '  sizes TEXT,' +                          // JSON [S,M,L] of NULL
  "  tag TEXT DEFAULT ''," +
  '  available INTEGER NOT NULL DEFAULT 1,' +
  '  sort INTEGER DEFAULT 0,' +
  "  img TEXT DEFAULT ''," +
  '  meta TEXT,' +                              // promo-samenstelling (JSON): pizzas/drink/side
  '  color TEXT' +                              // kleur van het kassakaartje (hex) of NULL
  ');'
);
db.exec(
  'CREATE TABLE IF NOT EXISTS settings (' +
  '  key TEXT PRIMARY KEY,' +
  '  value TEXT' +
  ');'
);
db.exec(
  'CREATE TABLE IF NOT EXISTS orders (' +
  '  id INTEGER PRIMARY KEY,' +
  '  no TEXT,' +
  '  created_at TEXT,' +
  '  type TEXT,' +
  '  cust_name TEXT, cust_phone TEXT, cust_email TEXT, cust_address TEXT,' +
  '  tbl TEXT,' +                                // tafelnummer (ter plaatse)
  '  items TEXT,' +
  '  subtotal REAL, discount REAL DEFAULT 0, delivery REAL, total REAL,' +
  '  pay TEXT,' +                                // betaalinfo (JSON, kassa)
  '  vat TEXT,' +                                // BTW per tarief (JSON) — berekend bij opslaan
  '  note TEXT,' +
  '  time_wanted TEXT,' +
  "  status TEXT NOT NULL DEFAULT 'nieuw'," +    // nieuw | bereiden | klaar | afgehaald | betaald
  "  source TEXT NOT NULL DEFAULT 'web'" +        // web | pos
  ');'
);
// De kassa zoekt op bonnummer om te zien of een herkansing al aangekomen is.
// Zonder index wordt dat bij elke bestelling een scan over de hele tabel.
db.exec('CREATE INDEX IF NOT EXISTS idx_orders_no ON orders(no);');

/* categorie → standaardafbeelding voor de webshopkaartjes */
var CAT_IMG = {
  pizza: 'pizza-card', pasta: 'pasta', burger: 'burger', broodje: 'burger',
  kapsalon: 'snacks', lookbrood: 'snacks', snack: 'snacks', friet: 'snacks',
  dessert: 'dessert', drink: 'drinks', promo: 'promo-card'
};
function imgForCat(cat) { return CAT_IMG[cat] || 'pizza-card'; }

/* migratie: kolommen toevoegen aan databases van vóór fase 2/3 */
(function migrate() {
  /* 12/2026: eigen foto per pizza (images/pz/<id>.jpg). Alleen producten die nog een
     algemene foto hebben; een foto die in beheer bewust gekozen is blijft staan. */
  try {
    var fs_ = require('fs'), path_ = require('path');
    var generiek = { 'pizza-card': 1, 'slice-card': 1, 'pizza-whole': 1, '': 1 };
    var namen = {};
    catalogue.PRODUCTS.forEach(function (p) { if (p.c === 'pizza') namen[p.name.toLowerCase()] = p.id; });
    db.prepare("SELECT id,name,img FROM products WHERE cat='pizza'").all().forEach(function (r) {
      if (!generiek[r.img || '']) return;
      var key = namen[String(r.name || '').toLowerCase()] || (/^pz\d\d$/.test(r.id) ? r.id : null);
      if (!key || !fs_.existsSync(path_.join(__dirname, 'images', 'pz', key + '.jpg'))) return;
      db.prepare('UPDATE products SET img=? WHERE id=?').run('pz/' + key, r.id);
    });
  } catch (e) { console.error('pizzafoto-migratie:', e.message); }
  /* 12/2026: eigen foto per gerecht (images/menu/<id>.jpg), niet voor dranken.
     Zelfde regel: alleen producten met een algemene foto. */
  try {
    var fsM = require('fs'), pathM = require('path');
    var algemeen = { 'pizza-card': 1, 'slice-card': 1, 'pizza-whole': 1, pasta: 1, burger: 1, snacks: 1, dessert: 1, 'promo-card': 1, '': 1 };
    var opNaam = { looksaus: 'looksaus', ketchup: 'ketchup', mayo: 'mayo' };
    catalogue.PRODUCTS.forEach(function (p) { if (p.c !== 'pizza' && p.c !== 'drink') opNaam[p.name.toLowerCase()] = p.id; });
    db.prepare("SELECT id,name,img FROM products WHERE cat NOT IN ('pizza','drink')").all().forEach(function (r) {
      if (!algemeen[r.img || '']) return;
      var key = opNaam[String(r.name || '').toLowerCase().trim()] || r.id;
      if (!fsM.existsSync(pathM.join(__dirname, 'images', 'menu', key + '.jpg'))) return;
      db.prepare('UPDATE products SET img=? WHERE id=?').run('menu/' + key, r.id);
    });
  } catch (e) { console.error('menufoto-migratie:', e.message); }
  function has(table, col) { return db.prepare('PRAGMA table_info(' + table + ')').all().some(function (c) { return c.name === col; }); }
  if (!has('products', 'img')) {
    db.exec("ALTER TABLE products ADD COLUMN img TEXT DEFAULT ''");
    db.prepare('SELECT id,cat FROM products').all().forEach(function (r) {
      db.prepare('UPDATE products SET img=? WHERE id=?').run(imgForCat(r.cat), r.id);
    });
  }
  if (!has('orders', 'discount')) db.exec('ALTER TABLE orders ADD COLUMN discount REAL DEFAULT 0');
  if (!has('orders', 'pay')) db.exec('ALTER TABLE orders ADD COLUMN pay TEXT');
  if (!has('orders', 'tbl')) db.exec('ALTER TABLE orders ADD COLUMN tbl TEXT');
  if (!has('orders', 'vat')) db.exec('ALTER TABLE orders ADD COLUMN vat TEXT');
  if (!has('products', 'meta')) db.exec('ALTER TABLE products ADD COLUMN meta TEXT');
  if (!has('products', 'color')) db.exec('ALTER TABLE products ADD COLUMN color TEXT');
  // online betaling (Mollie): betaalstatus + Mollie-betaal-id
  if (!has('orders', 'pay_status')) db.exec("ALTER TABLE orders ADD COLUMN pay_status TEXT DEFAULT 'later'");
  if (!has('orders', 'mollie_id')) db.exec('ALTER TABLE orders ADD COLUMN mollie_id TEXT');
  if (!has('orders', 'mailed_at')) db.exec('ALTER TABLE orders ADD COLUMN mailed_at TEXT');     // back-upmail verstuurd
  if (!has('orders', 'telegram_at')) db.exec('ALTER TABLE orders ADD COLUMN telegram_at TEXT'); // Telegram-bericht verstuurd
  // een geannuleerde bon blijft staan, maar telt niet mee in de omzet:
  // wanneer en waarom ze geannuleerd is, blijft bewaard voor de boekhouding
  // sleutel die de kassa meestuurt om een herkansing te herkennen. Het bonnummer
  // alleen volstaat niet: dat begint elke dag opnieuw bij 1.
  if (!has('orders', 'client_key')) db.exec('ALTER TABLE orders ADD COLUMN client_key TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_client_key ON orders(client_key);');
  if (!has('orders', 'voided_at')) db.exec('ALTER TABLE orders ADD COLUMN voided_at TEXT');
  if (!has('orders', 'void_reason')) db.exec('ALTER TABLE orders ADD COLUMN void_reason TEXT');
})();
// optionele hex-kleur, of null als er geen ingesteld is
function optColor(c) { return (typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c)) ? c : null; }

// automatische kassakleur op basis van ingrediënten (vis/kip/pittig/vlees/veggie)
function classifyColor(name, descr, cat) {
  var t = ((name || '') + ' ' + (descr || '')).toLowerCase();
  if (/tonijn|tuna|ansjovis|anchov|scampi|zeevruchten|frutti di mare|fruits de mer|de mer|calamari|visfilet|\bvis\b|fish/.test(t)) return '#2f80d4'; // vis/zee → blauw
  if (/jalape|pittig|\bhot\b|arrabbiata|diavolo|spicy|pikant/.test(t)) return '#e23a2e';                                                          // pittig → fel rood
  if (/\bkip\b|chicken|pollo|shawarma|shoarma/.test(t)) return '#f2c40f';                                                                         // kip → fel geel
  if (/pepperoni|salami|\bham\b|spek|kofta|kafta|meatball|bacon|\bbbq\b|gehakt|worst|merguez|bickey|\bburger\b|\bvlees\b/.test(t)) return '#6b3f26'; // vlees → donkerbruin
  if (cat === 'pizza' || cat === 'pasta') return '#3fa45a';                                                                                       // overige pizza/pasta → veggie groen
  return null; // andere categorieën → categoriekleur
}

// categorie → soort (food/drink), voor het juiste BTW-tarief
function catKind(catId) {
  if (!catId) return 'food';
  var r = db.prepare('SELECT kind FROM categories WHERE id=?').get(catId);
  return r && r.kind === 'drink' ? 'drink' : 'food';
}
// BTW-tarief (België, prijzen incl. BTW):
//   ter plaatse (restaurantdienst): eten 12%, dranken 21%
//   afhalen / levering:             eten én alcoholvrije dranken 6%
//                                   (KB nr. 20, tabel A, rubriek X: water, frisdrank, sap, koffie …)
// Tot oktober 2026 rekende het systeem dranken altijd aan 21%, ook bij afhalen.
// oudeDrankRegel=true geeft dat oude tarief terug, zodat rapporten over die
// bonnen blijven kloppen met de BTW die toen bewaard is.
// Let op: alcoholische dranken (bier >0,5%, andere >1,2%) zijn altijd 21%. Die
// staan niet op de kaart; komen ze er ooit bij, dan is een eigen soort nodig.
function vatRateFor(kind, type, oudeDrankRegel) {
  if (type === 'terplaatse') return kind === 'drink' ? 0.21 : 0.12;
  if (kind === 'drink' && oudeDrankRegel) return 0.21;
  return 0.06;
}
// enkel een geldige hex-kleur toelaten (voorkomt HTML-injectie via het kleurveld)
function hexColor(c) { return (typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c)) ? c : '#e6b24c'; }

/* ---- openingsuren (Europe/Brussels), sluit om 02:00 na middernacht (zondagnacht 01:30) ---- */
var OPEN_MIN = { 0: 14 * 60, 1: 15 * 60, 2: 15 * 60, 3: 15 * 60, 4: 15 * 60, 5: 14 * 60 + 30, 6: 14 * 60 }; // per weekdag (0=zo), zelfde als het Bedrijfsprofiel
var CLOSE_MIN = { 0: 1 * 60 + 30, 1: 2 * 60, 2: 2 * 60, 3: 2 * 60, 4: 2 * 60, 5: 2 * 60, 6: 2 * 60 }; // sluitingsuur in de nacht ná die dag (zondagnacht 01:30)
function belgiumNow(d) {
  var f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Brussels', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  var p = {};
  f.formatToParts(d || new Date()).forEach(function (x) { p[x.type] = x.value; });
  var wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  return { dow: wd, min: parseInt(p.hour, 10) * 60 + parseInt(p.minute, 10) };
}
function isOpenNow(d) {
  try {
    var b = belgiumNow(d);
    if (typeof b.dow !== 'number') return true;   // tijdzonedata onbetrouwbaar → niet blokkeren
    if (b.min < CLOSE_MIN[(b.dow + 6) % 7]) return true; // nog open van de vorige dag
    return b.min >= OPEN_MIN[b.dow];         // vanaf de openingstijd van vandaag tot middernacht
  } catch (e) {
    // faalt de tijdzone/Intl (bv. ontbrekende locale-data), dan liever open dan de
    // hele webshop platleggen — de bestelling gaat door.
    return true;
  }
}

/* ---- eerste keer: vul de database met de canonieke kaart ---- */
function seedIfEmpty() {
  var count = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
  if (count > 0) return;
  var insCat = db.prepare('INSERT INTO categories (id,label,color,kind,sort) VALUES (?,?,?,?,?)');
  catalogue.CATEGORIES.forEach(function (c) {
    insCat.run(c.id, c.label, c.color || null, c.kind || 'food', c.sort || 0);
  });
  var insProd = db.prepare(
    'INSERT INTO products (id,cat,type,name,descr,price,sizes,tag,available,sort,img,meta) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
  );
  catalogue.PRODUCTS.forEach(function (p, i) {
    var meta = null;
    if (p.pizzas != null || p.drink != null || p.side != null) {
      meta = {}; if (p.pizzas != null) meta.pizzas = p.pizzas; if (p.drink != null) meta.drink = p.drink; if (p.side != null) meta.side = p.side;
      meta = JSON.stringify(meta);
    }
    insProd.run(
      p.id, p.c, p.t || 'simple', p.name, p.desc || '', p.price,
      p.sz ? JSON.stringify(p.sz) : null, p.tag || '', 1, i, p.img || imgForCat(p.c), meta
    );
  });
  db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('admin_pin', ADMIN_PIN);
  console.log('  ↳ database gevuld met ' + catalogue.PRODUCTS.length + ' producten in ' + catalogue.CATEGORIES.length + ' categorieën');
}
seedIfEmpty();

// Aparte manager-PIN voor de rapporten (los van de kassa-PIN). Eén keer instellen
// als hij nog niet bestaat — ook op bestaande databases, zonder te overschrijven.
(function seedReportPin() {
  if (!db.prepare('SELECT value FROM settings WHERE key=?').get('report_pin')) {
    db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('report_pin', String(process.env.REPORT_PIN || '5678'));
  }
})();

// Geef elk product een standaard kassakleur op basis van de ingrediënten.
// Draait één keer per kleurversie. Kleuren van een vorige auto-versie worden
// bijgewerkt naar het nieuwe schema; kleuren die je zélf hebt gekozen blijven staan.
(function seedColorsV2() {
  if (db.prepare('SELECT value FROM settings WHERE key=?').get('colors_v2')) return;
  // hexes van vorige auto-schema's — die mogen we overschrijven met het nieuwe schema
  var AUTO_OLD = { '#4f93c4': 1, '#e0533f': 1, '#e0a33f': 1, '#b5563a': 1, '#5aa469': 1 };
  var upd = db.prepare('UPDATE products SET color=? WHERE id=?');
  db.prepare('SELECT id,name,descr,cat,color FROM products').all().forEach(function (r) {
    var cur = (r.color || '').toLowerCase();
    if (!cur || AUTO_OLD[cur]) { var c = classifyColor(r.name, r.descr, r.cat); if (c) upd.run(c, r.id); }
  });
  db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('colors_v1', '1');
  db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('colors_v2', '1');
})();

function currentPin() {
  var row = db.prepare('SELECT value FROM settings WHERE key = ?').get('admin_pin');
  return row ? String(row.value) : ADMIN_PIN;
}
function reportPin() {
  var row = db.prepare('SELECT value FROM settings WHERE key = ?').get('report_pin');
  return row ? String(row.value) : String(process.env.REPORT_PIN || '5678');
}
// Online bestellen via de webshop aan/uit (schakelaar in beheer). Standaard aan.
function onlineOrdersOn() {
  var row = db.prepare('SELECT value FROM settings WHERE key = ?').get('online_orders');
  return !row || row.value !== 'uit';
}
// Online leveren / online afhalen apart aan/uit (schakelaars in beheer). Standaard aan.
function deliveryOn() {
  var row = db.prepare('SELECT value FROM settings WHERE key = ?').get('online_delivery');
  return !row || row.value !== 'uit';
}
function pickupOn() {
  var row = db.prepare('SELECT value FROM settings WHERE key = ?').get('online_pickup');
  return !row || row.value !== 'uit';
}

/* ---- rij → net JSON object ---- */
function rowToProduct(r) {
  var out = {
    id: r.id, cat: r.cat, type: r.type, name: r.name, descr: r.descr,
    price: r.price, sizes: r.sizes ? JSON.parse(r.sizes) : null,
    tag: r.tag || '', img: r.img || '', color: r.color || null, available: !!r.available, sort: r.sort
  };
  if (r.meta) { try { Object.assign(out, JSON.parse(r.meta)); } catch (e) {} } // promo: pizzas/drink/side
  return out;
}
function allCategories() {
  return db.prepare('SELECT * FROM categories ORDER BY sort, label').all();
}
function allProducts() {
  return db.prepare('SELECT * FROM products ORDER BY sort, name').all().map(rowToProduct);
}

/* ============================================================================
   SESSIE / AUTHENTICATIE  (ondertekende cookie, geen server-state nodig)
   ========================================================================== */
function sign(payload) {
  var data = Buffer.from(payload).toString('base64url');
  var mac = crypto.createHmac('sha256', SECRET).update(data).digest('base64url');
  return data + '.' + mac;
}
function verify(token) {
  if (!token || token.indexOf('.') < 0) return null;
  var parts = token.split('.');
  var data = parts[0], mac = parts[1];
  var expect = crypto.createHmac('sha256', SECRET).update(data).digest('base64url');
  if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return null;
  try {
    var payload = JSON.parse(Buffer.from(data, 'base64url').toString());
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch (e) { return null; }
}
function parseCookies(req) {
  var out = {};
  var raw = req.headers.cookie;
  if (!raw) return out;
  raw.split(';').forEach(function (p) {
    var i = p.indexOf('=');
    if (i > -1) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function isAuthed(req) {
  var token = parseCookies(req)['lamia_sess'];
  return !!verify(token);
}
// aparte manager-sessie voor de rapporten (eigen cookie + rol)
function isManager(req) {
  var p = verify(parseCookies(req)['lamia_mgr']);
  return !!(p && p.role === 'mgr');
}
// kassa-rol: mag online bestellingen bekijken/afvinken en verkopen doorsturen,
// maar NIET het beheer (menu/prijzen) of de rapporten. Wordt verkregen met de
// beheer-PIN (of POS_PIN), één keer per toestel — zie /api/pos/hello.
function isPos(req) {
  var p = verify(parseCookies(req)['lamia_pos']);
  return !!(p && p.role === 'pos');
}

/* ---------------------------------------------------------------------------
   PIN-vergelijking en een rem op raden

   Een PIN van vier cijfers is in seconden door te proberen als je onbeperkt mag
   raden. Per IP houden we de mislukte pogingen bij: vanaf 8 fout volgt een
   wachttijd die oploopt tot een kwartier. Een geslaagde PIN wist de teller.
   --------------------------------------------------------------------------- */
function pinEquals(given, want) {
  var a = crypto.createHash('sha256').update(String(given)).digest();
  var b = crypto.createHash('sha256').update(String(want)).digest();
  return crypto.timingSafeEqual(a, b);
}
var pinTries = new Map();                 // ip -> { n, until }
function pinKey(req) {
  var fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || (req.socket && req.socket.remoteAddress) || 'onbekend';
}
function pinGuard(req) {                  // geeft een melding terug als er nog gewacht moet worden
  var e = pinTries.get(pinKey(req));
  if (e && e.until > Date.now()) {
    var sec = Math.ceil((e.until - Date.now()) / 1000);
    return 'Te veel pogingen. Probeer over ' + sec + ' seconden opnieuw.';
  }
  return null;
}
function pinFailed(req) {
  var k = pinKey(req), e = pinTries.get(k) || { n: 0, until: 0 };
  e.n++;
  if (e.n >= 8) e.until = Date.now() + Math.min(15 * 60e3, Math.pow(2, e.n - 8) * 5e3);
  pinTries.set(k, e);
  if (pinTries.size > 5000) pinTries.clear();   // eenvoudige bovengrens op het geheugen
}
function pinOk(req) { pinTries.delete(pinKey(req)); }

/* ============================================================================
   HTTP HELPERS
   ========================================================================== */
function sendJson(res, code, obj, headers) {
  var body = JSON.stringify(obj);
  var h = Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {});
  res.writeHead(code, h);
  res.end(body);
}
function readBody(req) {
  return new Promise(function (resolve) {
    var chunks = [];
    var size = 0;
    req.on('data', function (c) { size += c.length; if (size < 1e6) chunks.push(c); });
    req.on('end', function () {
      var s = Buffer.concat(chunks).toString();
      if (!s) return resolve({});
      try { resolve(JSON.parse(s)); } catch (e) { resolve({}); }
    });
    req.on('error', function () { resolve({}); });
  });
}

// ruwe body (voor de Mollie-webhook, die x-www-form-urlencoded stuurt: "id=tr_xxx")
function readRaw(req) {
  return new Promise(function (resolve) {
    var chunks = [], size = 0;
    req.on('data', function (c) { size += c.length; if (size < 1e5) chunks.push(c); });
    req.on('end', function () { resolve(Buffer.concat(chunks).toString()); });
    req.on('error', function () { resolve(''); });
  });
}
// absolute basis-URL van de site (voor Mollie redirect/webhook), uit de request-headers
function baseUrl(req) {
  var proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  var host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return proto + '://' + host;
}
// Mollie REST-API aanroepen via ingebouwde https (geen externe library nodig)
/* ---- Minimumprijs van één webshopregel ----
   Volgt de prijslogica van order.html (readOpts / pizzabouwer). Houd de
   bedragen hier gelijk met PIZZA_SURCHARGE, EXTRA_BY_SIZE en DRINK_SIZES daar.
   Geeft null voor een product dat niet (meer) op de kaart staat. */
var WEB_SURCHARGE = 6;                       // levering: + € 6 per pizza/pasta
var WEB_SIZES = ['Small', 'Medium', 'Large'];
var WEB_EXTRA_BY_SIZE = [0.5, 1, 1.5];       // extra topping op een pizza
var WEB_DRINK_EXTRA = { 'Fles 50cl': 0.5, 'Fles 1,5L': 1.5 };
function webMinPrice(prod, name, opts, type) {
  var cat, base;
  var si = -1;
  opts.forEach(function (o) { var i = WEB_SIZES.indexOf(o); if (i >= 0 && si < 0) si = i; });
  var extras = opts.filter(function (o) { return o.charAt(0) === '+'; }).length;
  if (!prod) {
    // pizzabouwer: basisprijs per maat + minstens € 1 per topping
    if (name !== 'Eigen pizza' || si < 0) return null;
    cat = 'pizza'; base = [8, 9, 10][si] + (opts.length - 1) * 1;
  } else {
    if (!prod.available) return null;
    cat = prod.cat;
    var sizes = prod.sizes ? JSON.parse(prod.sizes) : null;
    if (prod.type === 'promo' || prod.cat === 'promo') base = prod.price;
    else if (prod.type === 'pizza' && sizes && sizes.length >= 3) {
      if (si < 0) si = 1;
      base = sizes[si] + extras * WEB_EXTRA_BY_SIZE[si];
    } else if (prod.type === 'pizza' && sizes && sizes.length) base = sizes[0];
    else if (prod.type === 'pasta') base = prod.price + extras * 1.5;
    else if (prod.type === 'drink') {
      base = prod.price;
      opts.forEach(function (o) { if (WEB_DRINK_EXTRA[o]) base += WEB_DRINK_EXTRA[o]; });
    } else base = sizes && sizes.length ? Math.min.apply(null, sizes) : prod.price;
  }
  if (type === 'leveren' && (cat === 'pizza' || cat === 'pasta')) base += WEB_SURCHARGE;
  return Math.round(base * 100) / 100;
}

function mollie(method, apiPath, body) {
  return new Promise(function (resolve, reject) {
    var data = body ? JSON.stringify(body) : null;
    var r = https.request({
      hostname: 'api.mollie.com', path: '/v2' + apiPath, method: method,
      headers: {
        'Authorization': 'Bearer ' + MOLLIE_API_KEY,
        'Content-Type': 'application/json',
        'Content-Length': data ? Buffer.byteLength(data) : 0
      }, timeout: 15000
    }, function (resp) {
      var s = '';
      resp.on('data', function (c) { s += c; });
      resp.on('end', function () {
        var j = {}; try { j = s ? JSON.parse(s) : {}; } catch (e) {}
        if (resp.statusCode >= 200 && resp.statusCode < 300) resolve(j);
        else reject(new Error('Mollie ' + resp.statusCode + ': ' + (j.detail || s).toString().slice(0, 200)));
      });
    });
    r.on('error', reject);
    r.on('timeout', function () { r.destroy(new Error('Mollie timeout')); });
    if (data) r.write(data);
    r.end();
  });
}

function parseQuery(u) {
  var out = {}, i = u.indexOf('?');
  if (i < 0) return out;
  u.slice(i + 1).split('&').forEach(function (p) {
    var kv = p.split('='); if (kv[0]) out[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
  });
  return out;
}
function csvCell(v) {
  if (typeof v === 'number') return String(v).replace('.', ',');   // NL-decimaal
  var s = String(v == null ? '' : v);
  return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

var MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.mp4': 'video/mp4', '.webm': 'video/webm'
};
// Enkel deze extensies zijn publiek serveerbaar (blokkeert .db, .key, .json, .md, Dockerfile, …)
/* eigen 404-pagina in de huisstijl (404.html) */
function stuur404(res) {
  fs.readFile(path.join(ROOT, '404.html'), function (e4, b4) {
    res.writeHead(404, { 'Content-Type': (e4 ? 'text/plain' : 'text/html') + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(e4 ? 'Niet gevonden' : b4);
  });
}
var SERVE_EXT = { '.html': 1, '.js': 1, '.css': 1, '.png': 1, '.jpg': 1, '.jpeg': 1, '.svg': 1, '.ico': 1, '.webp': 1, '.woff': 1, '.woff2': 1, '.mp4': 1, '.webm': 1 };
// Deze mappen bevatten interne bestanden en worden nooit geserveerd
var BLOCK_DIR = { data: 1, lib: 1, node_modules: 1, '.git': 1, tools: 1 };
function serveStatic(req, res, urlPath) {
  var rel;
  try { rel = decodeURIComponent(urlPath.split('?')[0]); }
  catch (e) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Ongeldige URL'); }
  // Dubbele adressen: elke publieke pagina heeft één URL (die van de canonical). De rest
  // stuurt met een 301 door, anders telt Google /index.html en /pizza-kiel.html apart.
  var qs = urlPath.indexOf('?') >= 0 ? urlPath.slice(urlPath.indexOf('?')) : '';
  var redirectTo = function (to) { res.writeHead(301, { Location: to + qs, 'Cache-Control': 'public, max-age=86400' }); return res.end(); };
  if (rel === '/index.html') return redirectTo('/');
  if (rel === '/order' || rel === '/order/') return redirectTo('/order.html');
  var areaHtml = /^\/((?:halal-pizza|pizza|take-away)-[a-z0-9-]+)\.html$/.exec(rel);
  if (areaHtml && PUBLIC_PAGES[areaHtml[1] + '.html']) return redirectTo('/' + areaHtml[1]);
  if (rel === '/' || rel === '') rel = '/index.html';
  // nette URL's zonder .html:  /order → /order.html,  /pos → /pos.html, enz.
  if (rel !== '/index.html' && !path.extname(rel)) {
    var htmlRel = rel.replace(/\/+$/, '') + '.html';
    var htmlFile = path.join(ROOT, path.normalize(htmlRel).replace(/^(\.\.[\/\\])+/, ''));
    if (htmlFile.indexOf(ROOT) === 0 && fs.existsSync(htmlFile)) rel = htmlRel;
  }
  var safe = path.normalize(rel).replace(/^(\.\.[\/\\])+/, '');
  var file = path.join(ROOT, safe);
  if (file.indexOf(ROOT) !== 0) { res.writeHead(403); return res.end('Verboden'); }
  var relInside = path.relative(ROOT, file).replace(/\\/g, '/');
  var first = relInside.split('/')[0];
  var base = path.basename(file);
  var ext = path.extname(file).toLowerCase();
  // beveiliging: geen interne mappen, verborgen bestanden, de server zelf, of niet-publieke types
  if (BLOCK_DIR[first] || base.charAt(0) === '.' || base === 'server.js' || !SERVE_EXT[ext]) {
    if (ext === '' && !BLOCK_DIR[first] && base.charAt(0) !== '.') return stuur404(res); // onbekende pagina
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Niet gevonden');
  }
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) {
      // pagina's: eigen 404 in de huisstijl ("Niemand heeft iets gezien."); de rest: korte tekst
      if (ext === '.html' || ext === '') {
        return stuur404(res);
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Niet gevonden');
    }
    // pagina's en code niet cachen → na een update toont de kassa/terminal meteen de nieuwste versie.
    // afbeeldingen/fonts mogen kort gecachet worden (schelen bandbreedte, veranderen zelden).
    var noCache = (ext === '.html' || ext === '.js' || ext === '.css');
    var type = MIME[ext] || 'application/octet-stream';
    // no-cache (niet no-store): de browser vraagt elke keer de nieuwste versie,
    // maar mag de pagina wel bewaren voor de terugknop (back/forward cache).
    var cache = noCache ? 'no-cache, must-revalidate' : 'public, max-age=604800'; // 7 dagen

    // Video's worden met byte-ranges opgehaald. Safari en iOS weigeren een
    // video af te spelen als de server daar niet met 206 op antwoordt.
    var range = req.headers && req.headers.range;
    var m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && (m[1] || m[2])) {
      var start = m[1] ? parseInt(m[1], 10) : 0;
      var end = m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (end > st.size - 1) end = st.size - 1;
      if (isNaN(start) || isNaN(end) || start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + st.size });
        return res.end();
      }
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Length': end - start + 1,
        'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size,
        'Accept-Ranges': 'bytes',
        'Cache-Control': cache
      });
      return fs.createReadStream(file, { start: start, end: end }).pipe(res);
    }

    // HTML/JS/CSS: in het geheugen laden, Google-tags injecteren (enkel publieke
    // pagina's) en gecomprimeerd versturen. Scheelt ± 50% op de grote pagina's (de ingebakken fonts persen slecht),
    // wat op mobiel direct in de laadtijd (en Google's Core Web Vitals) telt.
    if (ext === '.html' || ext === '.js' || ext === '.css' || ext === '.svg') {
      return fs.readFile(file, function (err2, buf) {
        if (err2) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Niet gevonden'); }
        if (ext === '.html' && PUBLIC_PAGES[base]) {
          var page = injectHead(buf.toString('utf8'));
          if (base === 'index.html' || base === 'order.html') page = page.replace('</head>', function () { return menuLd() + '</head>'; });
          if (page.indexOf('<!--populair:') >= 0) page = fillPopulair(page);
          buf = Buffer.from(page, 'utf8');
        }
        var hdr = { 'Content-Type': type, 'Cache-Control': cache };
        // kassa, keuken, beheer, rapporten …: nooit in Google, ook niet als iemand ernaar linkt
        if (ext === '.html' && !PUBLIC_PAGES[base] && !/^google[0-9a-f]+\.html$/.test(base)) hdr['X-Robots-Tag'] = 'noindex, nofollow';
        sendCompressed(req, res, 200, buf, hdr);
      });
    }

    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cache
    });
    fs.createReadStream(file).pipe(res);
  });
}

/* ---- Google-tags in <head> van de publieke pagina's ---- */
function injectHead(html) {
  var extra = '';
  if (GOOGLE_SITE_VERIFICATION) extra += '<meta name="google-site-verification" content="' + GOOGLE_SITE_VERIFICATION + '">\n';
  // altijd zetten (ook leeg): zo weet analytics.js dat de server beslist en valt
  // het niet terug op zijn eigen standaard-ID wanneer Analytics uit staat.
  extra += '<script>window.LAMIA_GA=' + JSON.stringify(GA_MEASUREMENT_ID) + ';';
  // Tag Manager: enkel meegeven als de omgeving iets zegt; anders beslist analytics.js zelf (standaardwaarde).
  if (GTM_CONTAINER_ID === 'uit') extra += 'window.LAMIA_GTM="";';
  else if (GTM_CONTAINER_ID) extra += 'window.LAMIA_GTM=' + JSON.stringify(GTM_CONTAINER_ID) + ';';
  extra += '</script>\n';
  var i = html.indexOf('</head>');
  return i < 0 ? html : html.slice(0, i) + extra + html.slice(i);
}

/* ---- Menu als structured data (homepage + webshop) ----
   Live uit de kassa-database, zodat Google en AI-assistenten dezelfde
   gerechten en prijzen zien als in de webshop. 10 minuten gecachet. */
var menuLdCache = { t: 0, html: '' };
function menuLd() {
  if (menuLdCache.html && Date.now() - menuLdCache.t < 10 * 60 * 1000) return menuLdCache.html;
  var prijs = function (n) { return (Math.round(n * 100) / 100).toFixed(2); };
  var maten = ['Small', 'Medium', 'Large'];
  var prods = allProducts().filter(function (p) { return p.available; });
  var secties = allCategories().filter(function (c) { return c.id !== 'saus'; }).map(function (c) {
    return {
      '@type': 'MenuSection', name: c.label,
      hasMenuItem: prods.filter(function (p) { return p.cat === c.id; }).map(function (p) {
        var item = { '@type': 'MenuItem', name: p.name };
        if (p.descr) item.description = p.descr;
        item.offers = (p.sizes && p.sizes.length === 3)
          ? p.sizes.map(function (v, i) { return { '@type': 'Offer', name: maten[i], price: prijs(v), priceCurrency: 'EUR' }; })
          : { '@type': 'Offer', price: prijs(p.price), priceCurrency: 'EUR' };
        return item;
      })
    };
  }).filter(function (s) { return s.hasMenuItem.length; });
  var menu = {
    '@context': 'https://schema.org', '@type': 'Menu', '@id': SITE_URL + '/#menu',
    name: 'Menu La Mia Pizzeria', url: SITE_URL + '/#menu', inLanguage: 'nl-BE',
    hasMenuSection: secties
  };
  menuLdCache = { t: Date.now(), html: '<script type="application/ld+json">' + JSON.stringify(menu).replace(/</g, '\\u003c') + '</script>\n' };
  return menuLdCache.html;
}

/* ---- "Wat bestel je in …?" op de buurtpagina's ----
   De buurtpagina's bevatten <!--populair:2660:Hoboken--> … <!--/populair-->.
   Zijn er genoeg leveringen naar die postcodes (laatste 4 maanden), dan komt
   daar de top 5 van de meest bestelde pizza's; anders blijft de vaste tekst.
   Enkel namen en volgorde, geen aantallen of klantgegevens. 30 min. gecachet. */
var POPULAIR_MIN_ORDERS = 8;
var populairCache = {};
function populairHtml(codes, naam) {
  var key = codes.join(',');
  var c = populairCache[key];
  if (c && Date.now() - c.t < 30 * 60 * 1000) return c.html;
  var html = null;
  try {
    var since = new Date(Date.now() - 120 * 864e5).toISOString();
    var rows = db.prepare("SELECT cust_address, items FROM orders WHERE type='leveren' AND voided_at IS NULL AND (source != 'web' OR pay_status = 'paid') AND created_at >= ?").all(since);
    var pc = new RegExp('\\b(' + codes.join('|') + ')\\b');
    var pizzas = {};
    allProducts().forEach(function (p) { if (p.cat === 'pizza' && p.available) pizzas[p.name] = p; });
    var telling = {}, orders = 0;
    rows.forEach(function (r) {
      if (!pc.test(r.cust_address || '')) return;
      var its; try { its = JSON.parse(r.items || '[]'); } catch (e) { return; }
      var had = false;
      its.forEach(function (it) {
        if (!pizzas[it.name]) return;
        had = true; telling[it.name] = (telling[it.name] || 0) + (it.qty || 1);
      });
      if (had) orders++;
    });
    if (orders >= POPULAIR_MIN_ORDERS) {
      var top = Object.keys(telling).sort(function (a, b) { return telling[b] - telling[a]; }).slice(0, 5);
      html = '<p class="muted" style="max-width:62ch">De pizza\'s die in ' + escHtml(naam) + ' het vaakst bij ons besteld worden, de voorbije vier maanden:</p>\n' +
        '    <ol class="pizzas">\n' + top.map(function (n) {
          return '      <li><b>' + escHtml(n) + '</b><span>' + escHtml(pizzas[n].descr || '') + '</span></li>';
        }).join('\n') + '\n    </ol>\n';
    }
  } catch (e) { html = null; }
  populairCache[key] = { t: Date.now(), html: html };
  return html;
}
function escHtml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function fillPopulair(html) {
  return html.replace(/<!--populair:([\d,]+):([^>]*?)-->([\s\S]*?)<!--\/populair-->/g, function (m, codes, naam, vast) {
    var naamTxt = naam.replace(/&amp;/g, '&');
    return populairHtml(codes.split(','), naamTxt) || vast;
  });
}

/* ---- gzip als de browser dat aankan (vrijwel altijd) ---- */
function sendCompressed(req, res, status, buf, headers) {
  var h = Object.assign({ 'Vary': 'Accept-Encoding' }, headers);
  var ae = String((req.headers && req.headers['accept-encoding']) || '');
  if (/\bgzip\b/.test(ae) && buf.length > 1024) {
    buf = zlib.gzipSync(buf, { level: 6 });
    h['Content-Encoding'] = 'gzip';
  }
  h['Content-Length'] = buf.length;
  res.writeHead(status, h);
  res.end(buf);
}

/* ---- robots.txt & sitemap.xml (voor Google Search Console) ----
   Er staan ook statische robots.txt en sitemap.xml in de repo, voor wanneer
   de site zonder server draait (statische hosting zoals Netlify). Deze
   serverversie gaat voor en vult SITE_URL en de laatste wijzigingsdatum in.
   Wijzig je de lijst hier, pas dan ook de statische bestanden aan. */
/* ---- /llms.txt: samenvatting van de zaak voor AI-assistenten ----
   ChatGPT, Perplexity, Claude … lezen dit om vragen als "halal pizza
   Antwerpen" correct te beantwoorden. Het menu komt live uit de database,
   dus prijzen kloppen altijd met de webshop. De leverprijs (+€ 6 op pizza en
   pasta) staat in order.html als PIZZA_SURCHARGE; pas hem hier mee aan. */
function llmsTxt() {
  var euro = function (n) { return '€ ' + (Math.round(n * 100) / 100).toFixed(2).replace('.', ',').replace(',00', ''); };
  var cats = allCategories();
  var prods = allProducts().filter(function (p) { return p.available; });
  var menu = cats.map(function (c) {
    var items = prods.filter(function (p) { return p.cat === c.id; });
    if (!items.length) return '';
    return '### ' + c.label + '\n' + items.map(function (p) {
      var prijs = p.sizes && p.sizes.length === 3
        ? 'small ' + euro(p.sizes[0]) + ' / medium ' + euro(p.sizes[1]) + ' / large ' + euro(p.sizes[2])
        : euro(p.price);
      return '- ' + p.name + (p.descr ? ' — ' + p.descr : '') + ': ' + prijs;
    }).join('\n') + '\n';
  }).filter(Boolean).join('\n');
  var pagina = function (f, t) { return '- [' + t + '](' + SITE_URL + '/' + f + ')'; };
  return [
    '# La Mia Pizzeria',
    '',
    '> New York style pizzeria in Antwerpen (Kiel, 2020). Huisgemaakt deeg, al het vlees is 100% halal (ook pepperoni, salami, ham en spek). Afhalen, ter plaatse eten of laten bezorgen tot 8 km rond de zaak, elke dag open tot 02:00. Online bestellen en betalen via www.lamiapizzeria.be.',
    '',
    '## Feiten',
    '- Adres: Abdijstraat 226a, 2020 Antwerpen, België',
    '- Telefoon: +32 3 644 23 31',
    '- E-mail: info.lamiapizzeria@mail.com',
    '- Openingsuren: maandag–donderdag 15:00–02:00, vrijdag 14:30–02:00, zaterdag 14:00–02:00, zondag 14:00–01:30 (feestdagen kunnen afwijken)',
    '- Halal: al het vlees is 100% halal. Er wordt geen alcohol geschonken.',
    '- Keuken: New York style pizza (small, medium, large), pasta, burgers, broodjes, kapsalon, snacks, desserts, ijs',
    '- Vegetarisch: o.a. Margherita, Veggie, Funghi, Italiano, Quattro Formaggi. Veganistisch en glutenvrij op aanvraag.',
    '- Bezorggebied: tot ' + DELIVERY_RADIUS_KM + ' km rond de zaak, o.a. Kiel, Hoboken, Wilrijk, Edegem, Berchem en Antwerpen-Zuid',
    '- Levering: geen aparte bezorgkosten; pizza en pasta kosten bij levering € 6 meer dan bij afhalen, daarna 10% korting op de hele online bestelling. Minimum ' + euro(MIN_ORDER) + ' na korting.',
    '- Betalen: online met Bancontact of kaart; in de zaak cash of kaart',
    '- Afhaaldeals (promo\'s) gelden enkel voor afhalen',
    '',
    '## Pagina\'s',
    pagina('', 'Homepage met menu, openingsuren en ligging'),
    pagina('order', 'Online bestellen (webshop)'),
    pagina('halal-pizza-antwerpen', 'Halal pizza in Antwerpen'),
    pagina('take-away-antwerpen', 'Take away: afhalen aan de Abdijstraat, afhaaldeals'),
  ].concat(AREA_PAGES.filter(function (f) { return f.indexOf('pizza-') === 0; }).map(function (f) {
    var slug = f.replace(/\.html$/, '');
    var naam = slug.replace(/^pizza-/, '').split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join('-');
    return pagina(slug, 'Pizza bezorgen in ' + naam);
  })).concat([
    '',
    '## Menu (afhaalprijzen, live uit de kassa)',
    '',
    menu
  ]).join('\n');
}

function robotsTxt() {
  return [
    '# La Mia Pizzeria — enkel de website en de webshop mogen in Google.',
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /beheer',
    'Disallow: /pos',
    'Disallow: /keuken',
    'Disallow: /rapporten',
    'Disallow: /start',
    '',
    'Sitemap: ' + SITE_URL + '/sitemap.xml',
    ''
  ].join('\n');
}
function lastmod(name) {
  try { return fs.statSync(path.join(ROOT, name)).mtime.toISOString().slice(0, 10); }
  catch (e) { return new Date().toISOString().slice(0, 10); }
}
function xmlEsc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
function sitemapXml() {
  var img = function (f, title) {
    return '    <image:image><image:loc>' + xmlEsc(SITE_URL + '/images/' + f) + '</image:loc><image:title>' + xmlEsc(title) + '</image:title></image:image>';
  };
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' +
    '  <url>\n    <loc>' + xmlEsc(SITE_URL + '/') + '</loc>\n    <lastmod>' + lastmod('index.html') + '</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n' +
    img('hero.jpg', 'New York style pizza — La Mia Pizzeria Antwerpen') + '\n' +
    img('pizza-whole.jpg', 'Hele pizza — La Mia Pizzeria') + '\n' +
    img('slice-card.jpg', 'New York pizza — La Mia Pizzeria') + '\n' +
    img('pasta.jpg', 'Pasta — La Mia Pizzeria') + '\n' +
    img('interior.jpg', 'Interieur La Mia Pizzeria, Abdijstraat Antwerpen') + '\n' +
    '  </url>\n' +
    '  <url>\n    <loc>' + xmlEsc(SITE_URL + '/order.html') + '</loc>\n    <lastmod>' + lastmod('order.html') + '</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.9</priority>\n  </url>\n' +
    AREA_PAGES.map(function (f) {
      return '  <url>\n    <loc>' + xmlEsc(SITE_URL + '/' + f.replace(/\.html$/, '')) + '</loc>\n    <lastmod>' + lastmod(f) + '</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.7</priority>\n  </url>\n';
    }).join('') +
    '</urlset>\n';
}

/* ============================================================================
   LIVE UPDATES (Server-Sent Events) — voedt het keukenscherm
   ========================================================================== */
var sseClients = new Set();
function sseWrite(res, event, data) {
  try { res.write('event: ' + event + '\n'); res.write('data: ' + JSON.stringify(data) + '\n\n'); } catch (e) {}
}
function broadcast(event, data) { sseClients.forEach(function (r) { sseWrite(r, event, data); }); }
/* ---------- back-up van webbestellingen: e-mail + Telegram ----------
   Een betaalde webbestelling gaat ook naar de mailbox (lib/ordermail.js) en als
   bericht naar de gsm van de zaak (lib/ordertelegram.js). Elk kanaal houdt zijn eigen
   'verstuurd'-kolom bij; wat mislukt, probeert backupOpnieuw() elke 2 minuten opnieuw
   (tot 6 uur na de bestelling). Zo komt elke bestelling precies één keer per kanaal aan. */
var BACKUP = [
  { naam: 'mail', mod: require('./lib/ordermail'), kol: 'mailed_at' },
  { naam: 'telegram', mod: require('./lib/ordertelegram'), kol: 'telegram_at' }
];
var backupBezig = {};
function backupAan() { return BACKUP.some(function (k) { return k.mod.aan(); }); }
function meldBestelling(id) {
  var o = orderRow(id);
  if (!o || o.source !== 'web' || o.pay_status !== 'paid' || o.voided_at) return;
  BACKUP.forEach(function (k) {
    var sleutel = k.naam + ':' + id;
    if (!k.mod.aan() || o[k.kol] || backupBezig[sleutel]) return;
    backupBezig[sleutel] = true;
    k.mod.verstuur(o).then(function (ok) {
      if (ok) db.prepare('UPDATE orders SET ' + k.kol + '=? WHERE id=?').run(new Date().toISOString(), id);
    }).finally(function () { delete backupBezig[sleutel]; });
  });
}
function backupOpnieuw() {
  if (!backupAan()) return;
  try {
    var since = new Date(Date.now() - 6 * 3600e3).toISOString();
    var open = BACKUP.filter(function (k) { return k.mod.aan(); }).map(function (k) { return k.kol + ' IS NULL'; }).join(' OR ');
    db.prepare("SELECT id FROM orders WHERE source='web' AND pay_status='paid' AND voided_at IS NULL AND (" + open + ") AND created_at >= ? ORDER BY id LIMIT 20")
      .all(since).forEach(function (r) { meldBestelling(r.id); });
  } catch (e) { console.error('back-up-herkansing:', e.message); }
}
/* Mollie-omschrijving: bonnummer + gerechten, zodat je in het Mollie-dashboard en de
   Mollie-app meteen ziet wat er besteld is (laatste vangnet). Max. 255 tekens. */
function mollieOmschrijving(no, items) {
  var s = 'La Mia ' + no + ': ' + items.map(function (l) {
    var maat = (l.opts || []).filter(function (x) { return /^(small|medium|large)$/i.test(x); })[0];
    return l.qty + 'x ' + l.name + (maat ? ' ' + maat.charAt(0).toUpperCase() : '');
  }).join(', ');
  return s.length > 255 ? s.slice(0, 252) + '...' : s;
}
function orderRow(id) {
  var o = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  if (!o) return null;
  o.items = o.items ? JSON.parse(o.items) : [];
  o.pay = o.pay ? JSON.parse(o.pay) : null;
  return o;
}

// Afstand (km) tussen twee coördinaten (haversine).
function haversineKm(lat1, lon1, lat2, lon2) {
  function toRad(d) { return d * Math.PI / 180; }
  var R = 6371;
  var dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
// Adres → coördinaten via OpenStreetMap Nominatim. Geeft {lat,lon} of null.
// null = onzeker/onbereikbaar → wij laten de bestelling dan gewoon door (geen omzet verliezen).
function geocode(address) {
  return new Promise(function (resolve) {
    try {
      var q = encodeURIComponent(String(address || '').trim() + ', België');
      var options = {
        method: 'GET', hostname: 'nominatim.openstreetmap.org',
        path: '/search?format=json&limit=1&countrycodes=be&q=' + q,
        headers: { 'User-Agent': 'LaMiaPizzeria/1.0 (https://www.lamiapizzeria.be)', 'Accept': 'application/json' },
        timeout: 6000
      };
      var rq = https.request(options, function (r) {
        var data = '';
        r.on('data', function (c) { data += c; });
        r.on('end', function () {
          try {
            var arr = JSON.parse(data);
            if (arr && arr[0] && arr[0].lat) return resolve({ lat: parseFloat(arr[0].lat), lon: parseFloat(arr[0].lon) });
          } catch (e) { }
          resolve(null);
        });
      });
      rq.on('error', function () { resolve(null); });
      rq.on('timeout', function () { rq.destroy(); resolve(null); });
      rq.end();
    } catch (e) { resolve(null); }
  });
}
// Ligt een leveradres binnen de leveringszone? { ok, distanceKm, found }
async function deliveryCheck(address) {
  var geo = await geocode(address);
  if (!geo) return { ok: true, found: false, distanceKm: null }; // onzeker → doorlaten
  var dist = haversineKm(SHOP_LAT, SHOP_LON, geo.lat, geo.lon);
  return { ok: dist <= DELIVERY_RADIUS_KM + 0.05, found: true, distanceKm: Math.round(dist * 10) / 10 };
}

// Kalenderdag (YYYY-MM-DD) in de Belgische tijdzone, voor het per-dag overzicht.
function belgiumDate(iso) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  } catch (e) { return String(iso || '').slice(0, 10); }
}
// Zakendag (YYYY-MM-DD): de dag sluit om 03:00, dus de uren 00:00–03:00 tellen nog bij de
// vorige dag. We schuiven de tijd 3 uur terug en nemen dan de Belgische kalenderdag.
function belgiumBizDate(iso) {
  try { var d = new Date(iso); d.setUTCHours(d.getUTCHours() - 3); return belgiumDate(d.toISOString()); }
  catch (e) { return belgiumDate(iso); }
}
// Maandag (YYYY-MM-DD) van de week waarin een kalenderdag valt, voor het per-week overzicht.
function weekMonday(ymd) {
  try {
    var p = String(ymd).split('-');
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    var dow = (d.getUTCDay() + 6) % 7; // 0 = maandag
    d.setUTCDate(d.getUTCDate() - dow);
    return d.toISOString().slice(0, 10);
  } catch (e) { return String(ymd || ''); }
}

/* ============================================================================
   API ROUTES
   ========================================================================== */
function validProduct(b) {
  if (!b || typeof b.name !== 'string' || !b.name.trim()) return 'Naam is verplicht';
  if (!b.cat || !db.prepare('SELECT 1 FROM categories WHERE id=?').get(b.cat)) return 'Onbekende categorie';
  if (isNaN(parseFloat(b.price))) return 'Ongeldige prijs';
  return null;
}
function genId(cat) {
  var prefix = (cat || 'p').slice(0, 2).toLowerCase();
  for (var i = 0; i < 10000; i++) {
    var id = prefix + Math.random().toString(36).slice(2, 8);
    if (!db.prepare('SELECT 1 FROM products WHERE id=?').get(id)) return id;
  }
  return prefix + Date.now();
}

async function handleApi(req, res, urlPath) {
  var method = req.method;
  var seg = urlPath.replace(/^\/api\//, '').split('?')[0].split('/').filter(Boolean);

  /* ---------- publiek: menu ---------- */
  if (seg[0] === 'menu' && method === 'GET') {
    var cats = allCategories();
    var prods = allProducts().filter(function (p) { return p.available; });
    return sendJson(res, 200, { categories: cats, products: prods, config: { deliveryFee: DELIVERY_FEE, minOrder: MIN_ORDER, open: isOpenNow(), online: !!MOLLIE_API_KEY && onlineOrdersOn(), delivery: deliveryOn(), pickup: pickupOn(), deliveryRadiusKm: DELIVERY_RADIUS_KM } });
  }

  /* ---------- publiek: leveradres binnen de zone? ---------- */
  if (seg[0] === 'check-delivery' && method === 'GET') {
    var qd = parseQuery(urlPath);
    var dc = await deliveryCheck(qd.address || '');
    return sendJson(res, 200, { ok: dc.ok, found: dc.found, distanceKm: dc.distanceKm, radiusKm: DELIVERY_RADIUS_KM });
  }

  /* ---------- publiek: bestelling plaatsen (webshop) ---------- */
  if (seg[0] === 'orders' && method === 'POST') {
    var ob = await readBody(req);
    var rawItems = Array.isArray(ob.items) ? ob.items : [];
    if (!rawItems.length) return sendJson(res, 400, { error: 'Lege bestelling' });
    var type = ['afhalen', 'leveren', 'terplaatse'].indexOf(ob.type) >= 0 ? ob.type : 'afhalen';
    // Alleen een ingelogde kassa mag een POS-bon (met betaalinfo/eigen nummer) plaatsen.
    // De publieke webshop kan enkel gewone webbestellingen aanmaken.
    var source = ((isAuthed(req) || isPos(req)) && ob.source === 'pos') ? 'pos' : 'web';
    // online bestellen staat uit in beheer: de webshop mag niets plaatsen; de kassa wel
    if (source === 'web' && !onlineOrdersOn()) {
      return sendJson(res, 403, { error: 'Online bestellen is even niet mogelijk. Bel ons op 03 644 23 31 om te bestellen.', ordersOff: true });
    }
    // online leveren / afhalen apart uitgezet in beheer
    if (source === 'web' && type === 'leveren' && !deliveryOn()) {
      return sendJson(res, 403, { error: 'Online leveren is momenteel niet mogelijk. Kies afhalen, of bel ons op 03 644 23 31.', deliveryOff: true });
    }
    if (source === 'web' && type !== 'leveren' && !pickupOn()) {
      return sendJson(res, 403, { error: 'Online afhalen is momenteel niet mogelijk. Kies leveren, of bel ons op 03 644 23 31.', pickupOff: true });
    }
    // buiten de openingsuren mag de webshop niet bestellen; de kassa (ingelogd personeel) wel
    if (source === 'web' && !isOpenNow()) {
      return sendJson(res, 403, { error: 'We zijn momenteel gesloten. Online bestellen kan tijdens de openingsuren: ma–do vanaf 15:00, vr vanaf 14:30, za–zo vanaf 14:00, tot 02:00 (zondag 01:30).', closed: true });
    }
    // Leveringszone: de webshop mag enkel leveren binnen DELIVERY_RADIUS_KM van de zaak.
    if (source === 'web' && type === 'leveren') {
      var dc = await deliveryCheck((ob.customer && ob.customer.address) || '');
      if (dc.found && !dc.ok) {
        return sendJson(res, 400, { error: 'Sorry, dit adres ligt buiten onze leveringszone (max ' + DELIVERY_RADIUS_KM + ' km van de zaak). Kies afhalen, of een adres dichterbij.', outOfZone: true, distanceKm: dc.distanceKm });
      }
    }
    var subtotal = 0;
    var priceError = null;
    var hasPromo = false;
    var items = rawItems.slice(0, 100).map(function (it) {
      var qty = Math.max(1, parseInt(it.qty, 10) || 1);
      var unit = Math.max(0, parseFloat(it.unit) || 0);
      var name = String(it.name || '').slice(0, 120);
      var prod = db.prepare('SELECT cat, type, price, sizes, available FROM products WHERE name=?').get(name);
      if ((prod && prod.cat === 'promo') || it.cat === 'promo') hasPromo = true;
      // webshop: de server rekent zelf de minimumprijs uit (maat, extra's, formaat,
      // leveringstoeslag). Een lagere of onbekende regel wordt geweigerd.
      if (source === 'web') {
        var minPrice = webMinPrice(prod, name, Array.isArray(it.opts) ? it.opts.map(String) : [], type);
        if (minPrice === null || unit < minPrice - 0.01) priceError = name;
      }
      subtotal += unit * qty;
      return {
        name: name,
        opts: Array.isArray(it.opts) ? it.opts.slice(0, 20).map(String) : [],
        note: String(it.note || '').slice(0, 200),
        cat: it.cat ? String(it.cat).slice(0, 30) : (prod ? prod.cat : ''),
        unit: Math.round(unit * 100) / 100, qty: qty
      };
    });
    if (priceError) return sendJson(res, 400, { error: 'De prijs van "' + priceError + '" klopt niet meer met de kaart. Herlaad de pagina en probeer opnieuw.' });
    // promo's gelden enkel bij afhalen; de webshop mag ze niet bij een levering plaatsen
    if (source === 'web' && type === 'leveren' && hasPromo) {
      return sendJson(res, 400, { error: 'Promo’s kunnen enkel afgehaald worden, niet geleverd.' });
    }
    subtotal = Math.round(subtotal * 100) / 100;
    // korting en betaalinfo enkel voor de (ingelogde) kassa
    var discount = (source === 'pos') ? Math.round(Math.max(0, Math.min(parseFloat(ob.discount) || 0, subtotal)) * 100) / 100 : (type === 'leveren' ? Math.round(subtotal * 0.10 * 100) / 100 : 0);
    var delivery = type === 'leveren' ? DELIVERY_FEE : 0;
    var total = Math.round((subtotal - discount + delivery) * 100) / 100;
    // minimum bij levering geldt op het te betalen bedrag (na korting); enkel de webshop afdwingen
    if (source === 'web' && type === 'leveren' && total < MIN_ORDER) {
      return sendJson(res, 400, { error: 'Minimum voor levering is € ' + MIN_ORDER.toFixed(2).replace('.', ',') + ' na korting.' });
    }
    // status = keukenvoortgang (nieuw→bereiden→klaar→afgehaald), los van betaling.
    var status = 'nieuw';

    // BTW berekenen (incl. prijzen). Korting evenredig verdelen; levering telt als eten 6%.
    var factor = subtotal > 0 ? (subtotal - discount) / subtotal : 0;
    var vat = {};
    items.forEach(function (it) {
      var rate = vatRateFor(catKind(it.cat), type);
      var lineAfter = it.unit * it.qty * factor;
      var key = String(Math.round(rate * 100));
      vat[key] = (vat[key] || 0) + (lineAfter - lineAfter / (1 + rate));
    });
    if (delivery > 0) vat['6'] = (vat['6'] || 0) + (delivery - delivery / 1.06);
    Object.keys(vat).forEach(function (k) { vat[k] = Math.round(vat[k] * 100) / 100; });

    var cust = ob.customer || {};
    var now = new Date().toISOString();
    // Kassabonnen kunnen even in de wachtrij van het toestel gestaan hebben (wifi
    // weg, toestel nog niet gekoppeld). Dan telt het moment van verkoop, niet van
    // aankomst: anders belandt een bon van 23:55 die om 00:10 binnenkomt in het
    // dagrapport van de verkeerde dag. Enkel een geloofwaardig tijdstip
    // aanvaarden: niet in de toekomst, niet ouder dan 48 uur.
    if (source === 'pos' && ob.ts) {
      var tsMs = Date.parse(String(ob.ts));
      if (!isNaN(tsMs) && tsMs <= Date.now() + 5 * 60 * 1000 && tsMs >= Date.now() - 48 * 3600 * 1000) {
        now = new Date(tsMs).toISOString();
      }
    }
    var providedNo = (source === 'pos' && ob.no) ? String(ob.no).slice(0, 20) : null;
    // De kassa bewaart bonnen die niet verstuurd raakten en probeert het later opnieuw.
    // Zo'n herkansing mag geen tweede bon aanmaken: kent de database dit bonnummer al,
    // dan is de vorige poging wél aangekomen en bevestigen we gewoon die bestelling.
    var clientKey = (source === 'pos' && ob.clientKey) ? String(ob.clientKey).slice(0, 60) : null;
    if (providedNo) {
      // Het bonnummer alleen is géén goede sleutel: de kassateller begint elke
      // dag opnieuw bij 1, dus K-0001 komt elke dag terug. Daarom kijken we naar
      // de sleutel die de kassa meestuurt (nummer + datum). Komt die niet mee —
      // een bon uit de wachtrij van een oudere versie — dan vergelijken we op
      // bonnummer binnen dezelfde kalenderdag.
      var dup = clientKey
        ? db.prepare('SELECT id,no,total,type FROM orders WHERE client_key=?').get(clientKey)
        : db.prepare('SELECT id,no,total,type FROM orders WHERE no=? AND substr(created_at,1,10)=?')
            .get(providedNo, new Date().toISOString().slice(0, 10));
      if (dup) {
        return sendJson(res, 200, {
          no: dup.no, id: dup.id, total: dup.total, duplicate: true,
          eta: dup.type === 'leveren' ? '35–50 min' : '20–30 min'
        });
      }
    }
    var payVal = (source === 'pos' && ob.pay) ? JSON.stringify(ob.pay) : null;
    // online betalen via Mollie? enkel de webshop, en enkel als Mollie is ingesteld
    var wantsOnline = (source === 'web' && String(ob.pay_method || '') === 'online' && !!MOLLIE_API_KEY);
    /* Een webbestelling wordt enkel aangenomen als ze online betaald wordt.

       Vroeger kon de webshop ook een bestelling doorsturen die pas bij afhaling
       of levering betaald werd; die kwam meteen op het keukenscherm en in de
       kassa terecht, zonder dat er geld binnen was. De bestelpagina biedt die
       keuze al niet meer aan, maar de server nam ze nog wel aan — bijvoorbeeld
       van een pagina die nog in de browser openstond. Nu wordt ze geweigerd. */
    if (source === 'web' && !wantsOnline) {
      return sendJson(res, 400, {
        error: MOLLIE_API_KEY
          ? 'Online bestellen kan enkel met onmiddellijke betaling. Herlaad de pagina en betaal met kaart of Bancontact.'
          : 'Online bestellen is even niet mogelijk. Bel ons op 03 644 23 31 om te bestellen.'
      });
    }
    var payStatus = wantsOnline ? 'open' : 'later';  // 'open' = wacht op online betaling → nog niet naar de keuken
    var out = db.prepare(
      'INSERT INTO orders (no,created_at,type,tbl,cust_name,cust_phone,cust_email,cust_address,items,subtotal,discount,delivery,total,pay,vat,note,time_wanted,status,source,pay_status,client_key) ' +
      'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
    ).run(providedNo, now, type, (source === 'pos' ? String(ob.table || '').slice(0, 20) : ''),
      String(cust.name || '').slice(0, 120), String(cust.phone || '').slice(0, 40),
      String(cust.email || '').slice(0, 120), String(cust.address || '').slice(0, 240),
      JSON.stringify(items), subtotal, discount, delivery, total,
      payVal, JSON.stringify(vat),
      String(ob.note || '').slice(0, 300), String(ob.time || '').slice(0, 40), status, source, payStatus, clientKey);
    var oid = Number(out.lastInsertRowid);
    var no = providedNo || ('LM-' + String(oid).padStart(4, '0'));
    if (!providedNo) db.prepare('UPDATE orders SET no=? WHERE id=?').run(no, oid);
    var eta = type === 'leveren' ? '35–50 min' : '20–30 min';

    if (wantsOnline) {
      // Mollie-betaling starten; de bestelling gaat pas naar keuken/kassa als de webhook 'betaald' meldt.
      try {
        var b = baseUrl(req);
        var mp = await mollie('POST', '/payments', {
          amount: { currency: 'EUR', value: total.toFixed(2) },
          description: mollieOmschrijving(no, items),
          redirectUrl: b + '/order.html?betaald=' + oid,
          webhookUrl: b + '/api/mollie/webhook',
          metadata: {
            orderId: oid, no: no, soort: type, gewenst: String(ob.time || '').slice(0, 40),
            klant: String(cust.name || '').slice(0, 120), telefoon: String(cust.phone || '').slice(0, 40),
            adres: type === 'leveren' ? String(cust.address || '').slice(0, 240) : '',
            opmerking: String(ob.note || '').slice(0, 300),
            gerechten: items.map(function (l) { return l.qty + 'x ' + l.name + (l.opts.length ? ' (' + l.opts.join(', ') + ')' : '') + (l.note ? ' - ' + l.note : ''); })
          }
        });
        db.prepare('UPDATE orders SET mollie_id=? WHERE id=?').run(String(mp.id || ''), oid);
        var checkout = mp._links && mp._links.checkout && mp._links.checkout.href;
        if (!checkout) throw new Error('geen checkout-url');
        return sendJson(res, 200, { no: no, id: oid, eta: eta, total: total, checkoutUrl: checkout });
      } catch (e) {
        db.prepare('DELETE FROM orders WHERE id=?').run(oid); // niks half laten staan
        return sendJson(res, 502, { error: 'De betaling kon niet gestart worden. Probeer het straks opnieuw, of bel ons op 03 644 23 31 om te bestellen.' });
      }
    }

    // Enkel doorsturen wat ook echt getoond mag worden. Een webbestelling die
    // nog op de betaling wacht, verschijnt pas als Mollie bevestigt dat ze
    // betaald is (zie de webhook hieronder).
    if (!wantsOnline) broadcast('order', orderRow(oid)); // kassabon, of betaald aan de toog
    return sendJson(res, 200, { no: no, id: oid, eta: eta, subtotal: subtotal, discount: discount, delivery: delivery, total: total });
  }

  /* ---------- Mollie webhook: betaalstatus ophalen en de bestelling vrijgeven ---------- */
  if (seg[0] === 'mollie' && seg[1] === 'webhook' && method === 'POST') {
    if (!MOLLIE_API_KEY) return sendJson(res, 200, { ok: true });
    var raw = await readRaw(req);
    var mm = /(?:^|&)id=([^&]+)/.exec(raw || '');
    var pid = mm ? decodeURIComponent(mm[1]) : '';
    if (!pid) return sendJson(res, 200, { ok: true });
    try {
      var pm = await mollie('GET', '/payments/' + encodeURIComponent(pid));
      var moid = pm.metadata && pm.metadata.orderId;
      if (moid) {
        var row = db.prepare('SELECT * FROM orders WHERE id=? AND mollie_id=?').get(Number(moid), pid);
        if (row && row.pay_status !== 'paid') {
          if (pm.status === 'paid') {
            db.prepare("UPDATE orders SET pay_status='paid', pay=? WHERE id=?").run(JSON.stringify({ method: 'online', provider: 'mollie', id: pid }), Number(moid));
            broadcast('order', orderRow(Number(moid))); // nu pas zichtbaar in keuken/kassa
            meldBestelling(Number(moid));               // en als back-up naar mail + Telegram
          } else if (pm.status === 'expired' || pm.status === 'canceled' || pm.status === 'failed') {
            db.prepare('UPDATE orders SET pay_status=? WHERE id=?').run(pm.status, Number(moid));
          }
        }
      }
    } catch (e) {}
    return sendJson(res, 200, { ok: true }); // Mollie verwacht altijd 200
  }

  /* ---------- publiek: betaalstatus van een webbestelling (na terugkeer van Mollie) ---------- */
  if (seg[0] === 'order-status' && method === 'GET') {
    var qs = parseQuery(urlPath);
    var orow = db.prepare('SELECT no, pay_status, source FROM orders WHERE id=?').get(Number(qs.id));
    if (!orow || orow.source !== 'web') return sendJson(res, 404, { error: 'niet gevonden' });
    return sendJson(res, 200, { no: orow.no, pay_status: orow.pay_status || 'later' });
  }

  /* ---------- kassa-rol: heeft dit toestel al een geldige koppeling? ----------
     Zo kan de kassa stil opnieuw verbinden zonder telkens naar de PIN te vragen. */
  if (seg[0] === 'pos' && seg[1] === 'session' && method === 'GET') {
    return sendJson(res, 200, { pos: isPos(req) || isAuthed(req) });
  }

  /* ---------- kassa-rol activeren ----------
     Vroeger gaf deze route aan iedereen die erom vroeg een kassa-rol, zonder PIN.
     Daarmee kon elke bezoeker de klantgegevens van lopende bestellingen lezen
     (naam, telefoon, e-mail, adres) en zelf kassabonnen aanmaken die op het
     keukenscherm en in de omzet belandden. De rol zit nu achter de beheer-PIN
     (of POS_PIN als die is ingesteld). Het personeel geeft de PIN één keer per
     toestel in; de koppeling blijft daarna een jaar geldig. */
  if (seg[0] === 'pos' && seg[1] === 'hello' && method === 'POST') {
    // al gekoppeld (of ingelogd als beheer)? dan niets vragen
    if (isPos(req) || isAuthed(req)) return sendJson(res, 200, { ok: true, already: true });
    var lim = pinGuard(req);
    if (lim) return sendJson(res, 429, { error: lim });
    var phb = await readBody(req);
    var posWant = String(process.env.POS_PIN || '') || currentPin();
    if (!pinEquals(String(phb.pin || ''), posWant)) {
      pinFailed(req);
      return sendJson(res, 401, { error: 'Verkeerde PIN' });
    }
    pinOk(req);
    var ptok = sign(JSON.stringify({ role: 'pos', exp: Date.now() + 365 * 24 * 3600e3 }));
    var psec = (req.headers['x-forwarded-proto'] === 'https') ? '; Secure' : '';
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'lamia_pos=' + ptok + '; HttpOnly; SameSite=Lax; Path=/' + psec + '; Max-Age=' + (365 * 24 * 3600) });
  }

  /* ---------- live updates (keukenscherm) ---------- */
  if (seg[0] === 'events' && method === 'GET') {
    if (!isAuthed(req) && !isPos(req)) return sendJson(res, 401, { error: 'Niet ingelogd' });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 3000\n\n');
    sseClients.add(res);
    var ping = setInterval(function () { try { res.write(': ping\n\n'); } catch (e) {} }, 25000);
    req.on('close', function () { clearInterval(ping); sseClients.delete(res); });
    return; // verbinding blijft open
  }

  /* ---------- sessie ---------- */
  if (seg[0] === 'session' && method === 'GET') {
    return sendJson(res, 200, { authed: isAuthed(req) });
  }
  if (seg[0] === 'login' && method === 'POST') {
    var lgLim = pinGuard(req);
    if (lgLim) return sendJson(res, 429, { error: lgLim });
    var body = await readBody(req);
    if (!pinEquals(String(body.pin || ''), currentPin())) {
      pinFailed(req);
      return sendJson(res, 401, { error: 'Verkeerde PIN' });
    }
    pinOk(req);
    var token = sign(JSON.stringify({ exp: Date.now() + SESSION_HOURS * 3600e3 }));
    var secure = (req.headers['x-forwarded-proto'] === 'https') ? '; Secure' : '';
    var cookie = 'lamia_sess=' + token + '; HttpOnly; SameSite=Lax; Path=/' + secure + '; Max-Age=' + (SESSION_HOURS * 3600);
    return sendJson(res, 200, { authed: true }, { 'Set-Cookie': cookie });
  }
  if (seg[0] === 'logout' && method === 'POST') {
    return sendJson(res, 200, { authed: false }, { 'Set-Cookie': 'lamia_sess=; HttpOnly; Path=/; Max-Age=0' });
  }

  /* ---------- manager-sessie voor de rapporten (aparte PIN) ---------- */
  if (seg[0] === 'report-login' && method === 'POST') {
    var rpLim = pinGuard(req);
    if (rpLim) return sendJson(res, 429, { error: rpLim });
    var rlb = await readBody(req);
    var given = String(rlb.pin || '');
    var okPin = pinEquals(given, reportPin());
    var envPin = String(process.env.REPORT_PIN || ''); // hoofdsleutel via Railway (noodoplossing bij vergeten PIN)
    if (!okPin && envPin) okPin = pinEquals(given, envPin);
    if (!okPin) { pinFailed(req); return sendJson(res, 401, { error: 'Verkeerde PIN' }); }
    pinOk(req);
    var mtok = sign(JSON.stringify({ role: 'mgr', exp: Date.now() + SESSION_HOURS * 3600e3 }));
    var msec = (req.headers['x-forwarded-proto'] === 'https') ? '; Secure' : '';
    return sendJson(res, 200, { authed: true }, { 'Set-Cookie': 'lamia_mgr=' + mtok + '; HttpOnly; SameSite=Lax; Path=/' + msec + '; Max-Age=' + (SESSION_HOURS * 3600) });
  }
  if (seg[0] === 'report-session' && method === 'GET') {
    return sendJson(res, 200, { authed: isManager(req) });
  }
  if (seg[0] === 'report-logout' && method === 'POST') {
    return sendJson(res, 200, { authed: false }, { 'Set-Cookie': 'lamia_mgr=; HttpOnly; Path=/; Max-Age=0' });
  }
  if (seg[0] === 'report-pin' && method === 'POST') {
    if (!isManager(req)) return sendJson(res, 401, { error: 'Manager-PIN vereist' });
    var rpb = await readBody(req);
    var rnp = String(rpb.pin || '').trim();
    if (!/^[0-9]{4,8}$/.test(rnp)) return sendJson(res, 400, { error: 'PIN moet 4 tot 8 cijfers zijn' });
    db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('report_pin', rnp);
    return sendJson(res, 200, { ok: true });
  }

  /* ---------- beheer (auth vereist) ---------- */
  if (seg[0] === 'admin') {
    var kind = seg[1];        // 'products' | 'categories' | 'pin' | 'online-orders' | 'report' | 'export'
    var id = seg[2];
    // rapporten & export: aparte manager-PIN (los van de kassa-PIN);
    // de rest van het beheer blijft achter de gewone kassa-sessie.
    if (kind === 'report' || kind === 'export') {
      if (!isManager(req)) return sendJson(res, 401, { error: 'Manager-PIN vereist' });
    } else if (kind === 'orders' || kind === 'online-delivery' || kind === 'online-pickup') {
      // online bestellingen bekijken/afvinken en de leveren/afhalen-schakelaars:
      // ook vanaf de kassa (kassa-rol), niet enkel vanuit het beheer.
      if (!isAuthed(req) && !isPos(req) && !isManager(req)) return sendJson(res, 401, { error: 'Niet toegestaan' });
    } else if (!isAuthed(req)) {
      return sendJson(res, 401, { error: 'Niet ingelogd' });
    }

    if (kind === 'reviews') return reviewbot.handle(req, res, seg, { sendJson: sendJson, readBody: readBody });

    if (kind === 'products') {
      if (method === 'GET') return sendJson(res, 200, { products: allProducts() });
      if (method === 'POST') {
        var nb = await readBody(req);
        var err = validProduct(nb);
        if (err) return sendJson(res, 400, { error: err });
        var nid = (nb.id && !db.prepare('SELECT 1 FROM products WHERE id=?').get(nb.id)) ? nb.id : genId(nb.cat);
        var maxSort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 AS s FROM products').get().s;
        db.prepare('INSERT INTO products (id,cat,type,name,descr,price,sizes,tag,available,sort,img,color) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(nid, nb.cat, nb.type || 'simple', nb.name.trim(), nb.descr || '', parseFloat(nb.price),
               (nb.sizes && nb.sizes.length) ? JSON.stringify(nb.sizes) : null, nb.tag || '',
               nb.available === false ? 0 : 1, maxSort, nb.img || imgForCat(nb.cat), optColor(nb.color));
        return sendJson(res, 200, { product: rowToProduct(db.prepare('SELECT * FROM products WHERE id=?').get(nid)) });
      }
      if (method === 'PUT' && id) {
        var ub = await readBody(req);
        if (!db.prepare('SELECT 1 FROM products WHERE id=?').get(id)) return sendJson(res, 404, { error: 'Niet gevonden' });
        var e2 = validProduct(ub);
        if (e2) return sendJson(res, 400, { error: e2 });
        db.prepare('UPDATE products SET cat=?,type=?,name=?,descr=?,price=?,sizes=?,tag=?,available=?,img=?,color=? WHERE id=?')
          .run(ub.cat, ub.type || 'simple', ub.name.trim(), ub.descr || '', parseFloat(ub.price),
               (ub.sizes && ub.sizes.length) ? JSON.stringify(ub.sizes) : null, ub.tag || '',
               ub.available === false ? 0 : 1, ub.img || imgForCat(ub.cat), optColor(ub.color), id);
        return sendJson(res, 200, { product: rowToProduct(db.prepare('SELECT * FROM products WHERE id=?').get(id)) });
      }
      if (method === 'DELETE' && id) {
        db.prepare('DELETE FROM products WHERE id=?').run(id);
        return sendJson(res, 200, { ok: true });
      }
    }

    if (kind === 'categories') {
      if (method === 'GET') return sendJson(res, 200, { categories: allCategories() });
      if (method === 'POST') {
        var cb = await readBody(req);
        if (!cb.id || !/^[a-z0-9_-]+$/.test(cb.id)) return sendJson(res, 400, { error: 'Ongeldige id (a-z, 0-9)' });
        if (!cb.label) return sendJson(res, 400, { error: 'Label verplicht' });
        if (db.prepare('SELECT 1 FROM categories WHERE id=?').get(cb.id)) return sendJson(res, 400, { error: 'Bestaat al' });
        var ms = db.prepare('SELECT COALESCE(MAX(sort),0)+1 AS s FROM categories').get().s;
        db.prepare('INSERT INTO categories (id,label,color,kind,sort) VALUES (?,?,?,?,?)')
          .run(cb.id, String(cb.label).slice(0, 40), hexColor(cb.color), cb.kind === 'drink' ? 'drink' : 'food', ms);
        return sendJson(res, 200, { category: db.prepare('SELECT * FROM categories WHERE id=?').get(cb.id) });
      }
      if (method === 'PUT' && id) {
        var cu = await readBody(req);
        if (!db.prepare('SELECT 1 FROM categories WHERE id=?').get(id)) return sendJson(res, 404, { error: 'Niet gevonden' });
        db.prepare('UPDATE categories SET label=?,color=?,kind=? WHERE id=?')
          .run(String(cu.label || '').slice(0, 40), hexColor(cu.color), cu.kind === 'drink' ? 'drink' : 'food', id);
        return sendJson(res, 200, { category: db.prepare('SELECT * FROM categories WHERE id=?').get(id) });
      }
      if (method === 'DELETE' && id) {
        var used = db.prepare('SELECT COUNT(*) AS n FROM products WHERE cat=?').get(id).n;
        if (used > 0) return sendJson(res, 400, { error: 'Categorie bevat nog ' + used + ' product(en)' });
        db.prepare('DELETE FROM categories WHERE id=?').run(id);
        return sendJson(res, 200, { ok: true });
      }
    }

    if (kind === 'orders') {
      if (method === 'GET') {
        var activeOnly = urlPath.indexOf('active=1') >= 0;
        var sql = activeOnly
          // Een webbestelling verschijnt enkel als ze betaald is. Kassabonnen
          // (source 'pos') zijn aan de toog betaald en komen altijd door.
          // Een geannuleerde bon hoort niet meer op het keukenbord: ze wordt niet
          // gemaakt en telt niet mee in de omzet.
          ? "SELECT * FROM orders WHERE status NOT IN ('afgehaald','geannuleerd') AND voided_at IS NULL AND (source != 'web' OR pay_status = 'paid') ORDER BY id ASC LIMIT 200"
          : "SELECT * FROM orders WHERE (source != 'web' OR pay_status = 'paid') ORDER BY id DESC LIMIT 200";
        var rows = db.prepare(sql).all().map(function (o) {
          o.items = o.items ? JSON.parse(o.items) : [];
          o.pay = o.pay ? JSON.parse(o.pay) : null;
          return o;
        });
        return sendJson(res, 200, { orders: rows });
      }
      if (method === 'PATCH' && id) {
        var stb = await readBody(req);
        var st = ['nieuw', 'bereiden', 'klaar', 'afgehaald'].indexOf(stb.status) >= 0 ? stb.status : 'nieuw';
        db.prepare('UPDATE orders SET status=? WHERE id=?').run(st, id);
        broadcast('status', { id: Number(id), status: st }); // live naar het keukenscherm
        return sendJson(res, 200, { ok: true });
      }
      /* Een afgerekende bon annuleren.

         Sloeg iemand een bon verkeerd aan, dan stond die fout tot nu toe voorgoed
         in de omzet en de BTW-aangifte. De bon wordt niet verwijderd — ze blijft
         staan met het tijdstip en de reden — maar telt niet meer mee. Dat hoort
         zo: een kassaverkoop laten verdwijnen is geen boekhouding.

         Annuleren vraagt de manager-PIN; het is geen handeling voor aan de toog. */
      if (method === 'POST' && id === 'annuleer') {
        if (!isManager(req)) return sendJson(res, 401, { error: 'Manager-PIN vereist' });
        var vb = await readBody(req);
        var bonNo = String(vb.no || '').slice(0, 20);
        if (!bonNo) return sendJson(res, 400, { error: 'Geen bonnummer' });
        var ord = db.prepare('SELECT id,no,total,status,voided_at FROM orders WHERE no=?').get(bonNo);
        if (!ord) return sendJson(res, 404, { error: 'Bon niet gevonden' });
        if (ord.voided_at) return sendJson(res, 200, { ok: true, no: ord.no, al: true });
        db.prepare("UPDATE orders SET status='geannuleerd', voided_at=?, void_reason=? WHERE id=?")
          .run(new Date().toISOString(), String(vb.reason || '').slice(0, 200), ord.id);
        broadcast('status', { id: ord.id, status: 'geannuleerd' });   // van het keukenscherm halen
        return sendJson(res, 200, { ok: true, no: ord.no, total: ord.total });
      }
    }

    if (kind === 'report' && method === 'GET') {
      var q = parseQuery(urlPath);
      var from = q.from || '0000', to = q.to || '9999';
      var rows = db.prepare('SELECT * FROM orders WHERE created_at >= ? AND created_at < ? ORDER BY id').all(from, to);
      var rep = {
        count: 0, revenue: 0, discount: 0, delivery: 0,
        byPay: { cash: 0, card: 0, online: 0, onbetaald: 0 },
        byPayCount: { cash: 0, card: 0, online: 0, onbetaald: 0 },
        bySource: { web: 0, pos: 0 },
        byType: { afhalen: 0, leveren: 0, terplaatse: 0 },
        byTypeCount: { afhalen: 0, leveren: 0, terplaatse: 0 },
        byCat: {}, vat: {}, vatGross: {}, byDay: {}, byWeek: {},
        // per artikel: hoeveel stuks en hoeveel omzet over de hele periode,
        // plus per dag het aantal stuks — zodat de zaakvoerder van op afstand
        // kan volgen wat er verkoopt en hoe dat van dag tot dag beweegt.
        byItem: {}, byItemDay: {},
        geannuleerd: { count: 0, amount: 0 }
      };
      var kindCache = {};
      function kindFor(cat) { if (!(cat in kindCache)) kindCache[cat] = catKind(cat); return kindCache[cat]; }
      rows.forEach(function (o) {
        if (o.pay_status === 'open' || o.pay_status === 'expired' || o.pay_status === 'canceled' || o.pay_status === 'failed') return; // niet-betaalde online bestellingen tellen niet mee
        // geannuleerde bonnen tellen niet mee in de omzet, maar blijven wel zichtbaar
        if (o.voided_at) { rep.geannuleerd.count++; rep.geannuleerd.amount += o.total || 0; return; }
        rep.count++; rep.revenue += o.total || 0; rep.discount += o.discount || 0; rep.delivery += o.delivery || 0;
        rep.bySource[o.source] = (rep.bySource[o.source] || 0) + (o.total || 0);
        rep.byType[o.type] = (rep.byType[o.type] || 0) + (o.total || 0);
        rep.byTypeCount[o.type] = (rep.byTypeCount[o.type] || 0) + 1;
        // betaalwijze uitsplitsen (één keer berekenen, toepassen op totaal én per dag)
        var pay = o.pay ? JSON.parse(o.pay) : null;
        var cAmt = 0, kAmt = 0, oAmt = 0, uAmt = 0;
        if (!pay) uAmt = o.total || 0;
        else if (pay.method === 'split') { cAmt = pay.cash || 0; kAmt = pay.card || 0; }
        else if (pay.method === 'card') kAmt = o.total || 0;
        else if (pay.method === 'online') oAmt = o.total || 0; // online via de website (Mollie)
        else cAmt = o.total || 0;
        rep.byPay.cash += cAmt; rep.byPay.card += kAmt; rep.byPay.online += oAmt; rep.byPay.onbetaald += uAmt;
        // aantal bons per betaalwijze (één bon telt onder zijn hoofdmethode)
        var pm = (!pay) ? 'onbetaald' : (pay.method === 'card' || pay.method === 'split') ? 'card' : (pay.method === 'online') ? 'online' : 'cash';
        rep.byPayCount[pm] = (rep.byPayCount[pm] || 0) + 1;
        // per dag (zakendag: sluit om 03:00)
        var day = belgiumBizDate(o.created_at);
        var bd = rep.byDay[day] || (rep.byDay[day] = { revenue: 0, count: 0, cash: 0, card: 0, online: 0, onbetaald: 0 });
        bd.revenue += o.total || 0; bd.count++; bd.cash += cAmt; bd.card += kAmt; bd.online += oAmt; bd.onbetaald += uAmt;
        // per week (op de maandag van die week)
        var wk = weekMonday(day);
        var bw = rep.byWeek[wk] || (rep.byWeek[wk] = { revenue: 0, count: 0, cash: 0, card: 0, online: 0, onbetaald: 0 });
        bw.revenue += o.total || 0; bw.count++; bw.cash += cAmt; bw.card += kAmt; bw.online += oAmt; bw.onbetaald += uAmt;
        var vat = o.vat ? JSON.parse(o.vat) : {};
        Object.keys(vat).forEach(function (r) { rep.vat[r] = (rep.vat[r] || 0) + vat[r]; });
        // bruto-omzet per BTW-tarief (incl. BTW), zelfde verdeling als bij het plaatsen → telt exact op tot de omzet
        var f2 = (o.subtotal > 0) ? ((o.subtotal - (o.discount || 0)) / o.subtotal) : 0;
        (o.items ? JSON.parse(o.items) : []).forEach(function (it) {
          var c = it.cat || 'onbekend'; rep.byCat[c] = (rep.byCat[c] || 0) + (it.unit * it.qty);
          // per artikel optellen; de naam is wat er op de bon stond
          var naam = String(it.name || 'onbekend');
          var qty = Number(it.qty) || 0, bedrag = (Number(it.unit) || 0) * qty;
          var bi = rep.byItem[naam] || (rep.byItem[naam] = { qty: 0, revenue: 0, cat: c });
          bi.qty += qty; bi.revenue += bedrag;
          var bid = rep.byItemDay[naam] || (rep.byItemDay[naam] = {});
          bid[day] = (bid[day] || 0) + qty;
          // een afhaal-/leverbon met 21% BTW is van vóór de correctie: oude regel gebruiken
          var oudeRegel = o.type !== 'terplaatse' && Object.prototype.hasOwnProperty.call(vat, '21');
          var gk = String(Math.round(vatRateFor(kindFor(c), o.type, oudeRegel) * 100));
          rep.vatGross[gk] = (rep.vatGross[gk] || 0) + bedrag * f2;
        });
        if ((o.delivery || 0) > 0) rep.vatGross['6'] = (rep.vatGross['6'] || 0) + o.delivery; // levering = eten 6%
      });
      function r2(x) { return Math.round(x * 100) / 100; }
      rep.revenue = r2(rep.revenue); rep.discount = r2(rep.discount); rep.delivery = r2(rep.delivery);
      ['byPay', 'bySource', 'byType', 'byCat', 'vat', 'vatGross'].forEach(function (g) {
        Object.keys(rep[g]).forEach(function (k) { rep[g][k] = r2(rep[g][k]); });
      });
      Object.keys(rep.byDay).forEach(function (day) {
        Object.keys(rep.byDay[day]).forEach(function (k) { if (k !== 'count') rep.byDay[day][k] = r2(rep.byDay[day][k]); });
      });
      Object.keys(rep.byWeek).forEach(function (wk) {
        Object.keys(rep.byWeek[wk]).forEach(function (k) { if (k !== 'count') rep.byWeek[wk][k] = r2(rep.byWeek[wk][k]); });
      });
      Object.keys(rep.byItem).forEach(function (naam) { rep.byItem[naam].revenue = r2(rep.byItem[naam].revenue); });
      rep.geannuleerd.amount = r2(rep.geannuleerd.amount);
      // labels voor categorieën
      var catLabels = {};
      allCategories().forEach(function (c) { catLabels[c.id] = c.label; });
      return sendJson(res, 200, { report: rep, from: from, to: to, catLabels: catLabels });
    }

    if (kind === 'export' && method === 'GET') {
      var eq = parseQuery(urlPath);
      var erows = db.prepare('SELECT * FROM orders WHERE created_at >= ? AND created_at < ? ORDER BY id').all(eq.from || '0000', eq.to || '9999');
      var out = ['nummer;datum;bron;type;tafel;klant;subtotaal;korting;levering;totaal;btw6;btw12;btw21;betaalwijze'];
      erows.forEach(function (o) {
        if (o.pay_status === 'open' || o.pay_status === 'expired' || o.pay_status === 'canceled' || o.pay_status === 'failed') return; // niet-betaalde online bestellingen niet exporteren
        if (o.voided_at) return;   // geannuleerde bonnen horen niet in de boekhoudexport
        var v = o.vat ? JSON.parse(o.vat) : {}, pay = o.pay ? JSON.parse(o.pay) : null;
        out.push([o.no, o.created_at, o.source, o.type, o.tbl || '', o.cust_name || '',
          o.subtotal || 0, o.discount || 0, o.delivery || 0, o.total || 0,
          v['6'] || 0, v['12'] || 0, v['21'] || 0, pay ? pay.method : 'onbetaald'].map(csvCell).join(';'));
      });
      var csv = '﻿' + out.join('\r\n');
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="lamia-rapport.csv"', 'Cache-Control': 'no-store' });
      return res.end(csv);
    }

    // schakelaar 'online bestellen' (webshop) aan/uit
    if (kind === 'online-orders') {
      if (method === 'POST') {
        var oo = await readBody(req);
        db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('online_orders', oo.on === false ? 'uit' : 'aan');
      }
      return sendJson(res, 200, { on: onlineOrdersOn() });
    }
    // schakelaar 'online leveren' aan/uit
    if (kind === 'online-delivery') {
      if (method === 'POST') {
        var od = await readBody(req);
        db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('online_delivery', od.on === false ? 'uit' : 'aan');
        // leveren aanzetten (bv. vanuit de kassa) zet ook de hoofdschakelaar 'online bestellen' aan
        if (od.on !== false) db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('online_orders', 'aan');
      }
      return sendJson(res, 200, { on: deliveryOn() });
    }
    // schakelaar 'online afhalen' aan/uit
    if (kind === 'online-pickup') {
      if (method === 'POST') {
        var op = await readBody(req);
        db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('online_pickup', op.on === false ? 'uit' : 'aan');
        // afhalen aanzetten (bv. vanuit de kassa) zet ook de hoofdschakelaar 'online bestellen' aan
        if (op.on !== false) db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('online_orders', 'aan');
      }
      return sendJson(res, 200, { on: pickupOn() });
    }

    if (kind === 'pin' && method === 'POST') {
      var pb = await readBody(req);
      var np = String(pb.pin || '');
      if (!/^\d{4,8}$/.test(np)) return sendJson(res, 400, { error: 'PIN moet 4–8 cijfers zijn' });
      db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('admin_pin', np);
      return sendJson(res, 200, { ok: true });
    }
  }

  sendJson(res, 404, { error: 'Onbekende route' });
}

/* ============================================================================
   SERVER
   ========================================================================== */
var server = http.createServer(function (req, res) {
  var urlPath = req.url || '/';
  // standaard-beveiligingsheaders op elk antwoord (verandert niets aan het uitzicht)
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (process.env.RAILWAY_ENVIRONMENT || process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
  if (urlPath.indexOf('/api/') === 0 || urlPath === '/api') {
    handleApi(req, res, urlPath).catch(function (e) {
      console.error(e);
      sendJson(res, 500, { error: 'Serverfout' });
    });
    return;
  }
  var plain = urlPath.split('?')[0];
  if (plain === '/robots.txt') return sendCompressed(req, res, 200, Buffer.from(robotsTxt(), 'utf8'), { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  if (plain === '/llms.txt') return sendCompressed(req, res, 200, Buffer.from(llmsTxt(), 'utf8'), { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  if (plain === '/sitemap.xml') return sendCompressed(req, res, 200, Buffer.from(sitemapXml(), 'utf8'), { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  serveStatic(req, res, urlPath);
});

/* ---------- vangnet: gemiste Mollie-webhooks inhalen ----------
   Een online bestelling blijft op pay_status='open' staan tot de Mollie-webhook
   'betaald' meldt. Komt die webhook niet aan (server net aan het herstarten,
   netwerkhapering bij Mollie, ...), dan zou een BETAALDE bestelling nooit op de
   kassa/keuken verschijnen. Daarom vragen we periodiek zelf bij Mollie de status
   op van recente 'open' bestellingen en geven ze alsnog vrij — net als de webhook. */
var reconciling = false;
async function reconcileMollie() {
  if (!MOLLIE_API_KEY || reconciling) return;
  reconciling = true;
  try {
    // enkel recente openstaande webbestellingen met een Mollie-id (oudere zijn verlaten)
    var since = new Date(Date.now() - 6 * 3600e3).toISOString(); // laatste 6 uur (created_at is ISO-tekst)
    var rows = db.prepare(
      "SELECT id, mollie_id FROM orders WHERE source='web' AND pay_status='open' AND mollie_id IS NOT NULL AND mollie_id != '' AND created_at >= ? ORDER BY id ASC LIMIT 50"
    ).all(since);
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      try {
        var pm = await mollie('GET', '/payments/' + encodeURIComponent(r.mollie_id));
        // enkel bijwerken als de bestelling intussen niet al betaald is
        var cur = db.prepare('SELECT pay_status FROM orders WHERE id=?').get(r.id);
        if (!cur || cur.pay_status === 'paid') continue;
        if (pm.status === 'paid') {
          db.prepare("UPDATE orders SET pay_status='paid', pay=? WHERE id=?").run(JSON.stringify({ method: 'online', provider: 'mollie', id: r.mollie_id }), r.id);
          broadcast('order', orderRow(r.id)); // nu alsnog zichtbaar in keuken/kassa
          meldBestelling(r.id);
          console.log('Mollie-vangnet: bestelling ' + r.id + ' alsnog vrijgegeven (betaald)');
        } else if (pm.status === 'expired' || pm.status === 'canceled' || pm.status === 'failed') {
          db.prepare('UPDATE orders SET pay_status=? WHERE id=?').run(pm.status, r.id);
        }
      } catch (e) { /* 1 betaling faalt: door naar de volgende */ }
    }
  } catch (e) { /* db/Mollie even niet beschikbaar: volgende ronde opnieuw */ }
  finally { reconciling = false; }
}
if (MOLLIE_API_KEY) {
  setInterval(function () { reconcileMollie(); }, 90000); // elke 90s
  setTimeout(function () { reconcileMollie(); }, 15000);  // en kort na het opstarten
}

if (backupAan()) {
  setInterval(backupOpnieuw, 120000); // mislukte back-ups (mail/Telegram) elke 2 min opnieuw
  setTimeout(backupOpnieuw, 20000);
}

server.listen(PORT, function () {
  console.log('La Mia Pizzeria — systeem draait');
  // De beheer-PIN stond hier vroeger voluit in. Op Railway staan die logs in het
  // dashboard, dus die PIN wordt enkel nog getoond wanneer je lokaal draait.
  var lokaal = !process.env.RAILWAY_ENVIRONMENT && process.env.NODE_ENV !== 'production';
  console.log('  ↳ open http://localhost:' + PORT + '/beheer.html   (beheer' + (lokaal ? ', PIN ' + currentPin() : '') + ')');
  console.log('  ↳ site   http://localhost:' + PORT + '/');
  reviewbot.start(db);
});

module.exports = server;
