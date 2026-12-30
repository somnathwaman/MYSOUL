export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>MYSOUL — Android MCP Relay Dashboard</title>
<style>
  :root {
    --bg: #0b0e14; --panel: #131823; --panel-2: #1a2130; --border: #273043;
    --text: #e6edf3; --muted: #8b98ad; --accent: #4f8cff; --ok: #22c55e; --err: #ef4444; --warn: #f59e0b;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); }
  header { display: flex; align-items: center; justify-content: space-between; padding: 14px 20px; background: var(--panel); border-bottom: 1px solid var(--border); position: sticky; top: 0; z-index: 10; }
  .brand { font-weight: 700; font-size: 16px; letter-spacing: 0.04em; display: flex; align-items: center; gap: 10px; }
  .pill { font-size: 12px; padding: 4px 10px; border-radius: 999px; font-weight: 600; background: var(--panel-2); border: 1px solid var(--border); }
  .pill.ok { color: var(--ok); border-color: rgba(34,197,94,.4); background: rgba(34,197,94,.1); }
  .pill.err { color: var(--err); border-color: rgba(239,68,68,.4); background: rgba(239,68,68,.1); }
  main { max-width: 1280px; margin: 0 auto; padding: 20px; display: grid; grid-template-columns: 380px 1fr; gap: 18px; }
  @media (max-width: 960px) { main { grid-template-columns: 1fr; } }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-bottom: 16px; }
  .card h2 { margin: 0 0 12px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); display: flex; align-items: center; justify-content: space-between; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .metric { background: var(--panel-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
  .metric .k { font-size: 11px; color: var(--muted); text-transform: uppercase; }
  .metric .v { font-size: 16px; font-weight: 600; margin-top: 3px; word-break: break-word; }
  .btn { background: var(--accent); color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; font-weight: 600; font-size: 13px; cursor: pointer; }
  .btn.secondary { background: var(--panel-2); border: 1px solid var(--border); color: var(--text); }
  .btn.danger { background: var(--err); }
  .btn:disabled { opacity: .5; cursor: not-allowed; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  input, select, textarea { width: 100%; background: var(--panel-2); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font-family: inherit; font-size: 13px; }
  textarea { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; min-height: 86px; }
  .screen-wrap { background: #000; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; min-height: 260px; display: flex; align-items: center; justify-content: center; position: relative; }
  .screen-wrap img { max-width: 100%; max-height: 620px; cursor: crosshair; display: block; }
  .muted { color: var(--muted); font-size: 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; }
  pre { background: var(--panel-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px; overflow: auto; max-height: 260px; font-size: 12px; margin: 8px 0 0; }
  .login-box { max-width: 380px; margin: 120px auto; background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 26px; }
  .hidden { display: none !important; }
  .tag { font-size: 10px; padding: 2px 6px; border-radius: 4px; background: var(--panel-2); color: var(--muted); border: 1px solid var(--border); }
  .tag.ok { color: var(--ok); }
  .tag.err { color: var(--err); }
  .tabs { max-width: 1280px; margin: 14px auto 0; padding: 0 20px; display: flex; gap: 8px; flex-wrap: wrap; }
  .tab-btn { background: var(--panel); color: var(--muted); border: 1px solid var(--border); border-radius: 999px; padding: 7px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
  .tab-btn.active { background: var(--accent); color: #fff; border-color: var(--accent); }
  .single-col { max-width: 1280px; margin: 0 auto; padding: 20px; }
</style>
</head>
<body>
<div id="loginView" class="login-box hidden">
  <h1 style="margin:0 0 6px;font-size:20px;">MYSOUL Relay</h1>
  <p class="muted" style="margin:0 0 18px;">Enter your dashboard password or relay API key to access status, screen capture, and tool runner.</p>
  <form id="loginForm">
    <input id="loginKey" type="password" placeholder="Dashboard Password or API Key" autocomplete="current-password" required />
    <div style="height:12px"></div>
    <button class="btn" style="width:100%" type="submit">Unlock Dashboard</button>
    <p id="loginErr" class="muted" style="color:var(--err);margin-top:10px;"></p>
  </form>
</div>

<div id="appView" class="hidden">
  <header>
    <div class="brand">
      <span>MYSOUL</span>
      <span class="tag">v3.2.0</span>
      <span id="statusPill" class="pill err">Offline</span>
    </div>
    <div class="row">
      <span id="lastSeen" class="muted">—</span>
      <button id="logoutBtn" class="btn secondary">Lock</button>
    </div>
  </header>

  <nav class="tabs">
    <button class="tab-btn active" data-tab="tabControl">Control Center</button>
    <button class="tab-btn" data-tab="tabMemory">Memory & Notes</button>
    <button class="tab-btn" data-tab="tabFinance">Finance & Life</button>
    <button class="tab-btn" data-tab="tabTelegram">Telegram & Vault</button>
  </nav>

  <main id="tabControl">
    <section>
      <div class="card">
        <h2>Device Telemetry</h2>
        <div class="grid-2">
          <div class="metric"><div class="k">Model</div><div class="v" id="mModel">—</div></div>
          <div class="metric"><div class="k">Battery</div><div class="v" id="mBattery">—</div></div>
          <div class="metric"><div class="k">Network</div><div class="v" id="mNetwork">—</div></div>
          <div class="metric"><div class="k">RAM / Storage Free</div><div class="v" id="mMem">—</div></div>
          <div class="metric"><div class="k">Screen / App</div><div class="v" id="mApp">—</div></div>
          <div class="metric"><div class="k">Temp / Shizuku</div><div class="v" id="mTemp">—</div></div>
        </div>
        <div class="row" style="margin-top:12px">
          <span class="pill" id="pAcc">Accessibility: —</span>
          <span class="pill" id="pNotif">Notifications: —</span>
          <span class="pill" id="pTools">Tools: —</span>
        </div>
      </div>

      <div class="card">
        <h2>
          <span>Live Screen</span>
          <label class="muted" style="display:flex;align-items:center;gap:6px;text-transform:none;">
            <input id="autoRefresh" type="checkbox" style="width:auto" /> Auto (3s)
          </label>
        </h2>
        <div class="screen-wrap">
          <span id="screenPlaceholder" class="muted">Click "Capture" to grab phone screen</span>
          <img id="screenImg" class="hidden" alt="Phone screenshot" />
        </div>
        <p class="muted" style="margin:8px 0">Tip: click directly on the screenshot to send a tap at that exact position.</p>
        <div class="row">
          <button class="btn" id="captureBtn">Capture</button>
          <button class="btn secondary" data-nav="back">Back</button>
          <button class="btn secondary" data-nav="home">Home</button>
          <button class="btn secondary" data-nav="recents">Recents</button>
          <button class="btn secondary" id="uiTreeBtn">UI Tree</button>
        </div>
        <pre id="uiTreeOut" class="hidden"></pre>
      </div>
    </section>

    <section>
      <div class="card">
        <h2>Quick Tool Runner</h2>
        <div class="row" style="margin-bottom:8px">
          <select id="toolSelect" style="flex:1"></select>
          <button class="btn" id="runToolBtn">Run Tool</button>
        </div>
        <textarea id="toolArgs">{}</textarea>
        <div id="toolDesc" class="muted" style="margin-top:6px"></div>
        <pre id="toolOut" class="hidden"></pre>
      </div>

      <div class="card">
        <h2>
          <span>Connect AI Agent (MCP)</span>
          <span class="pill ok">OAuth Ready</span>
        </h2>
        <p class="muted" style="margin:0 0 10px">For OAuth-capable AI apps (Claude, Cursor, ChatGPT, Antigravity), paste <strong>only the URL</strong> below and approve with your dashboard password — no API key needed.</p>
        <div class="row" style="margin-bottom:8px">
          <input id="mcpUrlInput" readonly value="—" style="flex:1;font-family:monospace;font-size:12px" />
          <button class="btn" id="copyMcpUrlBtn">Copy URL</button>
        </div>
        <div class="row" style="margin-bottom:8px;flex-wrap:wrap;gap:6px">
          <button class="btn secondary" id="copyMcpJsonBtn">Copy JSON Config</button>
          <button class="btn secondary" id="copyMcpCliBtn">Copy CLI Command</button>
          <button class="btn secondary" id="copyMcpDirectBtn">Copy Direct URL (with key)</button>
        </div>
        <div id="mcpCopyNotice" class="muted" style="margin-bottom:8px;color:var(--ok)"></div>
        <div id="oauthClientsList"></div>
      </div>

      <div class="card">
        <h2>
          <span>CheQ Credit Card Bills (MCP)</span>
          <span class="pill err" id="cheqPill">Not connected</span>
        </h2>
        <p class="muted" style="margin:0 0 10px">Connect your CheQ account via OAuth (mobile + OTP) for live BBPS bills, card balances &amp; rewards.</p>
        <div id="cheqNotice" class="muted" style="margin-bottom:8px"></div>
        <div class="row">
          <button class="btn" id="connectCheqBtn">+ Connect CheQ</button>
          <button class="btn danger hidden" id="disconnectCheqBtn">Disconnect</button>
        </div>
      </div>

      <div class="card">
        <h2>
          <span>Google Accounts (All Services)</span>
          <span class="pill" id="gmailPill">0 connected</span>
        </h2>
        <div id="gmailNotice" class="muted" style="margin-bottom:8px"></div>
        <div class="row" style="margin-bottom:10px">
          <input id="gmailAlias" placeholder="Optional alias (e.g. personal, work)" style="flex:1" />
          <button class="btn" id="connectGmailBtn">+ Connect Google</button>
        </div>
        <div id="gmailRedirectRow" class="muted" style="margin-bottom:8px;word-break:break-all"></div>
        <div id="gmailList"></div>
      </div>

      <div class="card">
        <h2>
          <span>Live Audit Log</span>
          <span class="muted" id="auditCount">0 calls</span>
        </h2>
        <div style="overflow:auto;max-height:520px">
          <table>
            <thead>
              <tr><th>Time</th><th>Src</th><th>Tool</th><th>Status</th><th>ms</th><th>Summary</th></tr>
            </thead>
            <tbody id="auditBody"></tbody>
          </table>
        </div>
      </div>
    </section>
  </main>

  <div id="tabMemory" class="single-col hidden">
    <div class="card">
      <h2><span>Add Personal Memory</span><span class="tag ok">SQLite FTS5</span></h2>
      <div class="row" style="margin-bottom:8px">
        <input id="memCategory" placeholder="Category (general, ideas, pref)" style="max-width:220px" />
        <input id="memTags" placeholder="Tags (comma-separated)" style="flex:1" />
      </div>
      <textarea id="memContent" placeholder="Write a fact, note, or YouTube idea to remember (card/CVV/PIN digits auto-redacted)..."></textarea>
      <div class="row" style="margin-top:8px">
        <button class="btn" id="memSaveBtn">Save Memory</button>
        <span id="memNotice" class="muted"></span>
      </div>
    </div>
    <div class="card">
      <h2><span>Saved Memories</span><span class="muted" id="memCount">0 items</span></h2>
      <div class="row" style="margin-bottom:10px">
        <input id="memSearch" placeholder="Search memories (FTS5 keyword search)..." style="flex:1" />
        <button class="btn secondary" id="memSearchBtn">Search</button>
      </div>
      <table>
        <thead><tr><th>ID</th><th>Category</th><th>Content</th><th>Tags</th><th>Src</th><th></th></tr></thead>
        <tbody id="memBody"></tbody>
      </table>
    </div>
  </div>

  <div id="tabFinance" class="single-col hidden">
    <div class="card">
      <h2><span>Finance & Life Admin (Read-Only · omwaman1 + SMS)</span><span class="tag ok">Manual Scan Only</span></h2>
      <div class="row" style="margin-bottom:12px">
        <button class="btn" id="finScanBtn">Run Manual Scan</button>
        <button class="btn secondary" id="finSyncBtn">Sync Google Sheet</button>
        <button class="btn secondary" id="finBackupBtn">Encrypted Drive Backup</button>
        <span id="finNotice" class="muted"></span>
      </div>
      <div class="grid-2" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr))">
        <div class="metric"><div class="k">Month Spent</div><div class="v" id="finSpent">₹0</div></div>
        <div class="metric"><div class="k">Month Income</div><div class="v" id="finIncome">₹0</div></div>
        <div class="metric"><div class="k">Open Bills</div><div class="v" id="finBillsCount">0</div></div>
        <div class="metric"><div class="k">Subscriptions</div><div class="v" id="finSubsCount">0</div></div>
      </div>
    </div>
    <div class="card">
      <h2><span>Masked Cards (No CVV / No Full PAN)</span></h2>
      <div class="row" style="margin-bottom:8px">
        <input id="cardBank" placeholder="Bank (HDFC)" style="max-width:140px" />
        <input id="cardNick" placeholder="Nickname" style="max-width:150px" />
        <input id="cardLast4" placeholder="Last 4" maxlength="4" style="max-width:90px" />
        <input id="cardDue" placeholder="Due day" type="number" min="1" max="31" style="max-width:90px" />
        <input id="cardLimit" placeholder="Limit (INR)" type="number" style="max-width:130px" />
        <button class="btn" id="cardAddBtn">Add Card</button>
      </div>
      <table>
        <thead><tr><th>Bank</th><th>Nickname</th><th>Mask</th><th>Statement Due</th><th>Unbilled</th><th>Est. Total</th><th></th></tr></thead>
        <tbody id="cardBody"></tbody>
      </table>
    </div>
    <div class="card">
      <h2><span>Open & Recent Bills</span></h2>
      <table>
        <thead><tr><th>Biller</th><th>Total Due</th><th>Min Due</th><th>Due Date</th><th>Mask</th><th>Status</th><th></th></tr></thead>
        <tbody id="billBody"></tbody>
      </table>
    </div>
    <div class="card">
      <h2><span>Recent Transactions (Masked)</span></h2>
      <div style="overflow:auto;max-height:360px">
        <table>
          <thead><tr><th>Date</th><th>Dir</th><th>Amount</th><th>Channel</th><th>Merchant</th><th>Category</th><th>Mask</th></tr></thead>
          <tbody id="txBody"></tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <h2><span>Scan History</span></h2>
      <table>
        <thead><tr><th>Time</th><th>Sources</th><th>Summary</th><th>ms</th></tr></thead>
        <tbody id="scanBody"></tbody>
      </table>
    </div>
  </div>

  <div id="tabTelegram" class="single-col hidden">
    <div class="card">
      <h2><span>Telegram Bot & Multi-Provider AI Pool</span><span class="pill" id="tgPill">—</span></h2>
      <div class="grid-2" style="grid-template-columns:repeat(auto-fit,minmax(190px,1fr));margin-bottom:12px">
        <div class="metric"><div class="k">Bot Status</div><div class="v" id="tgBot">—</div></div>
        <div class="metric"><div class="k">AI Pool / Active Model</div><div class="v" id="tgGemini">—</div></div>
        <div class="metric"><div class="k">DB / Memories / Tx</div><div class="v" id="tgDb">—</div></div>
        <div class="metric"><div class="k">Last Drive Backup</div><div class="v" id="tgBackup">—</div></div>
      </div>
      <div class="row">
        <label class="pill" style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input id="tgReadOnly" type="checkbox" style="width:auto" /> Telegram Read-Only Mode
        </label>
        <button class="btn" id="tgBriefBtn">Send Briefing Now</button>
        <span id="tgNotice" class="muted"></span>
      </div>
    </div>
    <div class="card">
      <h2><span>Local Encrypted Vault (Labels Only)</span><span class="tag ok">AES-256-GCM · Never Sent to Gemini</span></h2>
      <p class="muted" style="margin:0 0 8px">Decrypted values are only accessible directly inside Telegram via <code>/vault get &lt;label&gt;</code>.</p>
      <table>
        <thead><tr><th>Label</th><th>Category</th><th>Updated</th><th></th></tr></thead>
        <tbody id="vaultBody"></tbody>
      </table>
    </div>
    <div class="card">
      <h2><span>Telegram Activity Log</span></h2>
      <table>
        <thead><tr><th>Time</th><th>Kind</th><th>Command</th><th>Summary</th><th>Status</th></tr></thead>
        <tbody id="tgAuditBody"></tbody>
      </table>
    </div>
  </div>
</div>

<script>
let tools = [];
let autoTimer = null;
let imgNaturalW = 1080, imgNaturalH = 2400;

const $ = (id) => document.getElementById(id);

async function api(url, opts = {}) {
  const res = await fetch(url, { credentials: 'include', ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (res.status === 401) {
    showLogin();
    throw new Error('Unauthorized');
  }
  return res.json();
}

function showLogin() {
  $('loginView').classList.remove('hidden');
  $('appView').classList.add('hidden');
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('autoRefresh').checked = false; }
}

function showApp() {
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginErr').textContent = '';
  try {
    const res = await fetch('/api/dashboard/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ token: $('loginKey').value.trim() }),
    });
    if (!res.ok) {
      $('loginErr').textContent = 'Invalid password or API key.';
      return;
    }
    showApp();
    await loadTools();
    await refreshStatus();
    await refreshGmail();
    await refreshMcpConnect();
  } catch (err) {
    $('loginErr').textContent = String(err);
  }
});

$('logoutBtn').addEventListener('click', async () => {
  await fetch('/api/dashboard/logout', { method: 'POST', credentials: 'include' });
  showLogin();
});

async function loadTools() {
  const data = await api('/api/tools');
  tools = data.tools || [];
  const sel = $('toolSelect');
  sel.innerHTML = '';
  for (const t of tools) {
    const opt = document.createElement('option');
    opt.value = t.name;
    opt.textContent = \`[\${t.category}] \${t.name}\${t.risky ? ' (!)' : ''}\`;
    sel.appendChild(opt);
  }
  updateToolDesc();
}

function updateToolDesc() {
  const t = tools.find((x) => x.name === $('toolSelect').value);
  $('toolDesc').textContent = t ? t.description : '';
}
$('toolSelect').addEventListener('change', updateToolDesc);

async function refreshStatus() {
  try {
    const s = await api('/api/status');
    const pill = $('statusPill');
    pill.textContent = s.connected ? 'Phone Online' : 'Phone Offline';
    pill.className = 'pill ' + (s.connected ? 'ok' : 'err');
    $('lastSeen').textContent = s.lastSeenAt ? 'Last seen ' + new Date(s.lastSeenAt).toLocaleTimeString() : 'Never connected';

    const d = s.device || {};
    const t = s.telemetry || {};
    $('mModel').textContent = [d.manufacturer, d.model].filter(Boolean).join(' ') || '—';
    $('mBattery').textContent = t.battery != null ? \`\${t.battery}%\${t.charging ? ' ⚡' : ''}\` : '—';
    $('mNetwork').textContent = t.network || '—';
    $('mMem').textContent = \`\${t.ramFreeMb ?? '—'} MB / \${t.storageFreeMb ?? '—'} MB\`;
    $('mApp').textContent = \`\${t.screenOn === false ? 'OFF' : 'ON'} · \${t.foregroundApp || '—'}\`;
    $('mTemp').textContent = \`\${t.temperatureC != null ? t.temperatureC.toFixed(1) + '°C' : '—'} · \${d.shizukuAvailable ? 'Shizuku OK' : 'No Shizuku'}\`;
    $('pAcc').textContent = 'Accessibility: ' + (d.accessibilityEnabled ? 'ON' : 'OFF');
    $('pNotif').textContent = 'Notifications: ' + (d.notificationsEnabled ? 'ON' : 'OFF');
    $('pTools').textContent = 'Tools: ' + (s.toolCount ?? 0);

    const a = await api('/api/audit?limit=50');
    const rows = a.audit || [];
    $('auditCount').textContent = rows.length + ' calls';
    const tb = $('auditBody');
    tb.innerHTML = '';
    for (const r of rows) {
      const tr = document.createElement('tr');
      const time = new Date(r.ts).toLocaleTimeString();
      const summary = (r.ok ? r.summary : r.error) || '';
      tr.innerHTML = \`<td>\${time}</td><td><span class="tag">\${r.source}</span></td><td><code>\${esc(r.tool)}</code></td><td><span class="tag \${r.ok ? 'ok' : 'err'}">\${r.ok ? 'OK' : 'ERR'}</span></td><td>\${r.durationMs}</td><td>\${esc(summary)}</td>\`;
      tb.appendChild(tr);
    }
  } catch {}
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

async function runTool(name, args) {
  return api('/api/tools/' + encodeURIComponent(name), {
    method: 'POST',
    body: JSON.stringify(args || {}),
  });
}

async function captureScreen() {
  $('captureBtn').disabled = true;
  try {
    const res = await runTool('screen_screenshot', { maxWidth: 720, quality: 65 });
    const imgBlock = (res.content || []).find((c) => c.type === 'image');
    if (res.ok && imgBlock && imgBlock.data) {
      const img = $('screenImg');
      img.src = 'data:' + (imgBlock.mimeType || 'image/jpeg') + ';base64,' + imgBlock.data;
      img.classList.remove('hidden');
      $('screenPlaceholder').classList.add('hidden');
      const metaBlock = (res.content || []).find((c) => c.type === 'text');
      if (metaBlock && metaBlock.text) {
        try {
          const parsed = JSON.parse(metaBlock.text);
          if (parsed.screenWidth) imgNaturalW = parsed.screenWidth;
          if (parsed.screenHeight) imgNaturalH = parsed.screenHeight;
        } catch {}
      }
    } else {
      $('screenPlaceholder').textContent = res.error || 'Screenshot unavailable';
      $('screenPlaceholder').classList.remove('hidden');
      $('screenImg').classList.add('hidden');
    }
  } finally {
    $('captureBtn').disabled = false;
  }
}

$('captureBtn').addEventListener('click', captureScreen);
$('autoRefresh').addEventListener('change', (e) => {
  if (e.target.checked) {
    captureScreen();
    autoTimer = setInterval(captureScreen, 3000);
  } else if (autoTimer) {
    clearInterval(autoTimer);
    autoTimer = null;
  }
});

$('screenImg').addEventListener('click', async (e) => {
  const rect = e.target.getBoundingClientRect();
  const x = Math.round(((e.clientX - rect.left) / rect.width) * imgNaturalW);
  const y = Math.round(((e.clientY - rect.top) / rect.height) * imgNaturalH);
  await runTool('ui_tap', { x, y });
  setTimeout(captureScreen, 500);
});

document.querySelectorAll('[data-nav]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    await runTool('ui_global_action', { action: btn.dataset.nav });
    setTimeout(captureScreen, 500);
  });
});

$('uiTreeBtn').addEventListener('click', async () => {
  const out = $('uiTreeOut');
  out.classList.remove('hidden');
  out.textContent = 'Loading...';
  const res = await runTool('ui_tree', { maxNodes: 150 });
  out.textContent = res.ok ? ((res.content || []).find((c) => c.type === 'text')?.text || JSON.stringify(res, null, 2)) : (res.error || 'Error');
});

$('runToolBtn').addEventListener('click', async () => {
  const out = $('toolOut');
  out.classList.remove('hidden');
  let args = {};
  try {
    args = JSON.parse($('toolArgs').value || '{}');
  } catch (err) {
    out.textContent = 'Invalid JSON arguments: ' + err.message;
    return;
  }
  out.textContent = 'Running...';
  const res = await runTool($('toolSelect').value, args);
  out.textContent = JSON.stringify(res, null, 2);
  refreshStatus();
});

async function refreshGmail() {
  try {
    const g = await api('/api/gmail/accounts');
    const accs = g.accounts || [];
    const pill = $('gmailPill');
    pill.textContent = g.configured ? \`\${accs.length} connected\` : 'OAuth not set';
    pill.className = 'pill ' + (g.configured ? (accs.length ? 'ok' : '') : 'err');
    $('gmailRedirectRow').textContent = 'Redirect URI: ' + (g.redirectUri || '');
    $('connectGmailBtn').disabled = !g.configured;
    const list = $('gmailList');
    list.innerHTML = '';
    if (!accs.length) {
      list.innerHTML = '<span class="muted">No Gmail accounts linked yet.</span>';
      return;
    }
    for (const a of accs) {
      const row = document.createElement('div');
      row.className = 'metric';
      row.style.marginBottom = '8px';
      row.style.display = 'flex';
      row.style.justifyContent = 'space-between';
      row.style.alignItems = 'center';
      row.style.gap = '8px';
      const sv = a.services || {};
      const badges = [
        sv.gmail ? 'GMAIL' : '', sv.drive ? 'DRIVE' : '', sv.calendar ? 'CAL' : '',
        sv.contacts ? 'CONTACTS' : '', sv.tasks ? 'TASKS' : '', sv.docs ? 'DOCS' : '',
        sv.sheets ? 'SHEETS' : '', sv.slides ? 'SLIDES' : '', sv.youtube ? 'YT' : '',
        sv.ytComments ? 'YT-SSL' : '', sv.ytAnalytics ? 'YT-ANALYTICS' : '',
      ].filter(Boolean).map((b) => \`<span class="tag ok">\${b}</span>\`).join(' ');
      row.innerHTML = \`<div><div class="v" style="font-size:13px">\${esc(a.email)} \${a.isDefault ? '<span class="tag ok">DEFAULT</span>' : ''}</div><div class="k" style="margin-top:4px">alias: \${esc(a.alias)} · \${badges || '<span class="tag">reconnect</span>'}</div></div><div class="row">\${a.isDefault ? '' : \`<button class="btn secondary" data-gm-def="\${esc(a.email)}" style="padding:5px 8px;font-size:11px">Default</button>\`}<button class="btn danger" data-gm-del="\${esc(a.email)}" style="padding:5px 8px;font-size:11px">Remove</button></div>\`;
      list.appendChild(row);
    }
    list.querySelectorAll('[data-gm-def]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api('/api/gmail/accounts/' + encodeURIComponent(btn.dataset.gmDef) + '/default', { method: 'POST' });
        refreshGmail();
      });
    });
    list.querySelectorAll('[data-gm-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Disconnect ' + btn.dataset.gmDel + '?')) return;
        await api('/api/gmail/accounts/' + encodeURIComponent(btn.dataset.gmDel), { method: 'DELETE' });
        refreshGmail();
      });
    });
  } catch {}
}

$('connectGmailBtn').addEventListener('click', async () => {
  const alias = $('gmailAlias').value.trim();
  const data = await api('/api/gmail/auth-url?alias=' + encodeURIComponent(alias));
  if (data.ok && data.url) {
    window.location.href = data.url;
  } else {
    $('gmailNotice').textContent = data.error || 'Failed creating OAuth URL';
  }
});

// ---- v3.0.0 Tab Navigation & Handlers ----
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    ['tabControl', 'tabMemory', 'tabFinance', 'tabTelegram'].forEach((id) => $(id).classList.add('hidden'));
    const target = btn.dataset.tab;
    $(target).classList.remove('hidden');
    if (target === 'tabMemory') refreshMemories();
    if (target === 'tabFinance') refreshFinance();
    if (target === 'tabTelegram') refreshTelegram();
  });
});

async function refreshMemories(query = '') {
  try {
    const res = await api('/api/memories' + (query ? '?q=' + encodeURIComponent(query) : ''));
    const rows = res.memories || [];
    $('memCount').textContent = rows.length + ' items';
    const tb = $('memBody');
    tb.innerHTML = '';
    for (const m of rows) {
      const tr = document.createElement('tr');
      tr.innerHTML = \`<td>#\${m.id}</td><td><span class="tag">\${esc(m.category)}</span></td><td>\${esc(m.content)}</td><td>\${esc(m.tags)}</td><td>\${esc(m.source)}</td><td><button class="btn danger" data-mem-del="\${m.id}" style="padding:3px 7px;font-size:11px">Del</button></td>\`;
      tb.appendChild(tr);
    }
    tb.querySelectorAll('[data-mem-del]').forEach((b) => b.addEventListener('click', async () => {
      await api('/api/memories/' + b.dataset.memDel, { method: 'DELETE' });
      refreshMemories($('memSearch').value.trim());
    }));
  } catch {}
}

$('memSaveBtn').addEventListener('click', async () => {
  const content = $('memContent').value.trim();
  if (!content) return;
  const res = await api('/api/memories', { method: 'POST', body: JSON.stringify({ content, category: $('memCategory').value.trim() || 'general', tags: $('memTags').value.trim() }) });
  $('memNotice').textContent = res.ok ? ('Saved #' + res.memory.id + (res.redacted ? ' (redacted sensitive digits)' : '')) : (res.error || 'Error');
  $('memContent').value = '';
  refreshMemories();
});
$('memSearchBtn').addEventListener('click', () => refreshMemories($('memSearch').value.trim()));

async function refreshFinance() {
  try {
    const [sumRes, txRes, billRes, cardRes] = await Promise.all([
      api('/api/finance/summary'),
      api('/api/finance/transactions?limit=50'),
      api('/api/finance/bills'),
      api('/api/finance/cards'),
    ]);
    const s = sumRes.summary || {};
    $('finSpent').textContent = '₹' + Math.round(s.totalSpent || 0).toLocaleString('en-IN');
    $('finIncome').textContent = '₹' + Math.round(s.totalIncome || 0).toLocaleString('en-IN');
    $('finBillsCount').textContent = (s.openBillsCount || 0) + ' (₹' + Math.round(s.openBillsTotal || 0).toLocaleString('en-IN') + ')';
    $('finSubsCount').textContent = (sumRes.subscriptions || []).length;

    const cb = $('cardBody'); cb.innerHTML = '';
    const balByMask = {};
    for (const bl of (cardRes.cardBalances || [])) balByMask[bl.mask] = bl;
    for (const c of (cardRes.cards || [])) {
      const bl = balByMask['XX' + c.last4] || {};
      const tr = document.createElement('tr');
      tr.innerHTML = \`<td>\${esc(c.bank)}</td><td>\${esc(c.nickname)}</td><td><code>XX\${esc(c.last4)}</code></td><td>\${bl.statementTotalDue != null ? '₹' + Math.round(bl.statementTotalDue).toLocaleString('en-IN') + (bl.pdfVerified ? ' <span class="tag ok">PDF</span>' : '') : '—'}</td><td>₹\${Math.round(bl.unbilledSpend || 0).toLocaleString('en-IN')}</td><td><b>₹\${Math.round(bl.estimatedOutstanding || 0).toLocaleString('en-IN')}</b></td><td><button class="btn danger" data-card-del="\${c.id}" style="padding:3px 7px;font-size:11px">Del</button></td>\`;
      cb.appendChild(tr);
    }
    cb.querySelectorAll('[data-card-del]').forEach((b) => b.addEventListener('click', async () => {
      await api('/api/finance/cards/' + b.dataset.cardDel, { method: 'DELETE' });
      refreshFinance();
    }));

    const bb = $('billBody'); bb.innerHTML = '';
    for (const b of (billRes.bills || [])) {
      const tr = document.createElement('tr');
      tr.innerHTML = \`<td>\${esc(b.biller)}\${b.pdf_verified ? ' <span class="tag ok">PDF</span>' : ''}</td><td>₹\${Number(b.amount).toLocaleString('en-IN')}</td><td>\${b.min_due != null ? '₹' + Number(b.min_due).toLocaleString('en-IN') : '—'}</td><td>\${esc(b.due_date || '—')}</td><td><code>\${esc(b.account_mask || '—')}</code></td><td><span class="tag \${b.status === 'paid' ? 'ok' : ''}">\${esc(b.status)}</span></td><td>\${b.status === 'open' ? \`<button class="btn secondary" data-bill-paid="\${b.id}" style="padding:3px 7px;font-size:11px">Mark Paid</button>\` : ''}</td>\`;
      bb.appendChild(tr);
    }
    bb.querySelectorAll('[data-bill-paid]').forEach((b) => b.addEventListener('click', async () => {
      await api('/api/finance/bills/' + b.dataset.billPaid + '/paid', { method: 'POST' });
      refreshFinance();
    }));

    const tb = $('txBody'); tb.innerHTML = '';
    for (const t of (txRes.transactions || [])) {
      const tr = document.createElement('tr');
      tr.innerHTML = \`<td>\${esc(t.occurred_at)}</td><td><span class="tag \${t.direction === 'credit' ? 'ok' : 'err'}">\${esc(t.direction)}</span></td><td>₹\${Number(t.amount).toLocaleString('en-IN')}</td><td>\${esc(t.channel)}</td><td>\${esc(t.merchant)}</td><td>\${esc(t.category)}</td><td><code>\${esc(t.account_mask || '—')}</code></td>\`;
      tb.appendChild(tr);
    }

    const sb = $('scanBody'); sb.innerHTML = '';
    for (const sc of (sumRes.scans || [])) {
      const tr = document.createElement('tr');
      tr.innerHTML = \`<td>\${new Date(sc.ts).toLocaleString()}</td><td>\${esc(sc.sources)}</td><td>\${esc(sc.summary)}</td><td>\${sc.duration_ms}</td>\`;
      sb.appendChild(tr);
    }
  } catch {}
}

$('finScanBtn').addEventListener('click', async () => {
  $('finNotice').textContent = 'Scanning omwaman1 Gmail + SMS...';
  const res = await api('/api/finance/scan', { method: 'POST', body: JSON.stringify({}) });
  $('finNotice').textContent = res.summary || res.error || 'Done';
  refreshFinance();
});
$('finSyncBtn').addEventListener('click', async () => {
  $('finNotice').textContent = 'Syncing Google Sheet...';
  const res = await api('/api/finance/sync-sheet', { method: 'POST' });
  $('finNotice').textContent = res.ok ? ('Synced ' + res.rowsWritten + ' rows: ' + res.url) : (res.error || 'Error');
});
$('finBackupBtn').addEventListener('click', async () => {
  $('finNotice').textContent = 'Uploading encrypted backup...';
  const res = await api('/api/backup/now', { method: 'POST' });
  $('finNotice').textContent = res.ok ? ('Backup saved: ' + res.name) : (res.error || 'Error');
});
$('cardAddBtn').addEventListener('click', async () => {
  const res = await api('/api/finance/cards', {
    method: 'POST',
    body: JSON.stringify({
      bank: $('cardBank').value.trim(),
      nickname: $('cardNick').value.trim(),
      last4: $('cardLast4').value.trim(),
      dueDay: $('cardDue').value ? Number($('cardDue').value) : undefined,
      creditLimit: $('cardLimit').value ? Number($('cardLimit').value) : undefined,
    }),
  });
  $('finNotice').textContent = res.ok ? 'Masked card saved.' : (res.error || 'Blocked');
  if (res.ok) { $('cardBank').value = ''; $('cardNick').value = ''; $('cardLast4').value = ''; $('cardDue').value = ''; $('cardLimit').value = ''; }
  refreshFinance();
});

async function refreshTelegram() {
  try {
    const [ov, vl] = await Promise.all([api('/api/v3/overview'), api('/api/vault/labels')]);
    const tg = ov.telegram || {};
    const gm = ov.gemini || {};
    const db = ov.db || {};
    $('tgPill').textContent = tg.running ? ('Online @' + (tg.botUsername || 'bot')) : (tg.configured ? 'Stopped' : 'Not configured');
    $('tgPill').className = 'pill ' + (tg.running ? 'ok' : '');
    $('tgBot').textContent = tg.running ? ('Locked (' + tg.lockedToUserIds + ' ID)') : 'Set TELEGRAM_BOT_TOKEN';
    $('tgGemini').textContent = gm.configured ? ((gm.totalSlots || 1) + ' slot(s) · ' + (gm.model || 'ready') + (gm.rateLimited ? ' (cooldown)' : '')) : 'Not configured';
    $('tgDb').textContent = (db.dbSizeKb || 0) + ' KB · ' + (db.memories || 0) + ' / ' + (db.transactions || 0);
    $('tgBackup').textContent = db.lastBackupFile || 'Never';
    $('tgReadOnly').checked = Boolean(tg.readOnly);

    const vb = $('vaultBody'); vb.innerHTML = '';
    for (const l of (vl.labels || [])) {
      const tr = document.createElement('tr');
      tr.innerHTML = \`<td><code>\${esc(l.label)}</code></td><td>\${esc(l.category)}</td><td>\${new Date(l.updatedAt).toLocaleString()}</td><td><button class="btn danger" data-vl-del="\${esc(l.label)}" style="padding:3px 7px;font-size:11px">Del</button></td>\`;
      vb.appendChild(tr);
    }
    vb.querySelectorAll('[data-vl-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Delete vault item ' + b.dataset.vlDel + '?')) return;
      await api('/api/vault/labels/' + encodeURIComponent(b.dataset.vlDel), { method: 'DELETE' });
      refreshTelegram();
    }));

    const ab = $('tgAuditBody'); ab.innerHTML = '';
    for (const r of (ov.telegramAudit || [])) {
      const tr = document.createElement('tr');
      tr.innerHTML = \`<td>\${new Date(r.ts).toLocaleTimeString()}</td><td>\${esc(r.kind)}</td><td><code>\${esc(r.command)}</code></td><td>\${esc(r.summary)}</td><td><span class="tag \${r.ok ? 'ok' : 'err'}">\${r.ok ? 'OK' : 'ERR'}</span></td>\`;
      ab.appendChild(tr);
    }
  } catch {}
}

$('tgReadOnly').addEventListener('change', async (e) => {
  const res = await api('/api/telegram/readonly', { method: 'POST', body: JSON.stringify({ enabled: e.target.checked }) });
  $('tgNotice').textContent = res.ok ? ('Read-Only Mode: ' + (res.readOnly ? 'ON' : 'OFF')) : 'Error';
});
$('tgBriefBtn').addEventListener('click', async () => {
  $('tgNotice').textContent = 'Building briefing...';
  const res = await api('/api/telegram/briefing', { method: 'POST' });
  $('tgNotice').textContent = res.ok ? (res.sent ? 'Briefing sent to Telegram.' : 'Preview generated (Telegram not configured).') : (res.error || 'Error');
});

let mcpConfigCache = null;

async function copyText(label, val) {
  try {
    await navigator.clipboard.writeText(val);
    $('mcpCopyNotice').textContent = 'Copied ' + label + '!';
    $('mcpCopyNotice').style.color = 'var(--ok)';
    setTimeout(() => { if ($('mcpCopyNotice').textContent === 'Copied ' + label + '!') $('mcpCopyNotice').textContent = ''; }, 2500);
  } catch {
    $('mcpCopyNotice').textContent = 'Copy blocked by browser — select manually.';
    $('mcpCopyNotice').style.color = 'var(--err)';
  }
}

async function refreshMcpConnect() {
  try {
    const cfg = await api('/api/dashboard/mcp-config');
    mcpConfigCache = cfg;
    $('mcpUrlInput').value = cfg.mcpUrl || '';
    const box = $('oauthClientsList');
    const clients = cfg.connectedClients || [];
    if (!clients.length) {
      box.innerHTML = '<div class="muted" style="font-size:12px">No OAuth AI apps connected yet.</div>';
      return;
    }
    box.innerHTML = '<div class="muted" style="font-size:11px;text-transform:uppercase;margin:8px 0 4px">Connected AI Apps (OAuth)</div>' +
      clients.map((c) => \`<div class="row" style="justify-content:space-between;padding:5px 0;border-top:1px solid var(--border)">
        <span style="font-size:13px"><strong>\${esc(c.clientName)}</strong> <span class="muted" style="font-size:11px">· \${c.lastUsedAt ? ('used ' + new Date(c.lastUsedAt).toLocaleString()) : ('added ' + new Date(c.createdAt).toLocaleDateString())}</span></span>
        <button class="btn danger" data-oauth-revoke="\${c.id}" style="padding:3px 8px;font-size:11px">Revoke</button>
      </div>\`).join('');
    box.querySelectorAll('[data-oauth-revoke]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Revoke this AI app connection?')) return;
      await api('/api/dashboard/oauth-tokens/' + encodeURIComponent(b.dataset.oauthRevoke), { method: 'DELETE' });
      refreshMcpConnect();
    }));
  } catch {}
}

async function refreshCheq() {
  try {
    const st = await api('/api/cheq/status');
    const pill = $('cheqPill');
    const disc = $('disconnectCheqBtn');
    const btn = $('connectCheqBtn');
    if (st.connected) {
      pill.textContent = 'Connected';
      pill.className = 'pill ok';
      disc.classList.remove('hidden');
      btn.textContent = 'Reconnect CheQ';
    } else {
      pill.textContent = 'Not connected';
      pill.className = 'pill err';
      disc.classList.add('hidden');
      btn.textContent = '+ Connect CheQ';
    }
  } catch {}
}

$('connectCheqBtn').addEventListener('click', async () => {
  try {
    const out = await api('/api/cheq/auth-url');
    if (out.ok && out.url) window.location.href = out.url;
    else { $('cheqNotice').textContent = out.error || 'Failed to start CheQ login'; $('cheqNotice').style.color = 'var(--err)'; }
  } catch (err) {
    $('cheqNotice').textContent = String(err);
    $('cheqNotice').style.color = 'var(--err)';
  }
});

$('disconnectCheqBtn').addEventListener('click', async () => {
  if (!confirm('Disconnect CheQ account?')) return;
  await api('/api/cheq/disconnect', { method: 'POST' });
  $('cheqNotice').textContent = 'CheQ disconnected.';
  $('cheqNotice').style.color = '';
  refreshCheq();
});

$('copyMcpUrlBtn').addEventListener('click', () => mcpConfigCache && copyText('MCP URL', mcpConfigCache.mcpUrl));
$('copyMcpJsonBtn').addEventListener('click', () => mcpConfigCache && copyText('JSON config', mcpConfigCache.jsonConfig));
$('copyMcpCliBtn').addEventListener('click', () => mcpConfigCache && copyText('CLI command', mcpConfigCache.cliCommand));
$('copyMcpDirectBtn').addEventListener('click', () => mcpConfigCache && copyText('Direct URL', mcpConfigCache.directUrl));

(async function init() {
  const qs = new URLSearchParams(window.location.search);
  if (qs.get('gmail_connected')) {
    $('gmailNotice').textContent = 'Connected Gmail: ' + qs.get('gmail_connected');
    $('gmailNotice').style.color = 'var(--ok)';
    window.history.replaceState({}, '', '/dashboard');
  } else if (qs.get('gmail_error')) {
    $('gmailNotice').textContent = 'Gmail OAuth error: ' + qs.get('gmail_error');
    $('gmailNotice').style.color = 'var(--err)';
    window.history.replaceState({}, '', '/dashboard');
  } else if (qs.get('cheq_connected')) {
    $('cheqNotice').textContent = 'CheQ connected! Ask Telegram about your credit card bills or CheQ chips.';
    $('cheqNotice').style.color = 'var(--ok)';
    window.history.replaceState({}, '', '/dashboard');
  } else if (qs.get('cheq_error')) {
    $('cheqNotice').textContent = 'CheQ OAuth error: ' + qs.get('cheq_error');
    $('cheqNotice').style.color = 'var(--err)';
    window.history.replaceState({}, '', '/dashboard');
  }
  try {
    await api('/api/status');
    showApp();
    await loadTools();
    await refreshStatus();
    await refreshGmail();
    await refreshMcpConnect();
    await refreshCheq();
  } catch {
    showLogin();
  }
  setInterval(() => {
    if (!$('appView').classList.contains('hidden')) {
      refreshStatus();
    }
  }, 3000);
})();
</script>
</body>
</html>`;
}
