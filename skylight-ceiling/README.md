# SKYLIGHT CEILING

Realtime plafondprojectie van het luchtruim boven je huis: vliegtuigen (ADS-B via RTL-SDR), sterren, sterrenbeelden, planeten, de maan en satellieten. Je bedient alles met een iPhone of iPad via het lokale wifi-netwerk.

![Projectie (demomodus rond SFO)](docs/projector-demo.png)

De software is **hardware-onafhankelijk**. Hij draait op elke computer of lokale server met Node.js 20+ (Windows, Linux en macOS; x86 en ARM). De RTL-SDR-decoder kan op dezelfde machine draaien, maar ook op een andere. Zonder ontvanger start Skylight automatisch in **demomodus**.

---

## Inhoud

1. [Architectuur](#architectuur)
2. [Snel proberen (zonder hardware)](#snel-proberen-zonder-hardware)
3. [Installatie](#installatie): [Linux](#linux) · [Windows](#windows) · [macOS](#macos)
4. [Netwerk & adressen](#netwerk--adressen)
5. [Starten, stoppen en autostart](#starten-stoppen-en-autostart)
6. [Configuratie](#configuratie)
7. [Bediening (iPhone/iPad)](#bediening-iphoneipad)
8. [Projector opstellen & kalibreren](#projector-opstellen--kalibreren)
9. [RTL-SDR, antenne & decoder](#rtl-sdr-antenne--decoder)
10. [Logging, status & foutmeldingen](#logging-status--foutmeldingen)
11. [Back-up & herstel](#back-up--herstel)
12. [Projectie & geodesie (voor GIS'ers)](#projectie--geodesie-voor-gisers)
13. [HTTP/WebSocket-API](#httpwebsocket-api)
14. [Projectstructuur & ontwikkeling](#projectstructuur--ontwikkeling)
15. [Probleemoplossing](#probleemoplossing)
16. [Bronnen & licenties](#bronnen--licenties)

---

## Architectuur

```
 ┌───────────────┐   1090 MHz   ┌──────────────┐  aircraft.json / SBS:30003  ┌────────────────────────────┐
 │ ADS-B-antenne │ ───────────▶ │ RTL-SDR USB  │ ──▶ readsb / dump1090-fa ──▶│  Skylight-server (Node.js) │
 └───────────────┘              └──────────────┘                             │  • bronkeuze + demo        │
                                                                             │  • tracking, sporen        │
     CelesTrak TLE ──(12 u, cache)──────────────────────────────────────────▶│  • SGP4-satellieten        │
     adsbdb.com (type/route, optioneel, cache) ─────────────────────────────▶│  • zon/maan/planeten       │
                                                                             │  • config.json + back-ups  │
                                                                             │  • mDNS: skylight.local    │
                                                                             └──────┬──────────┬──────────┘
                                                                     WebSocket /ws  │          │ HTTP /api
                                                     ┌──────────────────────────────┘          └───────────────┐
                                                     ▼                                                         ▼
                                     Beamer: http://skylight.local/            iPhone/iPad: /control   ·   /status
                                     (React + Canvas, 60 fps)                  (React, PWA)
```

| Onderdeel | Techniek |
|---|---|
| Frontend | React 19 + TypeScript, Vite |
| Rendering | HTML5 Canvas 2D: 60 fps, *dead reckoning* tussen updates, gloed per hoogteklasse |
| Backend | Node.js 20+ (TypeScript), Express 5 |
| Realtime | WebSockets (`ws`): vliegtuigen 1×/s, satellieten 1×/2 s, hemellichamen 1×/30 s, config direct |
| Decoding | readsb of dump1090-fa (extern), via `aircraft.json` of SBS/BaseStation |
| Astronomie | `astronomy-engine` (zon, maan + fase, planeten); sterren met eigen code (sterrentijd, precessie, refractie) |
| Satellieten | `satellite.js` (SGP4) met TLE-data van CelesTrak |
| Configuratie | `config/skylight.json` (persistent, gevalideerd, atomisch opgeslagen, automatische back-ups) |
| Lokale naam | eigen mDNS-responder (`multicast-dns`): `skylight.local` zonder router- of DNS-instellingen |

**Projectorbeeld (op basis van de referentiescreenshot):**
- Vliegtuigsilhouetten per type: straalvliegtuig, widebody, propeller of helikopter met draaiende rotor. Ze zijn gekleurd naar hoogte (oranje laag → geel → groen → blauw/paars hoog) en hebben een gloed.
- Labels: callsign, type, hoogte en snelheid, herkomst → bestemming met plaatsnaam, en de **aankomsttijd in de lokale tijd van de bestemming** met de resterende afstand. Labels ontwijken elkaar en hebben een verbindingslijntje.
- Vervagende vliegsporen, afstandsringen (stippellijnen) en een kompas. Gespiegeld (**O links**, zoals je omhoog kijkt) of als kaart.
- Start- en landingsbanen van vliegvelden binnen bereik (op ware breedte).
- Ruim 2000 sterren met B-V-kleur, 89 sterrenbeelden en namen van heldere sterren en planeten. De maan met fase, gericht naar de zon.
- Satellieten (ISS uitgelicht) met bewegingsrichting. Verlichte en verduisterde satellieten zijn te onderscheiden.
- Noodsquawk (7500/7600/7700) knippert rood. Een toestel dat je op de iPhone aantikt, krijgt een markering.
- Thema's: **nacht**, **rood** (nachtzicht) en **dag**. Optioneel een klok, een inforegel en "realistisch daglicht".

---

## Snel proberen (zonder hardware)

```bash
cd skylight-ceiling
npm ci
npm run build
npm run demo            # = node dist/server/index.js --demo
```

Open daarna `http://localhost/` (of `http://localhost:8088/` als poort 80 niet mag) en op je telefoon `http://<ip-van-computer>/control`.

Ontwikkelen met hot reload: `npm run dev`. De server draait dan op poort 8088 en Vite op 5173 (met proxy).

---

## Installatie

Vereisten: **Node.js 20 of hoger**, een RTL-SDR-stick (RTL2832U + R820T2/R860), een 1090 MHz-antenne, een beamer en een wifi-netwerk. Zonder stick werkt alles in demomodus.

### Linux

Getest op Debian/Ubuntu/Raspberry Pi OS. Fedora en Arch worden ondersteund via `dnf`/`pacman`.

```bash
git clone … && cd skylight-ceiling
./scripts/install-linux.sh --lat 52.0907 --lon 5.1214 --alt 5 --autostart --kiosk
```

| Optie | Betekenis |
|---|---|
| `--decoder readsb\|dump1090-fa\|none` | decoder installeren (standaard readsb via wiedehopf/adsb-scripts) |
| `--no-sdr` | geen RTL-SDR-driver/udev (bijv. als de decoder op een andere machine draait) |
| `--autostart` | systemd-service `skylight` inschakelen (start bij opstarten, herstart bij een crash) |
| `--kiosk` | Chromium/Firefox opent na inloggen schermvullend de projectie |
| `--lat/--lon/--alt` | waarnemerslocatie (WGS84; hoogte in meters) |
| `--port 80` | webpoort. Poort 80 werkt zonder root via `CAP_NET_BIND_SERVICE` |
| `--hostname skylight` | computernaam aanpassen (extra zekerheid voor `.local` via Avahi) |

Wat het script doet:
1. Node.js 22 LTS installeren (als dat nodig is).
2. `rtl-sdr` installeren, de DVB-T-driver blacklisten, udev-regels plaatsen en je toevoegen aan de groep `plugdev`.
3. De decoder installeren en er je locatie aan meegeven.
4. `npm ci` en de build draaien.
5. `config/skylight.json` aanmaken.
6. De systemd-unit, kiosk-autostart en firewallregels (ufw/firewalld) plaatsen.

### Windows

PowerShell **als Administrator**:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\install-windows.ps1 -Lat 52.0907 -Lon 5.1214 -Autostart -Kiosk
```

Dit installeert Node.js via winget, bouwt de app en maakt firewallregels aan (privénetwerk, TCP-poort + mDNS). Met `-Autostart` komt er een taak in Taakplanner (bij het opstarten, als SYSTEM, met herstart bij fouten). Met `-Kiosk` opent Chrome/Edge na het inloggen schermvullend.

RTL-SDR op Windows:
1. Installeer de **WinUSB**-driver met [Zadig](https://zadig.akeo.ie): *Options → List All Devices → Bulk-In, Interface (Interface 0) → WinUSB*.
2. Kies een decoder (zie [deploy/decoders/README.md](deploy/decoders/README.md)):
   - **WSL2 + usbipd-win + readsb**: beste ontvangst. Poort 30003 komt automatisch door naar Windows.
   - **dump1090 voor Windows** met `--net --net-http-port 8080`: Skylight leest `data.json` of SBS.
   - **Decoder op een andere computer** (bijv. een bestaande feeder): stel `sbsHost` in of geef de URL van de `aircraft.json`.

### macOS

Niet officieel ondersteund, maar het werkt: installeer Node 20+ (`brew install node`), draai `npm ci && npm run build && npm start` en gebruik een decoder op een andere machine of in Docker. macOS lost `.local`-namen zelf op.

---

## Netwerk & adressen

| Doel | Adres |
|---|---|
| Projector | `http://skylight.local` |
| Bediening | `http://skylight.local/control` |
| Status | `http://skylight.local/status` |

- **skylight.local**: de server beantwoordt zelf mDNS-vragen (RFC 6762) met de LAN-IP's van de computer. Je hoeft niets in te stellen in de router of DNS. iOS/iPadOS, macOS, Windows 10+ en Linux (Avahi/systemd-resolved) ondersteunen dit standaard. De naam stel je in onder `server.hostname`.
- **Poort 80** is standaard. Is die bezet of mag het niet (geen rechten), dan wijkt Skylight uit naar `server.fallbackPort` (8088) en meldt dat in het logboek. Het adres wordt dan `http://skylight.local:8088`.
- Werkt `.local` niet (sommige gastnetwerken blokkeren multicast)? Gebruik dan het IP-adres. Dat staat op `/status`, in het logboek en in de uitvoer van de installer. Een vast IP via een DHCP-reservering in de router is aan te raden.
- De verwerking gebeurt volledig op de computer/server. Projector en telefoon zijn alleen weergave en bediening. Je kunt meerdere projectors en telefoons tegelijk verbinden.

---

## Starten, stoppen en autostart

| Actie | Linux/macOS | Windows |
|---|---|---|
| Starten | `./scripts/skylight.sh start` | `.\scripts\skylight.ps1 start` of `scripts\skylight.cmd start` |
| Stoppen | `./scripts/skylight.sh stop` | `.\scripts\skylight.ps1 stop` |
| Herstarten | `… restart` | `… restart` |
| Status | `… status` | `… status` |
| Logboek volgen | `… logs` | `… logs` |
| Demomodus | `… demo` | `… demo` |
| Autostart aan/uit | `… enable` / `… disable` (systemd) | `… enable` / `… disable` (Taakplanner) |
| Rechtstreeks | `npm start` · `node dist/server/index.js [--config pad] [--port n] [--demo] [--no-mdns]` | idem |

De scripts gebruiken systemd of Taakplanner als die geïnstalleerd zijn, en anders een achtergrondproces met een pid-bestand (`var/skylight.pid`).

---

## Configuratie

Alle instellingen staan in **`config/skylight.json`**. Die wordt bij de eerste start aangemaakt vanuit `config/skylight.example.json`. Bijna alles pas je live aan via `/control`. Handmatig bewerken kan ook; herstart daarna.

Gedrag bij laden en opslaan:
- Onbekende sleutels en verkeerde types worden genegeerd, met een waarschuwing in het logboek.
- Waarden worden begrensd (bijv. `rangeKm` 2–600).
- Een onleesbaar bestand wordt bewaard als `*.broken-<tijd>` en Skylight start met standaardwaarden.
- Opslaan gebeurt atomisch (eerst naar een tmp-bestand, dan hernoemen). Een stroomstoring laat dus geen half bestand achter.

Een ander pad kies je met `--config <pad>` of `SKYLIGHT_CONFIG`. Cache, pid en logs gaan standaard naar `var/` en `logs/` (aan te passen met `SKYLIGHT_STATE_DIR`).

```jsonc
{
  "location": { "name": "Thuis", "lat": 52.0907, "lon": 5.1214, "altitudeM": 5, "timezone": "" },
  "server":   { "port": 80, "fallbackPort": 8088, "host": "0.0.0.0", "hostname": "skylight", "mdns": true },
  "source": {
    "type": "auto",                      // auto | readsb | sbs | demo
    "readsbPaths": ["/run/readsb/aircraft.json", "http://127.0.0.1:8080/data/aircraft.json", "…"],
    "sbsHost": "127.0.0.1", "sbsPort": 30003,
    "pollIntervalMs": 1000, "aircraftTimeoutS": 60, "demoFallback": true
  },
  "enrichment": { "online": true, "apiBase": "https://api.adsbdb.com/v0", "cacheDays": 30, "routePlausibility": true },
  "satellites": { "enabled": true, "tleUrls": ["https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=tle", "…"],
                  "refreshHours": 12, "minElevationDeg": 10, "onlySunlit": false, "maxCount": 40 },
  "display": {
    "projection": "range",              // range = grondafstand | sky = elevatie
    "rangeKm": 60, "mirror": true, "rotationDeg": 0, "brightness": 1,
    "labelMode": "full",                // full | compact | callsign | off
    "labelScale": 1, "iconScale": 1, "units": "aviation", "theme": "night", "language": "nl",
    "trailSeconds": 120, "starMagLimit": 4.8, "minAltitudeFt": 0, "maxAltitudeFt": 60000,
    "hideGroundTraffic": true, "realisticDaylight": false,
    "layers": { "aircraft": true, "labels": true, "trails": true, "rings": true, "compass": true, "stars": true,
                "starNames": true, "constellations": true, "planets": true, "moon": true, "sun": true,
                "satellites": true, "runways": true, "clock": false, "infoPanel": false },
    "calibration": { "offsetX": 0, "offsetY": 0, "scale": 1, "aspect": 1 }
  },
  "logging": { "level": "info", "file": "logs/skylight.log", "maxSizeMB": 5, "keepFiles": 5 },
  "backup":  { "dir": "backups", "keep": 30, "autoOnChange": true }
}
```

Voorbeelden:

| Situatie | Instelling |
|---|---|
| Decoder op een Raspberry Pi (192.168.1.50) met tar1090 | `"source": { "type": "readsb", "readsbPaths": ["http://192.168.1.50/tar1090/data/aircraft.json"] }` |
| Alleen een SBS-feed op een andere machine | `"source": { "type": "sbs", "sbsHost": "192.168.1.50", "sbsPort": 30003 }` |
| Volledig offline (geen internet) | `"enrichment": { "online": false }`, `"satellites": { "tleUrls": ["C:/skylight/tle/visual.txt"] }` |
| Alleen naderingen boven je huis | `"rangeKm": 15, "maxAltitudeFt": 10000` |
| Kinderkamer, rustig beeld | `"labelMode": "callsign", "brightness": 0.5, "theme": "red", "layers": { "constellations": false } }` |
| Kaartweergave i.p.v. plafond (bijv. op een tv) | `"mirror": false` |

---

## Bediening (iPhone/iPad)

Open `http://skylight.local/control` in Safari en kies **Deel → Zet op beginscherm**. Je krijgt dan een app-icoon zonder adresbalk.

![Bediening](docs/control-iphone.png)

| Tabblad | Functies |
|---|---|
| Weergave | projectie (afstand/hemel), bereik, helderheid, labelmodus, tekst- en icoongrootte, spoorlengte, thema, eenheden, taal, hoogtefilters, sterlimiet, daglicht |
| Lagen | alle lagen apart aan/uit |
| Toestellen | live lijst met hoogte, snelheid, afstand, azimut en elevatie, route en noodmeldingen. **Tik = markeren op het plafond** |
| Kalibratie | spiegelen, noorddraaiing, testbeeld, schaal, X/Y-verschuiving, ovaalcorrectie |
| Systeem | locatie (ook GPS, zie noot), ADS-B-bron, verrijking, satellieten, back-up maken/downloaden/importeren/herstellen, projector herladen |

*Noot:* iOS geeft de GPS-locatie alleen vrij aan `https`-pagina's. Op `http://skylight.local` vul je de coördinaten dus handmatig in (bijv. uit PDOK of Google Maps).

De knop **Identificeer** toont 8 seconden "SKYLIGHT + adres" op alle projectors. Handig bij meerdere schermen.

---

## Projector opstellen & kalibreren

1. Richt de beamer recht op het plafond. Zet in het menu van de beamer de projectiemodus op *plafond/voor* zodat tekst leesbaar is, en zet keystone uit of op 0.
2. Open `http://skylight.local/` in de browser van de computer, schermvullend met **F** of een dubbelklik. De cursor verdwijnt na 3 seconden en het scherm blijft aan (Wake Lock).
3. Zet in `/control → Kalibratie` het **testbeeld** aan (of druk **T** op de projectorcomputer):
   - **Schaal**: laat de horizoncirkel passen op het plafond.
   - **Verschuiving X/Y**: zet het midden (zenit) recht boven je ligplek.
   - **Verhouding**: corrigeer een ovaal door een schuine beamer (waarden < 1 of > 1).
   - **Draaiing**: leg je iPhone met de kompas-app plat neer en draai tot de rode stip (noord) naar het echte noorden wijst. Zet op de iPhone *Instellingen → Kompas → Gebruik geografisch noorden* aan. Anders wijst het kompas het magnetische noorden aan (in Nederland enkele graden oostelijker).
4. Laat **Plafondweergave** aan: oost staat dan links. Zo zie je het luchtruim als je op je rug naar boven kijkt, en vliegt een toestel boven je huis in dezelfde richting over het plafond.

---

## RTL-SDR, antenne & decoder

Configuratiebestanden:
- [`deploy/rtl-sdr/`](deploy/rtl-sdr/): driver-blacklist, udev-regels en meerdere sticks via serienummer.
- [`deploy/decoders/readsb.default`](deploy/decoders/readsb.default) en [`dump1090-fa.default`](deploy/decoders/dump1090-fa.default): kant-en-klare `/etc/default`-bestanden.
- [`deploy/decoders/README.md`](deploy/decoders/README.md): alle combinaties voor Linux en Windows.

**Antenne (1090 MHz, verticaal gepolariseerd)**

| Optie | Bereik (indicatie) | Opmerking |
|---|---|---|
| Meegeleverde sprietantenne binnen | 20–60 km | prima om te testen |
| Zelfbouw ¼λ-grondvlak (spriet 69 mm + 4 radialen 69 mm onder 45°) | 100–200 km | €5, op zolder of buiten |
| Kant-en-klare 1090 MHz-collineair (bijv. 66 cm) buiten, vrij zicht | 250–400 km | hoogte en vrij zicht zijn belangrijker dan versterking |

Tips:
- Gebruik korte, goede coax (≥ RG6 of LMR-400 bij > 5 m). Een **LNA + 1090 MHz-filter** in de mast (FlightAware Pro Stick Plus of een losse LNA via bias-tee) helpt veel tegen GSM- en DVB-storing.
- **Gain afstemmen**: begin met `auto`. Kijk op `/status` naar *berichten/s* en *max. bereik*. Probeer dan vaste waarden (49.6 → 44.5 → 40.2 → 36.4). Kies de waarde met de meeste berichten zonder dat dichtbije toestellen verdwijnen door overstuuring. readsb heeft ook `--gain auto` met adaptieve gain.
- Een goedkope stick zonder TCXO kan afwijken: meet de afwijking met `rtl_test -p` en zet die met `--ppm`.
- Je bereikt zelden toestellen onder de radiohorizon. Op 10 km hoogte is de theoretische grens ~410 km, laag vliegend verkeer zie je veel minder ver.

---

## Logging, status & foutmeldingen

- **Logbestand**: `logs/skylight.log` met rotatie op grootte (`maxSizeMB`, `keepFiles`). Op Linux met systemd ook in `journalctl -u skylight`.
- **Niveaus**: `debug` | `info` | `warn` | `error` (instelbaar in `logging.level`).
- **Statuspagina** `/status` (ververst elke 2 s):
  - de actieve bron, verbinding, berichten/s, aantal toestellen en het maximale bereik;
  - verrijking (cache, wachtrij, fouten) en satellieten (aantal, zichtbaar, leeftijd van de TLE);
  - netwerk (URL's, mDNS) en verbonden projectors en bedieningen;
  - de laatste 150 regels van het logboek.
- Op de **projector** verschijnt bovenaan een melding als de verbinding met de server wegvalt. Hij verbindt automatisch opnieuw (exponentiële back-off) en herstelt ook na de slaapstand.
- Typische meldingen:

| Melding | Betekenis / oplossing |
|---|---|
| `geen ADS-B-decoder gevonden … demomodus actief` | readsb/dump1090-fa draait niet of schrijft geen JSON → `systemctl status readsb`. Skylight zoekt elke minuut opnieuw |
| `poort 80 niet beschikbaar … uitwijken naar 8088` | geen rechten of poort bezet (bijv. lighttpd van dump1090-fa) → gebruik de systemd-unit (capability) of zet `server.port` |
| `TLE ophalen mislukt` | geen internet → de laatste TLE uit `var/cache/tle.txt` blijft in gebruik |
| `configuratie onleesbaar` | JSON-fout → kopie als `*.broken-*`, standaardwaarden actief; herstel via een back-up |

---

## Back-up & herstel

- **Automatisch**: bij elke wijziging via `/control` komt de vorige versie in `backups/` (`backup.keep`, standaard 30).
- **Handmatig**: `/control → Systeem → Back-up maken`, of `./scripts/skylight.sh backup [--label tekst]`.
- **Downloaden/importeren** via `/control` (JSON). Zo bewaar je de instellingen bijvoorbeeld op je iPhone.
- **Herstellen**: live via `/control` (geen herstart nodig) of met `./scripts/skylight.sh restore <naam>` (lijst: `backup --list`). Vóór elk herstel wordt eerst een back-up van de huidige toestand gemaakt.
- Bewaar ook `var/cache/` als je offline wilt beginnen met een gevulde type- en routecache.

---

## Projectie & geodesie (voor GIS'ers)

| Stap | Methode |
|---|---|
| Coördinaten | WGS84 (EPSG:4326), hoogte decoder: barometrisch (ft, QNE) en anders geometrisch |
| Afstand/koers | grootcirkel (haversine, R = 6371,0088 km); bestemmingspunt via directe geodetische formule op de bol |
| Azimut/elevatie | geodetisch → ECEF (WGS84-ellipsoïde) → lokaal **ENU** t.o.v. de waarnemer; neemt de **aardkromming** mee (een toestel op 300 km en 0 m staat onder de horizon) |
| Projectie `range` | **azimutaal-equidistant** rond de waarnemer: straal ∝ grondafstand, richting = ware azimut (gespiegeld: x = −sin az) |
| Projectie `sky` | **zenitale equidistante** hemelprojectie: straal ∝ zenitafstand (90° − elevatie) |
| Sterren | J2000-catalogus → precessie naar de datum → uurhoek via GMST/LST → horizonstelsel + Bennett-refractie |
| Satellieten | TLE → SGP4 (TEME) → ECF → kijkhoeken; schaduw via `shadowFraction` (zon-satelliet-aarde) |
| Tussen updates | dead reckoning met grondsnelheid en koers + exponentiële afvlakking, zodat de beweging vloeiend is op 60 fps |
| Route-plausibiliteit | de route uit de database (op callsign) wordt alleen getoond als het toestel binnen de corridor ligt: d(herkomst, toestel) + d(toestel, bestemming) ≤ 1,25 · d(herkomst, bestemming) + 150 km |

Voorbeeld van de controle:
- Een toestel boven Utrecht met route AMS→FRA: 35 + 333 = 368 km ≤ 1,25 · 367 + 150 = 609 km → getoond.
- Hetzelfde toestel met de (verouderde) route JFK→LAX: 5 879 + 8 991 = 14 870 km ≫ 1,25 · 3 974 + 150 = 5 118 km → verborgen.

**GIS-exports** (live, EPSG:4326, `[lon, lat, h_m]`):
- `GET /api/aircraft.geojson`: toestellen als `Point` en sporen als `LineString` met 3D-hoogte. Rechtstreeks te laden in QGIS: *Laag → Vectorlaag toevoegen → Protocol: HTTP*, met de URL `http://skylight.local/api/aircraft.geojson`. Zet *Automatisch verversen* op 1 s via *Laageigenschappen → Weergave*.
- `GET /api/runways.geojson`: banen binnen bereik (bron: OurAirports).

---

## HTTP/WebSocket-API

| Methode | Pad | Doel |
|---|---|---|
| GET | `/health` | `{ ok, version }` voor monitoring |
| GET | `/api/status` | volledige status (zie `/status`) |
| GET / PATCH / PUT | `/api/config` | lezen / gedeeltelijk wijzigen / volledig vervangen (antwoord bevat `warnings`) |
| GET | `/api/config/export` | download als bestand |
| GET / POST | `/api/backups` | lijst / back-up maken (`{ "label": "…" }`) |
| GET | `/api/backups/:naam` | back-up downloaden |
| POST | `/api/backups/:naam/restore` | herstellen |
| GET | `/api/aircraft` · `/api/aircraft.geojson` | huidige toestellen |
| GET | `/api/runways.geojson` · `/api/sky/catalog` | referentiedata |
| GET | `/api/logs?n=200` | laatste logregels (tekst) |
| POST | `/api/command` | `{ "command": "highlight" \| "testPattern" \| "identify" \| "reload", "value": … }` |
| POST | `/api/source/restart` · `/api/satellites/refresh` | bron opnieuw verbinden / TLE verversen |
| WS | `/ws` | stuur `{ "type": "hello", "role": "projector" \| "control" \| "status" }`. Je ontvangt `config`, `aircraft`, `satellites`, `sky` en `command` |

Voorbeeld voor een domotica-integratie, waarbij een Home Assistant-automatisering het nachtthema inschakelt:

```bash
curl -X PATCH http://skylight.local/api/config -H 'content-type: application/json' \
     -d '{"display":{"theme":"red","brightness":0.4}}'
```

---

## Projectstructuur & ontwikkeling

```
skylight-ceiling/
├─ server/
│  ├─ src/
│  │  ├─ index.ts            HTTP + WebSocket, taken, starten/stoppen
│  │  ├─ config.ts           standaardwaarden, validatie, opslag, back-ups
│  │  ├─ logger.ts           console + bestand (rotatie) + ringbuffer
│  │  ├─ sources/            readsb.ts (JSON), sbs.ts (TCP 30003), demo.ts, manager.ts (auto)
│  │  ├─ tracker.ts          sporen, afgeleide geometrie, ETA
│  │  ├─ enrichment.ts       adsbdb-verrijking met persistente cache
│  │  ├─ satellites.ts       TLE + SGP4
│  │  ├─ astro.ts            zon/maan/planeten
│  │  ├─ mdns.ts             skylight.local
│  │  ├─ refdata.ts          vliegvelden, banen, ICAO-typen
│  │  ├─ shared/             types + pure geo/sterrenkunde (ook gebruikt door de client)
│  │  └─ cli/                backup.ts, restore.ts
│  ├─ data/                  sky-catalog.json, airports.json, runways.json (+ licenties)
│  └─ test/                  unittests (node:test)
├─ client/                   React + TS (Vite): projector/, control/, status/
├─ config/skylight.example.json
├─ deploy/                   rtl-sdr/, decoders/, systemd/, linux/ (kiosk)
├─ scripts/                  install-linux.sh, install-windows.ps1, skylight.sh/.ps1/.cmd
└─ tools/                    scripts om de referentiedata opnieuw op te bouwen
```

```bash
npm run dev         # server (tsx watch, poort 8088) + Vite (5173, met proxy)
npm run typecheck   # server + client
npm test            # unittests: geodesie, sterrentijd, parsers, config, SGP4
npm run build       # → dist/client + dist/server
```

Referentiedata verversen:

```bash
node tools/build-sky-catalog.mjs <map met d3-celestial data> 5.2
node tools/build-airports.mjs airports.csv
node tools/build-runways.mjs runways.csv
```

---

## Probleemoplossing

| Symptoom | Controle |
|---|---|
| Geen vliegtuigen, status "demo" | `rtl_test -t`. Draait de decoder (`systemctl status readsb`)? Bestaat `/run/readsb/aircraft.json`? Vul anders het juiste pad of de URL in bij `readsbPaths` |
| `usb_claim_interface error -6` | de DVB-driver is nog geladen → blacklist installeren en de stick opnieuw insteken of herstarten |
| iPhone vindt `skylight.local` niet | zitten de iPhone en de computer op hetzelfde (niet-gast)netwerk? Op Windows: netwerkprofiel *Privé* + firewallregel mDNS. Gebruik anders het IP-adres |
| Projectie staat gespiegeld of gedraaid | Kalibratie → Plafondweergave / Draaiing, of de projectiemodus van de beamer |
| Route klopt niet | routes komen uit een community-database op callsign. Implausibele routes worden al verborgen; zet `enrichment.online` uit om routes helemaal weg te laten |
| Schokkerige animatie | gebruik op een zwakke computer of Raspberry Pi Chromium met hardwareversnelling, lager `starMagLimit` (minder sterren) en zet de sterrenbeelden uit |

---

## Bronnen & licenties

- Sterren en sterrenbeelden: [d3-celestial](https://github.com/ofrohn/d3-celestial) (Olaf Frohn, BSD-3-Clause), zie `server/data/LICENSE-d3-celestial.txt`.
- Vliegvelden en banen: [OurAirports](https://ourairports.com/data/) (Public Domain).
- Type- en routeverrijking (optioneel, online): [adsbdb.com](https://www.adsbdb.com).
- TLE-data: [CelesTrak](https://celestrak.org).
- Libraries: astronomy-engine (MIT), satellite.js (MIT), ws (MIT), express (MIT), multicast-dns (MIT), React (MIT).
