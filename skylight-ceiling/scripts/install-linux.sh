#!/usr/bin/env bash
# SKYLIGHT CEILING – installatie voor Linux (Debian/Ubuntu/Raspberry Pi OS, Fedora, Arch).
#
#   ./scripts/install-linux.sh [opties]
#
#   --decoder readsb|dump1090-fa|none   ADS-B-decoder installeren (standaard: readsb)
#   --no-sdr                            geen RTL-SDR-drivers/regels installeren (bijv. decoder op andere machine)
#   --autostart                         Skylight als systemd-service bij het opstarten starten
#   --kiosk                             projectorbrowser schermvullend openen na inloggen (desktop)
#   --lat 52.09 --lon 5.12 [--alt 5]    locatie direct instellen
#   --port 80                           webpoort (standaard 80)
#   --hostname skylight                 ook de computernaam wijzigen (Avahi: skylight.local)
#   --yes                               niets vragen
set -euo pipefail

APPDIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DECODER="readsb"; SDR=1; AUTOSTART=0; KIOSK=0; YES=0
LAT=""; LON=""; ALT=""; PORT=""; SETHOST=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --decoder) DECODER="$2"; shift 2 ;;
    --no-sdr) SDR=0; shift ;;
    --autostart) AUTOSTART=1; shift ;;
    --kiosk) KIOSK=1; shift ;;
    --lat) LAT="$2"; shift 2 ;;
    --lon) LON="$2"; shift 2 ;;
    --alt) ALT="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --hostname) SETHOST="$2"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Onbekende optie: $1"; exit 1 ;;
  esac
done

c_ok() { printf '\033[32m✔\033[0m %s\n' "$*"; }
c_info() { printf '\033[36m•\033[0m %s\n' "$*"; }
c_warn() { printf '\033[33m!\033[0m %s\n' "$*"; }
die() { printf '\033[31m✘ %s\033[0m\n' "$*"; exit 1; }
ask() { [[ $YES -eq 1 ]] && return 0; read -r -p "$1 [J/n] " a; [[ -z "$a" || "$a" =~ ^[JjYy] ]]; }

[[ $EUID -eq 0 ]] && RUN_USER="${SUDO_USER:-root}" || RUN_USER="$USER"
SUDO=""; [[ $EUID -ne 0 ]] && SUDO="sudo"

if command -v apt-get >/dev/null; then PM=apt
elif command -v dnf >/dev/null; then PM=dnf
elif command -v pacman >/dev/null; then PM=pacman
else PM=none; c_warn "Geen bekende pakketbeheerder: installeer Node.js 20+, rtl-sdr en een decoder handmatig."; fi

pkg_install() {
  case $PM in
    apt) $SUDO apt-get update -qq && $SUDO apt-get install -y "$@" ;;
    dnf) $SUDO dnf install -y "$@" ;;
    pacman) $SUDO pacman -S --needed --noconfirm "$@" ;;
    *) c_warn "Installeer handmatig: $*" ;;
  esac
}

echo "=== SKYLIGHT CEILING installatie ($APPDIR) ==="

# ---------- 1. Node.js ----------
NODE_OK=0
if command -v node >/dev/null; then
  NV=$(node -p 'process.versions.node.split(".")[0]')
  [[ $NV -ge 20 ]] && NODE_OK=1 || c_warn "Node.js $(node -v) is te oud (20+ nodig)"
fi
if [[ $NODE_OK -eq 0 ]]; then
  if ask "Node.js 22 LTS installeren?"; then
    case $PM in
      apt) curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash - && $SUDO apt-get install -y nodejs ;;
      dnf) curl -fsSL https://rpm.nodesource.com/setup_22.x | $SUDO bash - && $SUDO dnf install -y nodejs ;;
      pacman) pkg_install nodejs npm ;;
      *) die "Installeer Node.js 20+ via https://nodejs.org" ;;
    esac
  else die "Node.js 20+ is vereist"; fi
fi
NODE_BIN="$(command -v node)"
c_ok "Node.js $(node -v) ($NODE_BIN)"

