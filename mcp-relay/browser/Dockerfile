FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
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
  && apt-get update && apt-get install -y --no-install-recommends antigravity-app \
  && adduser xrdp ssl-cert || true \
  && printf '#!/bin/sh\nunset DBUS_SESSION_BUS_ADDRESS\nunset XDG_RUNTIME_DIR\nexec dbus-launch --exit-with-session startxfce4\n' > /etc/xrdp/startwm.sh \
  && chmod +x /etc/xrdp/startwm.sh \
  && rm -rf /var/lib/apt/lists/*

RUN useradd -m -d /home/chrome -s /bin/bash -u 1000 alpha \
  && mkdir -p /home/chrome/.config/chromium /home/chrome/Desktop \
  && chown -R alpha:alpha /home/chrome

COPY start.sh /usr/local/bin/start.sh
COPY cdp-helper.mjs /usr/local/bin/cdp-helper.mjs
COPY mobile.html /usr/share/novnc/mobile.html
RUN chmod +x /usr/local/bin/start.sh && chmod 644 /usr/share/novnc/mobile.html /usr/local/bin/cdp-helper.mjs

WORKDIR /home/chrome
ENV HOME=/home/chrome
ENV DISPLAY=:99

EXPOSE 3389 6080 6081

CMD ["/usr/local/bin/start.sh"]
