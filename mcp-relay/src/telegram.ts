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
import {
  escapeHtml,
  markdownToTelegramHtml,
  splitMarkdownChunks,
  stripMarkdownToPlain,
} from "./telegram_format.js";
import { BriefingEngine, looksLikeCompletionMessage } from "./briefing.js";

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
  private readonly briefing: BriefingEngine;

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
    this.briefing = new BriefingEngine({
      store: deps.store,
      memory: deps.memory,
      finance: deps.finance,
      ai: deps.gemini,
      gmail: deps.gmail,
      gsvc: deps.gsvc,
      yt: deps.yt,
      bridge: deps.bridge,
    });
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

  private async sendRawChunk(
    chatId: string,
    text: string,
    parseMode?: "HTML",
    replyMarkup?: Record<string, unknown>,
  ): Promise<void> {
    await this.api("sendMessage", {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      ...(parseMode ? { parse_mode: parseMode } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  }

  private async sendMedia(
    chatId: string,
    item: { kind: "photo" | "document"; base64: string; mimeType: string; filename: string; caption?: string },
  ): Promise<void> {
    const buf = Buffer.from(item.base64, "base64");
    const form = new FormData();
    form.append("chat_id", chatId);
    if (item.caption) form.append("caption", item.caption.slice(0, 900));
    const field = item.kind === "photo" ? "photo" : "document";
    form.append(field, new Blob([buf], { type: item.mimeType || "application/octet-stream" }), item.filename);
    const method = item.kind === "photo" ? "sendPhoto" : "sendDocument";
    const res = await fetch(`${TG_API}/bot${this.token}/${method}`, { method: "POST", body: form });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || data.ok === false) {
      // If sendPhoto rejects unusual aspect ratio/format, retry cleanly as document
      if (item.kind === "photo") {
        const docForm = new FormData();
        docForm.append("chat_id", chatId);
        if (item.caption) docForm.append("caption", item.caption.slice(0, 900));
        docForm.append("document", new Blob([buf], { type: item.mimeType || "application/octet-stream" }), item.filename);
        const r2 = await fetch(`${TG_API}/bot${this.token}/sendDocument`, { method: "POST", body: docForm });
        const d2 = (await r2.json()) as Record<string, unknown>;
        if (!r2.ok || d2.ok === false) {
          throw new Error(`Telegram sendDocument failed: ${String(d2.description ?? r2.status)}`);
        }
        return;
      }
      throw new Error(`Telegram ${method} failed: ${String(data.description ?? res.status)}`);
    }
  }

  private async sendMessage(
    chatId: string,
    text: string,
    replyMarkup?: Record<string, unknown>,
    format: "plain" | "markdown" | "html" = "plain",
  ): Promise<void> {
    if (format === "markdown") {
      const rawChunks = splitMarkdownChunks(text, 3500);
      const rendered: Array<{ raw: string; html: string }> = [];
      for (const raw of rawChunks) {
        const html = markdownToTelegramHtml(raw);
        if (html.length <= 4096) {
          rendered.push({ raw, html });
        } else {
          // If HTML escaping/tags pushed a chunk past 4096 chars, split raw smaller
          for (const sub of splitMarkdownChunks(raw, 2000)) {
            const subHtml = markdownToTelegramHtml(sub);
            rendered.push({ raw: sub, html: subHtml.length <= 4096 ? subHtml : "" });
          }
        }
      }
      for (let i = 0; i < rendered.length; i++) {
        const markup = i === rendered.length - 1 ? replyMarkup : undefined;
        const { raw, html } = rendered[i];
        if (!html) {
          const plainParts = splitChunks(stripMarkdownToPlain(raw), 3900);
          for (let j = 0; j < plainParts.length; j++) {
            await this.sendRawChunk(chatId, plainParts[j], undefined, j === plainParts.length - 1 ? markup : undefined);
          }
          continue;
        }
        try {
          await this.sendRawChunk(chatId, html, "HTML", markup);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/can't parse entities|parse entities|bad request/i.test(msg)) {
            console.warn("[telegram] HTML parse rejected by Telegram, falling back to plain text:", msg);
            const plainParts = splitChunks(stripMarkdownToPlain(raw), 3900);
            for (let j = 0; j < plainParts.length; j++) {
              await this.sendRawChunk(chatId, plainParts[j], undefined, j === plainParts.length - 1 ? markup : undefined);
            }
          } else {
            throw err;
          }
        }
      }
      return;
    }

    if (format === "html") {
      const chunks = splitChunks(text, 3900);
      for (let i = 0; i < chunks.length; i++) {
        const markup = i === chunks.length - 1 ? replyMarkup : undefined;
        try {
          await this.sendRawChunk(chatId, chunks[i], "HTML", markup);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/can't parse entities|parse entities|bad request/i.test(msg)) {
            console.warn("[telegram] HTML parse rejected by Telegram, falling back to plain text:", msg);
            const plain = chunks[i].replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
            await this.sendRawChunk(chatId, plain, undefined, markup);
          } else {
            throw err;
          }
        }
      }
      return;
    }

    const chunks = splitChunks(text, 3900);
    for (let i = 0; i < chunks.length; i++) {
      await this.sendRawChunk(
        chatId,
        chunks[i],
        undefined,
        i === chunks.length - 1 ? replyMarkup : undefined,
      );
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
    return /^(gmail_send|gmail_reply|gmail_draft_send|memory_delete|sms_send|sms_delete|drive_delete|youtube_video_delete|youtube_video_upload|youtube_comment_delete|cheq_initiate_payment)$/.test(name);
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
        await this.sendMessage(
          chatId,
          `${out.ok ? "✅" : "❌"} <b>${escapeHtml(action.toolName)}</b>\n<pre>${escapeHtml(summary)}</pre>`,
          undefined,
          "html",
        );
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

    let replyText = res.reply;
    const alreadyMutatedTask = res.toolsExecuted.some(
      (t) => t === "gtasks_update" || t === "memory_complete" || t === "finance_bills",
    );
    if (!this.isReadOnly() && text && looksLikeCompletionMessage(text) && !alreadyMutatedTask) {
      try {
        const auto = await this.briefing.detectAndApplyCompletions({
          userMessage: text,
          readOnly: false,
        });
        const done = auto.matches.filter((m) => m.applied);
        if (done.length > 0) {
          const summaryLines = done.map((m) => {
            const label = m.kind === "gtask" ? "Google Task" : m.kind === "bill" ? "Bill" : "Reminder";
            return `- **${label}:** ${m.title} _(${m.reason})_`;
          });
          replyText += `\n\n**✅ Marked complete automatically**\n${summaryLines.join("\n")}\n_Send \`/undo\` to reopen if needed._`;
        }
      } catch (err) {
        console.warn("[telegram] auto-completion hook failed:", err);
      }
    }

    await this.sendMessage(chatId, replyText, undefined, "markdown");
    for (const media of res.pendingMedia ?? []) {
      try {
        await this.sendMedia(chatId, media);
      } catch (err) {
        await this.sendMessage(chatId, `⚠️ Could not send attachment (${media.filename}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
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
        `<b>⚠️ Confirm action?</b>\nTool: <code>${escapeHtml(pc.toolName)}</code>\n<pre>${escapeHtml(preview)}</pre>`,
        {
          inline_keyboard: [
            [
              { text: "✅ Confirm", callback_data: `confirm:${id}` },
              { text: "❌ Cancel", callback_data: `cancel:${id}` },
            ],
          ],
        },
        "html",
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
              "<b>🤖 MYSOUL Personal Companion (v3.2.0)</b>",
              "Chat naturally or send voice notes, or use direct commands anytime:",
              "",
              "<b>💰 Finance &amp; Life Admin</b> <i>(read-only, manual scan)</i>",
              "<code>/scan</code> — scan omwaman1 Gmail + phone SMS",
              "<code>/spend [YYYY-MM]</code> — monthly spend summary",
              "<code>/bills</code> — open bills &amp; due dates",
              "<code>/pnr</code> — travel PNRs &amp; deliveries",
              "<code>/subs</code> — recurring subscriptions",
              "<code>/cards</code> — list/add masked cards (no CVV/PAN)",
              "<code>/sync</code> — export dashboard to omwaman1 Google Sheet",
              "",
              "<b>🧠 Personal Memory &amp; Vault</b>",
              "<code>/remember &lt;text&gt;</code> — save memory",
              "<code>/search &lt;query&gt;</code> — search memories (FTS5)",
              "<code>/memories</code> — list recent memories",
              "<code>/vault list</code> | <code>add &lt;label&gt; | &lt;val&gt;</code> | <code>get &lt;label&gt;</code> | <code>del &lt;label&gt;</code>",
              "<i>(AES-encrypted VPS-only; NEVER sent to AI)</i>",
              "",
              "<b>⚙️ System &amp; Smart Brief</b>",
              "<code>/brief</code> — smart morning brief (#1 priority + auto-complete)",
              "<code>/brief hour &lt;0-23&gt;</code> — set daily IST brief hour (default 8)",
              "<code>/check</code> — scan Workspace/SMS &amp; auto-complete done items",
              "<code>/undo [id]</code> — reopen an auto-completed task/bill/reminder",
              "<code>/backup</code> — encrypted DB backup to Drive now",
              "<code>/ai [mode]</code> — view or switch AI provider pool",
              "<code>/readonly [on|off]</code> — toggle read-only mode",
              "<code>/reset</code> — clear recent chat history",
              "<code>/status</code> — phone, DB, Google &amp; AI status",
            ].join("\n"),
            undefined,
            "html",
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
          const cats =
            s.topCategories
              .slice(0, 6)
              .map((c) => `• <b>${escapeHtml(c.category)}:</b> ${fmtInr(c.amount)}`)
              .join("\n") || "<i>No debits recorded yet. Run /scan first.</i>";
          await this.sendMessage(
            chatId,
            [
              `<b>📊 Spend Summary (${escapeHtml(s.month)})</b>`,
              `• <b>Spent:</b> ${fmtInr(s.totalSpent)}`,
              `• <b>Income:</b> ${fmtInr(s.totalIncome)}`,
              `• <b>Net:</b> ${fmtInr(s.net)}`,
              `• <b>Open bills:</b> ${s.openBillsCount} (${fmtInr(s.openBillsTotal)})`,
              "",
              "<b>Top categories</b>",
              cats,
            ].join("\n"),
            undefined,
            "html",
          );
          break;
        }

        case "/bills": {
          const bills = this.deps.finance.listBills("open");
          if (!bills.length) {
            await this.sendMessage(chatId, "✅ No open bills recorded. Run /scan to check latest statements.");
          } else {
            const lines = bills.slice(0, 15).map((b) => {
              const tag = b.pdf_verified ? " <code>[PDF]</code>" : "";
              const min = b.min_due != null ? ` · min ${fmtInr(b.min_due)}` : "";
              return `• <b>${escapeHtml(b.biller)}</b>${tag}: ${fmtInr(b.amount)}${min}${b.due_date ? ` <i>(due ${escapeHtml(b.due_date)})</i>` : ""}`;
            });
            await this.sendMessage(
              chatId,
              `<b>🧾 Open Bills (${bills.length})</b>\n${lines.join("\n")}\n\n<i>Tip: for locked statement PDFs, save password locally via:</i>\n<code>/vault add pdf-pw-&lt;bank&gt; | &lt;password&gt;</code>`,
              undefined,
              "html",
            );
          }
          break;
        }

        case "/pnr": {
          const items = this.deps.finance.listTripsOrders(undefined, 12);
          if (!items.length) {
            await this.sendMessage(chatId, "No travel PNRs or active deliveries stored yet. Run /scan.");
          } else {
            const lines = items.map(
              (x) => `• <code>${escapeHtml(x.kind)}</code> <b>${escapeHtml(x.reference)}</b> (${escapeHtml(x.event_date)}) — ${escapeHtml(x.status)}`,
            );
            await this.sendMessage(chatId, `<b>✈️ Trips &amp; Deliveries</b>\n${lines.join("\n")}`, undefined, "html");
          }
          break;
        }

        case "/subs": {
          const subs = this.deps.finance.listSubscriptions();
          if (!subs.length) {
            await this.sendMessage(chatId, "No recurring subscriptions detected yet. Run /scan.");
          } else {
            const lines = subs.slice(0, 15).map(
              (s) => `• <b>${escapeHtml(s.merchant)}:</b> ~${fmtInr(s.amount)}/${escapeHtml(s.cadence)} <i>(last ${escapeHtml(s.last_seen_date)})</i>`,
            );
            await this.sendMessage(chatId, `<b>🔁 Subscriptions (${subs.length})</b>\n${lines.join("\n")}`, undefined, "html");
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
                      `• <b>${escapeHtml(c.nickname)}</b> (<code>${escapeHtml(c.mask)}</code>)${c.pdfVerified ? " <code>[PDF]</code>" : ""}\n  Bill: ${c.statementTotalDue != null ? fmtInr(c.statementTotalDue) : "—"}${c.minDue != null ? ` (min ${fmtInr(c.minDue)})` : ""}${c.dueDate ? ` · Due: ${escapeHtml(c.dueDate)}` : ""}\n  Unbilled: ${fmtInr(c.unbilledSpend)} · <b>Est. Total: ${fmtInr(c.estimatedOutstanding)}</b>`,
                  )
                  .join("\n\n")
              : "<i>No cards tracked yet.</i>";
            await this.sendMessage(
              chatId,
              `<b>💳 Cards &amp; Balances</b> <i>(masked, no CVV/PAN)</i>\n${body}\n\n<b>Add:</b> <code>/cards add Bank | Nickname | 1234 | billDay | dueDay | limit</code>\n<b>Locked PDF pw (local only):</b> <code>/vault add pdf-pw-hdfc | &lt;pw&gt;</code>`,
              undefined,
              "html",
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
            await this.sendMessage(
              chatId,
              `<b>🔎 Found ${rows.length}</b>\n` +
                rows.map((m) => `• <code>#${m.id}</code> <i>[${escapeHtml(m.category)}]</i> ${escapeHtml(m.content)}`).join("\n"),
              undefined,
              "html",
            );
          }
          break;
        }

        case "/memories": {
          const rows = this.deps.memory.list(undefined, 12);
          if (!rows.length) {
            await this.sendMessage(chatId, "No memories saved yet. Use /remember <text>.");
          } else {
            await this.sendMessage(
              chatId,
              `<b>🧠 Recent memories (${rows.length})</b>\n` +
                rows.map((m) => `• <code>#${m.id}</code> <i>[${escapeHtml(m.category)}]</i> ${escapeHtml(m.content)}`).join("\n"),
              undefined,
              "html",
            );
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
            // Always send vault values as raw plain text so secrets are never modified
            await this.sendMessage(chatId, item ? `🔐 ${item.label}:\n${item.value}` : `No vault item named "${rest}".`, undefined, "plain");
            this.deps.store.logTelegram(chatId, "vault", `/vault get ${rest}`, item ? "retrieved" : "not found", Boolean(item));
          } else if (sub === "del" || sub === "delete") {
            const ok = this.deps.vault.delete(rest);
            await this.sendMessage(chatId, ok ? `Deleted vault item "${rest}".` : `Not found: "${rest}".`);
          } else {
            const labels = this.deps.vault.listLabels();
            await this.sendMessage(
              chatId,
              labels.length
                ? `<b>🔐 Local Vault labels (${labels.length})</b>\n` +
                  labels.map((l) => `• <code>${escapeHtml(l.label)}</code> <i>(${escapeHtml(l.category)})</i>`).join("\n") +
                  `\n\nUse <code>/vault get &lt;label&gt;</code>`
                : `<b>🔐 Local Vault is empty</b>\nAdd: <code>/vault add &lt;label&gt; | &lt;value&gt;</code>\n<i>(Never sent to AI; CVVs/full cards blocked.)</i>`,
              undefined,
              "html",
            );
          }
          break;
        }

        case "/brief": {
          const m = arg.match(/^hour\s+(\d{1,2})$/i);
          if (m) {
            const h = this.briefing.setBriefHourIst(Number(m[1]));
            await this.sendMessage(
              chatId,
              `⏰ Daily smart morning briefing scheduled for <b>${String(h).padStart(2, "0")}:00 IST</b> every morning.`,
              undefined,
              "html",
            );
            break;
          }
          await this.sendMessage(chatId, "⏳ Checking Google Tasks, Calendar, Gmail, Bills & SMS for your smart brief...");
          await this.sendBriefing(chatId);
          break;
        }

        case "/check": {
          await this.sendMessage(chatId, "🔍 Checking Workspace, Bills & SMS for completed tasks...");
          const res = await this.briefing.detectAndApplyCompletions({ readOnly: this.isReadOnly() });
          if (res.error) {
            await this.sendMessage(chatId, `⚠️ AI check temporarily unavailable: ${res.error}`);
          } else if (res.matches.length === 0) {
            await this.sendMessage(chatId, "No new completed tasks, bills, or reminders detected right now.");
          } else {
            const lines = res.matches.map((m) => {
              const kind = m.kind === "gtask" ? "Google Task" : m.kind === "bill" ? "Bill" : "Reminder";
              return `- **${kind}:** ${m.title} — _${m.reason}_${m.applied ? "" : " (suggested; Read-Only ON)"}`;
            });
            const footer = res.matches.some((m) => m.applied) ? "\n\n_Send `/undo` to reopen the last item._" : "";
            await this.sendMessage(chatId, `**✅ Completed items (${res.matches.length})**\n${lines.join("\n")}${footer}`, undefined, "markdown");
          }
          break;
        }

        case "/undo": {
          const id = arg ? Number(arg.replace(/\D/g, "")) : undefined;
          const out = await this.briefing.undoAutoComplete(id && id > 0 ? id : undefined);
          await this.sendMessage(chatId, out.message);
          break;
        }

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
            (p) =>
              `• <b>${escapeHtml(p.label)}</b> (<code>${escapeHtml(p.model)}</code>) — ${p.coolingDown ? `cooldown ${p.retryInSec}s` : "ready"} · ok=${p.successCount} err=${p.errorCount}`,
          );
          await this.sendMessage(
            chatId,
            [
              `<b>🤖 Multi-Provider AI Pool</b> <i>(preferred: ${escapeHtml(st.preferred)})</i>`,
              ...(lines.length ? lines : ["<i>No AI keys configured yet.</i>"]),
              "",
              "<b>Switch:</b> <code>/ai auto | openrouter | groq | custom | gemini</code>",
              "<i>Multiple keys supported in VPS .env via OPENROUTER_API_KEYS, GROQ_API_KEYS, GEMINI_API_KEY.</i>",
            ].join("\n"),
            undefined,
            "html",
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
          const briefHr = String(this.briefing.getBriefHourIst()).padStart(2, "0");
          await this.sendMessage(
            chatId,
            [
              "<b>📡 MYSOUL Status (v3.2.0)</b>",
              `• <b>Phone:</b> ${ph.connected ? "ONLINE" : "OFFLINE"} · Tools: ${ph.toolCount}`,
              `• <b>Google accounts:</b> ${this.deps.gmail.listAccountsPublic().length}`,
              `• <b>DB:</b> ${db.dbSizeKb} KB · Memories: ${db.memories} · Tx: ${db.transactions} · Bills: ${db.bills} · Vault: ${db.vaultItems}`,
              `• <b>Smart Brief:</b> Daily at ${briefHr}:00 IST`,
              `• <b>Last backup:</b> ${escapeHtml(db.lastBackupFile ?? "never")}`,
              `• <b>AI Pool:</b> ${gm.configured ? `${gm.totalSlots} slot(s) · ${escapeHtml(gm.lastProvider ?? "ready")} (<code>${escapeHtml(gm.model)}</code>)` : "not configured"}${gm.rateLimited ? ` <i>(cooldown ${gm.retryInSec}s)</i>` : ""}`,
              `• <b>Read-Only Mode:</b> ${this.isReadOnly() ? "ON 🔒" : "OFF"}`,
            ].join("\n"),
            undefined,
            "html",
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
    const out = await this.briefing.buildSmartMorningBrief({ readOnly: this.isReadOnly() });
    return out.text;
  }

  async sendBriefing(chatId?: string): Promise<{ sent: boolean; text: string; autoCompleted?: number; aiUsed?: boolean }> {
    const target = chatId ?? this.primaryChatId;
    const out = await this.briefing.buildSmartMorningBrief({ readOnly: this.isReadOnly() });
    if (this.token && target) {
      await this.sendMessage(target, out.text, undefined, "markdown");
      this.deps.store.setSetting("last_brief_date", istNow().date);
      this.deps.store.logTelegram(
        target,
        "briefing",
        "morning_brief",
        `sent (${out.text.length} chars, autoDone=${out.autoCompleted.filter((m) => m.applied).length}, ai=${out.aiUsed})`,
        true,
      );
      return { sent: true, text: out.text, autoCompleted: out.autoCompleted.filter((m) => m.applied).length, aiUsed: out.aiUsed };
    }
    return { sent: false, text: out.text, autoCompleted: out.autoCompleted.filter((m) => m.applied).length, aiUsed: out.aiUsed };
  }

  private async tickSchedule(): Promise<void> {
    if (!this.token || !this.primaryChatId) return;
    const { date, hour, minute } = istNow();

    // Daily encrypted Drive backup at 03:00 AM IST
    if (hour === 3 && minute < 15 && this.deps.store.getSetting("last_auto_backup_date", "") !== date) {
      this.deps.store.setSetting("last_auto_backup_date", date);
      try {
        const res = await this.deps.finance.backupToDrive();
        this.deps.store.logTelegram(this.primaryChatId, "backup", "auto_backup", `Saved ${res.name}`, true);
      } catch (err) {
        this.deps.store.logTelegram(this.primaryChatId, "backup", "auto_backup", String(err), false);
      }
    }

    // Daily smart morning briefing (default 08:00 AM IST, configurable via /brief hour <0-23>)
    const briefHour = this.briefing.getBriefHourIst();
    if (hour === briefHour && minute < 30 && this.deps.store.getSetting("last_brief_date", "") !== date) {
      this.deps.store.setSetting("last_brief_date", date);
      try {
        await this.sendBriefing(this.primaryChatId);
      } catch (err) {
        // Clear flag so we can retry within the 30-min window on transient error
        this.deps.store.setSetting("last_brief_date", "");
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
