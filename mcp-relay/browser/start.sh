#!/usr/bin/env bash
set -euo pipefail

export DISPLAY="${DISPLAY:-:99}"
SCREEN_RES="${SCREEN_RES:-1366x868}"
START_URL="${START_URL:-https://www.google.com}"

# Configure PAM password for RDP login (user: alpha) if RDP_PASS is provided
if [ -n "${RDP_PASS:-}" ]; then
  echo "alpha:${RDP_PASS}" | chpasswd
fi

# Make Xvnc the default xrdp session and enforce single persistent session per user (Policy=U)
python3 -c '
import re
from pathlib import Path
p = Path("/etc/xrdp/xrdp.ini")
if p.exists():
    txt = p.read_text()
    txt = re.sub(r"\n\[(?:Xorg|vnc-any|neutrinordp-any)\][\s\S]*?(?=\n\[|\Z)", "", txt)
    p.write_text(txt)
s = Path("/etc/xrdp/sesman.ini")
if s.exists():
    stxt = s.read_text()
    stxt = re.sub(r"^Policy=.*$", "Policy=U", stxt, flags=re.M)
    s.write_text(stxt)
'

# Start xrdp (port 3389) for Windows Remote Desktop clients
rm -f /var/run/xrdp/xrdp-sesman.pid /var/run/xrdp/xrdp.pid || true
mkdir -p /var/run/xrdp
/usr/sbin/xrdp-sesman || true
/usr/sbin/xrdp || true

mkdir -p /home/chrome/.config/xfce4/xfconf/xfce-perchannel-xml /home/chrome/.config/xfce4/panel
cp -f /etc/xdg/xfce4/xfconf/xfce-perchannel-xml/*.xml /home/chrome/.config/xfce4/xfconf/xfce-perchannel-xml/
cp -f /etc/xdg/xfce4/panel/whiskermenu-1.rc /home/chrome/.config/xfce4/panel/whiskermenu-1.rc
chown -R alpha:alpha /home/chrome
rm -f /tmp/.X99-lock /tmp/.X11-unix/X99 || true

gosu alpha Xtigervnc "$DISPLAY" \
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
rm -f /home/chrome/Desktop/Chromium.desktop
mkdir -p /home/chrome/.local/share/applications
cat > /home/chrome/Desktop/Chrome.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=Google Chrome
Exec=google-chrome --no-sandbox --disable-dev-shm-usage --disable-gpu --no-first-run --no-default-browser-check --user-data-dir=/home/chrome/.config/google-chrome-rdp
Icon=google-chrome
Terminal=false
EOF
cp -f /home/chrome/Desktop/Chrome.desktop /home/chrome/.local/share/applications/google-chrome.desktop
cat > /home/chrome/Desktop/Firefox.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=Firefox
Exec=firefox-esr
Icon=firefox-esr
Terminal=false
EOF
chmod +x /home/chrome/Desktop/*.desktop
chown -R alpha:alpha /home/chrome/Desktop /home/chrome/.local

gosu alpha dbus-launch --exit-with-session startxfce4 &
gosu alpha unclutter -idle 0 -root &
gosu alpha websockify --web=/usr/share/novnc 6080 localhost:5900 &
gosu alpha node /usr/local/bin/cdp-helper.mjs &

sleep 2

trap 'kill "$VNC_PID" 2>/dev/null || true' EXIT

MOBILE_UA="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

# Clear any stale Singleton locks from previous container hostnames
rm -f /home/chrome/.config/chromium/profile/Singleton* /home/chrome/.config/google-chrome-rdp/Singleton* || true

# Keep Google Chrome running on :99 for /r; if closed, reopen cleanly
while true; do
  gosu alpha google-chrome \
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
