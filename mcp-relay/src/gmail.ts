import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ContentBlock, ToolResultPayload } from "./bridge.js";

const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export const GMAIL_SCOPES = [
  "https://mail.google.com/",
  "https://www.googleapis.com/auth/gmail.settings.basic",
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/contacts",
  "https://www.googleapis.com/auth/tasks",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/presentations",
  "https://www.googleapis.com/auth/youtube",
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
].join(" ");

export interface StoredGmailAccount {
  email: string;
  alias: string;
  refreshToken: string;
  accessToken?: string;
  expiresAt?: number;
  addedAt: number;
  isDefault: boolean;
  scopes?: string;
}

interface PendingOAuthState {
  alias: string;
  createdAt: number;
}

interface MimePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: MimePart[];
}

export class GmailManager {
  private readonly dataPath: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string;
  private readonly encKey: Buffer;
  private accounts: StoredGmailAccount[] = [];
  private oauthStates = new Map<string, PendingOAuthState>();

  constructor(opts: {
    dataDir?: string;
    clientId?: string;
    clientSecret?: string;
    vpsDomain?: string;
    redirectUri?: string;
    apiKey: string;
    tokenSecret?: string;
  }) {
    const dir = opts.dataDir || process.env.DATA_DIR || "/data";
    this.dataPath = path.join(dir, "gmail-accounts.json");
    this.clientId = (opts.clientId ?? process.env.GOOGLE_CLIENT_ID ?? "").trim();
    this.clientSecret = (opts.clientSecret ?? process.env.GOOGLE_CLIENT_SECRET ?? "").trim();

    const domain = (opts.vpsDomain ?? process.env.VPS_DOMAIN ?? "").trim();
    this.redirectUri =
      (opts.redirectUri ?? process.env.GOOGLE_REDIRECT_URI ?? "").trim() ||
      (domain ? `https://${domain}/oauth/gmail/callback` : "http://localhost:8787/oauth/gmail/callback");

    const secretSource = (opts.tokenSecret ?? process.env.GMAIL_TOKEN_SECRET ?? "").trim() || `${opts.apiKey}:mysoul-gmail-v1`;
    this.encKey = crypto.createHash("sha256").update(secretSource).digest();

    this.loadAccounts();
  }

