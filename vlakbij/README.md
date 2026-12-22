# VLAKBIJ – Ontdek de bijzondere verhalen om je heen

Mobiele webapp die op basis van je GPS-locatie verrassende weetjes zoekt **binnen 20 km** en er direct een
Instagram-tekst van maakt, die je kunt kopiëren en plakken.

## Snel starten

```bash
cd vlakbij
npm install
export ANTHROPIC_API_KEY=sk-ant-...   # optioneel: zonder sleutel draait de app in sjabloonmodus
npm start                             # → http://localhost:8080
```

> GPS werkt in browsers alleen via **https** (of `localhost`). Test je op je telefoon, zet de server dan
> achter https (bijv. Caddy, Cloudflare Tunnel, Render, Fly.io).

## Hoe het werkt

```
GPS (Geolocation API)
  └─► Nominatim reverse geocoding ............ plaats/wijk bovenaan
  └─► Wikipedia geosearch (nl + lokale taal + en; 7 zoekcirkels van 10 km = 20 km, max 500 per cirkel)
  └─► (uit) Wikidata-personen – zie "Personen staan uit"
  └─► OpenStreetMap Overpass (around:20000) .... bijzondere horeca/uitgaansplekken (± 1 op 4 weetjes)
        │
        ▼
  Kandidaten scoren (verrassing ↑, saaie onderwerpen zoals stations/sportclubs/lijsten ↓,
  artikellengte, afstand) → gewogen willekeurige keuze, al getoonde weetjes overgeslagen
        │
        ▼
  Server haalt zelf de volledige artikeltekst op → Claude kiest het meest verrassende,
  plaatsgebonden feit en schrijft de Instagram-tekst (structured output, JSON-schema)
        │
        ▼
  Controle: het "citaat" dat Claude opgeeft moet letterlijk in de bron staan,
  anders wordt het weetje afgekeurd en volgt de volgende kandidaat
```

### Zoekgebied van 20 km
Wikipedia-geosearch zoekt per keer maximaal **10 km** rond een punt (en geeft max. 500 resultaten). Voor een straal
van 20 km zoekt de app daarom in **7 cirkels van 10 km**: één in het midden en zes in een ring op √3 × 10 ≈ 17,3 km
(om de 60°). Die afstand is precies zo gekozen dat de 20 km-cirkel volledig gedekt is (zie `coverCenters` in
`core.js` en de test die dat narekent). Resultaten worden op `pageid` ontdubbeld en daarna opnieuw op afstand gefilterd.
Overpass (`around:20000`) kan 20 km in één keer.
Dichterbij weegt iets zwaarder: −0,07 punt per km.

### Uitgaanstips uit OpenStreetMap
Overpass-query (straal 20 km, ketens met `brand`/`brand:wikidata` eruit):
`amenity ∈ {restaurant, cafe, bar, pub, biergarten, nightclub}`, `craft ∈ {brewery, distillery, winery}` en `microbrewery=yes`.

Een plek komt alleen in aanmerking als hij **bijzonder** is volgens de tags (score ≥ 2,5):

| Kenmerk (OSM-tag) | Punten |
|---|---|
| `wikipedia` / `wikidata` | +4 |
| `ref:rce` (rijksmonument) of `heritage` | +3 |
| bijzonder gebouw: `building`/`man_made`/`historic` = molen, kerk, kapel, fort, kasteel, vuurtoren, watertoren, schip, station, boerderij … of `floating=yes` | +3 |
| `start_date` vóór 1900 (+2) of vóór 1950 (+1) | +1/+2 |
| `craft=brewery/distillery/winery`, `microbrewery=yes` | +2 |
| naam met molen/fort/sluis/veer/herberg/oude … | +1,5 |

Heeft de plek een `wikipedia`-tag, dan is dat artikel de brontekst; anders schrijft Claude alleen op basis van de
OSM-gegevens (de server haalt het object zelf op via Overpass). De kaart toont soort, keuken, openingstijden
en website uit OSM.

### Beoordelingen en Michelinsterren
OpenStreetMap heeft geen beoordelingen, dus `/api/rating` haalt ze elders op. Naam en ligging komen daarbij uit
OSM zelf (de client stuurt alleen `osmType` + `osmId`):