# ---------- 2. RTL-SDR ----------
if [[ $SDR -eq 1 ]]; then
  case $PM in
    apt) pkg_install rtl-sdr ;;
    dnf) pkg_install rtl-sdr ;;
    pacman) pkg_install rtl-sdr ;;
  esac
  $SUDO install -m 644 "$APPDIR/deploy/rtl-sdr/blacklist-rtl-sdr.conf" /etc/modprobe.d/blacklist-rtl-sdr.conf
  $SUDO install -m 644 "$APPDIR/deploy/rtl-sdr/99-rtl-sdr.rules" /etc/udev/rules.d/99-rtl-sdr.rules
  getent group plugdev >/dev/null || $SUDO groupadd plugdev
  $SUDO usermod -aG plugdev "$RUN_USER" || true
  $SUDO udevadm control --reload-rules && $SUDO udevadm trigger || true
  for m in dvb_usb_rtl28xxu rtl2832_sdr rtl2832 r820t; do $SUDO rmmod "$m" 2>/dev/null || true; done
  c_ok "RTL-SDR: driver-blacklist en udev-regels geïnstalleerd (steek de stick opnieuw in)"
  if command -v rtl_test >/dev/null; then timeout 4 rtl_test -t 2>&1 | grep -E "Found|No supported|Using device" | head -3 || true; fi
fi

# ---------- 3. Decoder ----------
LAT_CFG=""; LON_CFG=""
case "$DECODER" in
  readsb)
    if systemctl list-unit-files 2>/dev/null | grep -q '^readsb\.service'; then c_ok "readsb is al geïnstalleerd"
    elif ask "readsb installeren (wiedehopf/adsb-scripts)?"; then
      tmp=$(mktemp); curl -fsSL -o "$tmp" https://github.com/wiedehopf/adsb-scripts/raw/master/readsb-install.sh
      c_info "Installatiescript gedownload naar $tmp – wordt nu uitgevoerd"
      $SUDO bash "$tmp"; rm -f "$tmp"
    fi ;;
  dump1090-fa)
    if command -v dump1090-fa >/dev/null; then c_ok "dump1090-fa is al geïnstalleerd"
    elif [[ $PM == apt ]]; then
      c_warn "dump1090-fa komt uit de FlightAware-repository: zie https://www.flightaware.com/adsb/piaware/install"
      c_warn "Na het toevoegen van die repository: sudo apt-get install dump1090-fa"
    else c_warn "dump1090-fa wordt alleen voor Debian-varianten geleverd; gebruik --decoder readsb"; fi ;;
  none) c_info "Geen decoder geïnstalleerd (Skylight zoekt automatisch, of zet een SBS-host in de config)" ;;
  *) die "Onbekende decoder: $DECODER" ;;
esac

# ---------- 4. Applicatie bouwen ----------
cd "$APPDIR"
if [[ $EUID -eq 0 && "$RUN_USER" != root ]]; then
  sudo -u "$RUN_USER" npm ci --no-audit --no-fund && sudo -u "$RUN_USER" npm run build
else
  npm ci --no-audit --no-fund && npm run build
fi
c_ok "Applicatie gebouwd"

# ---------- 5. Configuratie ----------
CFG="$APPDIR/config/skylight.json"
if [[ ! -f "$CFG" ]]; then cp "$APPDIR/config/skylight.example.json" "$CFG"; c_ok "Configuratie aangemaakt: $CFG"; else c_ok "Bestaande configuratie behouden: $CFG"; fi
node --input-type=module -e "
  import fs from 'node:fs';
  const f = process.argv[1]; const c = JSON.parse(fs.readFileSync(f, 'utf8'));
  const [lat, lon, alt, port] = process.argv.slice(2);
  if (lat) c.location.lat = +lat; if (lon) c.location.lon = +lon; if (alt) c.location.altitudeM = +alt; if (port) c.server.port = +port;
  fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n');
  console.log(c.location.lat + ' ' + c.location.lon);
" "$CFG" "$LAT" "$LON" "$ALT" "$PORT" > /tmp/skylight-loc.$$
read -r LAT_CFG LON_CFG < /tmp/skylight-loc.$$; rm -f /tmp/skylight-loc.$$
c_info "Locatie: $LAT_CFG, $LON_CFG (aanpassen via http://<host>/control → Systeem)"
[[ "$RUN_USER" != root ]] && chown -R "$RUN_USER" "$APPDIR/config" 2>/dev/null || true

# locatie ook aan de decoder geven (voor positiebepaling en CPR-decodering)
if [[ -f /etc/default/readsb ]] && ! grep -q -- '--lat' /etc/default/readsb; then
  $SUDO sed -i "s|^DECODER_OPTIONS=\"|DECODER_OPTIONS=\"--lat $LAT_CFG --lon $LON_CFG |" /etc/default/readsb && $SUDO systemctl restart readsb || true
  c_ok "readsb: locatie ingesteld"
