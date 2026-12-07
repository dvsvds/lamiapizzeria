# Online zetten — La Mia Pizzeria systeem

Zo krijg je het systeem live, bereikbaar vanaf je kassa in de zaak en vanaf
klant-telefoons. Het is een kleine Node-app met een SQLite-database — je hebt
dus een host nodig die **Node draait** én de database **bewaart** (persistente
schijf/volume).

> Wat ik (Claude) wél en niet kan: ik heb de code volledig deploy-klaar gemaakt
> (Docker + instellingen). De laatste stap — een hostingaccount aanmaken en op
> "deploy" klikken — moet jij doen met je eigen account, want daar hangen login
> en (kleine) kosten aan vast. Hieronder staat precies wat te doen. Zeg welke
> optie je kiest, dan loods ik je er stap voor stap doorheen.

## Wat je nodig hebt

- Een **domein** (bv. `bestel.lamiapizzeria.be`) — heb je waarschijnlijk al.
- Een **host** met persistente opslag. Drie realistische opties hieronder.
- **HTTPS** (slotje) — alle opties hieronder regelen dat automatisch.

## Belangrijk vóór je live gaat

1. **Wijzig de PIN.** Standaard is die `1234`. Zet `ADMIN_PIN` op iets eigen,
   of wijzig 'm in het beheerscherm (🔑 PIN).
2. **De map `data/` moet bewaard blijven.** Daar zit je database in. Zorg dat
   die op een volume/persistente schijf staat (zie per optie).
3. **Back-up.** Kopieer `data/lamia.db` regelmatig (bv. dagelijks) naar een
   veilige plek.

## Instellingen (omgevingsvariabelen)

| Variabele | Betekenis | Standaard |
|---|---|---|
| `PORT` | Poort waarop de app luistert | `3000` |
| `ADMIN_PIN` | Beheer-PIN | `1234` |
| `DELIVERY_FEE` | Leveringskosten in euro | `3.00` |
| `SITE_URL` | Publiek adres van de site (voor `robots.txt` en `sitemap.xml`) | `https://www.lamiapizzeria.be` |
| `GA_MEASUREMENT_ID` | Google Analytics 4 meet-ID (`G-…`); `uit` = geen Analytics | `G-KEFEYWN9YG` |
| `GOOGLE_SITE_VERIFICATION` | Verificatiecode Google Search Console | *(leeg)* |
| `GTM_CONTAINER_ID` | Google Tag Manager container-ID (`GTM-…`); `uit` = geen Tag Manager | standaard uit `analytics.js` |
| `GOOGLE_*`, `GBP_*`, `ANTHROPIC_API_KEY` | Reviewbot: automatisch antwoorden op Google-reviews | uit |

Zie **`REVIEWS.md`** voor het instellen van de reviewbot.

Zie **`SEO.md`** voor het stap-voor-stap koppelen van Google Analytics, Search
Console en het Google Bedrijfsprofiel.

---

## Optie A — Railway (eenvoudigst, aanrader om te starten)

1. Maak een account op **railway.app** en klik **New Project → Deploy from
   GitHub repo** → kies `dvsvds/lamiapizzeria`.
2. Railway detecteert de `Dockerfile` en bouwt automatisch.
3. Voeg een **Volume** toe en koppel het aan het pad **`/app/data`**
   (zo blijft de database bewaard).
4. Zet bij **Variables**: `ADMIN_PIN` = je eigen pin.
5. Onder **Settings → Networking**: genereer een domein, of koppel je eigen
   `bestel.lamiapizzeria.be`.
6. Klaar — open `https://<jouw-domein>/beheer.html`.

## Optie B — Render

1. Account op **render.com** → **New → Web Service** → koppel de GitHub-repo.
2. Runtime: **Docker**. Render leest de `Dockerfile`.
3. Voeg een **Disk** toe, mountpad **`/app/data`** (bv. 1 GB).
4. **Environment**: `ADMIN_PIN` = je eigen pin.
5. Deploy → je krijgt een `https://…onrender.com`-adres; eigen domein kan erbij.

