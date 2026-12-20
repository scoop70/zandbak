#!/usr/bin/env bash
# Start/stop SKYLIGHT CEILING (Linux/macOS).
#   skylight.sh start|stop|restart|status|logs|demo|backup|enable|disable
# Gebruikt systemd als de service geïnstalleerd is, anders een achtergrondproces met pid-bestand.
set -euo pipefail
APPDIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PIDFILE="$APPDIR/var/skylight.pid"
LOG="$APPDIR/logs/skylight.log"
mkdir -p "$APPDIR/var" "$APPDIR/logs"

has_unit() { command -v systemctl >/dev/null && systemctl list-unit-files 2>/dev/null | grep -q '^skylight\.service'; }
running_pid() { [[ -f $PIDFILE ]] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null && cat "$PIDFILE"; }
ensure_built() { [[ -f "$APPDIR/dist/server/index.js" ]] || { echo "Nog niet gebouwd – npm run build…"; (cd "$APPDIR" && npm run build); }; }

start_bg() {
  ensure_built
  if pid=$(running_pid); then echo "Skylight draait al (pid $pid)"; return; fi
  nohup node "$APPDIR/dist/server/index.js" "$@" >> "$APPDIR/logs/console.log" 2>&1 &
  echo $! > "$PIDFILE"
  sleep 1.5
  if running_pid >/dev/null; then echo "Skylight gestart (pid $(cat "$PIDFILE")) – logboek: $LOG"
  else echo "Starten mislukt, zie $APPDIR/logs/console.log"; tail -20 "$APPDIR/logs/console.log"; exit 1; fi
}
stop_bg() {
  if pid=$(running_pid); then
    kill "$pid"; for _ in $(seq 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.25; done
    kill -0 "$pid" 2>/dev/null && kill -9 "$pid"
    rm -f "$PIDFILE"; echo "Skylight gestopt"
  else echo "Skylight draait niet (als achtergrondproces)"; fi
}

case "${1:-}" in
  start)   if has_unit; then sudo systemctl start skylight && echo "Gestart (systemd)"; else start_bg; fi ;;
  stop)    if has_unit && systemctl is-active -q skylight; then sudo systemctl stop skylight && echo "Gestopt (systemd)"; else stop_bg; fi ;;
  restart) "$0" stop || true; "$0" start ;;
  status)
    if has_unit; then systemctl --no-pager status skylight | head -5; fi
    if pid=$(running_pid); then echo "Achtergrondproces actief (pid $pid)"; fi
    curl -fsS "http://127.0.0.1/health" 2>/dev/null || curl -fsS "http://127.0.0.1:8088/health" 2>/dev/null || echo "(server reageert niet op poort 80/8088)"
    echo ;;
  logs)    if has_unit && systemctl is-active -q skylight; then journalctl -u skylight -f; else tail -f "$LOG"; fi ;;
  demo)    shift; start_bg --demo "$@" ;;
  backup)  shift; (cd "$APPDIR" && node dist/server/cli/backup.js "$@") ;;
  restore) shift; (cd "$APPDIR" && node dist/server/cli/restore.js "$@") ;;
  enable)  sudo systemctl enable --now skylight && echo "Autostart aan" ;;
  disable) sudo systemctl disable --now skylight && echo "Autostart uit" ;;
  *) echo "Gebruik: $0 start|stop|restart|status|logs|demo|backup [--list]|restore <naam>|enable|disable"; exit 1 ;;
esac
