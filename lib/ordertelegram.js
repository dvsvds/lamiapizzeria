'use strict';
/* Back-up van webbestellingen via Telegram.
   Elke betaalde webbestelling komt binnen 1-2 seconden als bericht op de gsm van de zaak.

   Instellen in Railway (Variables):
     TELEGRAM_BOT_TOKEN  token van @BotFather
     TELEGRAM_CHAT_ID    chat-id(s) die het bericht krijgen, komma-gescheiden
   Zonder beide doet deze module niets. */

var TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || '');
var CHATS = String(process.env.TELEGRAM_CHAT_ID || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
var API = String(process.env.TELEGRAM_API_URL || 'https://api.telegram.org');

function aan() { return !!(TOKEN && CHATS.length); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }
function euro(n) { return '€ ' + (Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace('.', ','); }
var SOORT = { afhalen: '🥡 AFHALEN', leveren: '🛵 LEVERING', terplaatse: '🍽 TER PLAATSE' };

function opmaak(o) {
  var r = [];
  r.push('🍕 <b>Nieuwe bestelling ' + esc(o.no) + '</b>');
  r.push('<b>' + (SOORT[o.type] || esc(o.type)) + '</b>' + (o.time_wanted ? ' · gewenst <b>' + esc(o.time_wanted) + '</b>' : '') + ' · online betaald');
  r.push('');
  (o.items || []).forEach(function (l) {
    r.push('<b>' + l.qty + '×</b> ' + esc(l.name) + (l.opts && l.opts.length ? ' <i>(' + esc(l.opts.join(', ')) + ')</i>' : ''));
    if (l.note) r.push('   ✎ ' + esc(l.note));
  });
  r.push('');
  if (o.discount) r.push('Korting: - ' + euro(o.discount));
  if (o.delivery) r.push('Levering: ' + euro(o.delivery));
  r.push('<b>Totaal: ' + euro(o.total) + '</b>');
  r.push('');
  if (o.cust_name) r.push('👤 ' + esc(o.cust_name));
  if (o.cust_phone) r.push('📞 ' + esc(o.cust_phone));
  if (o.type === 'leveren' && o.cust_address) r.push('📍 ' + esc(o.cust_address));
  if (o.note) { r.push(''); r.push('💬 <b>Opmerking:</b> ' + esc(o.note)); }
  return r.join('\n').slice(0, 4000);
}

/* Stuurt het bericht naar alle chats. true als het overal lukte. Gooit nooit. */
async function verstuur(o) {
  if (!aan() || !o) return false;
  var tekst = opmaak(o), ok = true;
  for (var i = 0; i < CHATS.length; i++) {
    try {
      var r = await fetch(API + '/bot' + TOKEN + '/sendMessage', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: CHATS[i], text: tekst, parse_mode: 'HTML', disable_web_page_preview: true }),
        signal: AbortSignal.timeout(15000)
      });
      if (!r.ok) { ok = false; console.error('telegram ' + o.no + ' mislukt: HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200)); }
    } catch (e) { ok = false; console.error('telegram ' + o.no + ' mislukt:', e.message); }
  }
  return ok;
}

module.exports = { aan: aan, verstuur: verstuur, opmaak: opmaak };
