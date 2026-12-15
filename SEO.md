# SEO & Google-koppelingen — La Mia Pizzeria

Alles wat de site nodig heeft om goed gevonden te worden en om Google Analytics,
Google Search Console en het Google Bedrijfsprofiel te koppelen. De code is
klaar; de accounts moet je zelf aanmaken (daar hangt je Google-login aan vast).
Elke stap hieronder duurt hooguit een paar minuten.

## Wat er al in de code zit

| Onderdeel | Wat het doet |
|---|---|
| `robots.txt` | Zegt Google welke pagina's mogen: de website en de webshop. Beheer, kassa, keuken en rapporten worden geweerd. |
| `sitemap.xml` | Lijst van de publieke pagina's (met foto's) die je in Search Console indient. De server maakt hem automatisch; er staat ook een statische versie in de repo voor hosting zonder server (Netlify). |
| Structured data (JSON-LD) | Vertelt Google wat je bent (restaurant), adres, uren, telefoon, menu en dat er online besteld kan worden. Daarmee kan Google een "Bestellen"-knop en je uren tonen. |
| Social preview | Deel je de site op Instagram/Facebook/WhatsApp, dan verschijnt de hero-foto met titel en tekst (`og:image`). |
| Webshop-pagina | Eigen titel, omschrijving en canonical (was een kopie van de homepage). |
| Favicon & app-icoon | Het logo in het tabblad en op het startscherm van een telefoon. |
| Snelheid | Het hero-logo ging van 1,3 MB naar 36 KB (WebP), pagina's worden gecomprimeerd (gzip), foto's blijven 7 dagen in de cache. Snelheid telt mee in de Google-ranking. |
| Snelheid (okt 2026) | Alle foto's als WebP, kaartfoto's op 800 px (± 70% kleiner). De hero-video (1,3 MB) laadt pas nadat de pagina klaar is, en niet bij spaarstand of 2G. HTML met `no-cache` i.p.v. `no-store`, zodat de terugknop meteen werkt. Lighthouse mobiel: 4,8 → 2,6 MB, Speed Index 3,6 → 1,9 s. De JPG's blijven bestaan voor social previews en de sitemap. |
| Koppen | De H1 bevat nu "New York pizza · Antwerpen" (homepage en webshop); de webshop-H1 is Nederlands ("Bestel je pizza online"). |
| Interne pagina's | Kassa, keuken, beheer en rapporten krijgen naast `robots.txt` ook de header `X-Robots-Tag: noindex`. |
| Analytics-script | `analytics.js` laadt Google Analytics en Google Tag Manager **pas na toestemming** via een klein cookie-bannertje (verplicht in België/EU). |

Je zet de Google-koppelingen aan met **omgevingsvariabelen** (Railway → je
service → *Variables*). Geen codewijziging nodig.

| Variabele | Wat | Voorbeeld |
|---|---|---|
| `SITE_URL` | Publiek adres van de site, zonder slash | `https://www.lamiapizzeria.be` |
| `GA_MEASUREMENT_ID` | Google Analytics 4 meet-ID. Staat al in de code (`G-KEFEYWN9YG`); enkel invullen om te overschrijven, of `uit` om Analytics uit te zetten | `G-KEFEYWN9YG` |
| `GOOGLE_SITE_VERIFICATION` | Verificatiecode van Search Console (de `content`-waarde van de metatag) | `x7Kq…` |
| `GTM_CONTAINER_ID` | Google Tag Manager container-ID. Standaard staat in `analytics.js`; enkel invullen om te overschrijven, of `uit` om Tag Manager uit te zetten | `GTM-ABC1234` |

Na het toevoegen van een variabele herstart Railway de app automatisch.

> **Hosting (nagekeken 22/09/2026):** `www.lamiapizzeria.be` wijst naar Railway;
> `lamiapizzeria.be` zonder www is een doorverwijzing van one.com naar www; de
> Netlify-site *lamiapizza1* heeft geen domein en is enkel een voorvertoning.
>
> **Draait de website ooit op Netlify (statisch, zonder server)?** Dan werken de
> omgevingsvariabelen niet. De Analytics-ID staat daarom óók vast in
> `analytics.js`, en `robots.txt` en `sitemap.xml` staan als bestanden in de
> repo. De Search Console-verificatie gebeurt dan via DNS of door de metatag
> rechtstreeks in `index.html` te zetten.

