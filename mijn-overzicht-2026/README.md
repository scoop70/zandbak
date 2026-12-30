# Fotowaaier

Webapp die foto's als een waaier van instantfoto's toont en er een MP4 voor Instagram van maakt.
Alles draait in de browser: geen server, geen build-stap, geen externe verzoeken.

**Starten:** zet de map op een webserver (GitHub Pages, Netlify) of lokaal: `python3 -m http.server` en open `http://localhost:8000`.
Dubbelklikken op `index.html` is niet genoeg: HEIC omzetten vereist http(s), en delen op een telefoon vereist https.

| Bestand | Inhoud |
| --- | --- |
| `js/engine.js` | Waaier, overgangen, achtergronden en kaarten. `poses()` levert één matrix per kaart, gebruikt als CSS-transformatie én in de video |
| `js/photos.js` | Inlezen, verkleinen (max. 1600 px), HEIC, EXIF-datum, IndexedDB, voorbeeldfoto's |
| `js/export.js` | Frames tekenen en coderen (30 fps, H.264) |
| `js/app.js` | Interface |

**Waarom geen FFmpeg.wasm?** Dat is ruim 30 MB downloaden, en de snelle variant vraagt speciale serverheaders (COOP/COEP).
`h264-mp4-encoder` is 118 KB, codeert in meerdere web workers en gebruikt de encoder van het apparaat als die sneller is.

**Aanpassen**
- Nieuwe achtergrond: voeg een functie `(x, y, o) => …` toe aan `PATTERNS` en een naam aan `BACKGROUNDS`.
- Kwaliteit: `quantizationParameter` in `js/export.js` (lager is scherper en groter).
- Maximum aantal foto's (60): `MAX_PHOTOS` in `js/photos.js`.

**Browsers:** Safari/iOS 16.4, Chrome 91, Firefox 113 of nieuwer. De video heeft geen geluidsspoor.

Licenties: `vendor/LICENSES.txt` en `fonts/LICENSE.txt`.
