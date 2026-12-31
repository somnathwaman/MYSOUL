FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    tigervnc-standalone-server \
    fluxbox \
    novnc \
    websockify \
    unclutter \
    fonts-liberation \
    fonts-noto-color-emoji \
    ca-certificates \
    dbus-x11 \
    procps \
  && rm -rf /var/lib/apt/lists/*

RUN useradd -m -s /bin/bash -u 1000 chrome \
  && mkdir -p /home/chrome/.config/chromium \
  && chown -R chrome:chrome /home/chrome

COPY start.sh /usr/local/bin/start.sh
COPY cdp-helper.mjs /usr/local/bin/cdp-helper.mjs
COPY mobile.html /usr/share/novnc/mobile.html
RUN chmod +x /usr/local/bin/start.sh && chmod 644 /usr/share/novnc/mobile.html /usr/local/bin/cdp-helper.mjs

USER chrome
WORKDIR /home/chrome
ENV HOME=/home/chrome
ENV DISPLAY=:99

EXPOSE 6080 6081

CMD ["/usr/local/bin/start.sh"]
