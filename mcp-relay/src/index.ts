import http from "node:http";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import { WebSocketServer } from "ws";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { PhoneBridge, type ToolResultPayload } from "./bridge.js";
import { renderDashboardHtml } from "./dashboard.js";
import { GmailManager } from "./gmail.js";
import { DriveManager } from "./drive.js";
import { GoogleServicesManager } from "./google_services.js";
import { YouTubeManager } from "./youtube.js";
import { MySoulDB } from "./db.js";
import { PrivateVault } from "./vault.js";
import { MemoryManager } from "./memory.js";
import { FinanceManager } from "./finance.js";
import { AiRouter } from "./ai_router.js";
import { TelegramBot } from "./telegram.js";
import { LoginRateLimiter, McpOAuthServer, getClientIp } from "./mcp_oauth.js";
import { CheqManager } from "./cheq.js";

const PORT = Number(process.env.PORT ?? 8787);
const API_KEY = (process.env.API_KEY ?? "").trim();
const DASHBOARD_PASSWORD = (process.env.DASHBOARD_PASSWORD ?? "").trim();
const DASHBOARD_SESSION_TOKEN =
  DASHBOARD_PASSWORD && API_KEY
    ? createHmac("sha256", API_KEY).update(`mysoul-dash-session:${DASHBOARD_PASSWORD}`).digest("hex")
    : "";

if (!API_KEY) {
  console.warn("[warn] API_KEY is not set! Set API_KEY in environment before exposing publicly.");
}

const bridge = new PhoneBridge();
const gmail = new GmailManager({ apiKey: API_KEY });
const drive = new DriveManager(gmail);
const gsvc = new GoogleServicesManager(gmail);
const yt = new YouTubeManager(gmail);
const db = new MySoulDB({ apiKey: API_KEY });
const cheq = new CheqManager(db);
const vault = new PrivateVault(db);
const memory = new MemoryManager(db);
const finance = new FinanceManager(db, gmail, bridge, vault);
const gemini = new AiRouter(db);
const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: false }));

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

const loginLimiter = new LoginRateLimiter();

function verifyUserPassword(input: string): boolean {
  const clean = input.trim();
  if (!clean) return false;
  if (API_KEY && safeEqual(clean, API_KEY)) return true;
  if (DASHBOARD_PASSWORD && safeEqual(clean, DASHBOARD_PASSWORD)) return true;
  return !API_KEY && !DASHBOARD_PASSWORD;
}

const mcpOAuth = new McpOAuthServer(db, {
  verifyPassword: verifyUserPassword,
  limiter: loginLimiter,
});

function parseCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function extractToken(req: Request | http.IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const xKey = req.headers["x-api-key"];
  if (typeof xKey === "string" && xKey.trim()) return xKey.trim();

  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    const q = url.searchParams.get("token") ?? url.searchParams.get("key");
    if (q) return q.trim();
  } catch {
    // ignore
  }

  return parseCookie(req.headers.cookie, "mysoul_token");
}