fi
if [[ -f /etc/default/dump1090-fa ]] && grep -q '^RECEIVER_LAT=$' /etc/default/dump1090-fa; then
  $SUDO sed -i "s|^RECEIVER_LAT=$|RECEIVER_LAT=$LAT_CFG|; s|^RECEIVER_LON=$|RECEIVER_LON=$LON_CFG|" /etc/default/dump1090-fa && $SUDO systemctl restart dump1090-fa || true
  c_ok "dump1090-fa: locatie ingesteld"
fi

# ---------- 6. Service ----------
UNIT=/etc/systemd/system/skylight.service
sed -e "s|@USER@|$RUN_USER|g" -e "s|@APPDIR@|$APPDIR|g" -e "s|@NODE@|$NODE_BIN|g" "$APPDIR/deploy/systemd/skylight.service" | $SUDO tee "$UNIT" >/dev/null
$SUDO systemctl daemon-reload
if [[ $AUTOSTART -eq 1 ]]; then
  $SUDO systemctl enable --now skylight
  c_ok "Autostart ingeschakeld (systemctl status skylight)"
else
  c_info "Service geïnstalleerd maar niet ingeschakeld. Automatisch starten: sudo systemctl enable --now skylight"
fi

# ---------- 7. Kiosk (projector) ----------
if [[ $KIOSK -eq 1 ]]; then
  BROWSER=""
  for b in chromium chromium-browser google-chrome firefox; do command -v $b >/dev/null && { BROWSER=$b; break; }; done
  [[ -z $BROWSER ]] && { pkg_install chromium || pkg_install chromium-browser || true; for b in chromium chromium-browser; do command -v $b >/dev/null && BROWSER=$b; done; }
  if [[ -n $BROWSER ]]; then
    URL="http://localhost${PORT:+:$PORT}/"
    [[ "$PORT" == "80" ]] && URL="http://localhost/"
    if [[ $BROWSER == firefox ]]; then CMD="firefox --kiosk $URL"
    else CMD="$BROWSER --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble --check-for-update-interval=31536000 --autoplay-policy=no-user-gesture-required $URL"; fi
    HOME_DIR=$(getent passwd "$RUN_USER" | cut -d: -f6)
    mkdir -p "$HOME_DIR/.config/autostart"
    sed "s|@KIOSK_CMD@|$CMD|" "$APPDIR/deploy/linux/skylight-kiosk.desktop" | grep -v '^#' > "$HOME_DIR/.config/autostart/skylight-kiosk.desktop"
    chown "$RUN_USER" "$HOME_DIR/.config/autostart/skylight-kiosk.desktop" 2>/dev/null || true
    c_ok "Kiosk-autostart: $BROWSER opent $URL na inloggen"
  else c_warn "Geen browser gevonden voor kioskmodus"; fi
fi

# ---------- 8. Hostnaam ----------
if [[ -n $SETHOST ]]; then
  $SUDO hostnamectl set-hostname "$SETHOST" && c_ok "Computernaam: $SETHOST (bereikbaar als $SETHOST.local via Avahi)"
  command -v avahi-daemon >/dev/null || pkg_install avahi-daemon || true
fi

# firewall (indien actief)
if command -v ufw >/dev/null && $SUDO ufw status 2>/dev/null | grep -q active; then
  $SUDO ufw allow "${PORT:-80}/tcp" && $SUDO ufw allow 5353/udp && c_ok "ufw: poort ${PORT:-80}/tcp en mDNS open"
fi
if command -v firewall-cmd >/dev/null && $SUDO firewall-cmd --state >/dev/null 2>&1; then
  $SUDO firewall-cmd --permanent --add-port="${PORT:-80}/tcp" --add-service=mdns && $SUDO firewall-cmd --reload && c_ok "firewalld: poort open"
fi

echo
c_ok "Klaar! Starten/stoppen: $APPDIR/scripts/skylight.sh start|stop|restart|status|logs"
P=${PORT:-80}; S=""; [[ "$P" != "80" ]] && S=":$P"
echo "   Projector:  http://skylight.local$S/"
echo "   Bediening:  http://skylight.local$S/control   (iPhone: Deel → Zet op beginscherm)"
echo "   Status:     http://skylight.local$S/status"
for ip in $(hostname -I 2>/dev/null); do [[ $ip == *.* ]] && echo "   of via IP:  http://$ip$S/"; done
[[ $SDR -eq 1 ]] && c_warn "Log eenmalig uit/in (groep plugdev) en steek de RTL-SDR opnieuw in."
