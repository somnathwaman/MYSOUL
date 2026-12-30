import { randomUUID } from "node:crypto";
import type { PhoneBridge, ToolResultPayload } from "./bridge.js";
import type { MySoulDB } from "./db.js";
import type { FinanceManager } from "./finance.js";
import type { AiRouter } from "./ai_router.js";
import type { GmailManager } from "./gmail.js";
import type { GoogleServicesManager } from "./google_services.js";
import type { MemoryManager } from "./memory.js";
import type { ToolDefinition } from "./tools.js";
import type { PrivateVault } from "./vault.js";
import type { YouTubeManager } from "./youtube.js";

const TG_API = "https://api.telegram.org";

interface PendingAction {
  id: string;
  chatId: string;
  toolName: string;
  args: Record<string, unknown>;
  createdAt: number;
}

interface TelegramMessage {
  message_id: number;
  chat: { id: number };
  from?: { id: number; first_name?: string; username?: string };
  text?: string;
  voice?: { file_id: string; mime_type?: string; duration?: number };
  audio?: { file_id: string; mime_type?: string; duration?: number };
  caption?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: {
    id: string;
    from: { id: number };
    message?: { chat: { id: number }; message_id: number };
    data?: string;
  };
}

function istNow(): { date: string; hour: number; minute: number } {
  const d = new Date(Date.now() + 5.5 * 3_600_000);
  const iso = d.toISOString();
  return {
    date: iso.slice(0, 10),
    hour: Number(iso.slice(11, 13)),
    minute: Number(iso.slice(14, 16)),
  };
}

function fmtInr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

export class TelegramBot {
  private readonly token: string;
  private readonly allowedUserIds: Set<string>;
  private readonly primaryChatId: string;
  private offset = 0;
  private running = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private scheduleTimer: NodeJS.Timeout | null = null;
  private botUsername = "";
  private lastPollError = "";
  private pending = new Map<string, PendingAction>();

