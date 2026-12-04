'use strict';
/* ============================================================================
   Google Bedrijfsprofiel koppelen aan de reviewbot — één keer uitvoeren op je
   eigen computer (niet op Railway).

     GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node tools/google-koppelen.js

   1. Het script toont een link. Open die, log in met het Google-account dat
      eigenaar/beheerder is van het Bedrijfsprofiel en klik "Toestaan".
   2. Google stuurt je terug naar http://127.0.0.1:8765; het script vangt de
      code op, haalt een refresh-token op en zoekt je account en vestiging.
   3. Het script print de regels die je bij Railway → Variables plakt.

   De OAuth-client moet van het type "Desktop-app" zijn (zie REVIEWS.md).
   ========================================================================== */
var http = require('node:http');

var CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || '').trim();
var CLIENT_SECRET = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
var PORT = 8765;
var REDIRECT = 'http://127.0.0.1:' + PORT;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('Zet eerst GOOGLE_CLIENT_ID en GOOGLE_CLIENT_SECRET, bv.:\n  GOOGLE_CLIENT_ID=xxx GOOGLE_CLIENT_SECRET=yyy node tools/google-koppelen.js');
  process.exit(1);
}

var url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: CLIENT_ID, redirect_uri: REDIRECT, response_type: 'code',
  scope: 'https://www.googleapis.com/auth/business.manage',
  access_type: 'offline', prompt: 'consent'
}).toString();

async function getJson(u, tok) {
  var r = await fetch(u, { headers: { Authorization: 'Bearer ' + tok } });
  var j = await r.json().catch(function () { return {}; });
  if (!r.ok) throw new Error(u + ' → ' + r.status + ' ' + ((j.error && j.error.message) || ''));
  return j;
}

var server = http.createServer(async function (req, res) {
  var q = new URL(req.url, REDIRECT).searchParams;
  var code = q.get('code');
  if (!code) { res.end('Geen code ontvangen (' + (q.get('error') || 'onbekend') + ').'); return; }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Gelukt! Je mag dit venster sluiten en teruggaan naar de terminal.');
  server.close();
  try {
    var r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: REDIRECT, grant_type: 'authorization_code' }).toString()
    });
    var t = await r.json();
    if (!t.refresh_token) throw new Error('Geen refresh-token ontvangen: ' + JSON.stringify(t));

    var accounts = (await getJson('https://mybusinessaccountmanagement.googleapis.com/v1/accounts', t.access_token)).accounts || [];
    var found = [];
    for (var i = 0; i < accounts.length; i++) {
      var locs = (await getJson('https://mybusinessbusinessinformation.googleapis.com/v1/' + accounts[i].name + '/locations?readMask=name,title,storefrontAddress&pageSize=100', t.access_token)).locations || [];
      locs.forEach(function (l) { found.push({ account: accounts[i].name.split('/').pop(), location: l.name.split('/').pop(), title: l.title, addr: (l.storefrontAddress && l.storefrontAddress.addressLines || []).join(', ') }); });
    }
    console.log('\nGevonden vestigingen:');
    found.forEach(function (f, n) { console.log('  ' + (n + 1) + '. ' + f.title + (f.addr ? ' — ' + f.addr : '') + '  (account ' + f.account + ', locatie ' + f.location + ')'); });
    var pick = found.filter(function (f) { return /la mia/i.test(f.title); })[0] || found[0];
    console.log('\nPlak dit bij Railway → Variables:\n');
    console.log('GOOGLE_CLIENT_ID=' + CLIENT_ID);
    console.log('GOOGLE_CLIENT_SECRET=' + CLIENT_SECRET);
    console.log('GOOGLE_REFRESH_TOKEN=' + t.refresh_token);
    if (pick) { console.log('GBP_ACCOUNT_ID=' + pick.account); console.log('GBP_LOCATION_ID=' + pick.location); }
    else console.log('# Geen vestiging gevonden: heeft dit Google-account toegang tot het Bedrijfsprofiel?');
    console.log('\nBewaar de refresh-token geheim: wie hem heeft, kan antwoorden plaatsen.');
  } catch (e) {
    console.error('\nMislukt: ' + e.message);
    console.error('Krijg je 403 of "quota 0"? Dan is de API-toegang bij Google nog niet goedgekeurd (zie REVIEWS.md, stap 1).');
    process.exitCode = 1;
  }
});
server.listen(PORT, '127.0.0.1', function () {
  console.log('Open deze link in je browser en klik "Toestaan":\n\n' + url + '\n');
});
