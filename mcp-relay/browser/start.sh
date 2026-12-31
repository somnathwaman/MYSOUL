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

mkdir -p /home/chrome/Desktop
cat > /home/chrome/Desktop/Antigravity.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=Antigravity
Exec=antigravity-app --no-sandbox --disable-gpu
Icon=utilities-terminal
Terminal=false
EOF
cat > /home/chrome/Desktop/Chromium.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=Chromium
Exec=chromium --no-sandbox --disable-dev-shm-usage --disable-gpu --touch-events=enabled --enable-viewport --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 --user-data-dir=/home/chrome/.config/chromium/profile
Icon=web-browser
Terminal=false
EOF
chmod +x /home/chrome/Desktop/*.desktop

dbus-launch --exit-with-session startxfce4 &
unclutter -idle 0 -root &
websockify --web=/usr/share/novnc 6080 localhost:5900 &
node /usr/local/bin/cdp-helper.mjs &

sleep 2

trap 'kill "$VNC_PID" 2>/dev/null || true' EXIT

MOBILE_UA="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

# Keep Chromium running; if closed, reopen cleanly
while true; do
  chromium \
    --no-sandbox \
    --disable-dev-shm-usage \
    --disable-gpu \
    --start-maximized \
    --no-first-run \
    --no-default-browser-check \
    --touch-events=enabled \
    --enable-viewport \
    --remote-debugging-address=127.0.0.1 \
    --remote-debugging-port=9222 \
    --user-agent="$MOBILE_UA" \
    --user-data-dir=/home/chrome/.config/chromium/profile \
    "$START_URL" || true
  sleep 1
done
