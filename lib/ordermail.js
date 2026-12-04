'use strict';
/* Back-up van webbestellingen per e-mail.
   Elke online bestelling die betaald is, gaat ook als e-mail naar de zaak.
   Valt het keukenscherm of de kassa uit, dan staat de bestelling toch in de mailbox.

   Instellen in Railway (Variables):
     RESEND_API_KEY   sleutel van resend.com (gratis tot 3000 mails per maand)
     ORDER_EMAIL_TO   ontvanger(s), komma-gescheiden
     ORDER_EMAIL_FROM afzender; zonder eigen domein bij Resend: "La Mia <onboarding@resend.dev>"
   Zonder RESEND_API_KEY of ORDER_EMAIL_TO doet deze module niets. */

var KEY = String(process.env.RESEND_API_KEY || '');
var TO = String(process.env.ORDER_EMAIL_TO || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
var FROM = String(process.env.ORDER_EMAIL_FROM || 'La Mia Bestellingen <onboarding@resend.dev>');
var API = String(process.env.RESEND_API_URL || 'https://api.resend.com/emails');

function aan() { return !!(KEY && TO.length); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function euro(n) { return '€ ' + (Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace('.', ','); }
var SOORT = { afhalen: 'Afhalen', leveren: 'Levering', terplaatse: 'Ter plaatse' };

function opmaak(o) {
  var soort = SOORT[o.type] || o.type || '';
  var regels = (o.items || []).map(function (l) {
    return '<tr><td style="padding:6px 8px;vertical-align:top;font-weight:700">' + l.qty + '×</td>' +
      '<td style="padding:6px 8px">' + esc(l.name) +
      (l.opts && l.opts.length ? '<div style="color:#555;font-size:13px">' + esc(l.opts.join(', ')) + '</div>' : '') +
      (l.note ? '<div style="color:#b3261e;font-size:13px">Opmerking: ' + esc(l.note) + '</div>' : '') + '</td>' +
      '<td style="padding:6px 8px;text-align:right;white-space:nowrap">' + euro(l.unit * l.qty) + '</td></tr>';
  }).join('');
  var tekstRegels = (o.items || []).map(function (l) {
    return l.qty + 'x ' + l.name + (l.opts && l.opts.length ? ' (' + l.opts.join(', ') + ')' : '') + (l.note ? ' - ' + l.note : '') + '  ' + euro(l.unit * l.qty);
  }).join('\n');
  var klant = [o.cust_name, o.cust_phone, o.type === 'leveren' ? o.cust_address : ''].filter(Boolean);
  var html = '<div style="font-family:Arial,sans-serif;max-width:560px;color:#1b1512">' +
    '<h2 style="margin:0 0 4px">Bestelling ' + esc(o.no) + '</h2>' +
    '<p style="margin:0 0 14px;font-size:16px"><b>' + esc(soort) + '</b>' + (o.time_wanted ? ' · gewenst: <b>' + esc(o.time_wanted) + '</b>' : '') +
    ' · online betaald</p>' +
    '<p style="margin:0 0 14px">' + klant.map(esc).join('<br>') + (o.cust_email ? '<br>' + esc(o.cust_email) : '') + '</p>' +
    '<table style="border-collapse:collapse;width:100%;border-top:1px solid #ddd;border-bottom:1px solid #ddd">' + regels + '</table>' +
    '<table style="width:100%;margin-top:8px">' +
    (o.discount ? '<tr><td>Korting</td><td style="text-align:right">- ' + euro(o.discount) + '</td></tr>' : '') +
    (o.delivery ? '<tr><td>Levering</td><td style="text-align:right">' + euro(o.delivery) + '</td></tr>' : '') +
    '<tr><td style="font-size:18px"><b>Totaal</b></td><td style="text-align:right;font-size:18px"><b>' + euro(o.total) + '</b></td></tr></table>' +
    (o.note ? '<p style="margin-top:14px;padding:10px;background:#fff4e5"><b>Opmerking:</b> ' + esc(o.note) + '</p>' : '') +
    '<p style="color:#777;font-size:12px;margin-top:18px">Back-up van de webshop. Deze bestelling staat ook op het keukenscherm en in de kassa.</p></div>';
  var text = 'Bestelling ' + o.no + '\n' + soort + (o.time_wanted ? ' - gewenst: ' + o.time_wanted : '') + ' - online betaald\n' +
    klant.join('\n') + '\n\n' + tekstRegels + '\n\nTotaal: ' + euro(o.total) + (o.note ? '\nOpmerking: ' + o.note : '');
  return {
    subject: 'Nieuwe bestelling ' + o.no + ' · ' + soort + (o.time_wanted ? ' ' + o.time_wanted : '') + ' · ' + euro(o.total),
    html: html, text: text
  };
}

/* Stuurt de mail. Geeft true bij succes. Gooit nooit. */
async function verstuur(o) {
  if (!aan() || !o) return false;
  try {
    var m = opmaak(o);
    var r = await fetch(API, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: TO, subject: m.subject, html: m.html, text: m.text, reply_to: o.cust_email || undefined }),
      signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) { console.error('bestelmail ' + o.no + ' mislukt: HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200)); return false; }
    return true;
  } catch (e) { console.error('bestelmail ' + o.no + ' mislukt:', e.message); return false; }
}

module.exports = { aan: aan, verstuur: verstuur, opmaak: opmaak };
