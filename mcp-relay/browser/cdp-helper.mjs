import { spawn } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";

const PORT = Number(process.env.CDP_HELPER_PORT || 6081);
const CDP_URL = "http://127.0.0.1:9222/json/list";

function evalViaCdp(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const u = new URL(wsUrl);
    const sock = net.createConnection(Number(u.port || 9222), u.hostname);
    const key = crypto.randomBytes(16).toString("base64");
    let buf = Buffer.alloc(0);
    let handshakeDone = false;
    let settled = false;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };

    const timer = setTimeout(() => finish(new Error("CDP timeout")), 1500);

    const sendFrame = (text) => {
      const payload = Buffer.from(text, "utf8");
      const mask = crypto.randomBytes(4);
      let header;
      if (payload.length < 126) {
        header = Buffer.alloc(2);
        header[0] = 0x81;
        header[1] = 0x80 | payload.length;
      } else if (payload.length < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x81;
        header[1] = 0x80 | 126;
        header.writeUInt16BE(payload.length, 2);
      } else {
        header = Buffer.alloc(10);
        header[0] = 0x81;
        header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(payload.length), 2);
      }
      const masked = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
      sock.write(Buffer.concat([header, mask, masked]));
    };

    sock.on("connect", () => {
      sock.write(
        `GET ${u.pathname}${u.search} HTTP/1.1\r\n` +
          `Host: ${u.host}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`,
      );
    });

    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!handshakeDone) {
        const idx = buf.indexOf("\r\n\r\n");
        if (idx === -1) return;
        handshakeDone = true;
        buf = buf.subarray(idx + 4);
        sendFrame(
          JSON.stringify({
            id: 1,
            method: "Runtime.evaluate",
            params: { expression, returnByValue: true },
          }),
        );
      }

      while (buf.length >= 2) {
        const b1 = buf[1];
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const total = offset + (masked ? 4 : 0) + len;
        if (buf.length < total) return;
        const payload = buf.subarray(offset + (masked ? 4 : 0), total);
        buf = buf.subarray(total);
        try {
          const msg = JSON.parse(payload.toString("utf8"));
          if (msg.id === 1) {
            finish(null, msg.result?.result?.value ?? null);
            return;
          }
        } catch {
          // ignore non-JSON frames
        }
      }
    });

    sock.on("error", (err) => finish(err));
  });
}

const EXPR = `(() => {
  const topOffset = Math.max(0, (window.outerHeight || 0) - (window.innerHeight || 0));
  const sel = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=file]), textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="searchbox"], [role="combobox"]';
  const rects = [];
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width > 12 && r.height > 10 && r.bottom > 0 && r.top < window.innerHeight) {
      rects.push({
        x: Math.round(r.left),
        y: Math.round(r.top + topOffset),
        w: Math.round(r.width),
        h: Math.round(r.height),
      });
    }
  }
  const active = document.activeElement;
  const activeEditable = Boolean(active && active.matches && active.matches(sel));
  return { topOffset, activeEditable, rects };
})()`;

const server = http.createServer(async (req, res) => {
  if (req.url?.startsWith("/api/inputs")) {
    try {
      const listRes = await fetch(CDP_URL);
      const targets = await listRes.json();
      const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl && !String(t.url).startsWith("devtools://"));
      if (!page) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, topOffset: 84, activeEditable: false, rects: [] }));
        return;
      }
      const data = await evalViaCdp(page.webSocketDebuggerUrl, EXPR);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: true, ...(data || { topOffset: 84, activeEditable: false, rects: [] }) }));
    } catch {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, topOffset: 84, activeEditable: false, rects: [] }));
    }
    return;
  }
  if (req.url?.startsWith("/api/launch-antigravity")) {
    try {
      const child = spawn("antigravity-app", ["--no-sandbox", "--disable-gpu"], {
        env: { ...process.env, DISPLAY: process.env.DISPLAY || ":99" },
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: String(err) }));
    }
    return;
  }
  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[cdp-helper] listening on :${PORT}`);
});