| Bron | Wanneer | Hoe wordt gecontroleerd |
|---|---|---|
| **Google Places API (New)**, Text Search | `GOOGLE_PLACES_API_KEY` ingesteld | Resultaat moet binnen 300 m van het OSM-punt liggen én een overeenkomende naam hebben |
| **Claude met webzoeken** (`web_search`) | anders, als de AI aan staat | Cijfer telt alleen als de bron-URL echt in de zoekresultaten zat; Michelinsterren alleen met een gevonden `guide.michelin.com`-pagina |

Niets gevonden of niet te controleren → geen rating op de kaart. De beoordeling laadt los van de tekst
("Beoordeling zoeken…") en komt ook in de gekopieerde tekst, bijv. `⭐ 4,6 van 5 op Google (1.234 beoordelingen)`.
Google-gegevens bewaart de app kort (6 uur), in lijn met de voorwaarden van Google Maps Platform; toon bij
gebruik van Google ook hun naamsvermelding (staat op de kaart als "volgens Google"). Michelinsterren geeft
Google niet; die komen alleen via webzoeken.

### Variatie: eerst een categorie, dan een verhaal
Bronnen verschillen sterk in omvang. Daarom kiest de app
eerst een **categorie** en pas daarna een verhaal daarbinnen (`categoryOf` / `pickCategory` in `core.js`):

| Categorie | Kans-gewicht |
|---|---|
| Natuur & landschap, Gebouwen & techniek | 1,2 |
| Legendes, Rampen & misdaad, Oorlog, Archeologie, Overig | 1 |
| Dorpen, straten & namen | 0,9 |
| Personen | 0 (uit) |

Alleen categorieën met nog ongeziene verhalen doen mee, en dezelfde categorie als de vorige krijgt een kwart van
zijn kans. Uitgaanstips staan hier los van (± 1 op 4). Elke categorie komt zo op 11–15%.

### In het buitenland
Buiten Nederland en België zoekt de app in de Nederlandse, de lokale (bv. Spaanse) én de Engelse Wikipedia.
Zonder AI gebruikt hij alleen artikelen met een "verrassende" zin; de signaalwoorden daarvoor bestaan in het
Nederlands, Engels, Spaans, Duits, Frans, Italiaans en Portugees (*más antiguo*, *leyenda*, *oldest*, *legend*, …).
Na 3 mislukte pogingen gaat een soepelere drempel gelden (een zin met een jaartal volstaat), zodat er altijd iets
komt als er bronnen zijn. Let op: zonder AI blijft de brontekst in de oorspronkelijke taal; met de server en
Claude wordt het weetje in het Nederlands geschreven.

### Personen staan uit
Weetjes over personen komen niet voor: de Wikidata-query naar mensen die hier geboren zijn wordt niet meer
uitgevoerd, en Wikipedia-artikelen over mensen worden overgeslagen (`isPersonArticle`: beroep in de beschrijving,
zoals "kunstschilder" of "politicus", of levensjaren als "(1850-1920)"). Terugzetten: `INCLUDE_PEOPLE = true` en
`persoon` een gewicht geven in `public/js/core.js`.

### Betrouwbaarheid
- **Alleen de brontekst**: het model krijgt uitsluitend het Wikipedia-artikel en mag niets toevoegen.
- **Citaatcontrole**: elk weetje heeft een letterlijk citaat uit de bron; staat dat er niet in, dan wordt het weetje afgekeurd.
  Het citaat staat in de kaart onder *“Waar komt dit vandaan?”*.
- **Label per weetje**: `Feit`, `Onzeker` (bron zegt *vermoedelijk/zou*), `Legende` (sage/overlevering) of `Persoon`.
- **Bronlink** naar het artikel bij elk weetje, en de bron staat ook onder de gekopieerde tekst.
- **Sjabloonmodus** (zonder API-sleutel of als de AI faalt): de tekst bestaat uit letterlijke zinnen uit de bron
  met een vaste opening, vraag en hashtags. Zo wordt er nooit iets verzonnen.

### Kosten, limieten en cache
| Wat | Waar | Duur |
|---|---|---|
| Geosearch-resultaten per ~1 km-cel | browser (localStorage) | 3 dagen |
| Artikeltekst | browser 1 dag, server 1 dag | |
| Plaatsnamen (Nominatim) | browser 30 dagen, server 7 dagen | max. 1 verzoek/s naar Nominatim |
| Horeca (Overpass) per cel | browser | 3 dagen; server max. 1 verzoek/s naar Overpass |
| Gemaakte weetjes | server | 7 dagen |
| Beoordelingen | browser + server | Google 6 uur, webzoeken 7 dagen; max. 10 opzoekingen/min per IP |
| Rate limit | server | 20 weetjes/min per IP, 30 geocodes/min per IP |

