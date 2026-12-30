import http from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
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

const PORT = Number(process.env.PORT ?? 8787);
const API_KEY = (process.env.API_KEY ?? "").trim();

if (!API_KEY) {
  console.warn("[warn] API_KEY is not set! Set API_KEY in environment before exposing publicly.");
}

const bridge = new PhoneBridge();
const gmail = new GmailManager({ apiKey: API_KEY });
const drive = new DriveManager(gmail);
const gsvc = new GoogleServicesManager(gmail);
const yt = new YouTubeManager(gmail);
const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "15mb" }));

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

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
  return safeEqual(tok, API_KEY);
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthorized(req)) {
    res.status(401).json({ error: "Unauthorized. Provide Authorization: Bearer <API_KEY> or ?token=<API_KEY>." });
    return;
  }
  next();
}

async function dispatchTool(
  name: string,
  args: Record<string, unknown>,
  source: "mcp" | "rest" | "dashboard",
): Promise<ToolResultPayload> {
  if (gmail.isGmailTool(name) || drive.isDriveTool(name) || yt.isYouTubeTool(name) || gsvc.isGoogleServiceTool(name)) {
    const result = yt.isYouTubeTool(name)
      ? await yt.callTool(name, args)
      : gsvc.isGoogleServiceTool(name)
        ? await gsvc.callTool(name, args)
        : drive.isDriveTool(name)
          ? await drive.callTool(name, args)
          : await gmail.callTool(name, args);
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

function createMcpServer(): Server {
  const server = new Server(
    { name: "mysoul-android-companion", version: "2.1.0" },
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
    version: "2.1.0",
    phoneConnected: bridge.isConnected(),
    gmailAccounts: gmail.listAccountsPublic().length,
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
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  if (API_KEY && !safeEqual(token, API_KEY)) {
    res.status(401).json({ ok: false, error: "Invalid API key" });
    return;
  }
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.setHeader(
    "Set-Cookie",
    `mysoul_token=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Strict${secure ? "; Secure" : ""}; Max-Age=604800`,
  );
  res.json({ ok: true });
});

app.post("/api/dashboard/logout", (_req, res) => {
  res.setHeader("Set-Cookie", "mysoul_token=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0");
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
  console.log(`[mysoul-relay] v2.1.0 listening on http://0.0.0.0:${PORT}`);
  console.log(`  MCP endpoint : POST /mcp (${bridge.getTools().length} tools)`);
  console.log(`  REST API     : GET /api/tools, POST /api/tools/:name`);
  console.log(`  Phone WS     : GET /ws/phone`);
  console.log(`  Google OAuth : ${gmail.isConfigured() ? "CONFIGURED" : "NOT CONFIGURED"} (${gmail.listAccountsPublic().length} accounts — All Google Services + YouTube Studio/Analytics)`);
  console.log(`  Dashboard    : GET /dashboard`);
});
