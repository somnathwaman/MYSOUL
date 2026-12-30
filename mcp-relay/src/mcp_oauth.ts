import crypto from "node:crypto";
import type { Request, Response } from "express";
import type { MySoulDB } from "./db.js";

function sha256(s: string): string {
  return crypto.createHash("sha256").update(s).digest("hex");
}

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * Resolves the real client IP behind Cloudflare / Caddy for rate limiting.
 */
export function getClientIp(req: Request): string {
  const cfIp = req.headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim()) return cfIp.trim();
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) return xff.split(",")[0].trim();
  return req.socket?.remoteAddress ?? "unknown";
}

/**
 * Per-IP brute-force protection for dashboard & OAuth password login.
 * Locks out an IP for 15 minutes after 5 consecutive failed attempts.
 */
export class LoginRateLimiter {
  private readonly maxAttempts = 5;
  private readonly windowMs = 15 * 60_000;
  private readonly buckets = new Map<string, { fails: number; resetAt: number }>();

  check(ip: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const b = this.buckets.get(ip);
    if (!b || b.resetAt <= now) {
      if (b) this.buckets.delete(ip);
      return { allowed: true, retryAfterSec: 0 };
    }
    if (b.fails >= this.maxAttempts) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(ip: string): void {
    const now = Date.now();
    const b = this.buckets.get(ip);
    if (!b || b.resetAt <= now) {
      this.buckets.set(ip, { fails: 1, resetAt: now + this.windowMs });
    } else {
      b.fails++;
      if (b.fails >= this.maxAttempts) b.resetAt = now + this.windowMs;
    }
    // Keep map bounded
    if (this.buckets.size > 2000) {
      for (const [k, v] of this.buckets) {
        if (v.resetAt <= now) this.buckets.delete(k);
      }
    }
  }

  recordSuccess(ip: string): void {
    this.buckets.delete(ip);
  }
}

interface AuthCodeRecord {
  code: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  expiresAt: number;
}

export interface ConnectedOAuthClient {
  id: number;
  clientId: string;
  clientName: string;
  scope: string;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
}

/**
 * Minimal standards-compliant OAuth 2.1 + PKCE + Dynamic Client Registration (RFC 7591)
 * provider so ANY modern MCP client (Claude, Cursor, Antigravity, ChatGPT, VS Code, etc.)
 * can connect with just `https://mysoul.goexamready.com/mcp` and a one-time browser password approval.
 */
export class McpOAuthServer {
  private readonly codes = new Map<string, AuthCodeRecord>();
  private readonly accessTtlMs = 30 * 24 * 3_600_000; // 30 days (with refresh token rotation)

  constructor(
    private readonly db: MySoulDB,
    private readonly opts: {
      verifyPassword: (input: string) => boolean;
      limiter: LoginRateLimiter;
    },
  ) {}

  getOrigin(req: Request): string {
    const protoRaw = String(req.headers["x-forwarded-proto"] ?? (req.secure ? "https" : "http")).split(",")[0].trim();
    const hostRaw = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "mysoul.goexamready.com").split(",")[0].trim();
    const proto = protoRaw === "http" || protoRaw === "https" ? protoRaw : "https";
    return `${proto}://${hostRaw}`;
  }

  getProtectedResourceMetadata(req: Request) {
    const origin = this.getOrigin(req);
    return {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: ["mcp"],
      resource_documentation: `${origin}/dashboard`,
    };
  }

  getAuthorizationServerMetadata(req: Request) {
    const origin = this.getOrigin(req);
    return {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/mcp/authorize`,
      token_endpoint: `${origin}/oauth/mcp/token`,
      registration_endpoint: `${origin}/oauth/mcp/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256", "plain"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
      scopes_supported: ["mcp"],
    };
  }

  handleRegister(req: Request, res: Response): void {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const rawUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String).filter(Boolean) : [];
    const safeUris = rawUris.filter((u) => {
      try {
        const parsed = new URL(u);
        return ["https:", "http:", "cursor:", "vscode:", "vscode-insiders:", "antigravity:", "claude:"].includes(parsed.protocol) || /^[a-z][a-z0-9+.-]*:/.test(u);
      } catch {
        return false;
      }
    });
    if (safeUris.length === 0) {
      res.status(400).json({ error: "invalid_redirect_uri", error_description: "At least one valid redirect_uri is required." });
      return;
    }