function isAuthorized(req: Request | http.IncomingMessage): boolean {
  if (!API_KEY) return true;
  const tok = extractToken(req);
  if (!tok) return false;
  if (safeEqual(tok, API_KEY)) return true;
  if (tok.startsWith("msl_") && mcpOAuth.verifyAccessToken(tok)) return true;
  // Dashboard session cookie derived from DASHBOARD_PASSWORD (cookie-only, never accepted via Bearer/query)
  const cookieTok = parseCookie(req.headers.cookie, "mysoul_token");
  if (DASHBOARD_SESSION_TOKEN && cookieTok && safeEqual(cookieTok, DASHBOARD_SESSION_TOKEN)) {
    return true;
  }
  return false;
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthorized(req)) {
    if (req.path === "/mcp" || req.path.startsWith("/mcp/")) {
      const origin = mcpOAuth.getOrigin(req);
      res.setHeader(
        "WWW-Authenticate",
        `Bearer realm="MYSOUL", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
      );
    }
    res.status(401).json({ error: "Unauthorized. Use OAuth login, Authorization: Bearer <API_KEY>, or ?token=<API_KEY>." });
    return;
  }
  next();
}

let telegram: TelegramBot;

async function dispatchTool(
  name: string,
  args: Record<string, unknown>,
  source: "mcp" | "rest" | "dashboard",
): Promise<ToolResultPayload> {
  const isServerTool =
    gmail.isGmailTool(name) ||
    drive.isDriveTool(name) ||
    yt.isYouTubeTool(name) ||
    gsvc.isGoogleServiceTool(name) ||
    memory.isMemoryTool(name) ||
    finance.isFinanceTool(name) ||
    cheq.isCheqTool(name) ||
    name === "telegram_send_briefing";

  if (isServerTool) {
    let result: ToolResultPayload;
    if (name === "telegram_send_briefing") {
      const started = Date.now();
      try {
        const res = await telegram.sendBriefing();
        result = { ok: true, content: [{ type: "text", text: JSON.stringify(res, null, 2) }], durationMs: Date.now() - started };
      } catch (err) {
        result = { ok: false, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - started };
      }
    } else if (cheq.isCheqTool(name)) {
      result = await cheq.callTool(name, args);
    } else if (memory.isMemoryTool(name)) {
      result = await memory.callTool(name, args);
    } else if (finance.isFinanceTool(name)) {
      result = await finance.callTool(name, args);
    } else if (yt.isYouTubeTool(name)) {
      result = await yt.callTool(name, args);
    } else if (gsvc.isGoogleServiceTool(name)) {
      result = await gsvc.callTool(name, args);
    } else if (drive.isDriveTool(name)) {
      result = await drive.callTool(name, args);
    } else {
      result = await gmail.callTool(name, args);
    }
    const firstText = result.content?.find((c) => c.type === "text")?.text;
    bridge.pushAudit({
      id: randomUUID(),
      ts: Date.now(),
      source,
      tool: name,
      args,
      ok: result.ok,
      durationMs: result.durationMs,
      error: result.error,
      summary: result.ok ? (firstText ?? "ok").slice(0, 180) : result.error,
    });
    return result;
  }
  return bridge.callTool(name, args, source, 60_000);
}

telegram = new TelegramBot({
  store: db,
  vault,
  memory,
  finance,
  gemini,
  gmail,
  gsvc,
  yt,
  bridge,
  dispatchTool,
  getTools: () => bridge.getTools(),
});

function createMcpServer(): Server {
  const server = new Server(
    { name: "mysoul-android-companion", version: "3.2.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = bridge.getTools().map((t) => ({
      name: t.name,
      description: `${t.description}${t.risky ? " [risky]" : ""}`,
      inputSchema: t.inputSchema,
    }));
    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    const result = await dispatchTool(name, args, "mcp");

    if (!result.ok) {
      return {
        isError: true,
        content: [{ type: "text", text: result.error ?? "Tool execution failed" }],
      };
    }

    const blocks = (result.content ?? []).map((c) => {
      if (c.type === "image" && c.data) {
        return {
          type: "image" as const,
          data: c.data,
          mimeType: c.mimeType ?? "image/jpeg",
        };
      }
      return {
        type: "text" as const,
        text: c.text ?? "",
      };
    });

    return {
      content: blocks.length > 0 ? blocks : [{ type: "text", text: "ok" }],
    };
  });

  return server;
}

// ---- Health Check ----
app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    version: "3.2.0",
    phoneConnected: bridge.isConnected(),
    gmailAccounts: gmail.listAccountsPublic().length,
    telegramRunning: telegram.getStatus().running,
    aiConfigured: gemini.isConfigured(),
    aiSlots: gemini.getStatus().totalSlots,
    geminiConfigured: gemini.isConfigured(),
    uptimeSec: Math.round(process.uptime()),
  });
});

// ---- Dashboard ----
app.get("/", (_req, res) => res.redirect("/dashboard"));
app.get("/dashboard", (_req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(renderDashboardHtml());
});

app.post("/api/dashboard/login", (req, res) => {
  const ip = getClientIp(req);
  const gate = loginLimiter.check(ip);
  if (!gate.allowed) {
    res.status(429).json({ ok: false, error: `Too many failed attempts. Try again in ${Math.ceil(gate.retryAfterSec / 60)} min.` });
    return;
  }
  const input =
    typeof req.body?.token === "string"
      ? req.body.token.trim()
      : typeof req.body?.password === "string"
        ? req.body.password.trim()
        : "";
  const isApiKey = Boolean(API_KEY) && safeEqual(input, API_KEY);
  const isDashPw = Boolean(DASHBOARD_PASSWORD) && safeEqual(input, DASHBOARD_PASSWORD);
  if (API_KEY && !isApiKey && !isDashPw) {
    loginLimiter.recordFailure(ip);
    res.status(401).json({ ok: false, error: "Invalid password or API key" });
    return;
  }
  loginLimiter.recordSuccess(ip);
  const cookieVal = isDashPw && DASHBOARD_SESSION_TOKEN ? DASHBOARD_SESSION_TOKEN : input;
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.setHeader(
    "Set-Cookie",
    `mysoul_token=${encodeURIComponent(cookieVal)}; HttpOnly; Path=/; SameSite=Strict${secure ? "; Secure" : ""}; Max-Age=604800`,
  );
  res.json({ ok: true });
});

app.post("/api/dashboard/logout", (_req, res) => {
  res.setHeader("Set-Cookie", "mysoul_token=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0");
  res.json({ ok: true });
});

// ---- Dashboard one-click MCP Connect helper (pre-filled behind dashboard login) ----
app.get("/api/dashboard/mcp-config", requireAuth, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const origin = mcpOAuth.getOrigin(req);
  const mcpUrl = `${origin}/mcp`;
  const directUrl = API_KEY ? `${origin}/mcp?token=${encodeURIComponent(API_KEY)}` : mcpUrl;
  const jsonConfig = JSON.stringify(
    {
      mcpServers: {
        mysoul: {
          serverUrl: mcpUrl,
          headers: { Authorization: `Bearer ${API_KEY}` },
        },
      },
    },
    null,
    2,
  );
  const cliCommand = `agy mcp add mysoul ${mcpUrl} --header "Authorization: Bearer ${API_KEY}"`;
  res.json({
    mcpUrl,
    directUrl,
    jsonConfig,
    cliCommand,
    connectedClients: mcpOAuth.listConnected(),
  });
});

app.delete("/api/dashboard/oauth-tokens/:id", requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ ok: false, error: "Invalid token id" });
    return;
  }
  res.json({ ok: mcpOAuth.revokeToken(id) });
});

// ---- MCP OAuth 2.1 + PKCE + Dynamic Client Registration (connect with just URL + password) ----
app.get("/.well-known/oauth-protected-resource", (req, res) => {
  res.json(mcpOAuth.getProtectedResourceMetadata(req));
});
app.get("/.well-known/oauth-protected-resource/mcp", (req, res) => {
  res.json(mcpOAuth.getProtectedResourceMetadata(req));
});
app.get("/.well-known/oauth-authorization-server", (req, res) => {
  res.json(mcpOAuth.getAuthorizationServerMetadata(req));
});
app.post("/oauth/mcp/register", (req, res) => mcpOAuth.handleRegister(req, res));
app.get("/oauth/mcp/authorize", (req, res) => mcpOAuth.handleAuthorizeGet(req, res));
app.post("/oauth/mcp/authorize", (req, res) => mcpOAuth.handleAuthorizePost(req, res));
app.post("/oauth/mcp/token", (req, res) => mcpOAuth.handleToken(req, res));

// ---- CheQ MCP OAuth 2.1 CIMD Client (https://mcp.cheq.one/mcp) ----
app.get("/oauth/cheq/client-metadata.json", (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.json(cheq.getClientMetadata(mcpOAuth.getOrigin(req)));
});
app.get("/api/cheq/status", requireAuth, (_req, res) => {
  res.json(cheq.getStatus());
});
app.get("/api/cheq/auth-url", requireAuth, (req, res) => {
  try {
    const url = cheq.createAuthUrl(mcpOAuth.getOrigin(req));
    res.json({ ok: true, url });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.get("/oauth/cheq/callback", async (req, res) => {
  const oauthErr = typeof req.query.error === "string" ? req.query.error : "";
  if (oauthErr) {
    const desc = typeof req.query.error_description === "string" ? `: ${req.query.error_description}` : "";
    res.redirect(`/dashboard?cheq_error=${encodeURIComponent(oauthErr + desc)}`);
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (!code || !state) {
    res.redirect("/dashboard?cheq_error=missing_code_or_state");
    return;
  }
  const out = await cheq.handleCallback(code, state);
  if (out.ok) {
    res.redirect("/dashboard?cheq_connected=1");
  } else {
    res.redirect(`/dashboard?cheq_error=${encodeURIComponent(out.error)}`);
  }
});
app.post("/api/cheq/disconnect", requireAuth, async (_req, res) => {
  await cheq.disconnect();
  res.json({ ok: true });
});

// ---- Multi-Account Gmail OAuth & Management ----
app.get("/api/gmail/accounts", requireAuth, (_req, res) => {
  res.json({
    ...gmail.getConfigSummary(),
    accounts: gmail.listAccountsPublic(),
  });
});

app.get("/api/gmail/auth-url", requireAuth, (req, res) => {
  try {
    const alias = typeof req.query.alias === "string" ? req.query.alias : "";
    const url = gmail.createAuthUrl(alias);
    res.json({ ok: true, url });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/oauth/gmail/callback", async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const oauthErr = typeof req.query.error === "string" ? req.query.error : "";
  if (oauthErr) {
    res.redirect(`/dashboard?gmail_error=${encodeURIComponent(oauthErr)}`);
    return;
  }
  if (!code || !state) {
    res.redirect("/dashboard?gmail_error=missing_code_or_state");
    return;
  }
  try {
    const acc = await gmail.handleOAuthCallback(code, state);
    res.redirect(`/dashboard?gmail_connected=${encodeURIComponent(acc.email)}`);
  } catch (err) {
    res.redirect(`/dashboard?gmail_error=${encodeURIComponent(err instanceof Error ? err.message : String(err))}`);
  }
});

app.delete("/api/gmail/accounts/:email", requireAuth, (req, res) => {
  const target = Array.isArray(req.params.email) ? req.params.email[0] : req.params.email;
  const ok = gmail.removeAccount(decodeURIComponent(target));
  res.status(ok ? 200 : 404).json({ ok });
});

app.post("/api/gmail/accounts/:email/default", requireAuth, (req, res) => {
  const target = Array.isArray(req.params.email) ? req.params.email[0] : req.params.email;
  const ok = gmail.setDefault(decodeURIComponent(target));
  res.status(ok ? 200 : 404).json({ ok });
});

// ---- REST API (for scripts, n8n, webhooks, non-MCP AI systems) ----
app.get("/api/status", requireAuth, (_req, res) => {
  res.json({
    ...bridge.getStatus(),
    gmail: {
      ...gmail.getConfigSummary(),
      accounts: gmail.listAccountsPublic(),
    },
  });
});

app.get("/api/audit", requireAuth, (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
  res.json({ audit: bridge.getAudit(limit) });
});

app.get("/api/tools", requireAuth, (_req, res) => {
  res.json({ tools: bridge.getTools() });
});

app.post("/api/tools/:name", requireAuth, async (req, res) => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  const args = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
  const isDash = Boolean(parseCookie(req.headers.cookie, "mysoul_token")) && !req.headers.authorization;
  const result = await dispatchTool(name, args, isDash ? "dashboard" : "rest");
  res.status(result.ok ? 200 : 502).json(result);
});

// ---- v3.0.0 Dashboard APIs (Memory, Finance, Vault labels, Telegram, Backups) ----
app.get("/api/v3/overview", requireAuth, (_req, res) => {
  res.json({
    db: db.getStats(),
    gemini: gemini.getStatus(),
    telegram: telegram.getStatus(),
    recentScans: finance.listScanRuns(5),
    telegramAudit: db.getTelegramAudit(20),
  });
});

app.get("/api/memories", requireAuth, (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q : "";
  const category = typeof req.query.category === "string" ? req.query.category : undefined;
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
  const memories = q.trim() ? memory.search(q, limit, category) : memory.list(category, limit);
  res.json({ memories });
});

app.post("/api/memories", requireAuth, (req, res) => {
  try {
    const content = typeof req.body?.content === "string" ? req.body.content : "";
    const category = typeof req.body?.category === "string" ? req.body.category : "general";
    const tags = typeof req.body?.tags === "string" ? req.body.tags : "";
    const out = memory.save({ content, category, tags, source: "dashboard" });
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.put("/api/memories/:id", requireAuth, (req, res) => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const out = memory.update(id, {
    content: typeof req.body?.content === "string" ? req.body.content : undefined,
    category: typeof req.body?.category === "string" ? req.body.category : undefined,
    tags: typeof req.body?.tags === "string" ? req.body.tags : undefined,
  });
  res.status(out.memory ? 200 : 404).json({ ok: Boolean(out.memory), ...out });
});

app.delete("/api/memories/:id", requireAuth, (req, res) => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  res.json({ ok: memory.delete(id) });
});

app.get("/api/finance/summary", requireAuth, (req, res) => {
  const month = typeof req.query.month === "string" ? req.query.month : undefined;
  res.json({
    summary: finance.getSummary(month),
    tripsOrders: finance.listTripsOrders(undefined, 25),
    subscriptions: finance.listSubscriptions(),
    scans: finance.listScanRuns(10),
  });
});

app.get("/api/finance/transactions", requireAuth, (req, res) => {
  res.json({
    transactions: finance.listTransactions({
      month: typeof req.query.month === "string" ? req.query.month : undefined,
      category: typeof req.query.category === "string" ? req.query.category : undefined,
      limit: Number(req.query.limit ?? 50),
    }),
  });
});

app.get("/api/finance/bills", requireAuth, (req, res) => {
  res.json({ bills: finance.listBills(typeof req.query.status === "string" ? req.query.status : undefined) });
});

app.post("/api/finance/bills/:id/paid", requireAuth, (req, res) => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  res.json({ ok: finance.markBillPaid(id) });
});

app.post("/api/finance/scan", requireAuth, async (req, res) => {
  try {
    const out = await finance.scan({
      includeSms: req.body?.includeSms !== false,
      includeEmail: req.body?.includeEmail !== false,
      syncSheet: Boolean(req.body?.syncSheet),
      createCalendarReminders: req.body?.createCalendarReminders !== false,
    });
    res.json(out);
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/finance/sync-sheet", requireAuth, async (_req, res) => {
  try {
    const out = await finance.syncToSheet();
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/api/finance/cards", requireAuth, (_req, res) => {
  res.json({ cards: finance.listCards(), cardBalances: finance.getCardBalances() });
});

app.get("/api/finance/card-balances", requireAuth, (_req, res) => {
  res.json({ cardBalances: finance.getCardBalances() });
});

app.post("/api/finance/cards", requireAuth, (req, res) => {
  try {
    const card = finance.addCard({
      bank: String(req.body?.bank ?? ""),
      nickname: typeof req.body?.nickname === "string" ? req.body.nickname : undefined,
      last4: String(req.body?.last4 ?? ""),
      billingDay: req.body?.billingDay != null ? Number(req.body.billingDay) : undefined,
      dueDay: req.body?.dueDay != null ? Number(req.body.dueDay) : undefined,
      creditLimit: req.body?.creditLimit != null ? Number(req.body.creditLimit) : undefined,
      notes: typeof req.body?.notes === "string" ? req.body.notes : undefined,
    });
    res.json({ ok: true, card });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete("/api/finance/cards/:id", requireAuth, (req, res) => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  res.json({ ok: finance.deleteCard(id) });
});

// Vault metadata ONLY — decrypted values stay strictly inside Telegram /vault get
app.get("/api/vault/labels", requireAuth, (_req, res) => {
  res.json({ labels: vault.listLabels() });
});

app.delete("/api/vault/labels/:label", requireAuth, (req, res) => {
  const label = Array.isArray(req.params.label) ? req.params.label[0] : req.params.label;
  res.json({ ok: vault.delete(decodeURIComponent(label)) });
});

app.post("/api/backup/now", requireAuth, async (_req, res) => {
  try {
    const out = await finance.backupToDrive();
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/telegram/readonly", requireAuth, (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  telegram.setReadOnly(enabled);
  res.json({ ok: true, readOnly: telegram.isReadOnly() });
});

app.post("/api/telegram/briefing", requireAuth, async (_req, res) => {
  try {
    const out = await telegram.sendBriefing();
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

// ---- MCP Streamable HTTP Endpoint (stateless for rock-solid multi-AI concurrency) ----
app.post("/mcp", requireAuth, async (req, res) => {
  try {
    const server = createMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("[mcp] Error handling request:", err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: err instanceof Error ? err.message : "Internal MCP error" },
        id: null,
      });
    }
  }
});

app.get("/mcp", requireAuth, (_req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Stateless Streamable HTTP MCP server: use POST /mcp." },
    id: null,
  });
});

app.delete("/mcp", requireAuth, (_req, res) => {
  res.status(200).json({ ok: true });
});

// ---- HTTP + WebSocket Server ----
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 20 * 1024 * 1024 });

server.on("upgrade", (req, socket, head) => {
  const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  if (pathname !== "/ws/phone") {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }
  if (!isAuthorized(req)) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    bridge.attach(ws);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[mysoul-relay] v3.2.0 listening on http://0.0.0.0:${PORT}`);
  console.log(`  MCP endpoint : POST /mcp (${bridge.getTools().length} tools)`);
  console.log(`  REST API     : GET /api/tools, POST /api/tools/:name`);
  console.log(`  Phone WS     : GET /ws/phone`);
  console.log(`  Google OAuth : ${gmail.isConfigured() ? "CONFIGURED" : "NOT CONFIGURED"} (${gmail.listAccountsPublic().length} accounts — All Google Services + YouTube Studio/Analytics)`);
  console.log(`  SQLite DB    : ${db.dbPath} (FTS5 + AES-256-GCM Vault)`);
  console.log(`  AI Router    : ${gemini.isConfigured() ? `${gemini.getStatus().totalSlots} slot(s) (${gemini.getStatus().providers.map((p) => `${p.label}:${p.model}`).join(", ")})` : "NOT CONFIGURED"}`);
  console.log(`  Dashboard    : GET /dashboard`);
  telegram.start();
});