  isConfigured(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  getConfigSummary() {
    return {
      configured: this.isConfigured(),
      redirectUri: this.redirectUri,
      scopes: GMAIL_SCOPES.split(" "),
      accountCount: this.accounts.length,
    };
  }

  listAccountsPublic() {
    return this.accounts.map((a) => {
      const s = a.scopes ?? "";
      return {
        email: a.email,
        alias: a.alias,
        isDefault: a.isDefault,
        addedAt: a.addedAt,
        hasDriveScope: s.includes("drive"),
        services: {
          gmail: s.includes("mail.google.com") || s.includes("gmail"),
          drive: s.includes("auth/drive"),
          calendar: s.includes("auth/calendar"),
          contacts: s.includes("auth/contacts"),
          tasks: s.includes("auth/tasks"),
          docs: s.includes("auth/documents"),
          sheets: s.includes("auth/spreadsheets"),
          slides: s.includes("auth/presentations"),
          youtube: s.includes("auth/youtube"),
          ytComments: s.includes("youtube.force-ssl"),
          ytAnalytics: s.includes("yt-analytics"),
        },
        tokenCached: Boolean(a.accessToken && (a.expiresAt ?? 0) > Date.now() + 60_000),
      };
    });
  }

  createAuthUrl(alias = ""): string {
    if (!this.isConfigured()) {
      throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set in mcp-relay/.env");
    }
    this.pruneStates();
    const state = crypto.randomBytes(24).toString("hex");
    this.oauthStates.set(state, { alias: alias.trim().toLowerCase(), createdAt: Date.now() });

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: "code",
      scope: GMAIL_SCOPES,
      access_type: "offline",
      prompt: "consent select_account",
      include_granted_scopes: "true",
      state,
    });
    return `${GOOGLE_AUTH_URL}?${params.toString()}`;
  }

  async handleOAuthCallback(code: string, state: string): Promise<{ email: string; alias: string }> {
    this.pruneStates();
    const pending = this.oauthStates.get(state);
    if (!pending) {
      throw new Error("Invalid or expired OAuth state. Start connecting again from /dashboard.");
    }
    this.oauthStates.delete(state);

    const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: this.redirectUri,
        grant_type: "authorization_code",
      }),
    });
    const tokenData = (await tokenRes.json()) as Record<string, unknown>;
    if (!tokenRes.ok || typeof tokenData.access_token !== "string") {
      throw new Error(`Google token exchange failed: ${JSON.stringify(tokenData)}`);
    }

    const accessToken = tokenData.access_token;
    const refreshToken = typeof tokenData.refresh_token === "string" ? tokenData.refresh_token : "";
    const expiresIn = typeof tokenData.expires_in === "number" ? tokenData.expires_in : 3600;
    const grantedScope = typeof tokenData.scope === "string" ? tokenData.scope : "";

    // Fetch Gmail email address for this token
    const profRes = await fetch(`${GMAIL_API_BASE}/profile`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const profile = (await profRes.json()) as Record<string, unknown>;
    const email = typeof profile.emailAddress === "string" ? profile.emailAddress.toLowerCase() : "";
    if (!profRes.ok || !email) {
      throw new Error(`Failed to fetch Gmail profile: ${JSON.stringify(profile)}`);
    }

    const existing = this.accounts.find((a) => a.email === email);
    const finalRefresh = refreshToken || existing?.refreshToken || "";
    if (!finalRefresh) {
      throw new Error("Google did not return a refresh_token. Retry connecting with prompt=consent.");
    }

    const alias = pending.alias || existing?.alias || email.split("@")[0];
    if (existing) {
      existing.alias = alias;
      existing.refreshToken = finalRefresh;
      existing.accessToken = accessToken;
      existing.expiresAt = Date.now() + expiresIn * 1000;
      if (grantedScope) existing.scopes = grantedScope;
    } else {
      this.accounts.push({
        email,
        alias,
        refreshToken: finalRefresh,
        accessToken,
        expiresAt: Date.now() + expiresIn * 1000,
        addedAt: Date.now(),
        isDefault: this.accounts.length === 0,
        scopes: grantedScope,
      });
    }
    this.saveAccounts();
    return { email, alias };
  }

  removeAccount(emailOrAlias: string): boolean {
    const target = emailOrAlias.trim().toLowerCase();
    const idx = this.accounts.findIndex((a) => a.email === target || a.alias === target);
    if (idx === -1) return false;
    const [removed] = this.accounts.splice(idx, 1);
    if (removed.isDefault && this.accounts.length > 0) {
      this.accounts[0].isDefault = true;
    }
    this.saveAccounts();
    return true;
  }

  setDefault(emailOrAlias: string): boolean {
    const target = emailOrAlias.trim().toLowerCase();
    const found = this.accounts.find((a) => a.email === target || a.alias === target);
    if (!found) return false;
    for (const a of this.accounts) a.isDefault = a.email === found.email;
    this.saveAccounts();
    return true;
  }

  isGmailTool(name: string): boolean {
    return name.startsWith("gmail_");
  }

  async getAuthorizedAccount(ref?: string): Promise<{ email: string; alias: string; token: string }> {
    const account = this.resolveAccount(ref);
    const token = await this.getAccessToken(account);
    return { email: account.email, alias: account.alias, token };
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResultPayload> {
    const started = Date.now();
    try {
      const data = await this.executeTool(name, args);
      const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
      const content: ContentBlock[] = [{ type: "text", text }];
      return { ok: true, content, durationMs: Date.now() - started };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - started,
      };
    }
  }

  private async executeTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (name === "gmail_accounts") {
      return {
        ...this.getConfigSummary(),
        accounts: this.listAccountsPublic(),
      };
    }

    const account = this.resolveAccount(typeof args.account === "string" ? args.account : undefined);
    const token = await this.getAccessToken(account);

    switch (name) {
      case "gmail_profile": {
        const profile = await this.apiGet(token, "/profile");
        return { account: account.email, alias: account.alias, ...profile };
      }

      case "gmail_search": {
        const params = new URLSearchParams();
        const qVal = typeof args.q === "string" && args.q.trim() ? args.q.trim() : typeof args.query === "string" && args.query.trim() ? args.query.trim() : "";
        if (qVal) params.set("q", qVal);
        const maxResults = Math.min(100, Math.max(1, Number(args.maxResults ?? 20)));
        params.set("maxResults", String(maxResults));
        if (typeof args.pageToken === "string" && args.pageToken.trim()) params.set("pageToken", args.pageToken.trim());
        if (args.includeSpamTrash === true) params.set("includeSpamTrash", "true");
        if (Array.isArray(args.labelIds)) {
          for (const lid of args.labelIds) {
            if (typeof lid === "string" && lid.trim()) params.append("labelIds", lid.trim());
          }
        }

        const list = (await this.apiGet(token, `/messages?${params.toString()}`)) as {
          messages?: Array<{ id: string; threadId: string }>;
          nextPageToken?: string;
          resultSizeEstimate?: number;
        };
        const ids = list.messages ?? [];
        const items = await Promise.all(
          ids.map(async (m) => {
            const msg = (await this.apiGet(
              token,
              `/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
            )) as {
              id: string;
              threadId: string;
              labelIds?: string[];
              snippet?: string;
              internalDate?: string;
              payload?: { headers?: Array<{ name: string; value: string }> };
            };
            const headers = headerMap(msg.payload?.headers);
            return {
              id: msg.id,
              threadId: msg.threadId,
              from: headers.from ?? "",
              to: headers.to ?? "",
              subject: headers.subject ?? "(no subject)",
              date: headers.date ?? "",
              snippet: msg.snippet ?? "",
              labelIds: msg.labelIds ?? [],
              isUnread: (msg.labelIds ?? []).includes("UNREAD"),
            };
          }),
        );
        return {
          account: account.email,
          resultSizeEstimate: list.resultSizeEstimate ?? items.length,
          nextPageToken: list.nextPageToken ?? null,
          messages: items,
        };
      }

      case "gmail_read": {
        const id = requireString(args, "id");
        const msg = (await this.apiGet(token, `/messages/${encodeURIComponent(id)}?format=full`)) as {
          id: string;
          threadId: string;
          labelIds?: string[];
          snippet?: string;
          internalDate?: string;
          payload?: MimePart;
        };
        const parsed = parseMessage(msg);
        return { account: account.email, ...parsed };
      }

      case "gmail_attachment_download": {
        const messageId = requireString(args, "messageId");
        const attachmentId = requireString(args, "attachmentId");
        const att = (await this.apiGet(
          token,
          `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
        )) as { size?: number; data?: string };
        return {
          account: account.email,
          messageId,
          attachmentId,
          size: att.size ?? 0,
          base64: att.data ? base64UrlToStandard(att.data) : "",
        };
      }

      case "gmail_thread_get": {
        const threadId = requireString(args, "threadId");
        const thread = (await this.apiGet(token, `/threads/${encodeURIComponent(threadId)}?format=full`)) as {
          id: string;
          messages?: Array<{
            id: string;
            threadId: string;
            labelIds?: string[];
            snippet?: string;
            internalDate?: string;
            payload?: MimePart;
          }>;
        };
        return {
          account: account.email,
          threadId: thread.id,
          messageCount: thread.messages?.length ?? 0,
          messages: (thread.messages ?? []).map(parseMessage),
        };
      }

      case "gmail_send": {
        const to = requireString(args, "to");
        const subject = String(args.subject ?? "");
        const body = String(args.body ?? "");
        const raw = buildRawEmail({
          from: account.email,
          to,
          cc: optString(args.cc),
          bcc: optString(args.bcc),
          replyTo: optString(args.replyTo),
          inReplyTo: optString(args.inReplyTo),
          references: optString(args.inReplyTo),
          subject,
          body,
          html: args.html === true,
        });
        const payload: Record<string, unknown> = { raw };
        if (typeof args.threadId === "string" && args.threadId.trim()) payload.threadId = args.threadId.trim();
        const sent = await this.apiPost(token, "/messages/send", payload);
        return { account: account.email, sent: true, ...sent };
      }

      case "gmail_reply": {
        const messageId = requireString(args, "messageId");
        const body = requireString(args, "body");
        const replyAll = args.replyAll === true;
        const orig = (await this.apiGet(
          token,
          `/messages/${encodeURIComponent(messageId)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=Reply-To`,
        )) as { threadId: string; payload?: { headers?: Array<{ name: string; value: string }> } };
        const h = headerMap(orig.payload?.headers);
        const targetTo = h["reply-to"] || h.from || "";
        const ccList = replyAll
          ? [h.to, h.cc]
              .filter(Boolean)
              .join(", ")
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s && !s.toLowerCase().includes(account.email))
              .join(", ")
          : undefined;
        const origSubject = h.subject ?? "";
        const subject = origSubject.toLowerCase().startsWith("re:") ? origSubject : `Re: ${origSubject}`;
        const msgIdHdr = h["message-id"];
        const raw = buildRawEmail({
          from: account.email,
          to: targetTo,
          cc: ccList || undefined,
          inReplyTo: msgIdHdr,
          references: msgIdHdr,
          subject,
          body,
          html: args.html === true,
        });
        const sent = await this.apiPost(token, "/messages/send", { raw, threadId: orig.threadId });
        return { account: account.email, repliedTo: targetTo, subject, ...sent };
      }

      case "gmail_drafts_list": {
        const maxResults = Math.min(50, Math.max(1, Number(args.maxResults ?? 20)));
        const list = (await this.apiGet(token, `/drafts?maxResults=${maxResults}`)) as {
          drafts?: Array<{ id: string; message?: { id: string; threadId: string } }>;
        };
        const drafts = await Promise.all(
          (list.drafts ?? []).map(async (d) => {
            const full = (await this.apiGet(token, `/drafts/${encodeURIComponent(d.id)}?format=metadata`)) as {
              id: string;
              message?: {
                id: string;
                threadId: string;
                snippet?: string;
                payload?: { headers?: Array<{ name: string; value: string }> };
              };
            };
            const h = headerMap(full.message?.payload?.headers);
            return {
              draftId: full.id,
              messageId: full.message?.id ?? "",
              to: h.to ?? "",
              subject: h.subject ?? "(no subject)",
              snippet: full.message?.snippet ?? "",
            };
          }),
        );
        return { account: account.email, count: drafts.length, drafts };
      }

      case "gmail_draft_create": {
        const to = String(args.to ?? "");
        const subject = String(args.subject ?? "");
        const body = String(args.body ?? "");
        const raw = buildRawEmail({
          from: account.email,
          to,
          cc: optString(args.cc),
          bcc: optString(args.bcc),
          subject,
          body,
          html: args.html === true,
        });
        const message: Record<string, unknown> = { raw };
        if (typeof args.threadId === "string" && args.threadId.trim()) message.threadId = args.threadId.trim();
        const created = await this.apiPost(token, "/drafts", { message });
        return { account: account.email, created: true, ...created };
      }

      case "gmail_draft_send": {
        const draftId = requireString(args, "draftId");
        const sent = await this.apiPost(token, "/drafts/send", { id: draftId });
        return { account: account.email, sent: true, ...sent };
      }

      case "gmail_modify": {
        const ids = requireStringArray(args, "ids");
        const addLabelIds = Array.isArray(args.addLabelIds) ? args.addLabelIds.map(String) : [];
        const removeLabelIds = Array.isArray(args.removeLabelIds) ? args.removeLabelIds.map(String) : [];
        if (addLabelIds.length === 0 && removeLabelIds.length === 0) {
          throw new Error("Provide addLabelIds and/or removeLabelIds");
        }
        await this.apiPost(token, "/messages/batchModify", { ids, addLabelIds, removeLabelIds });
        return { account: account.email, modifiedCount: ids.length, addLabelIds, removeLabelIds };
      }

      case "gmail_trash": {
        const ids = requireStringArray(args, "ids");
        const permanent = args.permanent === true;
        const dryRun = args.dryRun !== false;
        if (dryRun) {
          return { account: account.email, dryRun: true, permanent, count: ids.length, ids };
        }
        if (permanent) {
          await this.apiPost(token, "/messages/batchDelete", { ids });
          return { account: account.email, dryRun: false, permanent: true, deletedCount: ids.length };
        }
        await Promise.all(ids.map((id) => this.apiPost(token, `/messages/${encodeURIComponent(id)}/trash`, {})));
        return { account: account.email, dryRun: false, permanent: false, trashedCount: ids.length };
      }

      case "gmail_labels_list": {
        const res = (await this.apiGet(token, "/labels")) as { labels?: Array<{ id: string; name: string; type: string }> };
        return { account: account.email, count: res.labels?.length ?? 0, labels: res.labels ?? [] };
      }

      case "gmail_label_create": {
        const labelName = requireString(args, "name");
        const created = await this.apiPost(token, "/labels", {
          name: labelName,
          labelListVisibility: optString(args.labelListVisibility) ?? "labelShow",
          messageListVisibility: optString(args.messageListVisibility) ?? "show",
        });
        return { account: account.email, created: true, ...created };
      }

      case "gmail_label_delete": {
        const labelId = requireString(args, "labelId");
        await this.apiDelete(token, `/labels/${encodeURIComponent(labelId)}`);
        return { account: account.email, deleted: true, labelId };
      }

      case "gmail_filters_list": {
        const res = (await this.apiGet(token, "/settings/filters")) as { filter?: unknown[] };
        return { account: account.email, count: res.filter?.length ?? 0, filters: res.filter ?? [] };
      }

      case "gmail_filter_create": {
        const criteria = (args.criteria && typeof args.criteria === "object" ? args.criteria : {}) as Record<string, unknown>;
        const action = (args.action && typeof args.action === "object" ? args.action : {}) as Record<string, unknown>;
        if (Object.keys(criteria).length === 0 || Object.keys(action).length === 0) {
          throw new Error("Both criteria and action objects are required");
        }
        const created = await this.apiPost(token, "/settings/filters", { criteria, action });
        return { account: account.email, created: true, ...created };
      }

      case "gmail_vacation_set": {
        if (args.getOnly === true || args.enableAutoReply === undefined) {
          const cur = await this.apiGet(token, "/settings/vacation");
          return { account: account.email, ...cur };
        }
        const updated = await this.apiPut(token, "/settings/vacation", {
          enableAutoReply: Boolean(args.enableAutoReply),
          responseSubject: optString(args.responseSubject) ?? "",
          responseBodyPlainText: optString(args.responseBodyPlainText) ?? "",
          restrictToContacts: Boolean(args.restrictToContacts),
          restrictToDomain: Boolean(args.restrictToDomain),
        });
        return { account: account.email, updated: true, ...updated };
      }

      default:
        throw new Error(`Unknown Gmail tool: ${name}`);
    }
  }

  private resolveAccount(ref?: string): StoredGmailAccount {
    if (this.accounts.length === 0) {
      throw new Error("No Gmail accounts connected yet. Open /dashboard -> Gmail Accounts to connect one.");
    }
    if (!ref || !ref.trim()) {
      return this.accounts.find((a) => a.isDefault) ?? this.accounts[0];
    }
    const q = ref.trim().toLowerCase();
    const match = this.accounts.find((a) => a.email === q || a.alias === q || a.email.includes(q));
    if (!match) {
      const avail = this.accounts.map((a) => `${a.alias} (${a.email})`).join(", ");
      throw new Error(`Gmail account '${ref}' not found. Connected: ${avail}`);
    }
    return match;
  }

  private async getAccessToken(account: StoredGmailAccount): Promise<string> {
    if (account.accessToken && (account.expiresAt ?? 0) > Date.now() + 60_000) {
      return account.accessToken;
    }
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        refresh_token: account.refreshToken,
        grant_type: "refresh_token",
      }),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || typeof data.access_token !== "string") {
      throw new Error(`Failed refreshing token for ${account.email}: ${JSON.stringify(data)}`);
    }
    account.accessToken = data.access_token;
    account.expiresAt = Date.now() + (typeof data.expires_in === "number" ? data.expires_in : 3600) * 1000;
    if (typeof data.refresh_token === "string" && data.refresh_token) {
      account.refreshToken = data.refresh_token;
    }
    this.saveAccounts();
    return account.accessToken;
  }

  private async apiGet(token: string, p: string): Promise<Record<string, unknown>> {
    return this.apiRequest(token, "GET", p);
  }

  private async apiPost(token: string, p: string, body: unknown): Promise<Record<string, unknown>> {
    return this.apiRequest(token, "POST", p, body);
  }

  private async apiPut(token: string, p: string, body: unknown): Promise<Record<string, unknown>> {
    return this.apiRequest(token, "PUT", p, body);
  }

  private async apiDelete(token: string, p: string): Promise<Record<string, unknown>> {
    return this.apiRequest(token, "DELETE", p);
  }

  private async apiRequest(
    token: string,
    method: string,
    p: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    const res = await fetch(`${GMAIL_API_BASE}${p}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 204) return {};
    const raw = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      parsed = { raw };
    }
    if (!res.ok) {
      const errObj = parsed.error as { message?: string } | undefined;
      throw new Error(`Gmail API ${res.status}: ${errObj?.message ?? raw.slice(0, 300)}`);
    }
    return parsed;
  }

  private pruneStates(): void {
    const cutoff = Date.now() - 10 * 60_000;
    for (const [k, v] of this.oauthStates.entries()) {
      if (v.createdAt < cutoff) this.oauthStates.delete(k);
    }
  }

  private loadAccounts(): void {
    try {
      if (!fs.existsSync(this.dataPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.dataPath, "utf8")) as {
        iv: string;
        tag: string;
        data: string;
      };
      const decipher = crypto.createDecipheriv("aes-256-gcm", this.encKey, Buffer.from(raw.iv, "base64"));
      decipher.setAuthTag(Buffer.from(raw.tag, "base64"));
      const decrypted = Buffer.concat([decipher.update(Buffer.from(raw.data, "base64")), decipher.final()]);
      const parsed = JSON.parse(decrypted.toString("utf8")) as StoredGmailAccount[];
      if (Array.isArray(parsed)) this.accounts = parsed;
    } catch (err) {
      console.warn("[gmail] Failed loading encrypted accounts vault:", err instanceof Error ? err.message : err);
    }
  }

  private saveAccounts(): void {
    fs.mkdirSync(path.dirname(this.dataPath), { recursive: true });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.encKey, iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(this.accounts), "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    fs.writeFileSync(
      this.dataPath,
      JSON.stringify({ iv: iv.toString("base64"), tag: tag.toString("base64"), data: encrypted.toString("base64") }),
      { mode: 0o600 },
    );
  }
}

function headerMap(headers?: Array<{ name: string; value: string }>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const h of headers ?? []) {
    map[h.name.toLowerCase()] = h.value;
  }
  return map;
}

function base64UrlToStandard(input: string): string {
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4;
  return pad ? b64 + "=".repeat(4 - pad) : b64;
}

function decodeBase64Url(input: string): string {
  return Buffer.from(base64UrlToStandard(input), "base64").toString("utf8");
}

function encodeHeaderUtf8(text: string): string {
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  return `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

function parseMessage(msg: {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: MimePart;
}) {
  const h = headerMap(msg.payload?.headers);
  let textBody = "";
  let htmlBody = "";
  const attachments: Array<{ attachmentId: string; filename: string; mimeType: string; size: number }> = [];

  function walk(part?: MimePart) {
    if (!part) return;
    if (part.filename && part.body?.attachmentId) {
      attachments.push({
        attachmentId: part.body.attachmentId,
        filename: part.filename,
        mimeType: part.mimeType ?? "application/octet-stream",
        size: part.body.size ?? 0,
      });
    } else if (part.mimeType === "text/plain" && part.body?.data && !textBody) {
      textBody = decodeBase64Url(part.body.data);
    } else if (part.mimeType === "text/html" && part.body?.data && !htmlBody) {
      htmlBody = decodeBase64Url(part.body.data);
    }
    for (const child of part.parts ?? []) walk(child);
  }
  walk(msg.payload);

  return {
    id: msg.id,
    threadId: msg.threadId,
    labelIds: msg.labelIds ?? [],
    isUnread: (msg.labelIds ?? []).includes("UNREAD"),
    from: h.from ?? "",
    to: h.to ?? "",
    cc: h.cc ?? "",
    subject: h.subject ?? "(no subject)",
    date: h.date ?? "",
    messageIdHeader: h["message-id"] ?? "",
    snippet: msg.snippet ?? "",
    body: textBody || stripHtml(htmlBody),
    hasHtml: Boolean(htmlBody),
    attachments,
  };
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildRawEmail(opts: {
  from: string;
  to: string;
  cc?: string;
  bcc?: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string;
  subject: string;
  body: string;
  html?: boolean;
}): string {
  const lines: string[] = [
    `From: ${opts.from}`,
    `To: ${opts.to}`,
    ...(opts.cc ? [`Cc: ${opts.cc}`] : []),
    ...(opts.bcc ? [`Bcc: ${opts.bcc}`] : []),
    ...(opts.replyTo ? [`Reply-To: ${opts.replyTo}`] : []),
    ...(opts.inReplyTo ? [`In-Reply-To: ${opts.inReplyTo}`] : []),
    ...(opts.references ? [`References: ${opts.references}`] : []),
    `Subject: ${encodeHeaderUtf8(opts.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: ${opts.html ? "text/html" : "text/plain"}; charset=UTF-8`,
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(opts.body, "utf8").toString("base64"),
  ];
  return Buffer.from(lines.join("\r\n"), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function requireString(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || !v.trim()) throw new Error(`'${key}' is required`);
  return v.trim();
}

function optString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function requireStringArray(args: Record<string, unknown>, key: string): string[] {
  const v = args[key];
  if (!Array.isArray(v) || v.length === 0) throw new Error(`'${key}' non-empty array is required`);
  return v.map((x) => String(x).trim()).filter(Boolean);
}