## Optie C — Eigen server (VPS, bv. Hetzner ± €4/mnd) met Docker

```bash
# op de server, in de map met de code:
docker build -t lamia .
docker run -d --name lamia --restart unless-stopped \
  -p 3000:3000 \
  -v /srv/lamia-data:/app/data \
  -e ADMIN_PIN=JOUWPIN \
  lamia
```

Zet er een reverse proxy (Caddy of Nginx) voor die HTTPS regelt voor je domein.
Met **Caddy** is dat één regel in een `Caddyfile`:

```
bestel.lamiapizzeria.be {
    reverse_proxy localhost:3000
}
```

## Zonder Docker (rechtstreeks Node)

Werkt overal met **Node.js 22.5+**:

```bash
ADMIN_PIN=JOUWPIN PORT=3000 node server.js
```

Gebruik dan een procesmanager (bv. `pm2`) zodat het blijft draaien en
herstart na een reboot.

---

## Na het live gaan

- Kassa in de zaak: open `https://<domein>/pos.html` (of zet 'm in kioskmodus).
- Keuken: `https://<domein>/keuken.html` op een tablet/telefoon/tweede tab.
- Beheer/rapporten: `https://<domein>/beheer.html`.
- De publieke webshop: `https://<domein>/order.html` — link die vanaf je site
  en social media.

> Fiscale herinnering: dit systeem is (nog) geen gecertificeerde kassa (GKS/
> blackbox). Gebruik het naast je gecertificeerde kassa voor het wettelijke
> aanslaan. Zie `SYSTEEM.md`.

## Back-up van bestellingen per e-mail

Elke betaalde webbestelling gaat ook als e-mail naar de zaak (`lib/ordermail.js`).
Valt het keukenscherm of de kassa uit, dan staat de bestelling toch in de mailbox.
Lukt een mail niet, dan probeert de server het elke 2 minuten opnieuw (tot 6 uur).

Instellen in Railway → Variables:

- `RESEND_API_KEY` — sleutel van resend.com (gratis tot 3000 mails/maand)
- `ORDER_EMAIL_TO` — ontvanger(s), komma-gescheiden
- `ORDER_EMAIL_FROM` — optioneel. Zonder eigen domein bij Resend blijft het
  `La Mia Bestellingen <onboarding@resend.dev>`; dan kan Resend enkel mailen naar
  het e-mailadres waarmee het Resend-account gemaakt is. Met lamiapizzeria.be
  geverifieerd in Resend: bv. `La Mia <bestellingen@lamiapizzeria.be>`.

Zonder deze variabelen doet de back-up niets.

## Back-up via Telegram

Elke betaalde webbestelling komt ook als Telegram-bericht op de gsm (`lib/ordertelegram.js`).
Lukt het niet, dan volgt elke 2 minuten een nieuwe poging (tot 6 uur).

1. Telegram → zoek **@BotFather** → `/newbot` → kies een naam → je krijgt een **token**.
2. Stuur je nieuwe bot een berichtje (bv. "hallo") vanaf de gsm(s) die de bestellingen moeten krijgen.
3. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` → het getal bij `"chat":{"id":...}` is je **chat-id**.
   (Voor een groep: voeg de bot toe aan de groep en stuur daar een bericht; groeps-id's beginnen met `-`.)
4. Railway → Variables: `TELEGRAM_BOT_TOKEN` en `TELEGRAM_CHAT_ID` (meerdere: komma-gescheiden).

## Mollie als laatste vangnet

De omschrijving van elke Mollie-betaling bevat het bonnummer en de gerechten
(bv. "La Mia LM-0123: 2x Pepperoni L, 1x Cola"). In de metadata staan alle details:
soort, gewenst uur, klant, telefoon, adres, opmerking en de volledige gerechtenlijst.
Zo zie je in het Mollie-dashboard en de Mollie-app wat er besteld is. Niets in te stellen.
