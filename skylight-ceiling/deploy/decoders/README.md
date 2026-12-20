# ADS-B-decoders

Skylight decodeert zelf geen radiosignalen: dat doet een bewezen decoder. Skylight leest het resultaat via één van deze interfaces (automatisch gedetecteerd bij `source.type = "auto"`):

| Interface | Standaardlocatie | Geleverd door |
|---|---|---|
| `aircraft.json` (bestand) | `/run/readsb/aircraft.json`, `/run/dump1090-fa/aircraft.json` | readsb, dump1090-fa |
| `aircraft.json` (HTTP) | `http://127.0.0.1:8080/data/aircraft.json`, `…/tar1090/data/aircraft.json` | tar1090, SkyAware, readsb in Docker |
| `data.json` (HTTP, oud formaat) | `http://127.0.0.1:8080/data.json` | dump1090 Windows-builds (MalcolmRobb-fork) |
| SBS/BaseStation (TCP) | `127.0.0.1:30003` | alle bovenstaande, ook op een **andere computer** |

## Linux (aanbevolen: readsb)

```bash
sudo bash -c "$(wget -O - https://github.com/wiedehopf/adsb-scripts/raw/master/readsb-install.sh)"
sudo cp readsb.default /etc/default/readsb   # optioneel, daarna lat/lon invullen
sudo systemctl restart readsb
```

Of dump1090-fa (Debian/Raspberry Pi OS, via de FlightAware-repository): zie https://www.flightaware.com/adsb/piaware/install → *dump1090-fa only*.

## Windows

Er is geen officiële readsb-/dump1090-fa-build voor Windows. Twee werkende opties:

**A. WSL2 + usbipd-win (beste kwaliteit)**
```powershell
winget install usbipd             # in PowerShell (admin)
usbipd list                       # zoek de RTL2832U (BUSID, bv. 2-3)
usbipd bind --busid 2-3
usbipd attach --wsl --busid 2-3   # na elke herstart opnieuw (of gebruik --auto-attach)
```
Daarna in Ubuntu (WSL): readsb installeren zoals bij Linux. WSL2 stuurt `localhost:30003` automatisch door naar Windows; zet in Skylight `source.type = "sbs"` (of laat op auto).

**B. dump1090 voor Windows (eenvoudig)**
Installeer de WinUSB-driver met Zadig, download een Windows-build van dump1090 (bijv. de MalcolmRobb-fork) en start:
```
dump1090.exe --interactive --net --net-http-port 8080
```
Skylight vindt dan `http://127.0.0.1:8080/data.json` of SBS op poort 30003.

**C. Decoder op een andere computer (bijv. een bestaande feeder)**
Zet in `config/skylight.json` → `source.type = "sbs"`, `sbsHost = "192.168.1.50"`, of voeg `http://192.168.1.50/tar1090/data/aircraft.json` toe aan `readsbPaths`.