    const clientId = `mcp_${crypto.randomBytes(12).toString("hex")}`;
    const clientName = String(body.client_name ?? "AI Agent").trim().slice(0, 80) || "AI Agent";
    this.db.db
      .prepare("INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?, ?, ?, ?)")
      .run(clientId, clientName, JSON.stringify(safeUris), Date.now());

    res.status(201).json({
      client_id: clientId,
      client_name: clientName,
      redirect_uris: safeUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "mcp",
    });
  }

  private getClient(clientId: string): { client_id: string; client_name: string; redirect_uris: string[] } | null {
    const row = this.db.db
      .prepare("SELECT client_id, client_name, redirect_uris FROM mcp_oauth_clients WHERE client_id = ?")
      .get(clientId) as { client_id: string; client_name: string; redirect_uris: string } | undefined;
    if (!row) return null;
    try {
      const uris = JSON.parse(row.redirect_uris) as unknown;
      return {
        client_id: row.client_id,
        client_name: row.client_name,
        redirect_uris: Array.isArray(uris) ? uris.map(String) : [],
      };
    } catch {
      return null;
    }
  }

  private renderAuthorizeHtml(params: {
    clientId: string;
    clientName: string;
    redirectUri: string;
    state: string;
    scope: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    error?: string;
  }): string {
    let hostLabel = params.redirectUri;
    try {
      const u = new URL(params.redirectUri);
      hostLabel = `${u.protocol}//${u.host}${u.pathname}`;
    } catch {
      // keep raw
    }
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Authorize ${escapeHtml(params.clientName)} — MYSOUL</title>
<style>
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:#0b0f17; color:#e5e7eb; display:flex; min-height:100vh; align-items:center; justify-content:center; padding:16px; }
  .box { width:100%; max-width:420px; background:#121826; border:1px solid #263147; border-radius:16px; padding:26px; box-shadow:0 20px 50px rgba(0,0,0,.45); }
  h1 { margin:0 0 8px; font-size:20px; }
  p { margin:0 0 16px; color:#9ca3af; font-size:14px; line-height:1.45; }
  .pill { display:inline-block; background:#1d283d; border:1px solid #2f3e5c; color:#93c5fd; border-radius:999px; padding:4px 10px; font-size:12px; margin-bottom:14px; word-break:break-all; }
  label { display:block; font-size:12px; color:#9ca3af; margin-bottom:6px; }
  input[type=password] { width:100%; box-sizing:border-box; padding:11px 12px; border-radius:10px; border:1px solid #334155; background:#0b0f17; color:#fff; font-size:15px; }
  .btn-row { display:flex; gap:10px; margin-top:16px; }
  button { flex:1; border:0; border-radius:10px; padding:11px 14px; font-weight:600; font-size:14px; cursor:pointer; }
  .approve { background:#22c55e; color:#052e16; }
  .deny { background:#1f2937; color:#e5e7eb; border:1px solid #374151; }
  .err { color:#f87171; font-size:13px; margin-top:10px; }
  .note { font-size:12px; color:#6b7280; margin-top:14px; }
</style>
</head>
<body>
<div class="box">
  <h1>Connect AI Agent to MYSOUL</h1>
  <p><strong>${escapeHtml(params.clientName)}</strong> is asking for access to your MYSOUL MCP tools (182 tools across Google Workspace, YouTube, Finance &amp; Android phone).</p>
  <div class="pill">Callback: ${escapeHtml(hostLabel)}</div>
  <form method="POST" action="/oauth/mcp/authorize">
    <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
    <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
    <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
    <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />
    <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
    <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
    <label for="pw">Enter your MYSOUL password (or API key) to approve</label>
    <input id="pw" name="password" type="password" placeholder="Password" autocomplete="current-password" autofocus required />
    ${params.error ? `<div class="err">${escapeHtml(params.error)}</div>` : ""}
    <div class="btn-row">
      <button class="deny" type="submit" name="decision" value="deny" formnovalidate>Deny</button>
      <button class="approve" type="submit" name="decision" value="approve">Approve</button>
    </div>
  </form>
  <div class="note">You can revoke this connected app anytime from your MYSOUL Dashboard.</div>
</div>
</body>
</html>`;
  }

  handleAuthorizeGet(req: Request, res: Response): void {
    const clientId = String(req.query.client_id ?? "").trim();
    const redirectUri = String(req.query.redirect_uri ?? "").trim();
    const responseType = String(req.query.response_type ?? "code").trim();
    const state = String(req.query.state ?? "");
    const scope = String(req.query.scope ?? "mcp").trim() || "mcp";
    const codeChallenge = String(req.query.code_challenge ?? "").trim();
    const codeChallengeMethod = String(req.query.code_challenge_method ?? (codeChallenge ? "S256" : "")).trim();

    if (responseType !== "code") {
      res.status(400).send("Unsupported response_type (expected code).");
      return;
    }

    const client = this.getClient(clientId);
    if (!client || !client.redirect_uris.includes(redirectUri)) {
      res.status(400).send("Unknown client_id or unregistered redirect_uri.");
      return;
    }

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(
      this.renderAuthorizeHtml({
        clientId,
        clientName: client.client_name,
        redirectUri,
        state,
        scope,
        codeChallenge,
        codeChallengeMethod,
      }),
    );
  }

  handleAuthorizePost(req: Request, res: Response): void {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const clientId = String(body.client_id ?? "").trim();
    const redirectUri = String(body.redirect_uri ?? "").trim();
    const state = String(body.state ?? "");
    const scope = String(body.scope ?? "mcp").trim() || "mcp";
    const codeChallenge = String(body.code_challenge ?? "").trim();
    const codeChallengeMethod = String(body.code_challenge_method ?? "").trim();
    const decision = String(body.decision ?? "approve").trim();
    const password = String(body.password ?? "").trim();

    const client = this.getClient(clientId);
    if (!client || !client.redirect_uris.includes(redirectUri)) {
      res.status(400).send("Unknown client_id or unregistered redirect_uri.");
      return;
    }

    const appendRedirect = (params: Record<string, string>) => {
      const target = new URL(redirectUri);
      for (const [k, v] of Object.entries(params)) {
        if (v) target.searchParams.set(k, v);
      }
      res.redirect(302, target.toString());
    };

    if (decision === "deny") {
      appendRedirect({ error: "access_denied", state });
      return;
    }

    const ip = getClientIp(req);
    const gate = this.opts.limiter.check(ip);
    if (!gate.allowed) {
      res.status(429).setHeader("Content-Type", "text/html; charset=utf-8");
      res.send(
        this.renderAuthorizeHtml({
          clientId,
          clientName: client.client_name,
          redirectUri,
          state,
          scope,
          codeChallenge,
          codeChallengeMethod,
          error: `Too many failed attempts. Locked for ${Math.ceil(gate.retryAfterSec / 60)} min.`,
        }),
      );
      return;
    }

    if (!this.opts.verifyPassword(password)) {
      this.opts.limiter.recordFailure(ip);
      res.status(401).setHeader("Content-Type", "text/html; charset=utf-8");
      res.send(
        this.renderAuthorizeHtml({
          clientId,
          clientName: client.client_name,
          redirectUri,
          state,
          scope,
          codeChallenge,
          codeChallengeMethod,
          error: "Invalid password. Please try again.",
        }),
      );
      return;
    }

    this.opts.limiter.recordSuccess(ip);
    this.pruneCodes();

    const code = base64Url(crypto.randomBytes(24));
    this.codes.set(code, {
      code,
      clientId,
      clientName: client.client_name,
      redirectUri,
      scope,
      codeChallenge,
      codeChallengeMethod,
      expiresAt: Date.now() + 2 * 60_000,
    });

    appendRedirect({ code, state });
  }

  private pruneCodes(): void {
    const now = Date.now();
    for (const [k, v] of this.codes) {
      if (v.expiresAt <= now) this.codes.delete(k);
    }
  }

  handleToken(req: Request, res: Response): void {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const grantType = String(body.grant_type ?? "").trim();
    res.setHeader("Cache-Control", "no-store");

    if (grantType === "authorization_code") {
      const code = String(body.code ?? "").trim();
      const redirectUri = String(body.redirect_uri ?? "").trim();
      const verifier = String(body.code_verifier ?? "").trim();

      const rec = this.codes.get(code);
      this.codes.delete(code); // single-use
      if (!rec || rec.expiresAt <= Date.now()) {
        res.status(400).json({ error: "invalid_grant", error_description: "Authorization code expired or invalid." });
        return;
      }
      if (redirectUri && rec.redirectUri !== redirectUri) {
        res.status(400).json({ error: "invalid_grant", error_description: "redirect_uri mismatch." });
        return;
      }
      if (rec.codeChallenge) {
        if (!verifier) {
          res.status(400).json({ error: "invalid_grant", error_description: "Missing PKCE code_verifier." });
          return;
        }
        const computed =
          rec.codeChallengeMethod === "plain"
            ? verifier
            : base64Url(crypto.createHash("sha256").update(verifier).digest());
        if (!safeEqual(computed, rec.codeChallenge)) {
          res.status(400).json({ error: "invalid_grant", error_description: "Invalid PKCE code_verifier." });
          return;
        }
      }

      const accessToken = `msl_${base64Url(crypto.randomBytes(32))}`;
      const refreshToken = `msr_${base64Url(crypto.randomBytes(32))}`;
      const now = Date.now();
      const expiresAt = now + this.accessTtlMs;

      this.db.db
        .prepare(
          "INSERT INTO mcp_oauth_tokens (client_id, client_name, access_hash, refresh_hash, scope, created_at, expires_at, revoked) VALUES (?, ?, ?, ?, ?, ?, ?, 0)",
        )
        .run(rec.clientId, rec.clientName, sha256(accessToken), sha256(refreshToken), rec.scope, now, expiresAt);

      res.json({
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: Math.floor(this.accessTtlMs / 1000),
        refresh_token: refreshToken,
        scope: rec.scope,
      });
      return;
    }

    if (grantType === "refresh_token") {
      const refreshToken = String(body.refresh_token ?? "").trim();
      if (!refreshToken) {
        res.status(400).json({ error: "invalid_request", error_description: "refresh_token is required." });
        return;
      }
      const row = this.db.db
        .prepare("SELECT id, client_id, client_name, scope, revoked FROM mcp_oauth_tokens WHERE refresh_hash = ?")
        .get(sha256(refreshToken)) as { id: number; client_id: string; client_name: string; scope: string; revoked: number } | undefined;
      if (!row || row.revoked) {
        res.status(400).json({ error: "invalid_grant", error_description: "Refresh token revoked or invalid." });
        return;
      }
      const newAccess = `msl_${base64Url(crypto.randomBytes(32))}`;
      const newRefresh = `msr_${base64Url(crypto.randomBytes(32))}`;
      const now = Date.now();
      const expiresAt = now + this.accessTtlMs;
      this.db.db
        .prepare("UPDATE mcp_oauth_tokens SET access_hash = ?, refresh_hash = ?, expires_at = ?, last_used_at = ? WHERE id = ?")
        .run(sha256(newAccess), sha256(newRefresh), expiresAt, now, row.id);

      res.json({
        access_token: newAccess,
        token_type: "Bearer",
        expires_in: Math.floor(this.accessTtlMs / 1000),
        refresh_token: newRefresh,
        scope: row.scope,
      });
      return;
    }

    res.status(400).json({ error: "unsupported_grant_type" });
  }

  verifyAccessToken(token: string): boolean {
    if (!token.startsWith("msl_")) return false;
    const row = this.db.db
      .prepare("SELECT id, expires_at, revoked FROM mcp_oauth_tokens WHERE access_hash = ?")
      .get(sha256(token)) as { id: number; expires_at: number; revoked: number } | undefined;
    if (!row || row.revoked || row.expires_at <= Date.now()) return false;
    this.db.db.prepare("UPDATE mcp_oauth_tokens SET last_used_at = ? WHERE id = ?").run(Date.now(), row.id);
    return true;
  }

  listConnected(): ConnectedOAuthClient[] {
    return (
      this.db.db
        .prepare(
          "SELECT id, client_id AS clientId, client_name AS clientName, scope, created_at AS createdAt, expires_at AS expiresAt, last_used_at AS lastUsedAt FROM mcp_oauth_tokens WHERE revoked = 0 ORDER BY id DESC",
        )
        .all() as unknown as ConnectedOAuthClient[]
    );
  }

  revokeToken(id: number): boolean {
    const info = this.db.db.prepare("UPDATE mcp_oauth_tokens SET revoked = 1 WHERE id = ?").run(id);
    return Number(info.changes ?? 0) > 0;
  }
}
