# Velapi Golf Ginko: digitale gastengids

Statische one-page website in vijf talen (nl, en, de, fr, es), zonder build-stap of externe afhankelijkheden.
Zet deze map op een webserver (GitHub Pages, Netlify, eigen hosting) en open `index.html`.

| Wat | Waar |
| --- | --- |
| Alle teksten, per taal | `js/i18n.js` |
| Wifi, airco-video, reviewlinks | `js/config.js` |
| Kleuren en lettertypen | `:root` bovenaan `css/style.css` |
| Foto's (webp) | `img/` |

**Tekst wijzigen:** pas de sleutel aan in alle vijf talen in `js/i18n.js`. De Nederlandse tekst in `index.html`
is de versie voor bezoekers en zoekmachines zonder JavaScript; wijzig die mee.

**Taalkeuze:** `?lang=de` in de URL gaat voor, daarna de opgeslagen keuze (localStorage), daarna de browsertaal,
en anders Nederlands. `?lang=` is ook handig voor een QR-code per taal.

**Bij publicatie:** maak `og:image` in `index.html` een volledige URL (`https://…/img/pool-1.webp`) voor
voorbeelden op WhatsApp en Facebook. Canonical- en hreflang-links volgen het domein automatisch.

**Lettertypen:** The Seasons, Sofia Pro en Adorn Pomander uit de PDF vragen een weblicentie. Gebruikt zijn de vrije
tegenhangers Cormorant, Outfit en Mea Culpa (SIL OFL, zie `fonts/LICENSE.txt`).

**Dummygegevens:** het adres, het telefoonnummer van de sleutelhouder en de garage-instructies zijn voorbeeldteksten.
Vervang ze in `js/i18n.js` (`hero.address`, `parking.*`) en in `index.html` (telefoonnummer en Google Maps-link).
Deze repository is openbaar: zet er alleen echte gegevens in als iedereen die mag lezen.