  constructor(
    private readonly deps: {
      store: MySoulDB;
      vault: PrivateVault;
      memory: MemoryManager;
      finance: FinanceManager;
      gemini: AiRouter;
      gmail: GmailManager;
      gsvc: GoogleServicesManager;
      yt: YouTubeManager;
      bridge: PhoneBridge;
      dispatchTool: (name: string, args: Record<string, unknown>, source: "mcp" | "rest" | "dashboard") => Promise<ToolResultPayload>;
      getTools: () => ToolDefinition[];
    },
  ) {
    this.token = (process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
    const rawIds = (process.env.TELEGRAM_ALLOWED_USER_ID ?? "").trim();
    this.allowedUserIds = new Set(
      rawIds
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
    this.primaryChatId = [...this.allowedUserIds][0] ?? "";
  }

  isConfigured(): boolean {
    return Boolean(this.token);
  }

  isReadOnly(): boolean {
    return this.deps.store.getSetting("telegram_readonly", "0") === "1";
  }

  setReadOnly(enabled: boolean): void {
    this.deps.store.setSetting("telegram_readonly", enabled ? "1" : "0");
  }

  getStatus() {
    return {
      configured: this.isConfigured(),
      running: this.running,
      botUsername: this.botUsername || null,
      lockedToUserIds: this.allowedUserIds.size,
      readOnly: this.isReadOnly(),
      lastPollError: this.lastPollError || null,
      lastBriefDate: this.deps.store.getSetting("last_brief_date", "") || null,
    };
  }

  start(): void {
    if (!this.token) {
      console.log("  Telegram Bot : NOT CONFIGURED (set TELEGRAM_BOT_TOKEN & TELEGRAM_ALLOWED_USER_ID in .env)");
      return;
    }
    this.running = true;
    this.api("getMe")
      .then((res) => {
        const u = (res.result as { username?: string })?.username ?? "";
        this.botUsername = u;
        console.log(`  Telegram Bot : ONLINE (@${u}, allowedUsers=${this.allowedUserIds.size})`);
      })
      .catch((err) => {
        this.lastPollError = err instanceof Error ? err.message : String(err);
        console.warn("[telegram] getMe failed:", this.lastPollError);
      });

    this.loopPoll();
    this.scheduleTimer = setInterval(() => {
      void this.tickSchedule();
    }, 60_000);
  }

  stop(): void {
    this.running = false;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.scheduleTimer) clearInterval(this.scheduleTimer);
  }

  private async api(method: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await fetch(`${TG_API}/bot${this.token}/${method}`, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || data.ok === false) {
      throw new Error(`Telegram ${method} failed: ${String(data.description ?? res.status)}`);
    }
    return data;
  }

  private async sendMessage(chatId: string, text: string, replyMarkup?: Record<string, unknown>): Promise<void> {
    const chunks = splitChunks(text, 3900);
    for (let i = 0; i < chunks.length; i++) {
      await this.api("sendMessage", {
        chat_id: chatId,
        text: chunks[i],
        disable_web_page_preview: true,
        ...(i === chunks.length - 1 && replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
    }
  }

  private loopPoll(): void {
    if (!this.running) return;
    this.api("getUpdates", {
      offset: this.offset,
      timeout: 25,
      allowed_updates: ["message", "callback_query"],
    })
      .then(async (res) => {
        this.lastPollError = "";
        const updates = (res.result as TelegramUpdate[]) ?? [];
        for (const u of updates) {
          this.offset = u.update_id + 1;
          await this.handleUpdate(u).catch((err) => {
            console.warn("[telegram] handleUpdate error:", err);
          });
        }
      })
      .catch((err) => {
        this.lastPollError = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        if (this.running) {
          this.pollTimer = setTimeout(() => this.loopPoll(), this.lastPollError ? 5000 : 300);
        }
      });
  }

  private isAllowed(userId: string): boolean {
    if (this.allowedUserIds.size === 0) return false;
    return this.allowedUserIds.has(userId);
  }

  private needsConfirmation(def: ToolDefinition | undefined, name: string): boolean {
    if (def?.risky) return true;
    return /^(gmail_send|gmail_reply|gmail_draft_send|memory_delete|sms_send|sms_delete|drive_delete|youtube_video_delete|youtube_video_upload|youtube_comment_delete)$/.test(name);
  }

  private async handleUpdate(u: TelegramUpdate): Promise<void> {
    // Handle inline Confirm / Cancel button clicks
    if (u.callback_query) {
      const cq = u.callback_query;
      const uid = String(cq.from.id);
      const chatId = String(cq.message?.chat.id ?? uid);
      if (!this.isAllowed(uid)) {
        await this.api("answerCallbackQuery", { callback_query_id: cq.id, text: "Unauthorized", show_alert: true });
        return;
      }
      const data = cq.data ?? "";
      const [verb, id] = data.split(":");
      const action = this.pending.get(id);
      this.pending.delete(id);
      if (!action || Date.now() - action.createdAt > 5 * 60_000) {
        await this.api("answerCallbackQuery", { callback_query_id: cq.id, text: "Expired or already handled." });
        return;
      }
      if (verb === "cancel") {
        await this.api("answerCallbackQuery", { callback_query_id: cq.id, text: "Cancelled." });
        await this.sendMessage(chatId, `Cancelled ${action.toolName}.`);
        this.deps.store.logTelegram(chatId, "confirm", action.toolName, "Cancelled by user", true);
        return;
      }
      if (verb === "confirm") {
        if (this.isReadOnly()) {
          await this.api("answerCallbackQuery", { callback_query_id: cq.id, text: "Blocked: Read-Only Mode ON" });
          return;
        }
        await this.api("answerCallbackQuery", { callback_query_id: cq.id, text: `Running ${action.toolName}...` });
        const out = await this.deps.dispatchTool(action.toolName, action.args, "rest");
        const summary = out.ok
          ? (out.content?.find((c) => c.type === "text")?.text ?? "Done").slice(0, 1200)
          : `Error: ${out.error}`;
        await this.sendMessage(chatId, `${out.ok ? "✅" : "❌"} ${action.toolName}\n${summary}`);
        this.deps.store.logTelegram(chatId, "confirm", action.toolName, out.ok ? "Executed" : String(out.error), out.ok);
      }
      return;
    }

    const msg = u.message;
    if (!msg) return;
    const uid = String(msg.from?.id ?? msg.chat.id);
    const chatId = String(msg.chat.id);

    if (!this.isAllowed(uid)) {
      console.warn(`[telegram] Rejected unauthorized user id=${uid}`);
      if (this.allowedUserIds.size === 0) {
        await this.sendMessage(
          chatId,
          `🔒 MYSOUL Bot is locked.\nYour numeric Telegram User ID is: ${uid}\nAdd TELEGRAM_ALLOWED_USER_ID=${uid} in your VPS ~/MYSOUL/mcp-relay/.env and restart mcp-relay.`,
        );
      } else {
        await this.sendMessage(chatId, "Unauthorized.");
      }
      return;
    }

    const text = (msg.text ?? msg.caption ?? "").trim();

    // Direct commands always run locally (work even when Gemini is down / 429)
    if (text.startsWith("/")) {
      const spaceIdx = text.indexOf(" ");
      const cmd = (spaceIdx === -1 ? text : text.slice(0, spaceIdx)).toLowerCase().split("@")[0];
      const arg = spaceIdx === -1 ? "" : text.slice(spaceIdx + 1).trim();
      await this.handleCommand(chatId, cmd, arg);
      return;
    }

    // Voice note or audio message -> Gemini audio transcription + tool calling
    if (msg.voice || msg.audio) {
      await this.api("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
      const media = msg.voice ?? msg.audio!;
      try {
        const audio = await this.downloadFileBase64(media.file_id, media.mime_type || "audio/ogg");
        await this.runGeminiTurn(chatId, text, audio);
      } catch (err) {
        await this.sendMessage(chatId, `Voice download failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    if (text) {
      await this.api("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
      await this.runGeminiTurn(chatId, text);
    }
  }

  private async downloadFileBase64(fileId: string, mimeType: string): Promise<{ base64: string; mimeType: string }> {
    const info = await this.api("getFile", { file_id: fileId });
    const filePath = (info.result as { file_path?: string })?.file_path;
    if (!filePath) throw new Error("Missing Telegram file_path");
    const dl = await fetch(`${TG_API}/file/bot${this.token}/${filePath}`);
    if (!dl.ok) throw new Error(`HTTP ${dl.status}`);
    const buf = Buffer.from(await dl.arrayBuffer());
    return { base64: buf.toString("base64"), mimeType };
  }

  private async runGeminiTurn(chatId: string, text: string, audio?: { base64: string; mimeType: string }): Promise<void> {
    const res = await this.deps.gemini.chat({
      chatId,
      userText: text,
      audio,
      tools: this.deps.getTools(),
      executeTool: (name, args) => this.deps.dispatchTool(name, args, "rest"),
      isReadOnly: () => this.isReadOnly(),
      needsConfirmation: (def, name) => this.needsConfirmation(def, name),
    });

    await this.sendMessage(chatId, res.reply);
    this.deps.store.logTelegram(
      chatId,
      audio ? "voice" : "chat",
      text.slice(0, 60) || "[voice]",
      `tools=[${res.toolsExecuted.join(",")}] fallback=${Boolean(res.fallback)}`,
      !res.fallback,
    );

    for (const pc of res.pendingConfirmations) {
      const id = randomUUID().slice(0, 10);
      this.pending.set(id, { id, chatId, toolName: pc.toolName, args: pc.args, createdAt: Date.now() });
      const preview = JSON.stringify(pc.args, null, 2).slice(0, 600);
      await this.sendMessage(
        chatId,
        `⚠️ Confirm action?\nTool: ${pc.toolName}\nArgs:\n${preview}`,
        {
          inline_keyboard: [
            [
              { text: "✅ Confirm", callback_data: `confirm:${id}` },
              { text: "❌ Cancel", callback_data: `cancel:${id}` },
            ],
          ],
        },
      );
    }
  }

  private async handleCommand(chatId: string, cmd: string, arg: string): Promise<void> {
    try {
      switch (cmd) {
        case "/start":
        case "/help":
          await this.sendMessage(
            chatId,
            [
              "🤖 MYSOUL Personal Companion (v3.0.0)",
              "Chat naturally or send voice notes (powered by Gemini Free), or use direct commands anytime:",
              "",
              "💰 Finance & Life Admin (read-only, manual scan):",
              "/scan — scan omwaman1 Gmail + phone SMS",
              "/spend [YYYY-MM] — monthly spend summary",
              "/bills — open bills & due dates",
              "/pnr — travel PNRs & deliveries",
              "/subs — recurring subscriptions",
              "/cards — list/add masked cards (no CVV/PAN)",
              "/sync — export dashboard to omwaman1 Google Sheet",
              "",
              "🧠 Personal Memory & Vault:",
              "/remember <text> — save memory",
              "/search <query> — search memories (FTS5)",
              "/memories — list recent memories",
              "/vault list | add <label> | <val> | get <label> | del <label>",
              "  (AES-encrypted VPS-only; NEVER sent to Gemini)",
              "",
              "⚙️ System:",
              "/brief — send daily briefing now",
              "/backup — encrypted DB backup to Drive now",
              "/readonly [on|off] — toggle read-only mode",
              "/reset — clear recent chat history",
              "/status — phone, DB, Google & Gemini status",
            ].join("\n"),
          );
          break;

        case "/scan": {
          await this.sendMessage(chatId, "🔍 Scanning omwaman1 Gmail + phone SMS (read-only, local rules)...");
          const res = await this.deps.finance.scan({ syncSheet: arg.toLowerCase() === "sync" });
          const errNote = (res.errors as string[]).length ? `\nNotes: ${(res.errors as string[]).join("; ")}` : "";
          await this.sendMessage(chatId, `✅ ${String(res.summary)}${errNote}`);
          this.deps.store.logTelegram(chatId, "cmd", "/scan", String(res.summary), true);
          break;
        }

        case "/spend": {
          const s = this.deps.finance.getSummary(arg || undefined);
          const cats = s.topCategories.slice(0, 6).map((c) => `• ${c.category}: ${fmtInr(c.amount)}`).join("\n") || "No debits recorded yet. Run /scan first.";
          await this.sendMessage(
            chatId,
            `📊 Spend Summary (${s.month})\nSpent: ${fmtInr(s.totalSpent)}\nIncome: ${fmtInr(s.totalIncome)}\nNet: ${fmtInr(s.net)}\nOpen bills: ${s.openBillsCount} (${fmtInr(s.openBillsTotal)})\n\nTop categories:\n${cats}`,
          );
          break;
        }

        case "/bills": {
          const bills = this.deps.finance.listBills("open");
          if (!bills.length) {
            await this.sendMessage(chatId, "✅ No open bills recorded. Run /scan to check latest statements.");
          } else {
            const lines = bills.slice(0, 15).map((b) => {
              const tag = b.pdf_verified ? " [PDF]" : "";
              const min = b.min_due != null ? ` · min ${fmtInr(b.min_due)}` : "";
              return `• ${b.biller}${tag}: ${fmtInr(b.amount)}${min}${b.due_date ? ` (due ${b.due_date})` : ""}`;
            });
            await this.sendMessage(chatId, `🧾 Open Bills (${bills.length}):\n${lines.join("\n")}\n\nTip: for locked statement PDFs, save password locally via:\n/vault add pdf-pw-<bank> | <password> (never sent to AI)`);
          }
          break;
        }

        case "/pnr": {
          const items = this.deps.finance.listTripsOrders(undefined, 12);
          if (!items.length) {
            await this.sendMessage(chatId, "No travel PNRs or active deliveries stored yet. Run /scan.");
          } else {
            const lines = items.map((x) => `• [${x.kind}] ${x.reference} (${x.event_date}) — ${x.status}`);
            await this.sendMessage(chatId, `✈️ Trips & Deliveries:\n${lines.join("\n")}`);
          }
          break;
        }

        case "/subs": {
          const subs = this.deps.finance.listSubscriptions();
          if (!subs.length) {
            await this.sendMessage(chatId, "No recurring subscriptions detected yet. Run /scan.");
          } else {
            const lines = subs.slice(0, 15).map((s) => `• ${s.merchant}: ~${fmtInr(s.amount)}/${s.cadence} (last ${s.last_seen_date})`);
            await this.sendMessage(chatId, `🔁 Subscriptions (${subs.length}):\n${lines.join("\n")}`);
          }
          break;
        }

        case "/cards": {
          if (arg.toLowerCase().startsWith("add ")) {
            // Format: /cards add HDFC | Millennia | 1234 | bill=5 | due=25 | limit=100000
            const parts = arg.slice(4).split("|").map((s) => s.trim());
            const card = this.deps.finance.addCard({
              bank: parts[0] ?? "",
              nickname: parts[1] ?? undefined,
              last4: parts[2] ?? "",
              billingDay: parts[3] ? Number(parts[3].replace(/\D/g, "")) : undefined,
              dueDay: parts[4] ? Number(parts[4].replace(/\D/g, "")) : undefined,
              creditLimit: parts[5] ? Number(parts[5].replace(/[^\d.]/g, "")) : undefined,
            });
            await this.sendMessage(chatId, `✅ Saved masked card: ${card.bank} ${card.nickname} (XX${card.last4}), bill day ${card.billing_day ?? "—"}, due day ${card.due_day ?? "—"}`);
          } else {
            const bals = this.deps.finance.getCardBalances() as Array<{
              mask: string;
              bank: string;
              nickname: string;
              statementTotalDue: number | null;
              minDue: number | null;
              dueDate: string | null;
              pdfVerified: boolean;
              unbilledSpend: number;
              estimatedOutstanding: number;
            }>;
            const body = bals.length
              ? bals
                  .map(
                    (c) =>
                      `• ${c.nickname} (${c.mask})${c.pdfVerified ? " [PDF]" : ""}\n  Bill: ${c.statementTotalDue != null ? fmtInr(c.statementTotalDue) : "—"}${c.minDue != null ? ` (min ${fmtInr(c.minDue)})` : ""}${c.dueDate ? ` · Due: ${c.dueDate}` : ""}\n  Unbilled: ${fmtInr(c.unbilledSpend)} · Est. Total: ${fmtInr(c.estimatedOutstanding)}`,
                  )
                  .join("\n")
              : "No cards tracked yet.";
            await this.sendMessage(
              chatId,
              `💳 Cards & Balances (masked, no CVV/PAN):\n${body}\n\nAdd: /cards add Bank | Nickname | 1234 | billDay | dueDay | limit\nLocked PDF pw (local only): /vault add pdf-pw-hdfc | <pw>`,
            );
          }
          break;
        }

        case "/sync": {
          await this.sendMessage(chatId, "Syncing Finance Dashboard to omwaman1 Google Sheet...");
          const res = await this.deps.finance.syncToSheet();
          await this.sendMessage(chatId, `✅ Synced ${res.rowsWritten} rows to:\n${res.url}`);
          break;
        }

        case "/remember": {
          if (!arg) {
            await this.sendMessage(chatId, "Usage: /remember <note or fact>");
            return;
          }
          const saved = this.deps.memory.save({ content: arg, source: "telegram" });
          await this.sendMessage(
            chatId,
            `🧠 Saved memory #${saved.memory.id}${saved.redacted ? " (sensitive card/CVV/PIN digits redacted)" : ""}`,
          );
          break;
        }

        case "/search": {
          if (!arg) {
            await this.sendMessage(chatId, "Usage: /search <keyword>");
            return;
          }
          const rows = this.deps.memory.search(arg, 10);
          if (!rows.length) {
            await this.sendMessage(chatId, `No memories found for "${arg}".`);
          } else {
            await this.sendMessage(chatId, `🔎 Found ${rows.length}:\n` + rows.map((m) => `• #${m.id} [${m.category}] ${m.content}`).join("\n"));
          }
          break;
        }

        case "/memories": {
          const rows = this.deps.memory.list(undefined, 12);
          if (!rows.length) {
            await this.sendMessage(chatId, "No memories saved yet. Use /remember <text>.");
          } else {
            await this.sendMessage(chatId, `🧠 Recent memories (${rows.length}):\n` + rows.map((m) => `• #${m.id} [${m.category}] ${m.content}`).join("\n"));
          }
          break;
        }

        case "/vault": {
          // Local-only AES-256-GCM vault — NEVER touches Gemini!
          const sp = arg.indexOf(" ");
          const sub = (sp === -1 ? arg : arg.slice(0, sp)).toLowerCase() || "list";
          const rest = sp === -1 ? "" : arg.slice(sp + 1).trim();
          if (sub === "add") {
            const pipe = rest.indexOf("|");
            if (pipe === -1) {
              await this.sendMessage(chatId, "Usage: /vault add <label> | <value>\n(Local AES-256-GCM vault — never sent to Gemini. CVVs/full cards are blocked.)");
              return;
            }
            const label = rest.slice(0, pipe).trim();
            const val = rest.slice(pipe + 1).trim();
            const out = this.deps.vault.set(label, val);
            await this.sendMessage(
              chatId,
              out.ok
                ? `🔐 Saved "${out.label}" in local encrypted vault (never sent to Gemini). Tip: delete your message above for extra privacy.`
                : `⛔ ${out.message}`,
            );
            this.deps.store.logTelegram(chatId, "vault", `/vault add ${label}`, out.ok ? "stored" : "blocked", out.ok);
          } else if (sub === "get") {
            const item = this.deps.vault.get(rest);
            await this.sendMessage(chatId, item ? `🔐 ${item.label}:\n${item.value}` : `No vault item named "${rest}".`);
            this.deps.store.logTelegram(chatId, "vault", `/vault get ${rest}`, item ? "retrieved" : "not found", Boolean(item));
          } else if (sub === "del" || sub === "delete") {
            const ok = this.deps.vault.delete(rest);
            await this.sendMessage(chatId, ok ? `Deleted vault item "${rest}".` : `Not found: "${rest}".`);
          } else {
            const labels = this.deps.vault.listLabels();
            await this.sendMessage(
              chatId,
              labels.length
                ? `🔐 Local Vault labels (${labels.length}):\n` + labels.map((l) => `• ${l.label} (${l.category})`).join("\n") + "\n\nUse /vault get <label>"
                : "🔐 Local Vault is empty.\nAdd: /vault add <label> | <value>\n(Never sent to Gemini; CVVs/full cards blocked.)",
            );
          }
          break;
        }

        case "/brief":
          await this.sendBriefing(chatId);
          break;

        case "/backup": {
          await this.sendMessage(chatId, "Uploading encrypted SQLite backup to omwaman1 Google Drive...");
          const res = await this.deps.finance.backupToDrive();
          await this.sendMessage(chatId, `✅ Encrypted backup saved: ${res.name} (${Math.round(res.sizeBytes / 1024)} KB)`);
          break;
        }

        case "/readonly": {
          const v = arg.toLowerCase();
          if (v === "on") this.setReadOnly(true);
          else if (v === "off") this.setReadOnly(false);
          else this.setReadOnly(!this.isReadOnly());
          await this.sendMessage(chatId, `Telegram Read-Only Mode is now: ${this.isReadOnly() ? "ON 🔒" : "OFF (confirm buttons active)"}`);
          break;
        }

        case "/ai": {
          if (arg) {
            const mode = this.deps.gemini.setPreferredMode(arg);
            await this.sendMessage(chatId, `🤖 AI provider preference set to: ${mode}`);
          }
          const st = this.deps.gemini.getStatus();
          const lines = (st.providers ?? []).map(
            (p) => `• ${p.label} (${p.model}) — ${p.coolingDown ? `cooldown ${p.retryInSec}s` : "ready"} · ok=${p.successCount} err=${p.errorCount}`,
          );
          await this.sendMessage(
            chatId,
            [
              `🤖 Multi-Provider AI Pool (preferred: ${st.preferred})`,
              ...(lines.length ? lines : ["No AI keys configured yet."]),
              "",
              "Switch: /ai auto | openrouter | groq | custom | gemini",
              "Multiple keys supported in VPS .env via OPENROUTER_API_KEYS, GROQ_API_KEYS, GEMINI_API_KEY.",
            ].join("\n"),
          );
          break;
        }

        case "/reset":
          this.deps.store.clearChat(chatId);
          await this.sendMessage(chatId, "Cleared recent AI chat context (saved memories untouched).");
          break;

        case "/status": {
          const db = this.deps.store.getStats();
          const gm = this.deps.gemini.getStatus();
          const ph = this.deps.bridge.getStatus();
          await this.sendMessage(
            chatId,
            [
              "📡 MYSOUL Status (v3.1.0)",
              `Phone: ${ph.connected ? "ONLINE" : "OFFLINE"} · Tools: ${ph.toolCount}`,
              `Google accounts: ${this.deps.gmail.listAccountsPublic().length}`,
              `DB: ${db.dbSizeKb} KB · Memories: ${db.memories} · Tx: ${db.transactions} · Bills: ${db.bills} · Vault: ${db.vaultItems}`,
              `Last backup: ${db.lastBackupFile ?? "never"}`,
              `AI Pool: ${gm.configured ? `${gm.totalSlots} slot(s) · ${gm.lastProvider ?? "ready"} (${gm.model})` : "not configured"}${gm.rateLimited ? ` (cooldown ${gm.retryInSec}s)` : ""}`,
              `Read-Only Mode: ${this.isReadOnly() ? "ON" : "OFF"}`,
            ].join("\n"),
          );
          break;
        }

        default:
          await this.sendMessage(chatId, `Unknown command: ${cmd}. Send /help for available commands.`);
      }
    } catch (err) {
      await this.sendMessage(chatId, `❌ Error: ${err instanceof Error ? err.message : String(err)}`);
      this.deps.store.logTelegram(chatId, "cmd", cmd, String(err), false);
    }
  }

  async buildBriefingText(): Promise<string> {
    const today = istNow().date;
    const lines: string[] = [`☀️ MYSOUL Morning Briefing — ${today} (IST)`];

    // Finance summary & upcoming bills
    const sum = this.deps.finance.getSummary(today.slice(0, 7));
    lines.push(`\n💰 Finance (${sum.month}): Spent ${fmtInr(sum.totalSpent)} · Open bills: ${sum.openBillsCount} (${fmtInr(sum.openBillsTotal)})`);
    for (const b of sum.upcomingBills.slice(0, 3)) {
      lines.push(`  • ${b.biller}: ${fmtInr(b.amount)}${b.due_date ? ` due ${b.due_date}` : ""}`);
    }

    // Calendar today (omwaman1)
    try {
      const cal = await this.deps.gsvc.callTool("gcal_events_list", {
        account: "omwaman1@gmail.com",
        timeMin: `${today}T00:00:00+05:30`,
        timeMax: `${today}T23:59:59+05:30`,
        maxResults: 6,
      });
      if (cal.ok && cal.content?.[0]?.text) {
        const parsed = JSON.parse(cal.content[0].text) as { events?: Array<{ summary?: string; start?: { dateTime?: string; date?: string } }> };
        const evts = parsed.events ?? [];
        lines.push(`\n📅 Today's Calendar (${evts.length}):`);
        lines.push(evts.length ? evts.map((e) => `  • ${e.summary ?? "(untitled)"}`).join("\n") : "  • Clear schedule");
      }
    } catch {
      // skip gracefully
    }

    // Pending tasks count
    try {
      const tasks = await this.deps.gsvc.callTool("gtasks_list", { account: "omwaman1@gmail.com", showCompleted: false, maxResults: 5 });
      if (tasks.ok && tasks.content?.[0]?.text) {
        const parsed = JSON.parse(tasks.content[0].text) as { tasks?: Array<{ title?: string }> };
        const ts = parsed.tasks ?? [];
        if (ts.length) {
          lines.push(`\n✅ Tasks (${ts.length}):`);
          lines.push(ts.slice(0, 4).map((t) => `  • ${t.title ?? ""}`).join("\n"));
        }
      }
    } catch {
      // skip gracefully
    }

    // Unread email count (omwaman1) — count only, no private subjects
    try {
      const unread = await this.deps.gmail.callTool("gmail_search", { account: "omwaman1@gmail.com", query: "is:unread newer_than:2d", maxResults: 20 });
      if (unread.ok && unread.content?.[0]?.text) {
        const parsed = JSON.parse(unread.content[0].text) as { messages?: unknown[] };
        lines.push(`\n📬 Unread emails (last 2d, omwaman1): ${(parsed.messages ?? []).length}`);
      }
    } catch {
      // skip gracefully
    }

    // Quick YouTube stats
    for (const acc of ["omwaman1", "techforlrn"]) {
      try {
        const yt = await this.deps.gsvc.callTool("youtube_channel", { account: acc });
        if (yt.ok && yt.content?.[0]?.text) {
          const parsed = JSON.parse(yt.content[0].text) as { channels?: Array<{ title?: string; subscribers?: number; views?: number }> };
          const ch = parsed.channels?.[0];
          if (ch) lines.push(`▶️ ${ch.title}: ${ch.subscribers ?? 0} subs · ${ch.views ?? 0} views`);
        }
      } catch {
        // skip
      }
    }

    const ph = this.deps.bridge.getStatus();
    const tel = ph.telemetry as { battery?: number; charging?: boolean } | null;
    lines.push(`\n📱 Phone: ${ph.connected ? `ONLINE${tel?.battery != null ? ` (${tel.battery}%${tel.charging ? " ⚡" : ""})` : ""}` : "OFFLINE"}`);
    return lines.join("\n");
  }

  async sendBriefing(chatId?: string): Promise<{ sent: boolean; text: string }> {
    const target = chatId ?? this.primaryChatId;
    const text = await this.buildBriefingText();
    if (this.token && target) {
      await this.sendMessage(target, text);
      this.deps.store.setSetting("last_brief_date", istNow().date);
      this.deps.store.logTelegram(target, "briefing", "morning_brief", `sent (${text.length} chars)`, true);
      return { sent: true, text };
    }
    return { sent: false, text };
  }

  private async tickSchedule(): Promise<void> {
    if (!this.token || !this.primaryChatId) return;
    const { date, hour, minute } = istNow();

    // Daily encrypted Drive backup at 03:00 AM IST
    if (hour === 3 && minute < 5 && this.deps.store.getSetting("last_auto_backup_date", "") !== date) {
      this.deps.store.setSetting("last_auto_backup_date", date);
      try {
        const res = await this.deps.finance.backupToDrive();
        this.deps.store.logTelegram(this.primaryChatId, "backup", "auto_backup", `Saved ${res.name}`, true);
      } catch (err) {
        this.deps.store.logTelegram(this.primaryChatId, "backup", "auto_backup", String(err), false);
      }
    }

    // Daily morning briefing at 08:00 AM IST
    if (hour === 8 && minute < 5 && this.deps.store.getSetting("last_brief_date", "") !== date) {
      try {
        await this.sendBriefing(this.primaryChatId);
      } catch (err) {
        this.deps.store.logTelegram(this.primaryChatId, "briefing", "auto_brief", String(err), false);
      }
    }
  }
}

function splitChunks(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > maxLen) {
    let idx = rest.lastIndexOf("\n", maxLen);
    if (idx < maxLen / 2) idx = maxLen;
    out.push(rest.slice(0, idx));
    rest = rest.slice(idx).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}
