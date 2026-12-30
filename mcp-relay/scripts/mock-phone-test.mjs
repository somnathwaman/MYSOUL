import WebSocket from "ws";

const BASE = process.env.RELAY_URL || "http://127.0.0.1:8787";
const WS_URL = BASE.replace(/^http/, "ws") + "/ws/phone";
const API_KEY = process.env.API_KEY || "test-secret-123";

function assert(cond, msg) {
  if (!cond) throw new Error("ASSERT FAILED: " + msg);
}

async function run() {
  // 1. Health check
  const health = await fetch(`${BASE}/health`).then((r) => r.json());
  assert(health.ok === true, "health endpoint failed");
  console.log("[PASS] /health", health);

  // 2. Unauthorized rejected
  const unauth = await fetch(`${BASE}/api/tools`);
  assert(unauth.status === 401, `expected 401, got ${unauth.status}`);
  console.log("[PASS] unauthenticated /api/tools -> 401");

  // 3. Connect mock Android phone via WebSocket
  const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(API_KEY)}`);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });

  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString("utf8"));
    if (msg.type === "tool_call") {
      if (msg.name === "device_info") {
        ws.send(JSON.stringify({
          type: "tool_result",
          id: msg.id,
          ok: true,
          durationMs: 12,
          content: [{ type: "text", text: JSON.stringify({ model: "MockPhone", battery: 92 }) }],
        }));
      } else if (msg.name === "screen_screenshot") {
        ws.send(JSON.stringify({
          type: "tool_result",
          id: msg.id,
          ok: true,
          durationMs: 35,
          content: [
            { type: "text", text: JSON.stringify({ screenWidth: 1080, screenHeight: 2400 }) },
            { type: "image", data: "aGVsbG8=", mimeType: "image/jpeg" },
          ],
        }));
      } else {
        ws.send(JSON.stringify({
          type: "tool_result",
          id: msg.id,
          ok: true,
          durationMs: 5,
          content: [{ type: "text", text: `echo:${msg.name}:${JSON.stringify(msg.arguments)}` }],
        }));
      }
    }
  });

  ws.send(JSON.stringify({
    type: "hello",
    device: { model: "MockPixel", manufacturer: "Google", androidVersion: "15", sdkInt: 35, accessibilityEnabled: true, notificationsEnabled: true, shizukuAvailable: false },
  }));
  ws.send(JSON.stringify({
    type: "heartbeat",
    ts: Date.now(),
    telemetry: { battery: 92, charging: true, network: "WIFI", ramFreeMb: 3200, storageFreeMb: 42000, screenOn: true, foregroundApp: "com.mysoul.companion", masterActive: true },
  }));
  await new Promise((r) => setTimeout(r, 150));

  // 4. REST status & tools
  const headers = { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" };
  const status = await fetch(`${BASE}/api/status`, { headers }).then((r) => r.json());
  assert(status.connected === true, "phone should be connected");
  assert(status.toolCount >= 181, `expected >= 181 tools, got ${status.toolCount}`);
  console.log(`[PASS] /api/status connected=true, tools=${status.toolCount}`);

  // 4b. Verify server-side Gmail tool responds cleanly even without OAuth configured
  const gm = await fetch(`${BASE}/api/tools/gmail_accounts`, { method: "POST", headers, body: "{}" }).then((r) => r.json());
  assert(gm.ok === true && gm.content?.[0]?.text?.includes("redirectUri"), "gmail_accounts tool failed");
  console.log("[PASS] server-side gmail_accounts tool");

  // 4c. Verify v3.0.0 Memory (SQLite FTS5) + Finance card CVV/PAN block + overview
  const memSave = await fetch(`${BASE}/api/tools/memory_save`, {
    method: "POST",
    headers,
    body: JSON.stringify({ content: "Robotics workshop on Arduino Uno R4 next Saturday", category: "ideas", tags: "robotics,youtube" }),
  }).then((r) => r.json());
  assert(memSave.ok === true, "memory_save failed");
  const savedMem = JSON.parse(memSave.content[0].text).memory;

  const memSearch = await fetch(`${BASE}/api/tools/memory_search`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query: "Arduino" }),
  }).then((r) => r.json());
  assert(memSearch.ok === true && memSearch.content[0].text.includes("Arduino"), "memory_search FTS5 failed");

  const memDel = await fetch(`${BASE}/api/tools/memory_delete`, {
    method: "POST",
    headers,
    body: JSON.stringify({ id: savedMem.id }),
  }).then((r) => r.json());
  assert(memDel.ok === true, "memory_delete failed");
  console.log("[PASS] v3.0.0 SQLite FTS5 memory save/search/delete");

  const cardBlocked = await fetch(`${BASE}/api/finance/cards`, {
    method: "POST",
    headers,
    body: JSON.stringify({ bank: "HDFC", last4: "1111", notes: "cvv: 999" }),
  });
  assert(cardBlocked.status === 400, `expected CVV to be blocked (400), got ${cardBlocked.status}`);

  const cardOk = await fetch(`${BASE}/api/finance/cards`, {
    method: "POST",
    headers,
    body: JSON.stringify({ bank: "HDFC", nickname: "Millennia", last4: "4321", dueDay: 25 }),
  }).then((r) => r.json());
  assert(cardOk.ok === true && cardOk.card.last4 === "4321", "masked card add failed");
  await fetch(`${BASE}/api/finance/cards/${cardOk.card.id}`, { method: "DELETE", headers });
  console.log("[PASS] v3.0.0 masked card CRUD & CVV/PAN block");

  const ov = await fetch(`${BASE}/api/v3/overview`, { headers }).then((r) => r.json());
  assert(ov.db && ov.telegram && ov.gemini, "v3 overview missing sections");
  const vl = await fetch(`${BASE}/api/vault/labels`, { headers }).then((r) => r.json());
  assert(Array.isArray(vl.labels), "vault labels endpoint failed");
  console.log("[PASS] v3.0.0 /api/v3/overview & /api/vault/labels");

  // 5. REST parallel tool calls (no lock!)
  const [r1, r2] = await Promise.all([
    fetch(`${BASE}/api/tools/device_info`, { method: "POST", headers, body: "{}" }).then((r) => r.json()),
    fetch(`${BASE}/api/tools/screen_screenshot`, { method: "POST", headers, body: "{}" }).then((r) => r.json()),
  ]);
  assert(r1.ok === true && r2.ok === true, "parallel REST calls failed");
  assert(r2.content.some((c) => c.type === "image"), "screenshot image block missing");
  console.log("[PASS] Parallel REST tool calls & image block");

  // 6. MCP Streamable HTTP: initialize + tools/list + tools/call
  const mcpHeaders = {
    ...headers,
    Accept: "application/json, text/event-stream",
  };
  const initRes = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: mcpHeaders,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test-client", version: "1.0" } },
    }),
  }).then((r) => r.json());
  assert(initRes.result?.serverInfo?.name === "mysoul-android-companion", "MCP initialize failed");
  console.log("[PASS] MCP initialize");

  const listRes = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: mcpHeaders,
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
  }).then((r) => r.json());
  assert(listRes.result?.tools?.length >= 180, "MCP tools/list failed");
  console.log(`[PASS] MCP tools/list (${listRes.result.tools.length} tools)`);

  const callRes = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: mcpHeaders,
    body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ui_tap", arguments: { x: 500, y: 1200 } } }),
  }).then((r) => r.json());
  assert(callRes.result?.content?.[0]?.text?.includes("ui_tap"), "MCP tools/call failed");
  console.log("[PASS] MCP tools/call", callRes.result.content[0].text);

  // 7. Dashboard HTML check
  const dash = await fetch(`${BASE}/dashboard`).then((r) => r.text());
  assert(dash.includes("MYSOUL") && dash.includes("tabMemory") && dash.includes("tabFinance") && dash.includes("tabTelegram"), "dashboard HTML missing v3 tabs");
  console.log("[PASS] /dashboard HTML served (with v3.0.0 tabs)");

  ws.close();
  console.log("\nALL TESTS PASSED.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