## Stap 1 — Google Analytics 4 (bezoekers meten)

1. Ga naar **analytics.google.com** en log in met het Google-account van de zaak.
2. **Beheren** (tandwiel, linksonder) → **Property maken**. Naam: *La Mia Pizzeria*,
   tijdzone *België*, valuta *Euro*.
3. Kies als platform **Web** en vul de site-URL in. Je krijgt een **meet-ID**
   dat begint met `G-`.
4. ✅ Gedaan op 22/09/2026: property *webmakers → lamiapizzeria.be*, meet-ID
   `G-KEFEYWN9YG`, vast in `server.js`. Een andere ID? Zet `GA_MEASUREMENT_ID`
   op Railway.
5. Controle: open de site, klik **Oké** in het cookie-bannertje, en kijk in
   Analytics onder **Rapporten → Realtime**. Je ziet jezelf binnen een minuut.

Wat je meet, naast de standaardcijfers (bezoekers, pagina's, herkomst, toestel):

| Gebeurtenis | Wanneer |
|---|---|
| `bestel_klik` | Iemand klikt op een "Bestel online"-knop |
| `bellen` | Iemand tikt op het telefoonnummer |
| `bestelling_betaald` | Iemand komt terug van een geslaagde online betaling |

Tip: markeer `bestelling_betaald` in Analytics als **conversie**
(Beheren → Gebeurtenissen → schakelaar "Markeren als conversie"). Dan zie je
meteen welke kanalen (Google, Instagram, …) échte bestellingen opleveren.

## Stap 2 — Google Search Console (hoe Google je site ziet)

1. Ga naar **search.google.com/search-console** → **Property toevoegen**.
2. Kies **URL-voorvoegsel** en vul `https://www.lamiapizzeria.be/` in, **mét
   www** (exact het adres uit `SITE_URL`). De site draait op www; het adres
   zonder www is enkel een doorverwijzing bij one.com.
3. ✅ Gedaan op 22/09/2026 via de methode **HTML-bestand**: het bestand
   `google37c42a199dcaa681.html` staat in de repo en wordt door de server
   geserveerd. Klik in Search Console op **Verifiëren** zodra de site
   bijgewerkt is.
   *(Alternatief, mocht dat ooit nodig zijn: kies **HTML-tag**, kopieer de
   waarde bij `content` en zet die op Railway als `GOOGLE_SITE_VERIFICATION`.)*
4. Verificatie mislukt? Open
   `https://www.lamiapizzeria.be/google37c42a199dcaa681.html` in je browser;
   je moet één regel tekst zien. Zie je die niet, dan is de nieuwe versie nog
   niet live.
5. ✅ Gedaan op 24/09/2026: property `https://www.lamiapizzeria.be/`
   geverifieerd en `sitemap.xml` ingediend (status Succesvol, 2 pagina's).
   Twee oudere, niet-geverifieerde properties zonder www staan er nog; die
   doen niets en mogen weg via Instellingen → Property verwijderen.
6. Vraag indexering aan: plak `https://www.lamiapizzeria.be/` in de zoekbalk
   bovenaan → **Indexering aanvragen**. Doe hetzelfde voor `/order.html`.

Na een paar dagen zie je hier op welke zoektermen je verschijnt ("pizza
antwerpen", "pizza kiel", …), welke pagina's klikken krijgen en of Google
problemen ziet. **Verbeteringen → Core Web Vitals** toont de snelheid zoals
Google ze meet.

Analytics en Search Console koppelen: in Analytics → **Beheren → Product-
koppelingen → Search Console** → je property kiezen. Dan zie je zoektermen ook
in Analytics.

## Stap 2b — Google Tag Manager (voor pixels en advertenties)

Tag Manager is een gereedschapskist: één keer op de site gezet, daarna voeg
je via tagmanager.google.com meetscripts toe (Meta-pixel voor Instagram en
Facebook, TikTok-pixel, Google Ads-conversies) zonder de code aan te raken.

1. Ga naar **tagmanager.google.com** → **Account maken**. Accountnaam
   *La Mia Pizzeria*, land *België*. Containernaam `www.lamiapizzeria.be`,
   platform **Web**.
2. ✅ Gedaan op 24/09/2026: container `www.lamiapizzeria.be`, ID
   `GTM-5FHH9C9J`, vast in `analytics.js` (zet `GTM_CONTAINER_ID` op Railway
   om te overschrijven, of `uit` om Tag Manager uit te zetten).
3. Het installatievenster met de twee codefragmenten mag je sluiten: de site
   laadt Tag Manager zelf, mét cookie-toestemming.

**Belangrijk**

- Zet in Tag Manager **géén Google Analytics-tag**. Analytics zit al
  rechtstreeks op de site; met een tweede tag telt elk bezoek dubbel.
- Google-tags (Google Ads, Floodlight) luisteren automatisch naar de
  cookie-toestemming van de site (Consent Mode v2).
- Niet-Google-tags (Meta, TikTok) doen dat niet vanzelf. Geef ze in Tag
  Manager bij **Toestemmingsinstellingen** de vereiste toestemming
  `ad_storage`, of laat ze pas afgaan op de gebeurtenis
  `toestemming_gegeven`.
- Deze gebeurtenissen zijn beschikbaar als trigger (Aangepaste gebeurtenis):
  `bestel_klik`, `bellen`, `bestelling_betaald`, `toestemming_gegeven`,
  `toestemming_geweigerd`.
- Controleren: **Voorbeeld** (Preview) in Tag Manager → site-URL invullen →
  je ziet welke tags afgaan bij welke klik.

## Stap 3 — Google Bedrijfsprofiel (de kaart en het vakje rechts in Google)

Voor een pizzeria is dit de belangrijkste van de drie: hier komen de meeste
"in de buurt"-klanten vandaan.

1. Ga naar **business.google.com** en claim (of open) *La Mia Pizzeria,
   Abdijstraat 226a, 2020 Antwerpen*.
2. Zet de **website** op `https://www.lamiapizzeria.be` en de
   **bestellink** (menu / online bestellen) op `https://www.lamiapizzeria.be/order.html`.
   Zo krijgt je profiel een "Online bestellen"-knop die naar je eigen webshop
   gaat in plaats van naar een bezorgplatform.
3. Controleer dat de **openingsuren** exact overeenkomen met de site
   (ma–do 15:00–02:00, vr 14:30–02:00, za 14:00–02:00, zo 14:00–01:30; de website volgt het profiel sinds 18/10/2026) en zet feestdaguren als die afwijken.
4. Vul **kenmerken** in: afhalen, levering, halal, betaalmiddelen.
5. Upload regelmatig foto's en beantwoord reviews — dat weegt zwaar in de
   lokale ranking.

Voeg een UTM-code toe aan de website-link in je profiel om in Analytics te
zien wat uit Google Maps komt: `https://www.lamiapizzeria.be/?utm_source=google&utm_medium=bedrijfsprofiel`.

## Stap 4 — controleren

- **Structured data**: plak `https://www.lamiapizzeria.be/` in
  **search.google.com/test/rich-results**. Verwacht: *Restaurant* zonder fouten.
- **Social preview**: **developers.facebook.com/tools/debug** → URL invullen →
  je ziet de hero-foto en de titel.
- **Snelheid**: **pagespeed.web.dev** → URL invullen. Kijk vooral naar de
  mobiele score.
- **robots & sitemap**: open `https://www.lamiapizzeria.be/robots.txt` en
  `https://www.lamiapizzeria.be/sitemap.xml` in de browser.

## Buurtpagina's (okt 2026)

Eén pagina per buurt, één over halal en één over take away, zodat Google de
zaak toont bij "pizza + buurt"- en "take away antwerpen"-zoekopdrachten en
niet enkel op de eigen naam:

`/pizza-kiel` · `/pizza-hoboken` · `/pizza-wilrijk` · `/pizza-edegem` ·
`/pizza-berchem` · `/pizza-antwerpen-zuid` · `/halal-pizza-antwerpen` ·
`/take-away-antwerpen` (18/10/2026: 1.300 zoekopdrachten/maand, stond al op
pos. 4 met 143 vertoningen en 0 klikken; de afhaaldeals staan in `AFHAALDEALS`,
prijzen gelijk houden met order.html)

- Ze worden gemaakt door `tools/buurtpaginas.js`. **Pas de tekst of de feiten
  (korting, minimum, uren) daar aan** en draai `node tools/buurtpaginas.js`;
  bewerk de .html-bestanden niet met de hand.
- Adres, uren en rating in de structured data komen uit `index.html`. Na een
  wijziging daar het script opnieuw draaien.
- De server vindt de pagina's vanzelf: ze krijgen Analytics en komen in
  `/sitemap.xml`. Een nieuwe buurt toevoegen = een blok in `BUURTEN` erbij.
- De homepage linkt naar alle buurten (sectie Bezorgen) en naar de
  halal-pagina (onder het menu). Sinds 03/11/2026 staat "Take away" in het
  bovenmenu van elke pagina en staan alle buurt-, halal- en take-away-links in
  de voettekst van elke pagina (homepage, webshop en generator), zodat Google
  ze overal vindt. Homepage-titel toen ook "afhalen" → "take away" (191
  vertoningen/maand op dat woord zonder klik).
- **Na de livegang:** in Search Console bij elke nieuwe URL *Indexering
  aanvragen*, en de sitemap opnieuw indienen.
- Wordt de korting van 10% ooit gewijzigd, pas `FEIT.korting` aan én de
  zinnen in `BUURTEN` die ze noemen.

## Lokale SEO (okt 2026)

- **Buurtpagina's uniek gemaakt** (was 32–44%, nu 60–67% unieke tekst): per
  buurt een eigen sectie "In de buurt", eigen vragen, en de algemene vragen
  staan enkel nog op de homepage (`/#faq`).
- **"Wat bestel je in …?"**: de server vult dit op elke buurtpagina met de 5
  pizza's die het vaakst geleverd worden naar die postcode(s), de laatste 4
  maanden (`populairHtml()` in server.js; minimum 8 bestellingen, anders vaste
  tekst). Enkel namen, geen aantallen of klantgegevens.
- **Menu-schema** (`Menu` → `MenuSection` → `MenuItem` met prijzen per maat)
  op homepage en webshop, live uit de database (`menuLd()` in server.js).
- **Socials verwijderd** uit footer en structured data: de accounts
  `facebook.com/lamiapizzeria` (Zweedse zaak) en `instagram.com/lamiapizzeria`
  ("La Mia Pizza & Wings") waren niet van de zaak. Echte accounts later
  toevoegen in `sameAs` (index.html + order.html) en in de footer.
- Volledige analyse: `LOCAL-SEO-ANALYSE-lamiapizzeria.be.md` in de map
  boven de repo (C:/Users/m/lamiapizzeria).

## Structured data (schema-check okt 2026)

- Homepage: `Restaurant` + `WebSite` (sitenaam "La Mia Pizzeria") + `FAQPage`.
- Bestelpagina: `Restaurant` (zelfde blok als de homepage; wijzig beide).
- Buurtpagina's: `Restaurant` (overgenomen uit index.html), `WebPage`,
  `BreadcrumbList`, `FAQPage`.
- Geen `aggregateRating`, zie hierboven. FAQ-uitklappers toont Google sinds mei
  2026 niet meer; het FAQ-schema blijft voor AI-assistenten.
- Controle: search.google.com/test/rich-results → "Lokaal bedrijf" en
  "Broodkruimelpaden" zonder fouten.

## AI-zoekmachines (ChatGPT, Perplexity, Gemini) — okt 2026

- **`/llms.txt`**: samenvatting voor AI-assistenten (feiten, uren, bezorgregels,
  pagina's en het volledige menu met prijzen). De server maakt hem live uit de
  database, dus prijzen uit beheer kloppen altijd. Vaste tekst: `llmsTxt()` in
  `server.js`.
- **FAQ op de homepage** (`#faq`) met FAQPage-structured data: halal, soort
  pizza, bezorggebied, kosten, uren, online betalen, vegetarisch.
- **Leverprijs eerlijk vermeld**: pizza en pasta kosten bij levering € 6 meer
  (`PIZZA_SURCHARGE` in `order.html`), daarna 10% korting. Wijzigt dat, pas
  dan ook `FEIT.leverprijs` (tools/buurtpaginas.js), `llmsTxt()` en de
  homepage-FAQ aan.
- Alle AI-crawlers (GPTBot, OAI-SearchBot, PerplexityBot, ClaudeBot, …) mogen
  de site lezen.

**Buiten de site (weegt het zwaarst).** AI-antwoorden komen vooral uit gidsen:

| Waar | Wat |
|---|---|
| Bing Webmaster Tools | Site importeren uit Search Console (ChatGPT/Copilot zoeken via Bing) |
| intravel.net | Profiel claimen; omschrijving "100% halal New York style pizza"; drive-thru en buffet weg |
| wanderlog.com | Omschrijving gaat over een La Mia in Great Neck (VS) en link is `/#/`; melden |
| Google Bedrijfsprofiel | ✅ 10/10/2026: uren op 02:00; hoofdcategorie Pizzeria + extra categorieën (pizzabezorging, afhaal, halal, Italiaans) |
| TripAdvisor, Bing Places, Apple Maps | Profiel aanmaken, zelfde naam/adres/uren |
| tablejourney.com (halal Antwerpen) | Vermelding aanvragen |

Zoektest 10/10/2026: La Mia komt niet voor bij "beste pizza Antwerpen",
"halal pizza Antwerpen" of "pizza bezorgen Hoboken". Herhaal maandelijks.

## SEO-autopilot (skill, sinds 09/11/2026)

De skill `seo-autopilot` (Illyism/seo-skills) staat in `.claude/skills/`. Ze
houdt haar stand bij in de map `seo/`: `context.md` (feiten met bron),
`keyword-map.csv`, `backlog.md`, `log.md`, `ai-prompts.md`, `competitors/`,
`directories.md` en `reports/`. Starten in een sessie op deze repo:

```
/seo-autopilot
Site: https://www.lamiapizzeria.be | Product: New York style pizza, 100% halal,
afhalen of bezorgen rond Antwerpen-Zuid | Conversion: bestelling_betaald |
Competitors: find them | Ship mode: PR for review
```

Ship mode blijft "PR for review": niets gaat live zonder "merge hem". De map
`seo/` wordt niet door de server geserveerd (.md/.csv staan niet in SERVE_EXT).

## Volgende stappen (nog niet gedaan)

- **Meer tekst per gerecht/categorie.** De foto's van de deals en secties zijn
  nu CSS-achtergronden; Google ziet ze niet als afbeeldingen. Echte `<img>`-tags
  met alt-tekst zouden ook Google Afbeeldingen voeden.
- **Engelse versie op een eigen URL.** De EN-knop wisselt de taal in de
  browser; Google indexeert enkel het Nederlands. Wil je ook Engelstalige
  bezoekers via Google, dan moet EN een eigen adres krijgen (bv. `/en/`) met
  `hreflang`.
- **Reviews op de site.** De rating 4,7 (260 Google-reviews) staat als
  zichtbare tekst op de homepage; werk die af en toe bij. Bewust **niet** in de
  structured data: Google staat geen ratings toe die van een andere site komen.

## Metingen (elke 1e en 15e van de maand)

Bron: Search Console → Prestaties, en Analytics → Home. Schermfoto's van de
manager; vergelijk telkens met de vorige rij.

| Datum | Periode | Klikken | Vertoningen | Positie | Analytics: gebruikers (7 d) | Opmerkingen |
|---|---|---|---|---|---|---|
| 01/10/2026 | 23–28 sep (7 d) | 10 | 7.350 | 2,4 | 24 | Nulmeting. 6.720 vertoningen op het losse woord "pizza" zonder klik (groot blok, niet bruikbaar). Klikken enkel op de eigen naam. "pizza antwerpen" 30 vertoningen / 0 klikken, "pasta" 102 / 0, "takeaway" 19 / 0, "pizza in hoboken" 1 / 1. Favicon zichtbaar in Google. Bedrijfsprofiel ingevuld. Google Ads nog niet gestart. Actie: bezorggebied-sectie met buurten (PR #79). |
| 17/10/2026 | 18 sep – 15 okt (28 d), via Windsor.ai | 105 | 15.676 | 2,6 | 86 (28 d: 169 sessies) | Per week: 10 → 41 → 38 → 40 klikken; CTR van 0,14% naar 1,2%. Klikken vooral op de eigen naam (la mia pizzeria 16, la mia 13). Eerste buurtklikken: pizza hoboken 2 (59 vertoningen, pos. 2,5), pizza kiel 2 (pos. 1,4). Zonder klik maar op pagina 1: pizza antwerpen 191 (pos. 5,5), pizzeria antwerpen 76, take away/takeaway 143 (pos. 4), pizza near me 54, pizza abdijstraat 53. Buurtpagina's (live sinds ~10 okt) al geïndexeerd: 10–21 vertoningen elk, pos. 6,5 (Berchem) tot 23. order.html geïndexeerd: 5 klikken / 366 vertoningen. Analytics: 77 sessies Google organisch, 74 direct, 7 via ChatGPT; 116× bestel_klik, 11× bestelling_betaald, 9× bellen. Google Ads niet gestart. Actie: titel en meta-omschrijving homepage gericht op de niet-merk zoektermen (PR). |
| 01/11/2026 (aangevuld 03/11) | 4–31 okt (28 d), Analytics via Windsor.ai, Search Console via OpenSEO | 148 | 9.240 | 3,0 | 150 sessies (28 d) | Klikken +40% (105 → 148); per week 47 → 28 → 50 → 23. Merk blijft de motor (la mia pizzeria 22, la mia 12, la mia pizza 7, la mia abdijstraat 5). Niet-merk met klik: pizza antwerpen 4 (312 vert., pos. 3,4), pizza hoboken 4 (109, pos. 2,1), pizzeria antwerpen 2 (144, pos. 7,2), pizza kiel 1, pizza in de buurt 1. Zonder klik op pagina 1: take away 112 + takeaway 79 (pos. 4), pizza near me 79 (pos. 1,8), beste pizza antwerpen 24 (pos. 3,8), pasta 800 (blok, onbruikbaar). **Buurtpagina's**: 23–103 vertoningen elk, maar bijna allemaal als sitelink onder de merkzoekopdrachten (pos. ~2); voor "pizza berchem/wilrijk/edegem" zelf verschijnen ze nog niet (≥3 vert.). Enige buurtklik: pizza-berchem 1. Take-away-pagina (live 22 okt) nog 0 vertoningen. **Search Console-eigendom was verlopen** (account stond als niet-geverifieerd; op 03/11 opnieuw geverifieerd, nu siteOwner op www-, apex- en domein-property). **Analytics-gat**: geen enkele sessie 21–24 okt terwijl Search Console die dagen 6–11 klikken/dag telt → site of Analytics-tag was toen stuk; vanaf 25 okt weer normaal (laatste week wel minder klikken: 23). Actie: Railway-deploys van 20–25 okt nakijken. Analytics (vs 18 sep–15 okt): 74 sessies Google organisch (77), 62 direct (74), 10 via ChatGPT (7); 109× bestel_klik (116), 8× bestelling_betaald (11), 5× bellen (9). Windsor-koppeling Search Console is weg; OpenSEO leest Search Console gratis (zie routine). Google Ads niet gestart. |
| 15/11/2026 | 18 okt – 14 nov (28 d), Search Console via OpenSEO, Analytics via Windsor (account 555389749) | 157 | 6.447 | 3,4 | 131 sessies (28 d) | Klikken 148 → 157; per week 50 → 23 → 42 → 42. Merk ≈ 50 klikken (la mia pizzeria 21, la mia pizza 8, la mia 7, la mia abdijstraat 7). Niet-merk met klik: **pizza abdijstraat 5 (nieuw, pos. 4,9)**, pizza hoboken 3 (pos. 1,9), pizzeria antwerpen 3 (pos. 6,3), pizza antwerp 2, beste pizza antwerpen 1 (pos. 3,1), pizza antwerpen 1 (316 vert., pos. 3,2; was 4), pizza near me 1 (100 vert.). Nieuw zichtbaar: late night pizza (16, pos. 2), pizza service (34, pos. 1,3 — concurrentnaam). **Buurtpagina's verschijnen nu voor het eerst voor hun eigen termen**, onderaan pagina 1: pizza berchem pos. 9,2 (9 vert.), pizza edegem 8,6, pizzeria wilrijk 10,3 (1 klik), pizza antwerpen zuid 7, pizzeria kiel 8,8, halal pizza 8 en halal pizza near me 2. Vertoningen per pagina: Zuid 209, halal 171, Edegem 156, Berchem 149, Wilrijk 124 (elk 0–1 klik). **Take-away-pagina geïndexeerd**: 112 vert., pos. 5,9, 0 klikken, maar enkel op "take a way"/"kiel pizza"; voor "take away"/"takeaway" (198 vert., pos. 3–3,5) toont Google nog de homepage en klikt niemand — die zoekers willen Takeaway.com (merk), niet najagen. "take away antwerpen" nog niet zichtbaar. Analytics: 70 sessies Google organisch (74), 40 direct (62), **17 via ChatGPT (10)**; 84× bestel_klik (109), **4× bestelling_betaald (8)**, 11× bellen (5). Geen Analytics-data op 21–24 okt (bekend) en op 12 nov (Search Console telt die dag wel 8 klikken; Windsor-trial kan niet verversen → volgende check nakijken). Windsor heeft nu een tweede GA4-account (WebMakers): altijd filteren op 555389749. Google Ads niet gestart. **Volgende stap**: backlog #1 van de autopilot (reviewblok + "waarom La Mia" op de homepage voor "beste pizza antwerpen", pos. 3,1). |
| 30/11/2026 | 2–29 nov (28 d), Search Console en Analytics via OpenSEO | 179 | 8.492 | 4,3 | 195 sessies (28 d) | Klikken 157 → 179; per week 45 → 46 → 36 → 52. Vertoningen +32% (de nieuwe pagina's worden veel vaker getoond; gemiddelde positie daardoor lager: 3,4 → 4,3). Merk ≈ 55 klikken; **niet-merk ≈ 27 (was ≈ 15)**: pizza abdijstraat 8 (pos. 2,3), pizza antwerp 2, pizza antwerpen 2 (347 vert., pos. 4,7), pizza bestellen antwerpen 2, pizza hoboken 2, beste pizza antwerpen 1 (22 vert., **pos. 2,2**, was 3,1), halal pizza 1, pizza kiel 1, pizzeria wilrijk 1, take away edegem 1, pizzeria hoboken 1. **Halal-pagina breekt door: 14 klikken, 674 vertoningen, pos. 6,1** (was 1 klik). Buurtpagina's: Zuid 577 vert./2 klikken, Edegem 422/2, Berchem 411/0 (pos. 7,2), Wilrijk 288/2, Hoboken 111/3; take-away 563/1. Voor hun eigen termen: pizza berchem pos. 10,4 (103 vert., was 9), pizza edegem 11,1 (93), pizza antwerpen zuid 8,2, pizzeria zuid 5,3, halal pizza antwerpen 3,9. Meer vertoningen, positie nog rond 8–11: ze worden nu aan veel meer zoekers getoond, maar nog onderaan pagina 1. **Maps rank grid herhaald (zie hieronder): gemiddeld 6,9 → 4,4, 6× top 3 (was 3), Berchem 20 → 3, Wilrijk 5 → 1, Hoboken 3 → 1.** Analytics (vs 5 okt–1 nov): **106 sessies Google organisch (71, +49%)**, 57 direct (63), **27 via ChatGPT (10)**, 2 via sociale media. Conversies (pas gemeten sinds 18/11, 12 d): 39× bestel_klik, 6× bellen, **0× bestelling_betaald** — de meting in de code klopt (order.html?betaald=…), dus ofwel geen online betaalde bestellingen in die 12 dagen, ofwel enkel klanten die cookies weigerden; eigenaar vergelijkt met de kassa. Windsor opgezegd/geblokkeerd; alles via OpenSEO (gratis). Google Ads niet gestart. **Volgende stap**: backlog #4, order.html laat "pizza bestellen antwerpen" (pos. 7,9) in de eerste alinea beantwoorden; en de buurtpagina's met rust laten, ze bewegen. |
| 15/12/2026 | 17 nov – 14 dec (28 d), Search Console en Analytics via OpenSEO | 179 | 10.162 | 5,1 | 205 sessies (28 d) | Klikken gelijk (179 → 179); per week 40 → 49 → 53 → 37. Vertoningen +20% (8.492 → 10.162). Merk ≈ 40 klikken; niet-merk ≈ 30: pizza abdijstraat 7 (pos. 2,4), beste pizza antwerpen 2 (36 vert., pos. 5,6; was 2,2), pizza antwerpen 2 (377 vert., pos. 5,5), pizza bestellen antwerpen 2 (75 vert., pos. 6,5; was 7,9), pizza kiel 2 (pos. 4,2), restaurants abdijstraat 2, pizzeria hoboken 1, take away edegem 1. Nieuw: new york pizza antwerpen (20 vert., pos. 6), halal bestellen antwerpen (26, pos. 9). Zonder klik op pagina 1: pizza near me 301 (pos. 1,7), pizzeria antwerpen 399 (pos. 5,4), pizza hoboken 134 (pos. 3,7). **Nieuwe pagina's samen 33 klikken (was 24)**: halal 13 (986 vert.), **Edegem 7 (was 2)**, Zuid 6 (was 2), Hoboken 4, take-away 2 (838 vert.), Wilrijk 1, Berchem 0 (633 vert., pos. 8,0). Eigen termen: pizza berchem 171 vert. pos. 10,8; pizza edegem 158 pos. 11,9; pizza antwerpen zuid 60 pos. 11,3; pizzeria wilrijk 50 pos. 11,3; pizza halal 73 pos. 8,7. Vertoningen groeien door, posities blijven rond 8–12. Analytics (vs 18 okt–15 nov): 113 sessies Google organisch (76, +49%), 62 direct (46), 20 via ChatGPT (21), 6 verwijzend, 2 sociaal. Conversies 30 nov–14 dec: **83× bestel_klik (was 39)**, 4× bellen (6), **0× bestelling_betaald (tweede periode op rij 0)**. **Oorzaak gevonden: de webshop staat online UIT.** De live site meldt via /api/menu `online: false, delivery: false, pickup: true` en toont op order.html de banner "Online bestellen is even niet mogelijk. Bel ons…". Sinds minstens 18/11 zijn alle online bestellingen onmogelijk, terwijl de bezoekers via Google +49% zijn en de bestelklikken verdubbelen. Schakelaar staat in beheer.html / de kassa (PR #103, #133). **Volgende stap: eigenaar zet "online bestellen" (en levering) weer aan, of bevestigt dat het bewust uitstaat.** Daarna pas verder met backlog #4. Google Ads niet gestart. |

### Maps-bereik, herhaling 30/11/2026 (via OpenSEO, ±10 credits)

Zelfde instellingen als op 18/10 ("pizza antwerpen", 3×3, 3 km):

| | west | midden | oost |
|---|---|---|---|
| noord | 6 (was 7) | 19 (was –) | – (was –) |
| midden | **1** (was 3) | **1** | **3** (was 20) |
| zuid | **1** (was 10) | **1** (was 5) | 3 (was 2) |

Gevonden op 8 van 9 punten (was 7), gemiddeld 4,4 (was 6,9), 6× top 3 (was
3×). Grootste winst: Berchem (oost) van 20 naar 3, Wilrijk (zuid) van 5 naar 1,
Hoboken (west) van 3 naar 1. Enkel het noordoosten (Borgerhout/Deurne) blijft
buiten de top 20. Volgende herhaling: 1 februari 2027.

### Maps-bereik en reviews (18/10/2026, via OpenSEO)

**Rank grid** voor "pizza antwerpen" in Google Maps, 3×3 punten met 3 km
tussenruimte rond de zaak (positie van La Mia per zoekpunt; "–" = niet in de
top 20):

| | west | midden | oost |
|---|---|---|---|
| noord (centrum / Linkeroever / Borgerhout) | 7 | – | – |
| midden (Hoboken / **zaak** / Berchem-Mortsel) | 3 | **1** | 20 |
| zuid (Hemiksem / Wilrijk / Edegem) | 10 | 5 | 2 |

Gevonden op 7 van 9 punten, gemiddeld 6,9, 3× top 3. Sterk naar het zuiden
(Wilrijk, Edegem, Hoboken); zwak naar het oosten (Berchem) en onzichtbaar in
het stadscentrum. Berchem heeft 480 zoekopdrachten/maand: daar reviews en de
buurtpagina op inzetten. Herhalen bij de check van 1 december (zelfde
instellingen, ±10 credits).

**Reviews** (50 nieuwste, apr–okt 2026, totaal 271, score 4,7): 37× 5 sterren,
13× 1–2 sterren. Maar 2 van de 50 beantwoord (beide op 15/10). Negatief gaat
over: verbrande pizza's en terugbetaling (cluster 11/04), te weinig beleg
t.o.v. de foto's (14/08, uitgebreid), lange wachttijd bij levering, vroeger
dicht dan aangegeven (09/06, uren klopten toen niet; sinds 18/10 wel). Positief:
vriendelijk personeel, deeg, Godfather en penne-pizza, decor, halal. Veel
reviews bevatten enkel "Top" zonder tekst, en één reviewer noemt ze nep: vraag
klanten om een zin met gerecht en buurt. Actie: elke review beantwoorden
(ook de oude), eerst de 1-sterren.
