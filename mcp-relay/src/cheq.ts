import crypto from "node:crypto";
import type { ContentBlock, ToolResultPayload } from "./bridge.js";
import type { MySoulDB } from "./db.js";

const CHEQ_BASE = "https://mcp.cheq.one";
const CHEQ_MCP_URL = `${CHEQ_BASE}/mcp`;
const CHEQ_AUTH_URL = `${CHEQ_BASE}/oauth/authorize`;
const CHEQ_TOKEN_URL = `${CHEQ_BASE}/oauth/token`;
const CHEQ_REVOKE_URL = `${CHEQ_BASE}/oauth/revoke`;
const CHEQ_SCOPES = "bills:read payments:initiate offline_access";
const SETTING_KEY = "cheq_oauth_state_enc";

const TOOL_MAP: Record<string, string> = {
  cheq_list_cards: "list_cards",
  cheq_list_bills: "list_bills",
  cheq_fetch_bill: "fetch_bill",
  cheq_get_rewards: "get_rewards",
  cheq_create_quote: "create_quote",
  cheq_initiate_payment: "initiate_payment",
  cheq_get_payment_status: "get_payment_status",
  cheq_list_transactions: "list_transactions",
};

interface StoredCheqToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope?: string;
  connectedAt: number;
  origin: string;
}

