'use strict';
/* ============================================================================
   REVIEWBOT — beantwoordt Google-reviews van La Mia Pizzeria

   Werking (elke REVIEW_POLL_MINUTES, standaard 60):
     1. haalt de nieuwste reviews op via de Google Business Profile API;
     2. laat Claude voor elke onbeantwoorde review een Nederlands antwoord
        schrijven (een "concept");
     3. staat "automatisch plaatsen" aan en heeft de review minstens
        REVIEW_AUTO_MIN_STARS sterren (standaard 4), dan wordt het antwoord
        meteen op Google gezet. Lagere scores blijven als concept staan tot
        iemand ze in reviews.html nakijkt en plaatst.

   Geen externe libraries: Google en Claude worden aangeroepen met de
   ingebouwde fetch van Node (net als de rest van het systeem: geen npm install).

   Omgevingsvariabelen (zie REVIEWS.md):
     GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN
     GBP_ACCOUNT_ID, GBP_LOCATION_ID        (enkel de cijfers)
     ANTHROPIC_API_KEY
     REVIEW_MODEL            standaard claude-opus-5-5
     REVIEW_POLL_MINUTES     standaard 60
     REVIEW_AUTO_MIN_STARS   standaard 4
     REVIEW_MAX_DRAFTS       max. nieuwe concepten per ronde, standaard 15
   ========================================================================== */

var STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

