# VLAKBIJ – Ontdek de bijzondere verhalen om je heen

Mobiele webapp die op basis van je GPS-locatie verrassende weetjes zoekt **binnen 10 km** en er direct een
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
  └─► Wikipedia geosearch (nl + lokale taal + en, r = 10 km, max 500 per taal)
  └─► Wikidata SPARQL wikibase:around ......... personen geboren in plaatsen binnen 10 km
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
| Personen (Wikidata) per cel | browser | 7 dagen |
| Artikeltekst | browser 1 dag, server 1 dag | |
| Plaatsnamen (Nominatim) | browser 30 dagen, server 7 dagen | max. 1 verzoek/s naar Nominatim |
| Gemaakte weetjes | server | 7 dagen |
| Rate limit | server | 20 weetjes/min per IP, 30 geocodes/min per IP |

Het volgende weetje wordt alvast op de achtergrond voorbereid, zodat **Opnieuw** meestal direct reageert.

## Configuratie (omgevingsvariabelen)

| Variabele | Standaard | Betekenis |
|---|---|---|
| `ANTHROPIC_API_KEY` | – | Sleutel voor de Claude API. Zonder sleutel: sjabloonmodus. |
| `VLAKBIJ_MODEL` | `claude-opus-5-5` | Claude-model |
| `VLAKBIJ_EFFORT` | `low` | `low`/`medium`/`high`: hoger = zorgvuldiger keuze, maar trager en duurder |
| `VLAKBIJ_AI` | – | `off` om AI uit te zetten |
| `PORT` | `8080` | Poort |
| `VLAKBIJ_USER_AGENT` | `Vlakbij/1.0 …` | User-Agent richting Wikipedia/Nominatim (zet hier liefst je contactgegevens) |

### Alleen de frontend hosten (bijv. GitHub Pages)
`public/` is een statische site. Zonder bereikbare server praat hij rechtstreeks met Wikipedia, Wikidata en
Nominatim (die ondersteunen CORS) en gebruikt hij sjabloonteksten. Draait de server ergens anders, vul dan in
`public/config.js` `window.VLAKBIJ_API_BASE` in. Voor AI-teksten is de server nodig, zodat de API-sleutel nooit in de browser komt.

## Projectstructuur

```
server.js            Node-server: statische bestanden + /api/health, /api/geocode/*, /api/weetje
server/ai.js         Claude-aanroep, prompt, JSON-schema, citaatcontrole
server/util.js       cache, rate limiter, throttle
public/index.html    interface
public/styles.css    vormgeving (mobile-first)
public/js/app.js     app-logica: locatie, kandidaten, weetjes, kopiëren
public/js/wiki.js    bronnen: Wikipedia, Wikidata (browser + Node)
public/js/core.js    pure functies: afstand, scoring, tekst, sjabloon, verificatie
public/js/store.js   localStorage-cache en "al gezien"-lijst
test/                node:test, met nagebootste bronnen en een nagebootste Claude
```

```bash
npm test
```

## Uitbreidingsideeën
- Extra bronnen: Rijksmonumentenregister (RCE linked data), Erfgoedkaart, Waarneming.nl, Delpher-krantenknipsels.
- Kaartweergave (MapLibre) met alle kandidaten en de 10 km-buffer.
- Instagram-afbeelding genereren (canvas) met foto, kop en locatie.
- Voorkeuren: alleen natuur, alleen oorlog, alleen legendes.