interface PendingPkce {
  verifier: string;
  origin: string;
  createdAt: number;
}

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function parseSseOrJson(raw: string, contentType: string): Record<string, unknown> | null {
  const ct = contentType.toLowerCase();
  if (ct.includes("text/event-stream") || raw.trimStart().startsWith("event:") || raw.trimStart().startsWith("data:")) {
    const dataLines = raw
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .filter((l) => l && l !== "[DONE]");
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(dataLines[i]) as Record<string, unknown>;
      } catch {
        // continue
      }
    }
    return null;
  }
  try {
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export class CheqManager {
  private readonly pendingStates = new Map<string, PendingPkce>();
  private cachedSessionId: string | null = null;

  constructor(private readonly store: MySoulDB) {}

  isCheqTool(name: string): boolean {
    return name in TOOL_MAP;
  }

  private defaultOrigin(): string {
    const raw = (process.env.CADDY_DOMAINS ?? "").split(",").map((s) => s.trim()).find((s) => s && !s.includes("sslip.io"));
    if (raw) return `https://${raw}`;
    const vps = (process.env.VPS_DOMAIN ?? "mysoul.goexamready.com").trim();
    return `https://${vps}`;
  }

  getClientMetadata(origin?: string) {
    const base = (origin ?? this.defaultOrigin()).replace(/\/+$/, "");
    return {
      client_id: `${base}/oauth/cheq/client-metadata.json`,
      client_name: "MYSOUL Personal Companion",
      client_uri: base,
      redirect_uris: [`${base}/oauth/cheq/callback`],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: CHEQ_SCOPES,
    };
  }

  private loadToken(): StoredCheqToken | null {
    const enc = this.store.getSetting(SETTING_KEY, "");
    if (!enc) return null;
    try {
      return JSON.parse(this.store.decryptString(enc)) as StoredCheqToken;
    } catch {
      return null;
    }
  }

  private saveToken(tok: StoredCheqToken | null): void {
    if (!tok) {
      this.store.setSetting(SETTING_KEY, "");
      this.cachedSessionId = null;
      return;
    }
    this.store.setSetting(SETTING_KEY, this.store.encryptString(JSON.stringify(tok)));
  }

  isConnected(): boolean {
    return Boolean(this.loadToken()?.accessToken);
  }

  getStatus() {
    const tok = this.loadToken();
    return {
      connected: Boolean(tok?.accessToken),
      connectedAt: tok?.connectedAt ?? null,
      expiresAt: tok?.expiresAt ?? null,
      scope: tok?.scope ?? null,
      mcpUrl: CHEQ_MCP_URL,
      clientId: this.getClientMetadata().client_id,
      redirectUri: this.getClientMetadata().redirect_uris[0],
    };
  }

  createAuthUrl(origin?: string): string {
    const now = Date.now();
    for (const [k, v] of this.pendingStates) {
      if (now - v.createdAt > 10 * 60_000) this.pendingStates.delete(k);
    }

    const base = (origin ?? this.defaultOrigin()).replace(/\/+$/, "");
    const meta = this.getClientMetadata(base);
    const verifier = base64Url(crypto.randomBytes(32));
    const challenge = base64Url(crypto.createHash("sha256").update(verifier).digest());
    const state = base64Url(crypto.randomBytes(18));
    this.pendingStates.set(state, { verifier, origin: base, createdAt: now });

    const params = new URLSearchParams({
      response_type: "code",
      client_id: meta.client_id,
      redirect_uri: meta.redirect_uris[0],
      scope: CHEQ_SCOPES,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource: CHEQ_MCP_URL,
    });
    return `${CHEQ_AUTH_URL}?${params.toString()}`;
  }

  async handleCallback(code: string, state: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const pending = this.pendingStates.get(state);
    this.pendingStates.delete(state);
    if (!pending || Date.now() - pending.createdAt > 10 * 60_000) {
      return { ok: false, error: "Invalid or expired OAuth state. Try Connect CheQ again." };
    }
    const meta = this.getClientMetadata(pending.origin);
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: meta.client_id,
      redirect_uri: meta.redirect_uris[0],
      code_verifier: pending.verifier,
      resource: CHEQ_MCP_URL,
    });
    const res = await fetch(CHEQ_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: form.toString(),
    });
    const raw = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return { ok: false, error: `CheQ token endpoint HTTP ${res.status}: ${raw.slice(0, 200)}` };
    }
    if (!res.ok || !json.access_token) {
      return { ok: false, error: String(json.error_description ?? json.error ?? `HTTP ${res.status}`) };
    }
    const expiresIn = Number(json.expires_in ?? 3600);
    this.saveToken({
      accessToken: String(json.access_token),
      refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : undefined,
      expiresAt: Date.now() + expiresIn * 1000,
      scope: typeof json.scope === "string" ? json.scope : CHEQ_SCOPES,
      connectedAt: Date.now(),
      origin: pending.origin,
    });
    this.cachedSessionId = null;
    return { ok: true };
  }

  async disconnect(): Promise<void> {
    const tok = this.loadToken();
    if (tok?.accessToken) {
      const meta = this.getClientMetadata(tok.origin);
      try {
        await fetch(CHEQ_REVOKE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: tok.refreshToken ?? tok.accessToken, client_id: meta.client_id }).toString(),
        });
      } catch {
        // ignore network errors during revoke
      }
    }
    this.saveToken(null);
  }

  private async getValidAccessToken(): Promise<string> {
    const tok = this.loadToken();
    if (!tok?.accessToken) {
      throw new Error("CheQ is not connected yet. Open /dashboard and click '+ Connect CheQ' first.");
    }
    if (tok.expiresAt - Date.now() > 120_000) return tok.accessToken;
    if (!tok.refreshToken) return tok.accessToken;

    const meta = this.getClientMetadata(tok.origin);
    const res = await fetch(CHEQ_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tok.refreshToken,
        client_id: meta.client_id,
        resource: CHEQ_MCP_URL,
      }).toString(),
    });
    if (!res.ok) {
      throw new Error(`CheQ token refresh failed (HTTP ${res.status}). Reconnect CheQ in /dashboard.`);
    }
    const json = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
    if (!json.access_token) throw new Error("CheQ refresh returned no access_token. Reconnect in /dashboard.");
    const updated: StoredCheqToken = {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? tok.refreshToken,
      expiresAt: Date.now() + Number(json.expires_in ?? 3600) * 1000,
      scope: json.scope ?? tok.scope,
      connectedAt: tok.connectedAt,
      origin: tok.origin,
    };
    this.saveToken(updated);
    return updated.accessToken;
  }

  private async rpcCall(
    token: string,
    method: string,
    params: Record<string, unknown>,
    sessionId: string | null,
  ): Promise<{ json: Record<string, unknown> | null; status: number; sessionId: string | null; raw: string }> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    };
    if (sessionId) headers["Mcp-Session-Id"] = sessionId;

    const res = await fetch(CHEQ_MCP_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method,
        params,
      }),
    });
    const raw = await res.text();
    const newSession = res.headers.get("mcp-session-id") ?? sessionId;
    const json = parseSseOrJson(raw, res.headers.get("content-type") ?? "");
    return { json, status: res.status, sessionId: newSession, raw };
  }

  private async ensureSession(token: string): Promise<string | null> {
    if (this.cachedSessionId) return this.cachedSessionId;
    const init = await this.rpcCall(
      token,
      "initialize",
      {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "mysoul-relay", version: "3.2.0" },
      },
      null,
    );
    if (init.status === 401) throw new Error("CheQ session expired (HTTP 401). Reconnect CheQ in /dashboard.");
    if (init.sessionId) this.cachedSessionId = init.sessionId;
    // Best-effort initialized notification
    if (init.sessionId) {
      await fetch(CHEQ_MCP_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${token}`,
          "Mcp-Session-Id": init.sessionId,
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }).catch(() => {});
    }
    return this.cachedSessionId;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResultPayload> {
    const started = Date.now();
    const remoteName = TOOL_MAP[name];
    if (!remoteName) {
      return { ok: false, error: `Unknown CheQ tool: ${name}`, durationMs: Date.now() - started };
    }
    try {
      const token = await this.getValidAccessToken();
      let sessionId = await this.ensureSession(token);
      let resp = await this.rpcCall(token, "tools/call", { name: remoteName, arguments: args ?? {} }, sessionId);

      // Re-initialize once if session expired (404 / session error)
      if (resp.status === 404 || resp.status === 400) {
        this.cachedSessionId = null;
        sessionId = await this.ensureSession(token);
        resp = await this.rpcCall(token, "tools/call", { name: remoteName, arguments: args ?? {} }, sessionId);
      }

      if (resp.status === 401) {
        throw new Error("CheQ authorization expired (401). Reconnect CheQ in /dashboard.");
      }
      if (resp.status >= 400) {
        throw new Error(`CheQ MCP HTTP ${resp.status}: ${resp.raw.slice(0, 260)}`);
      }
      if (resp.json?.error) {
        const errObj = resp.json.error as { message?: string };
        throw new Error(`CheQ MCP error: ${errObj.message ?? JSON.stringify(resp.json.error)}`);
      }

      const result = (resp.json?.result ?? {}) as { content?: ContentBlock[]; isError?: boolean; structuredContent?: unknown };
      const content: ContentBlock[] =
        Array.isArray(result.content) && result.content.length > 0
          ? result.content
          : [{ type: "text", text: JSON.stringify(result.structuredContent ?? result, null, 2) }];

      return {
        ok: !result.isError,
        content,
        ...(result.isError ? { error: content.find((c) => c.type === "text")?.text ?? "CheQ tool returned error" } : {}),
        durationMs: Date.now() - started,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - started };
    }
  }
}