var cfg = {
  clientId: String(process.env.GOOGLE_CLIENT_ID || '').trim(),
  clientSecret: String(process.env.GOOGLE_CLIENT_SECRET || '').trim(),
  refreshToken: String(process.env.GOOGLE_REFRESH_TOKEN || '').trim(),
  accountId: String(process.env.GBP_ACCOUNT_ID || '').replace(/^accounts\//, '').trim(),
  locationId: String(process.env.GBP_LOCATION_ID || '').replace(/^.*locations\//, '').trim(),
  anthropicKey: String(process.env.ANTHROPIC_API_KEY || '').trim(),
  model: String(process.env.REVIEW_MODEL || 'claude-opus-5-5').trim(),
  pollMinutes: Math.max(10, parseInt(process.env.REVIEW_POLL_MINUTES || '60', 10) || 60),
  autoMinStars: Math.min(5, Math.max(1, parseInt(process.env.REVIEW_AUTO_MIN_STARS || '4', 10) || 4)),
  maxDrafts: Math.max(1, parseInt(process.env.REVIEW_MAX_DRAFTS || '15', 10) || 15)
};

var db = null;
var state = { lastRun: null, lastError: null, running: false };

function googleReady() { return !!(cfg.clientId && cfg.clientSecret && cfg.refreshToken && cfg.accountId && cfg.locationId); }
function claudeReady() { return !!cfg.anthropicKey; }

function setting(key, def) {
  var r = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return r ? String(r.value) : def;
}
function setSetting(key, val) { db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run(key, String(val)); }
// Automatisch plaatsen staat standaard UIT: eerst een tijdje de concepten nakijken.
function autoOn() { return setting('review_auto', 'uit') === 'aan'; }

/* ---------------------------------------------------------------- Google */
var token = { value: '', exp: 0 };
async function googleToken() {
  if (token.value && token.exp > Date.now() + 60e3) return token.value;
  var r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId, client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken, grant_type: 'refresh_token'
    }).toString()
  });
  var j = await r.json().catch(function () { return {}; });
  if (!r.ok || !j.access_token) throw new Error('Google-login mislukt (' + r.status + '): ' + (j.error_description || j.error || 'onbekend'));
  token = { value: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return token.value;
}
async function google(method, url, body) {
  var t = await googleToken();
  var r = await fetch(url, {
    method: method,
    headers: Object.assign({ Authorization: 'Bearer ' + t }, body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  var s = await r.text();
  var j = {}; try { j = s ? JSON.parse(s) : {}; } catch (e) {}
  if (!r.ok) throw new Error('Google ' + r.status + ': ' + ((j.error && j.error.message) || s).toString().slice(0, 300));
  return j;
}
function reviewsBase() {
  return 'https://mybusiness.googleapis.com/v4/accounts/' + cfg.accountId + '/locations/' + cfg.locationId + '/reviews';
}
async function fetchReviews() {
  // nieuwste eerst; 50 per pagina, max. 2 pagina's per ronde is ruim voor een zaak
  var out = [], pageToken = '';
  for (var i = 0; i < 2; i++) {
    var j = await google('GET', reviewsBase() + '?pageSize=50&orderBy=updateTime%20desc' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
    out = out.concat(j.reviews || []);
    if (!j.nextPageToken) break;
    pageToken = j.nextPageToken;
  }
  return out;
}
async function postReply(reviewId, text) {
  return google('PUT', reviewsBase() + '/' + encodeURIComponent(reviewId) + '/reply', { comment: text });
}

/* ---------------------------------------------------------------- Claude */
var SYSTEM = [
  'Je schrijft namens La Mia Pizzeria antwoorden op Google-reviews.',
  'Over de zaak: pizzeria in de Abdijstraat in Antwerpen (Kiel). Pizza, pasta, afhalen en levering in Antwerpen en omgeving, ook halal. Telefoon: 03 644 23 31. Website: www.lamiapizzeria.be.',
  '',
  'Regels voor het antwoord:',
  '- Schrijf altijd in het Nederlands, ook als de review in een andere taal is.',
  '- Warm, persoonlijk en natuurlijk, zoals de eigenaar van een buurtzaak praat. Geen marketingtaal, geen hashtags, geen emoji\'s.',
  '- Spreek de reviewer aan met de voornaam als die er is.',
  '- Ga concreet in op wat de reviewer schrijft (een gerecht, de bezorger, de snelheid…). Varieer: begin niet elk antwoord met "Bedankt voor je review".',
  '- Review zonder tekst: één of twee korte zinnen dank.',
  '- Positief: 2–4 zinnen. Negatief of gemengd: oprecht excuses voor wat misliep, niet in discussie gaan, niets ontkennen, en vraag om ons te bellen op 03 644 23 31 zodat we het kunnen rechtzetten.',
  '- Verzin niets: geen feiten, namen, gerechten of acties die niet in de review staan. Beloof geen kortingen, terugbetalingen of gratis producten.',
  '- Noem geen persoonsgegevens van klanten of personeel.',
  '- Onderteken met: Team La Mia Pizzeria',
  '- Geef enkel de tekst van het antwoord terug, zonder aanhalingstekens of uitleg.'
].join('\n');

async function draftReply(rv) {
  var userText = 'Sterren: ' + rv.stars + ' van 5\n' +
    'Naam reviewer: ' + (rv.author || 'onbekend') + '\n' +
    'Review:\n' + (rv.comment ? rv.comment : '(geen tekst, enkel sterren)');
  var r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': cfg.anthropicKey,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: 4000,
      output_config: { effort: 'low' },
      fallbacks: 'default',   // weigert het model, dan neemt een ander model het over
      system: SYSTEM,
      messages: [{ role: 'user', content: userText }]
    })
  });
  var j = await r.json().catch(function () { return {}; });
  if (!r.ok) throw new Error('Claude ' + r.status + ': ' + ((j.error && j.error.message) || 'onbekende fout'));
  if (j.stop_reason === 'refusal') throw new Error('Claude wilde op deze review niet antwoorden; schrijf zelf een antwoord.');
  var text = (j.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('').trim();
  if (!text) throw new Error('Claude gaf een leeg antwoord terug');
  return text.replace(/^["“]|["”]$/g, '').slice(0, 4000);
}

/* ---------------------------------------------------------------- opslag */
function initDb(database) {
  db = database;
  db.exec(
    'CREATE TABLE IF NOT EXISTS reviews (' +
    '  review_id TEXT PRIMARY KEY,' +
    '  author TEXT, stars INTEGER, comment TEXT,' +
    '  created_at TEXT, updated_at TEXT,' +
    '  google_reply TEXT,' +                    // antwoord zoals het op Google staat
    '  draft TEXT,' +                           // concept van Claude (of aangepast)
    "  status TEXT NOT NULL DEFAULT 'nieuw'," + // nieuw | concept | geplaatst | beantwoord | overgeslagen | fout
    '  error TEXT,' +
    '  auto INTEGER DEFAULT 0,' +               // 1 = automatisch geplaatst
    '  replied_at TEXT' +
    ');'
  );
}

function upsert(g) {
  var id = g.reviewId || String(g.name || '').split('/').pop();
  if (!id) return;
  var reply = g.reviewReply && g.reviewReply.comment ? String(g.reviewReply.comment) : null;
  var row = db.prepare('SELECT status FROM reviews WHERE review_id=?').get(id);
  var stars = STARS[g.starRating] || 0;
  var author = g.reviewer && !g.reviewer.isAnonymous ? String(g.reviewer.displayName || '') : '';
  var comment = String(g.comment || '').replace(/\(Translated by Google\)[\s\S]*$/, '').replace(/\(Original\)\s*/, '').trim();
  if (!row) {
    db.prepare('INSERT INTO reviews (review_id,author,stars,comment,created_at,updated_at,google_reply,status) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, author, stars, comment, g.createTime || null, g.updateTime || null, reply, reply ? 'beantwoord' : 'nieuw');
    return;
  }
  // bestaande review: tekst kan gewijzigd zijn; is er intussen (ook manueel) geantwoord, dan is hij af
  var st = row.status;
  if (reply && (st === 'nieuw' || st === 'concept' || st === 'fout')) st = 'beantwoord';
  if (!reply && (st === 'beantwoord' || st === 'geplaatst')) st = 'nieuw'; // antwoord op Google verwijderd
  db.prepare('UPDATE reviews SET author=?,stars=?,comment=?,updated_at=?,google_reply=?,status=? WHERE review_id=?')
    .run(author, stars, comment, g.updateTime || null, reply, st, id);
}

/* ---------------------------------------------------------------- één ronde */
async function runOnce() {
  if (state.running) return { busy: true };
  if (!googleReady()) throw new Error('Google is nog niet gekoppeld (zie REVIEWS.md).');
  state.running = true;
  var made = 0, posted = 0;
  try {
    (await fetchReviews()).forEach(upsert);
    // concepten maken voor nieuwe reviews (nieuwste eerst, met een bovengrens per ronde)
    if (claudeReady()) {
      var todo = db.prepare("SELECT * FROM reviews WHERE status IN ('nieuw','fout') AND (draft IS NULL OR draft='') ORDER BY created_at DESC LIMIT ?").all(cfg.maxDrafts);
      for (var i = 0; i < todo.length; i++) {
        try {
          var d = await draftReply(todo[i]);
          db.prepare("UPDATE reviews SET draft=?, status='concept', error=NULL WHERE review_id=?").run(d, todo[i].review_id);
          made++;
        } catch (e) {
          db.prepare("UPDATE reviews SET status='fout', error=? WHERE review_id=?").run(String(e.message).slice(0, 500), todo[i].review_id);
        }
      }
    }
    // automatisch plaatsen: enkel goede scores, enkel reviews van na het aanzetten
    if (autoOn()) {
      var since = setting('review_auto_since', '');
      var ok = db.prepare("SELECT * FROM reviews WHERE status='concept' AND stars>=? AND created_at>=?").all(cfg.autoMinStars, since);
      for (var k = 0; k < ok.length; k++) {
        try { await publish(ok[k].review_id, ok[k].draft, true); posted++; }
        catch (e) { db.prepare("UPDATE reviews SET status='fout', error=? WHERE review_id=?").run(String(e.message).slice(0, 500), ok[k].review_id); }
      }
    }
    state.lastError = null;
    return { drafts: made, posted: posted };
  } catch (e) {
    state.lastError = String(e.message || e);
    throw e;
  } finally {
    state.running = false;
    state.lastRun = new Date().toISOString();
  }
}

async function publish(id, text, isAuto) {
  text = String(text || '').trim();
  if (!text) throw new Error('Leeg antwoord');
  if (text.length > 4000) throw new Error('Antwoord is te lang (max. 4000 tekens)');
  await postReply(id, text);
  db.prepare("UPDATE reviews SET draft=?, google_reply=?, status='geplaatst', error=NULL, auto=?, replied_at=? WHERE review_id=?")
    .run(text, text, isAuto ? 1 : 0, new Date().toISOString(), id);
}

/* ---------------------------------------------------------------- API voor reviews.html
   Alle routes zitten achter de beheer-login (server.js controleert dat).
     GET  /api/admin/reviews                 lijst + status
     POST /api/admin/reviews/sync            nu ophalen
     POST /api/admin/reviews/auto            {on:true|false}
     POST /api/admin/reviews/:id/publish     {text}
     POST /api/admin/reviews/:id/draft       nieuw concept laten schrijven
     POST /api/admin/reviews/:id/skip        niet beantwoorden
   -------------------------------------------------------------------------- */
async function handle(req, res, seg, h) {
  var method = req.method, id = seg[2], action = seg[3];
  if (!id && method === 'GET') {
    var rows = db.prepare("SELECT * FROM reviews ORDER BY CASE status WHEN 'concept' THEN 0 WHEN 'fout' THEN 1 WHEN 'nieuw' THEN 2 ELSE 3 END, created_at DESC LIMIT 200").all();
    return h.sendJson(res, 200, {
      reviews: rows,
      status: {
        google: googleReady(), claude: claudeReady(), auto: autoOn(), autoMinStars: cfg.autoMinStars,
        model: cfg.model, pollMinutes: cfg.pollMinutes,
        lastRun: state.lastRun, lastError: state.lastError, running: state.running
      }
    });
  }
  if (id === 'sync' && method === 'POST') {
    try { return h.sendJson(res, 200, Object.assign({ ok: true }, await runOnce())); }
    catch (e) { return h.sendJson(res, 502, { error: String(e.message || e) }); }
  }
  if (id === 'auto' && method === 'POST') {
    var b = await h.readBody(req);
    var on = b.on === true;
    if (on && !autoOn()) setSetting('review_auto_since', new Date().toISOString());
    setSetting('review_auto', on ? 'aan' : 'uit');
    return h.sendJson(res, 200, { auto: autoOn() });
  }
  var row = id && db.prepare('SELECT * FROM reviews WHERE review_id=?').get(id);
  if (!row) return h.sendJson(res, 404, { error: 'Review niet gevonden' });
  if (action === 'publish' && method === 'POST') {
    var pb = await h.readBody(req);
    try { await publish(id, pb.text != null ? pb.text : row.draft, false); }
    catch (e) { return h.sendJson(res, 502, { error: String(e.message || e) }); }
    return h.sendJson(res, 200, { ok: true });
  }
  if (action === 'draft' && method === 'POST') {
    if (!claudeReady()) return h.sendJson(res, 400, { error: 'ANTHROPIC_API_KEY ontbreekt' });
    try {
      var d = await draftReply(row);
      db.prepare("UPDATE reviews SET draft=?, status=CASE WHEN status IN ('geplaatst','beantwoord') THEN status ELSE 'concept' END, error=NULL WHERE review_id=?").run(d, id);
      return h.sendJson(res, 200, { draft: d });
    } catch (e) { return h.sendJson(res, 502, { error: String(e.message || e) }); }
  }
  if (action === 'skip' && method === 'POST') {
    db.prepare("UPDATE reviews SET status='overgeslagen' WHERE review_id=?").run(id);
    return h.sendJson(res, 200, { ok: true });
  }
  return h.sendJson(res, 404, { error: 'Onbekende route' });
}

/* ---------------------------------------------------------------- start */
function start(database) {
  initDb(database);
  if (!googleReady()) {
    console.log('  ↳ reviewbot: uit (Google nog niet gekoppeld, zie REVIEWS.md)');
    return;
  }
  var tick = function () { runOnce().catch(function (e) { console.warn('reviewbot: ' + e.message); }); };
  setTimeout(tick, 30e3);
  setInterval(tick, cfg.pollMinutes * 60e3);
  console.log('  ↳ reviewbot: aan (elke ' + cfg.pollMinutes + ' min, model ' + cfg.model + (claudeReady() ? '' : ', ZONDER Claude-sleutel') + ')');
}

module.exports = { start: start, handle: handle, initDb: initDb, runOnce: runOnce, _upsert: upsert, _cfg: cfg };
