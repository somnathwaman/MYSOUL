FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    xvfb \
    fluxbox \
    x11vnc \
    novnc \
    websockify \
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
RUN chmod +x /usr/local/bin/start.sh

USER chrome
WORKDIR /home/chrome
ENV HOME=/home/chrome
ENV DISPLAY=:99

EXPOSE 6080

CMD ["/usr/local/bin/start.sh"]
