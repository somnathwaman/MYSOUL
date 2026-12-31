FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    tigervnc-standalone-server \
    xfce4 \
    xfce4-terminal \
    tango-icon-theme \
    mousepad \
    novnc \
    websockify \
    unclutter \
    xrdp \
    gosu \
    fonts-liberation \
    fonts-noto-color-emoji \
    ca-certificates \
    curl \
    gnupg \
    dbus-x11 \
    procps \
  && mkdir -p /etc/apt/keyrings \
  && curl -fsSL https://us-central1-apt.pkg.dev/doc/repo-signing-key.gpg \
     | gpg --dearmor --yes -o /etc/apt/keyrings/antigravity-repo-key.gpg \
  && echo "deb [signed-by=/etc/apt/keyrings/antigravity-repo-key.gpg] https://us-central1-apt.pkg.dev/projects/antigravity-auto-updater-dev/ antigravity-app-debian main" \
     > /etc/apt/sources.list.d/antigravity-app.list \
  && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub \
     | gpg --dearmor --yes -o /etc/apt/keyrings/google-chrome.gpg \
  && echo "deb [arch=arm64 signed-by=/etc/apt/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" \
     > /etc/apt/sources.list.d/google-chrome.list \
  && apt-get update && apt-get install -y --no-install-recommends antigravity-app google-chrome-stable \
  && adduser xrdp ssl-cert || true \
  && printf '#!/bin/sh\nunset DBUS_SESSION_BUS_ADDRESS\nunset XDG_RUNTIME_DIR\nexec dbus-launch --exit-with-session startxfce4\n' > /etc/xrdp/startwm.sh \
  && chmod +x /etc/xrdp/startwm.sh \
  && rm -rf /var/lib/apt/lists/*

RUN useradd -m -d /home/chrome -s /bin/bash -u 1000 alpha \
  && mkdir -p /home/chrome/.config/chromium /home/chrome/Desktop \
  && chown -R alpha:alpha /home/chrome

RUN apt-get update && apt-get install -y --no-install-recommends \
    xfce4-whiskermenu-plugin \
    arc-theme \
    papirus-icon-theme \
    firefox-esr \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /usr/share/backgrounds /etc/xdg/xfce4/xfconf/xfce-perchannel-xml /etc/xdg/xfce4/panel \
  && python3 -c "from PIL import Image, ImageDraw, ImageFilter; img=Image.new('RGB',(1920,1080),(11,22,48)); d=ImageDraw.Draw(img); d.ellipse((460,120,1460,960),fill=(28,88,196)); d.ellipse((620,240,1320,840),fill=(64,156,255)); d.ellipse((780,340,1180,720),fill=(120,205,255)); img=img.filter(ImageFilter.GaussianBlur(95)); img.save('/usr/share/backgrounds/windows-bloom.png')"

COPY xfce4-config/*.xml /etc/xdg/xfce4/xfconf/xfce-perchannel-xml/
COPY xfce4-config/whiskermenu-1.rc /etc/xdg/xfce4/panel/whiskermenu-1.rc

COPY start.sh /usr/local/bin/start.sh
COPY cdp-helper.mjs /usr/local/bin/cdp-helper.mjs
COPY mobile.html /usr/share/novnc/mobile.html
RUN chmod +x /usr/local/bin/start.sh && chmod 644 /usr/share/novnc/mobile.html /usr/local/bin/cdp-helper.mjs

WORKDIR /home/chrome
ENV HOME=/home/chrome
ENV DISPLAY=:99

EXPOSE 3389 6080 6081

CMD ["/usr/local/bin/start.sh"]
