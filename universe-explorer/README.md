# Universe Explorer – 3D-atlas van eigen astrofoto's

Interactieve 3D-weergave van het heelal met de **aarde als oorsprong**. Eigen astrofoto's staan als
zwevende beeldpanelen op hun werkelijke positie (RA/Dec J2000 + afstand in lichtjaren).

## Starten

Statische site, geen build-stap. `fetch()` van de JSON werkt niet via `file://`, dus gebruik een lokale webserver:

```bash
cd universe-explorer
python3 -m http.server 8000     # open http://localhost:8000
```

GitHub Pages: map ongewijzigd publiceren (alle paden zijn relatief; Three.js r170 staat in `vendor/`).
Direct naar een object: `index.html#m42`, `#m31`, `#maan` …

## Structuur

| Pad | Inhoud |
|---|---|
| `data/objects.json` | Dataset: objecten, coördinaten, afstanden, bronnen, foto-metadata |
| `images/` | Astrofoto's, volledig beeld (niet bijgesneden; M31 verliesarm PNG→JPEG) |
| `js/astro.js` | Coördinaattransformaties (equatoriaal ↔ galactisch ↔ 3D), radiale schaal, maanpositie, opmaak |
| `js/entities.js` | Object → fotopaneel, label, zichtlijn; ware hoekgrootte + optionele vergroting |
| `js/scenery.js` | Achtergrondhemel, aarde, schematische Melkweg, afstandsringen |
| `js/ui.js` | Objectlijst, informatiepaneel |
| `js/main.js` | Renderlus, camera-vluchten, planetariummodus, generalisatie (declutter) |

## Coördinaten en schaal

* **Assen**: +y = hemelnoordpool, +x = RA 0h, −z = RA 6h. In lineaire modus is 1 eenheid = 1 lichtjaar.
* **Lineair** = astronomisch correct. **Logaritmisch** (`r = 1000·log10(1+d)`) vervormt alleen de radiale
  afstand; richting en hoekgrootte vanaf de aarde blijven exact (te vergelijken met een bewust gekozen kaartprojectie).
* Panelen hebben op ware schaal de breedte `2·d·tan(fov/2)`. "Panelen vergroten" geeft ze een minimale
  schermgrootte (zoals puntsymbolen in een GIS) – de positie verandert daarbij nooit.
* Overlappende panelen worden gegeneraliseerd tot punten; `+N` telt de verborgen objecten. Klik op `+N` om
  in te zoomen (stapsgewijs, zoals MarkerCluster): in 3D tot het verst verwijderde lid losraakt, in
  'Vanaf aarde' door de beeldhoek te verkleinen. Vergrote panelen hebben een vaste schermgrootte.
* Oriëntatie: het paneel kijkt naar de aarde, noord boven, oost links; `paUpDeg` draait de foto zodat
  de bovenrand naar die positiehoek wijst.

## Galerij "Gemaakt met DWARF 3"

De linkerkolom toont thumbnails van opnamemomenten (`gallery.items` in `data/objects.json`).
Klik opent een popup; bladeren met ‹ › , pijltjestoetsen of vegen, sluiten met Esc of ×.
Nieuwe foto toevoegen: volledige foto in `images/dwarf3/`, thumbnail (270×360) in `images/dwarf3/thumbs/`, en

```json
{ "src": "images/dwarf3/naam.jpg", "thumb": "images/dwarf3/thumbs/naam.jpg", "originalFile": "IMG_0000.jpeg", "caption": "…" }
```

## Nieuw object toevoegen

1. Zet de foto in `images/`.
2. Voeg een object toe aan `data/objects.json`:

```json
{
  "id": "m57", "kind": "nebula", "name": "Ringnevel", "catalog": ["M57", "NGC 6720"],
  "type": "Planetaire nevel", "constellation": "Lier (Lyra)",
  "ra": 283.3963, "dec": 33.0292,
  "distanceLy": 2570, "distanceRange": [2400, 2700], "distanceSource": "Gaia DR3-parallax",
  "description": "…",
  "photos": [{ "src": "images/m57.jpg", "originalFile": "IMG_1234.jpeg", "fovDeg": 2.93, "paUpDeg": 0, "estimated": true }]
}
```

`kind`: `nebula`, `cluster`, `galaxy`, `reference`, `moon`, `sun` (maan en zon: positie wordt berekend voor het moment van openen). Meerdere foto's van één object horen in dezelfde `photos`-lijst.

**Tip – plate-solving**: upload de foto naar astrometry.net. De oplossing geeft RA/Dec van het
beeldcentrum, de pixelschaal (→ `fovDeg` = breedte_px × schaal / 3600) en de oriëntatie
("up is … degrees E of N" → `paUpDeg`). Dan vervalt `"estimated": true`.

## Bekende beperkingen (basisversie)

* Beeldvelden en oriëntaties zijn grotendeels geschat (gemarkeerd in de app). M13 en M31 zijn
  bepaald uit sterpatronen (NGC 6207 resp. M110).
* Twee sterrenstelsel-foto's zijn nog niet geïdentificeerd en staan daarom niet in de ruimte.
* De Melkweg is schematisch; alleen afstand tot het centrum en oriëntatie van het vlak zijn reëel.
* Zon en maan staan op hetzelfde moment: de datum het dichtst bij de openingsdatum met dezelfde maanfase als de gekozen maanfoto (`elongationDeg`). Maanfoto's met `litLimbCwDeg` worden gedraaid zodat de verlichte rand naar de zon wijst. Maan ~0,3°, zon ~0,01° nauwkeurig.
