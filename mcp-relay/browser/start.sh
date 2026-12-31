#!/usr/bin/env bash
set -euo pipefail

export DISPLAY="${DISPLAY:-:99}"
SCREEN_RES="${SCREEN_RES:-1366x868}"
START_URL="${START_URL:-https://www.google.com}"

# Configure PAM password for RDP login (user: chrome) if RDP_PASS is provided
if [ -n "${RDP_PASS:-}" ]; then
  echo "chrome:${RDP_PASS}" | chpasswd
fi

# Start xrdp (port 3389) for Windows Remote Desktop clients
rm -f /var/run/xrdp/xrdp-sesman.pid /var/run/xrdp/xrdp.pid || true
mkdir -p /var/run/xrdp
/usr/sbin/xrdp-sesman || true
/usr/sbin/xrdp || true

chown -R chrome:chrome /home/chrome
rm -f /tmp/.X99-lock /tmp/.X11-unix/X99 || true

gosu chrome Xtigervnc "$DISPLAY" \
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
chown -R chrome:chrome /home/chrome/Desktop

gosu chrome dbus-launch --exit-with-session startxfce4 &
gosu chrome unclutter -idle 0 -root &
gosu chrome websockify --web=/usr/share/novnc 6080 localhost:5900 &
gosu chrome node /usr/local/bin/cdp-helper.mjs &

sleep 2

trap 'kill "$VNC_PID" 2>/dev/null || true' EXIT

MOBILE_UA="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

# Keep Chromium running on :99 for /r; if closed, reopen cleanly
while true; do
  gosu chrome chromium \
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