Het volgende weetje wordt alvast op de achtergrond voorbereid, zodat **Opnieuw** meestal direct reageert.

## Configuratie (omgevingsvariabelen)

| Variabele | Standaard | Betekenis |
|---|---|---|
| `ANTHROPIC_API_KEY` | – | Sleutel voor de Claude API. Zonder sleutel: sjabloonmodus. |
| `VLAKBIJ_MODEL` | `claude-opus-5-5` | Claude-model |
| `VLAKBIJ_EFFORT` | `low` | `low`/`medium`/`high`: hoger = zorgvuldiger keuze, maar trager en duurder |
| `VLAKBIJ_AI` | – | `off` om AI uit te zetten |
| `GOOGLE_PLACES_API_KEY` | – | Optioneel: ratings via Google Places (kosten per opzoeking, zie Google) |
| `VLAKBIJ_RATINGS` | – | `off` om ratings via webzoeken uit te zetten |
| `PORT` | `8080` | Poort |
| `VLAKBIJ_USER_AGENT` | `Vlakbij/1.0 …` | User-Agent richting Wikipedia/Nominatim (zet hier liefst je contactgegevens) |

### Eigen Claude-sleutel (zonder server)
Op GitHub Pages draait geen server. Via **✨ Nederlandse tekst met Claude** (onderaan de app) kun je een eigen
Anthropic API-sleutel invullen. De app roept Claude dan rechtstreeks aan vanuit de browser
(`public/js/claude-direct.js`) met precies dezelfde opdracht als de server (`public/js/prompt.js`): vertalen naar
het Nederlands, kort en bondig (40–80 woorden), en een letterlijk citaat uit de bron dat wordt gecontroleerd.

- De sleutel staat alleen in de localStorage van dat apparaat en gaat alleen naar `api.anthropic.com`.
- Kosten ca. 2–3 cent per weetje (effort `low`); elk resultaat wordt 7 dagen bewaard, dus niet twee keer betaald.
- Foute sleutel of tegoed op → melding, en de app valt terug op teksten letterlijk uit de bron.
- Gebruik bij voorkeur een aparte sleutel met een bestedingslimiet.

### Alleen de frontend hosten (bijv. GitHub Pages)
Online via GitHub Pages: **https://scoop70.github.io/zandbak/vlakbij/** (elke push naar `main` wordt automatisch gepubliceerd; zonder server draait de app daar in sjabloonmodus).

`public/` is een statische site. Zonder bereikbare server praat hij rechtstreeks met Wikipedia, Wikidata en
Nominatim (die ondersteunen CORS) en gebruikt hij sjabloonteksten. Draait de server ergens anders, vul dan in
`public/config.js` `window.VLAKBIJ_API_BASE` in. Voor AI-teksten is de server nodig, zodat de API-sleutel nooit in de browser komt.

## Projectstructuur

```
server.js            Node-server: statische bestanden + /api/health, /api/geocode/*, /api/weetje, /api/rating
server/ai.js         Claude-aanroep via de SDK (server)
public/js/prompt.js  gedeelde opdracht aan Claude: prompt, JSON-schema, citaatcontrole
public/js/claude-direct.js  Claude vanuit de browser met eigen sleutel (GitHub Pages)
server/ratings.js    beoordelingen: Google Places of Claude-webzoeken, met bron- en locatiecontrole
server/util.js       cache, rate limiter, throttle
public/index.html    interface
public/styles.css    vormgeving (mobile-first)
public/js/app.js     app-logica: locatie, kandidaten, weetjes, kopiëren
public/js/wiki.js    bronnen: Wikipedia, Wikidata (browser + Node)
public/js/osm.js     bron: OpenStreetMap/Overpass – bijzondere horeca, scoring, feitentekst
public/js/core.js    pure functies: afstand, scoring, tekst, sjabloon, verificatie
public/js/store.js   localStorage-cache en "al gezien"-lijst
test/                node:test, met nagebootste bronnen en een nagebootste Claude
```

```bash
npm test
```

## Uitbreidingsideeën
- Extra bronnen: Rijksmonumentenregister (RCE linked data), Erfgoedkaart, Waarneming.nl, Delpher-krantenknipsels.
- Kaartweergave (MapLibre) met alle kandidaten en de 20 km-buffer.
- Instagram-afbeelding genereren (canvas) met foto, kop en locatie.
- Voorkeuren: alleen natuur, alleen oorlog, alleen legendes.
