#!/usr/bin/env bash
set -euo pipefail

export DISPLAY="${DISPLAY:-:99}"
SCREEN_RES="${SCREEN_RES:-1280x800}"
START_URL="${START_URL:-https://www.google.com}"

rm -f /tmp/.X99-lock /tmp/.X11-unix/X99 || true

Xtigervnc "$DISPLAY" \
  -geometry "$SCREEN_RES" \
  -depth 24 \
  -rfbport 5900 \
  -SecurityTypes None \
  -AlwaysShared \
  -AcceptSetDesktopSize=1 \
  -localhost &
VNC_PID=$!

for _ in $(seq 1 30); do
  if [ -S /tmp/.X11-unix/X99 ]; then
    break
  fi
  sleep 0.2
done

fluxbox &
websockify --web=/usr/share/novnc 6080 localhost:5900 &

trap 'kill "$VNC_PID" 2>/dev/null || true' EXIT

# Keep Chromium running; if closed, reopen cleanly
while true; do
  chromium \
    --no-sandbox \
    --disable-dev-shm-usage \
    --disable-gpu \
    --start-maximized \
    --no-first-run \
    --no-default-browser-check \
    --user-data-dir=/home/chrome/.config/chromium \
    "$START_URL" || true
  sleep 1
done
