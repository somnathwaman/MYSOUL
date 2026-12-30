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
</style>
</head>
<body>
<div id="loginView" class="login-box hidden">
  <h1 style="margin:0 0 6px;font-size:20px;">MYSOUL Relay</h1>
  <p class="muted" style="margin:0 0 18px;">Enter your single relay API key to access status, screen capture, and tool runner.</p>
  <form id="loginForm">
    <input id="loginKey" type="password" placeholder="API Key" autocomplete="current-password" required />
    <div style="height:12px"></div>
    <button class="btn" style="width:100%" type="submit">Unlock Dashboard</button>
    <p id="loginErr" class="muted" style="color:var(--err);margin-top:10px;"></p>
  </form>
</div>

<div id="appView" class="hidden">
  <header>
    <div class="brand">
      <span>MYSOUL</span>
      <span id="statusPill" class="pill err">Offline</span>
    </div>
    <div class="row">
      <span id="lastSeen" class="muted">—</span>
      <button id="logoutBtn" class="btn secondary">Lock</button>
    </div>
  </header>

  <main>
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
      $('loginErr').textContent = 'Invalid API key.';
      return;
    }
    showApp();
    await loadTools();
    await refreshStatus();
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
  }
  try {
    await api('/api/status');
    showApp();
    await loadTools();
    await refreshStatus();
    await refreshGmail();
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
