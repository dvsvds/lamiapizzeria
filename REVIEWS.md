# Reviewbot — automatisch antwoorden op Google-reviews

De reviewbot draait mee in het systeem (`server.js`) op Railway. Hij:

1. haalt **elk uur** de nieuwe reviews van je Google Bedrijfsprofiel op;
2. laat **Claude** voor elke onbeantwoorde review een **Nederlands** antwoord
   schrijven: persoonlijk, met de voornaam, en ingaand op wat de klant schrijft;
3. zet die antwoorden als **concept** klaar in **`/reviews.html`** (knop
   **⭐ Reviews** in het beheer). Daar kun je ze aanpassen, plaatsen, opnieuw
   laten schrijven of overslaan;
4. plaatst antwoorden op **4- en 5-sterrenreviews** desgewenst **automatisch**
   (knop **🤖 Automatisch plaatsen**, staat standaard **uit**). Reviews met
   1–3 sterren wachten **altijd** op jou.

Automatisch plaatsen geldt enkel voor reviews die binnenkomen **nadat** je het
aanzet. Oude onbeantwoorde reviews komen als concept in de lijst; die plaats je
zelf.

Wat Claude nooit doet: kortingen of terugbetalingen beloven, dingen verzinnen
die niet in de review staan, of in discussie gaan. Bij een slechte review biedt
hij excuses aan en vraagt hij de klant te bellen op 03 644 23 31. De regels
staan in `lib/reviewbot.js` (`SYSTEM`) en zijn makkelijk aan te passen.

## Eenmalig instellen

### Stap 1 — Toegang tot de Google Business Profile API aanvragen

Google geeft deze API niet zomaar vrij; je moet toegang aanvragen. Dat duurt
meestal enkele dagen tot een paar weken.

1. Ga naar **console.cloud.google.com** en maak een project aan (bv.
   `lamia-reviews`).
2. Vraag toegang aan via het formulier op
   **developers.google.com/my-business/content/prereqs** ("Request access to
   the API"). Gebruik het e-mailadres dat eigenaar is van het Bedrijfsprofiel en
   vul het projectnummer van stap 1 in.
3. Na goedkeuring: zet in het project deze API's aan (**APIs & Services →
   Library**):
   - *Google My Business API*
   - *My Business Account Management API*
   - *My Business Business Information API*

### Stap 2 — Een OAuth-client maken

1. **APIs & Services → OAuth consent screen**: type *External*, vul naam en
   e-mail in, voeg jezelf toe als testgebruiker. Zet de app daarna op
   **In production**. Zolang hij in *Testing* staat, verloopt de koppeling na
   7 dagen.
2. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   type **Desktop app**. Noteer de *Client ID* en het *Client secret*.

### Stap 3 — Koppelen (op je eigen computer, met Node 22)

```bash
GOOGLE_CLIENT_ID=xxx GOOGLE_CLIENT_SECRET=yyy node tools/google-koppelen.js
```

Open de link, log in met het Google-account van het Bedrijfsprofiel en klik
**Toestaan**. Het script print vijf regels (`GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GBP_ACCOUNT_ID`,
`GBP_LOCATION_ID`).

### Stap 4 — Claude-sleutel

Maak een API-sleutel aan op **platform.claude.com** (Settings → API keys) en
zet er wat tegoed op. Eén antwoord kost ongeveer een cent.

### Stap 5 — Op Railway zetten

Plak bij **Railway → je service → Variables**:

| Variabele | Waarde |
|---|---|
| `GOOGLE_CLIENT_ID` | uit stap 3 |
| `GOOGLE_CLIENT_SECRET` | uit stap 3 |
| `GOOGLE_REFRESH_TOKEN` | uit stap 3 (geheim houden!) |
| `GBP_ACCOUNT_ID` | uit stap 3 |
| `GBP_LOCATION_ID` | uit stap 3 |
| `ANTHROPIC_API_KEY` | uit stap 4 (geheim houden!) |

Optioneel:

| Variabele | Betekenis | Standaard |
|---|---|---|
| `REVIEW_POLL_MINUTES` | hoe vaak ophalen (min. 10) | `60` |
| `REVIEW_AUTO_MIN_STARS` | vanaf hoeveel sterren automatisch plaatsen | `4` |
| `REVIEW_MAX_DRAFTS` | max. nieuwe concepten per ronde | `15` |
| `REVIEW_MODEL` | Claude-model | `claude-opus-5-5` |

Railway herstart vanzelf. In de logs zie je dan
`reviewbot: aan (elke 60 min …)`.

### Stap 6 — Testen

Open `/reviews.html`, log in met de beheer-PIN en klik **↻ Nu ophalen**. Lees
de eerste concepten na. Als ze goed zijn, zet je **🤖 Automatisch plaatsen** aan.

## Problemen

| Melding | Oplossing |
|---|---|
| `Google-login mislukt … invalid_grant` | De koppeling is verlopen of ingetrokken. Doe stap 3 opnieuw en vervang `GOOGLE_REFRESH_TOKEN`. Staat de app nog op *Testing* (stap 2)? |
| `Google 403` / `quota` | De API-toegang (stap 1) is nog niet goedgekeurd, of de API's staan niet aan. |
| `Google 404` | `GBP_ACCOUNT_ID` of `GBP_LOCATION_ID` klopt niet. |
| `Claude 401` | `ANTHROPIC_API_KEY` klopt niet. |
| `Claude 400 … credit` | Tegoed op platform.claude.com is op. |
