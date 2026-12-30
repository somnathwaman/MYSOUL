import type { PhoneBridge, ToolResultPayload } from "./bridge.js";
import { sanitizeForAi, type AutoCompletedRow, type BillRow, type MemoryRow, type MySoulDB, type TransactionRow, type TripOrderRow } from "./db.js";
import type { FinanceManager } from "./finance.js";
import type { AiRouter } from "./ai_router.js";
import type { GmailManager } from "./gmail.js";
import type { GoogleServicesManager } from "./google_services.js";
import type { MemoryManager } from "./memory.js";
import type { YouTubeManager } from "./youtube.js";

export interface OpenGoogleTask {
  account: string;
  listId: string;
  listTitle: string;
  taskId: string;
  title: string;
  notes: string;
  due: string;
}

export interface CalendarEventItem {
  account: string;
  summary: string;
  start: string;
  end: string;
}

export interface EmailDigestItem {
  account: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  isUnread: boolean;
}

export interface WorkspaceSnapshot {
  today: string;
  tomorrow: string;
  tasks: OpenGoogleTask[];
  events: CalendarEventItem[];
  bills: BillRow[];
  trips: TripOrderRow[];
  memories: MemoryRow[];
  transactions: TransactionRow[];
  inboxEmails: EmailDigestItem[];
  sentEmails: EmailDigestItem[];
  smsEvidence: string[];
  recentUserChats: string[];
  youtubeStats: Array<{ account: string; title: string; subscribers: number; views: number; recentUploads: string[] }>;
  phone: { connected: boolean; battery: number | null; charging: boolean };
  errors: string[];
}

export interface CompletionMatch {
  logId?: number;
  kind: "gtask" | "bill" | "memory";
  itemId: string;
  title: string;
  reason: string;
  applied: boolean;
  account?: string;
  listTitle?: string;
}

function istDateOffset(daysOffset = 0): string {
  const d = new Date(Date.now() + 5.5 * 3_600_000 + daysOffset * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function fmtInr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

/**
 * Redacts cards, CVVs, PINs, AND explicit OTP / verification codes before sending text to AI.
 */
export function stripOtpAndSecrets(input: string): string {
  let s = sanitizeForAi(input).text;
  // Redact explicit OTP / verification / passcode digits
  s = s.replace(/\b(otp|one[\s-]?time[\s-]?password|verification\s*code|passcode|auth(?:entication)?\s*code|login\s*code)(\s*(?:is|:|=|-)?\s*)\d{4,8}\b/gi, "$1$2[OTP]");
  s = s.replace(/\b\d{4,8}(\s+is\s+(?:your|the)\s+(?:otp|verification|code|secret))/gi, "[OTP]$1");
  return s;
}

function isOtpLikeMessage(text: string): boolean {
  return /\b(otp|one[\s-]?time[\s-]?password|verification\s*code|do not share.*code|cvv|expiry)\b/i.test(text);
}

/**
 * Fast multilingual check (English, Marathi, Hinglish) to detect when the user tells the bot
 * they finished, paid, sent, submitted, or completed a task/bill/reminder.
 */
export function looksLikeCompletionMessage(text: string): boolean {
  const t = text.trim();
  if (!t || t.length < 3 || t.startsWith("/")) return false;
  return /\b(done|finished|completed|paid|sent|submitted|booked|ordered|renewed|uploaded|called|replied|bought|got|cleared|settled|filed|fixed|made|prepared|verified|delivered|closed|wrapped|checked off|tick off|mark .* done|mark .* complete)\b/i.test(t) ||
    /(झालं|झाले|झाला|केलं|केले|केला|भरलं|भरले|पाठवलं|पाठवले|घेतलं|घेतले|पूर्ण|संपलं|संपले|हो गया|कर दिया|भर दिया|भेज दिया|खत्म|done aahe|kela aahe|bharla aahe|zala|jhala|zhale)/i.test(t);
}

function parseJsonArrayFromLlm(raw: string): Array<Record<string, unknown>> {
  const stripped = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  const candidates = [stripped];
  const objMatch = stripped.match(/\{[\s\S]*\}/);
  if (objMatch) candidates.push(objMatch[0]);
  const arrMatch = stripped.match(/\[[\s\S]*\]/);
  if (arrMatch) candidates.push(arrMatch[0]);

  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c) as unknown;
      if (Array.isArray(parsed)) return parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
      if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.completed)) {
          return obj.completed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
        }
        if (Array.isArray(obj.items)) {
          return obj.items.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
        }
      }
    } catch {
      // try next candidate
    }
  }
  return [];
}

function extractTaskKey(t: OpenGoogleTask): string {
  return `${t.account}::${t.listId}::${t.taskId}`;
}

export class BriefingEngine {
  constructor(
    private readonly deps: {
      store: MySoulDB;
      memory: MemoryManager;
      finance: FinanceManager;
      ai: AiRouter;
      gmail: GmailManager;
      gsvc: GoogleServicesManager;
      yt: YouTubeManager;
      bridge: PhoneBridge;
    },
  ) {}

  getBriefHourIst(): number {
    const raw = Number(this.deps.store.getSetting("brief_hour_ist", "8"));
    if (Number.isInteger(raw) && raw >= 0 && raw <= 23) return raw;
    return 8;
  }

  setBriefHourIst(hour: number): number {
    const h = Math.max(0, Math.min(23, Math.floor(hour)));
    this.deps.store.setSetting("brief_hour_ist", String(h));
    return h;
  }

  async collectSnapshot(opts?: { chatId?: string; includeEvidence?: boolean }): Promise<WorkspaceSnapshot> {
    const today = istDateOffset(0);
    const tomorrow = istDateOffset(1);
    const includeEvidence = opts?.includeEvidence !== false;
    const errors: string[] = [];

    const accounts = this.deps.gmail.listAccountsPublic().map((a) => a.email);
    const primaryAccounts = accounts.length ? accounts : ["omwaman1@gmail.com"];

    const tasks: OpenGoogleTask[] = [];
    const events: CalendarEventItem[] = [];
    const inboxEmails: EmailDigestItem[] = [];
    const sentEmails: EmailDigestItem[] = [];
    const youtubeStats: WorkspaceSnapshot["youtubeStats"] = [];

    // Fetch Google Tasks, Calendar, Gmail, and YouTube across connected accounts in parallel
    await Promise.all(
      primaryAccounts.map(async (account) => {
        // 1. ALL Google Task lists for this account
        try {
          const listsRes = await this.deps.gsvc.callTool("gtasks_lists", { account });
          if (listsRes.ok && listsRes.content?.[0]?.text) {
            const parsed = JSON.parse(listsRes.content[0].text) as {
              lists?: Array<{ id?: string; title?: string }>;
            };
            const lists = parsed.lists ?? [];
            await Promise.all(
              lists.map(async (list) => {
                if (!list.id) return;
                try {
                  const tRes = await this.deps.gsvc.callTool("gtasks_list", {
                    account,
                    tasklistId: list.id,
                    showCompleted: false,
                    maxResults: 50,
                  });
                  if (tRes.ok && tRes.content?.[0]?.text) {
                    const tParsed = JSON.parse(tRes.content[0].text) as {
                      tasks?: Array<{ id?: string; title?: string; notes?: string; due?: string; status?: string }>;
                    };
                    for (const t of tParsed.tasks ?? []) {
                      if (!t.id || !t.title?.trim() || t.status === "completed") continue;
                      tasks.push({
                        account,
                        listId: list.id,
                        listTitle: list.title ?? "Tasks",
                        taskId: t.id,
                        title: t.title.trim(),
                        notes: stripOtpAndSecrets((t.notes ?? "").slice(0, 200)),
                        due: (t.due ?? "").slice(0, 10),
                      });
                    }
                  }
                } catch (err) {
                  errors.push(`tasks(${account}/${list.title}): ${err instanceof Error ? err.message : String(err)}`);
                }
              }),
            );
          }
        } catch (err) {
          errors.push(`tasklists(${account}): ${err instanceof Error ? err.message : String(err)}`);
        }

        // 2. Google Calendar events (today + tomorrow)
        try {
          const cal = await this.deps.gsvc.callTool("gcal_events_list", {
            account,
            timeMin: `${today}T00:00:00+05:30`,
            timeMax: `${tomorrow}T23:59:59+05:30`,
            maxResults: 15,
          });
          if (cal.ok && cal.content?.[0]?.text) {
            const parsed = JSON.parse(cal.content[0].text) as {
              events?: Array<{ summary?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string } }>;
            };
            for (const e of parsed.events ?? []) {
              events.push({
                account,
                summary: stripOtpAndSecrets(e.summary ?? "(untitled)"),
                start: e.start?.dateTime ?? e.start?.date ?? "",
                end: e.end?.dateTime ?? e.end?.date ?? "",
              });
            }
          }
        } catch (err) {
          errors.push(`calendar(${account}): ${err instanceof Error ? err.message : String(err)}`);
        }

        // 3. Gmail Inbox (last 3d) & Sent (last 7d) — strictly sanitized, OTPs filtered
        if (includeEvidence) {
          try {
            const inbox = await this.deps.gmail.callTool("gmail_search", {
              account,
              q: "newer_than:3d -category:promotions -category:social",
              maxResults: 20,
            });
            if (inbox.ok && inbox.content?.[0]?.text) {
              const parsed = JSON.parse(inbox.content[0].text) as { messages?: Array<Record<string, unknown>> };
              for (const m of parsed.messages ?? []) {
                const subj = String(m.subject ?? "");
                const snip = String(m.snippet ?? "");
                if (isOtpLikeMessage(`${subj} ${snip}`)) continue;
                inboxEmails.push({
                  account,
                  from: String(m.from ?? "").slice(0, 80),
                  to: String(m.to ?? "").slice(0, 80),
                  subject: stripOtpAndSecrets(subj).slice(0, 120),
                  date: String(m.date ?? "").slice(0, 32),
                  snippet: stripOtpAndSecrets(snip).slice(0, 180),
                  isUnread: Boolean(m.isUnread),
                });
              }
            }
          } catch (err) {
            errors.push(`gmail-inbox(${account}): ${err instanceof Error ? err.message : String(err)}`);
          }

          try {
            const sent = await this.deps.gmail.callTool("gmail_search", {
              account,
              q: "in:sent newer_than:7d",
              maxResults: 15,
            });
            if (sent.ok && sent.content?.[0]?.text) {
              const parsed = JSON.parse(sent.content[0].text) as { messages?: Array<Record<string, unknown>> };
              for (const m of parsed.messages ?? []) {
                const subj = String(m.subject ?? "");
                const snip = String(m.snippet ?? "");
                if (isOtpLikeMessage(`${subj} ${snip}`)) continue;
                sentEmails.push({
                  account,
                  from: String(m.from ?? "").slice(0, 80),
                  to: String(m.to ?? "").slice(0, 80),
                  subject: stripOtpAndSecrets(subj).slice(0, 120),
                  date: String(m.date ?? "").slice(0, 32),
                  snippet: stripOtpAndSecrets(snip).slice(0, 160),
                  isUnread: false,
                });
              }
            }
          } catch (err) {
            errors.push(`gmail-sent(${account}): ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        // 4. YouTube channel quick stats + recent uploads (helps detect finished video tasks!)
        try {
          const yt = await this.deps.gsvc.callTool("youtube_channel", { account });
          if (yt.ok && yt.content?.[0]?.text) {
            const parsed = JSON.parse(yt.content[0].text) as {
              items?: Array<{ snippet?: { title?: string }; statistics?: { subscriberCount?: string; viewCount?: string } }>;
              channels?: Array<{ title?: string; subscribers?: number; views?: number }>;
            };
            const item = parsed.items?.[0];
            const ch = parsed.channels?.[0];
            const title = ch?.title ?? item?.snippet?.title;
            if (title) {
              const recentUploads: string[] = [];
              if (includeEvidence) {
                try {
                  const vids = await this.deps.yt.callTool("youtube_videos_list", { account, maxResults: 5 });
                  if (vids.ok && vids.content?.[0]?.text) {
                    const vp = JSON.parse(vids.content[0].text) as { videos?: Array<{ title?: string; publishedAt?: string }> };
                    for (const v of vp.videos ?? []) {
                      if (v.title) recentUploads.push(`${v.title} (${(v.publishedAt ?? "").slice(0, 10)})`);
                    }
                  }
                } catch {
                  // optional
                }
              }
              youtubeStats.push({
                account,
                title,
                subscribers: Number(ch?.subscribers ?? item?.statistics?.subscriberCount ?? 0),
                views: Number(ch?.views ?? item?.statistics?.viewCount ?? 0),
                recentUploads,
              });
            }
          }
        } catch {
          // skip silently if account has no YouTube channel
        }
      }),
    );

    // 5. Optional recent SMS evidence when phone is online (strictly OTP-filtered & sanitized)
    const smsEvidence: string[] = [];
    const ph = this.deps.bridge.getStatus();
    if (includeEvidence && ph.connected) {
      try {
        const smsRes = await this.deps.bridge.callTool("sms_list", { limit: 300 }, "rest", 15_000);
        if (smsRes.ok && smsRes.content?.[0]?.text) {
          const parsed = JSON.parse(smsRes.content[0].text) as
            | Array<{ address?: string; body?: string; timestamp?: number; date?: number | string }>
            | { messages?: Array<{ address?: string; body?: string; timestamp?: number; date?: number | string }> };
          const list = Array.isArray(parsed) ? parsed : (parsed.messages ?? []);
          const strongPay: string[] = [];
          const otherRelevant: string[] = [];
          for (const m of list) {
            const body = String(m.body ?? "").trim();
            if (!body || isOtpLikeMessage(body)) continue;
            const rawTs = m.timestamp ?? m.date;
            const dt = typeof rawTs === "number" ? new Date(rawTs + 5.5 * 3_600_000).toISOString().slice(0, 10) : String(rawTs ?? "").slice(0, 10);
            const entry = `[${dt}] ${String(m.address ?? "SMS")}: ${stripOtpAndSecrets(body.replace(/\s+/g, " ")).slice(0, 200)}`;
            if (/payment.{0,30}(received|success|processed|credited|thank)|repayment.{0,25}received|credited to your.{0,20}card|bill.{0,20}paid|thank.{0,25}payment/i.test(body)) {
              strongPay.push(entry);
            } else if (/\b(paid|payment|received|credited|confirmed|delivered|dispatched|shipped|booked|cancelled|refund|bill|statement|due|submitted|approved|completed)\b/i.test(body)) {
              if (otherRelevant.length < 15) otherRelevant.push(entry);
            }
          }
          // Put explicit payment confirmations FIRST so they are never crowded out by routine alerts
          smsEvidence.push(...strongPay.slice(0, 25), ...otherRelevant.slice(0, Math.max(0, 30 - strongPay.length)));
        }
      } catch (err) {
        errors.push(`sms: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 6. Local SQLite items
    const bills = this.deps.finance.listBills("open");
    const trips = this.deps.finance.listTripsOrders(undefined, 15);
    const memories = this.deps.memory.listOpen(25);
    const transactions = includeEvidence ? this.deps.finance.listRecentTransactions(21, 50) : [];

    // Recent Telegram user messages (helps catch things user said they finished earlier)
    const recentUserChats: string[] = [];
    if (includeEvidence) {
      const chatRows = opts?.chatId
        ? this.deps.store.getRecentChat(opts.chatId, 16)
        : (this.deps.store.db.prepare("SELECT role, text FROM chat_history ORDER BY id DESC LIMIT 16").all() as Array<{ role: string; text: string }>).reverse();
      for (const r of chatRows) {
        if (r.role === "user") recentUserChats.push(stripOtpAndSecrets(r.text).slice(0, 240));
      }
    }

    const tel = ph.telemetry as { battery?: number; charging?: boolean } | null;
    return {
      today,
      tomorrow,
      tasks,
      events,
      bills,
      trips,
      memories,
      transactions,
      inboxEmails,
      sentEmails,
      smsEvidence,
      recentUserChats,
      youtubeStats,
      phone: {
        connected: ph.connected,
        battery: tel?.battery ?? null,
        charging: Boolean(tel?.charging),
      },
      errors,
    };
  }

  /**
   * Compares open Google Tasks, open Bills, and open Memories/Reminders against evidence
   * (user message, Sent Gmail, confirmation inbox emails, payment transactions, SMS, YouTube uploads).
   * ONLY high-confidence matches are applied automatically and logged for /undo.
   */
  async detectAndApplyCompletions(opts: {
    userMessage?: string;
    snapshot?: WorkspaceSnapshot;
    readOnly?: boolean;
  } = {}): Promise<{ matches: CompletionMatch[]; error?: string }> {
    const snap = opts.snapshot ?? (await this.collectSnapshot({ includeEvidence: true }));

    const hasOpenItems = snap.tasks.length > 0 || snap.bills.length > 0 || snap.memories.length > 0;
    if (!hasOpenItems) return { matches: [] };

    const openItemsPayload = [
      ...snap.tasks.map((t) => ({
        kind: "gtask",
        id: extractTaskKey(t),
        title: t.title,
        list: t.listTitle,
        due: t.due || null,
        notes: t.notes || null,
      })),
      ...snap.bills.map((b) => ({
        kind: "bill",
        id: String(b.id),
        title: `${b.biller} ${fmtInr(b.amount)}${b.account_mask ? ` (${b.account_mask})` : ""}`,
        due: b.due_date || null,
        notes: `amount=${b.amount}, biller=${b.biller}`,
      })),
      ...snap.memories.map((m) => ({
        kind: "memory",
        id: String(m.id),
        title: m.content.slice(0, 140),
        list: m.category,
        due: null,
        notes: m.tags || null,
      })),
    ];

    const evidencePayload: Record<string, unknown> = {};
    if (opts.userMessage?.trim()) evidencePayload.userJustSaid = stripOtpAndSecrets(opts.userMessage.trim());
    if (snap.recentUserChats.length) evidencePayload.recentUserMessages = snap.recentUserChats.slice(-10);
    if (snap.sentEmails.length) evidencePayload.sentEmails = snap.sentEmails.slice(0, 12);
    if (snap.inboxEmails.length) evidencePayload.recentEmails = snap.inboxEmails.slice(0, 15);
    if (snap.transactions.length) {
      evidencePayload.recentTransactions = snap.transactions.slice(0, 30).map((tx) => ({
        date: tx.occurred_at,
        direction: tx.direction,
        amount: tx.amount,
        merchant: tx.merchant,
        mask: tx.account_mask,
        note: tx.note,
      }));
    }
    if (snap.smsEvidence.length) evidencePayload.recentSms = snap.smsEvidence.slice(0, 12);
    const uploads = snap.youtubeStats.flatMap((y) => y.recentUploads.map((u) => `${y.title}: ${u}`));
    if (uploads.length) evidencePayload.recentYouTubeUploads = uploads.slice(0, 8);

    if (Object.keys(evidencePayload).length === 0) return { matches: [] };

    const systemPrompt = [
      "You are a careful task completion verifier for a personal assistant.",
      "Compare OPEN_ITEMS against EVIDENCE and identify ONLY items that are CLEARLY COMPLETED.",
      "Rules:",
      "- Return STRICT JSON only: {\"completed\":[{\"kind\":\"gtask|bill|memory\",\"id\":\"exact_id_from_open_items\",\"confidence\":\"high|medium|low\",\"reason\":\"short clear proof\"}]}",
      "- If nothing is clearly completed, return {\"completed\":[]}.",
      "- NEVER mark an item complete just because its due date has passed (overdue != done).",
      "- Mark a BILL paid ONLY if there is explicit payment confirmation/credit/payment transaction matching that bank/card/biller AND amount (within ₹5 or exact), or if the user explicitly says they paid that bill.",
      "- Mark a GTASK or MEMORY complete if the user explicitly says they finished/did/paid/sent/submitted it (in English, Marathi, or Hinglish), OR if Sent Gmail / confirmation email / SMS / YouTube upload proves it was done.",
      "- Only use confidence:\"high\" when the proof is unmistakable and specific. When in doubt, use \"low\" or omit it.",
      "- Copy `id` and `kind` EXACTLY from OPEN_ITEMS.",
    ].join("\n");

    const userPrompt = JSON.stringify({
      todayIST: snap.today,
      OPEN_ITEMS: openItemsPayload,
      EVIDENCE: evidencePayload,
    });

    const aiRes = await this.deps.ai.generateText({
      systemPrompt,
      userPrompt,
      temperature: 0.1,
      maxTokens: 1000,
    });

    if (!aiRes.ok) {
      return { matches: [], error: aiRes.error };
    }

    const candidates = parseJsonArrayFromLlm(aiRes.text);
    const taskMap = new Map(snap.tasks.map((t) => [extractTaskKey(t), t]));
    const billMap = new Map(snap.bills.map((b) => [String(b.id), b]));
    const memMap = new Map(snap.memories.map((m) => [String(m.id), m]));

    const matches: CompletionMatch[] = [];
    const seen = new Set<string>();

    for (const c of candidates) {
      const conf = String(c.confidence ?? "").toLowerCase();
      if (conf !== "high") continue;
      const kind = String(c.kind ?? "").toLowerCase();
      const id = String(c.id ?? "").trim();
      const reason = String(c.reason ?? "Matched recent activity").trim().slice(0, 200);
      const dedupeKey = `${kind}:${id}`;
      if (!id || seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      if (kind === "gtask") {
        const task = taskMap.get(id);
        if (!task) continue;
        if (opts.readOnly) {
          matches.push({ kind: "gtask", itemId: task.taskId, title: task.title, reason, applied: false, account: task.account, listTitle: task.listTitle });
          continue;
        }
        try {
          const out = await this.deps.gsvc.callTool("gtasks_update", {
            account: task.account,
            tasklistId: task.listId,
            taskId: task.taskId,
            status: "completed",
          });
          if (out.ok) {
            const logId = this.deps.store.logAutoComplete({
              kind: "gtask",
              account: task.account,
              listId: task.listId,
              itemId: task.taskId,
              title: task.title,
              reason,
            });
            matches.push({ logId, kind: "gtask", itemId: task.taskId, title: task.title, reason, applied: true, account: task.account, listTitle: task.listTitle });
          }
        } catch {
          // skip failed API call
        }
      } else if (kind === "bill") {
        const bill = billMap.get(id);
        if (!bill) continue;
        const label = `${bill.biller} (${fmtInr(bill.amount)})`;
        if (opts.readOnly) {
          matches.push({ kind: "bill", itemId: String(bill.id), title: label, reason, applied: false });
          continue;
        }
        if (this.deps.finance.markBillPaid(bill.id)) {
          const logId = this.deps.store.logAutoComplete({
            kind: "bill",
            itemId: String(bill.id),
            title: label,
            reason,
          });
          matches.push({ logId, kind: "bill", itemId: String(bill.id), title: label, reason, applied: true });
        }
      } else if (kind === "memory") {
        const mem = memMap.get(id);
        if (!mem) continue;
        if (opts.readOnly) {
          matches.push({ kind: "memory", itemId: String(mem.id), title: mem.content.slice(0, 100), reason, applied: false });
          continue;
        }
        const updated = this.deps.memory.markDone(mem.id, reason);
        if (updated) {
          const logId = this.deps.store.logAutoComplete({
            kind: "memory",
            itemId: String(mem.id),
            title: mem.content.slice(0, 100),
            reason,
          });
          matches.push({ logId, kind: "memory", itemId: String(mem.id), title: mem.content.slice(0, 100), reason, applied: true });
        }
      }
    }

    return { matches };
  }

  /**
   * Reopens the latest (or specific id) auto-completed item in Google Tasks / Bills / Memories.
   */
  async undoAutoComplete(targetId?: number): Promise<{ ok: boolean; message: string; row?: AutoCompletedRow }> {
    const row = targetId
      ? this.deps.store.getAutoCompletedById(targetId)
      : this.deps.store.getRecentAutoCompleted(1)[0];

    if (!row || row.undone) {
      return { ok: false, message: targetId ? `No active auto-completed entry #${targetId} found.` : "Nothing recent to undo." };
    }

    if (row.kind === "gtask") {
      const out = await this.deps.gsvc.callTool("gtasks_update", {
        account: row.account || "omwaman1@gmail.com",
        tasklistId: row.list_id || "@default",
        taskId: row.item_id,
        status: "needsAction",
      });
      if (!out.ok) return { ok: false, message: `Could not reopen Google Task: ${out.error ?? "API error"}` };
    } else if (row.kind === "bill") {
      this.deps.finance.markBillOpen(Number(row.item_id));
    } else if (row.kind === "memory") {
      this.deps.memory.reopen(Number(row.item_id));
    }

    this.deps.store.markAutoCompletedUndone(row.id);
    const kindLabel = row.kind === "gtask" ? "Google Task" : row.kind === "bill" ? "Bill" : "Reminder";
    return { ok: true, message: `↩️ Reopened ${kindLabel}: "${row.title}"`, row };
  }

  /**
   * Builds ONE crisp, AI-prioritized Morning Briefing:
   * 1. Collects Google Tasks (all lists & accounts), Calendar, Bills, Trips, Reminders, Gmail, SMS, YT, Phone
   * 2. Auto-detects & marks clearly completed items done (logs for /undo)
   * 3. Generates one concise mobile-friendly Telegram message highlighting the #1 Most Important Thing
   * 4. Falls back gracefully to a deterministic summary if AI providers are temporarily unavailable
   */
  async buildSmartMorningBrief(opts: { readOnly?: boolean } = {}): Promise<{ text: string; autoCompleted: CompletionMatch[]; aiUsed: boolean }> {
    const snap = await this.collectSnapshot({ includeEvidence: true });
    const { matches } = await this.detectAndApplyCompletions({ snapshot: snap, readOnly: opts.readOnly });

    // Remove applied completions so they don't appear under Pending!
    const doneTaskKeys = new Set(matches.filter((m) => m.applied && m.kind === "gtask").map((m) => `${m.account}::${m.itemId}`));
    const doneBillIds = new Set(matches.filter((m) => m.applied && m.kind === "bill").map((m) => m.itemId));
    const doneMemIds = new Set(matches.filter((m) => m.applied && m.kind === "memory").map((m) => m.itemId));

    const pendingTasks = snap.tasks.filter((t) => !doneTaskKeys.has(`${t.account}::${t.taskId}`));
    const pendingBills = snap.bills.filter((b) => !doneBillIds.has(String(b.id)));
    const pendingMemories = snap.memories.filter((m) => !doneMemIds.has(String(m.id)));
    const recentTrips = snap.trips.filter((tr) => tr.status !== "delivered" || tr.event_date >= istDateOffset(-2)).slice(0, 6);

    const briefPayload = {
      dateIST: snap.today,
      tomorrowIST: snap.tomorrow,
      autoCompletedToday: matches.map((m) => ({
        kind: m.kind,
        title: m.title,
        reason: m.reason,
        applied: m.applied,
        undoId: m.logId,
      })),
      pendingGoogleTasks: pendingTasks.map((t) => ({
        list: t.listTitle,
        title: t.title,
        due: t.due || null,
        notes: t.notes || null,
        overdue: Boolean(t.due && t.due < snap.today),
      })),
      calendarTodayAndTomorrow: snap.events,
      openBills: pendingBills.map((b) => ({
        biller: b.biller,
        amountINR: b.amount,
        dueDate: b.due_date || null,
        overdue: Boolean(b.due_date && b.due_date < snap.today),
        dueToday: b.due_date === snap.today,
      })),
      tripsAndDeliveries: recentTrips.map((tr) => ({ kind: tr.kind, ref: tr.reference, date: tr.event_date, status: tr.status, title: tr.title.slice(0, 80) })),
      openReminders: pendingMemories.map((m) => ({ id: m.id, category: m.category, text: m.content.slice(0, 120) })),
      unreadImportantEmails: snap.inboxEmails
        .filter((e) => e.isUnread)
        .slice(0, 10)
        .map((e) => ({ from: e.from, subject: e.subject, date: e.date, snippet: e.snippet.slice(0, 120) })),
      totalUnreadInSnapshot: snap.inboxEmails.filter((e) => e.isUnread).length,
      youtube: snap.youtubeStats.map((y) => ({ title: y.title, subs: y.subscribers, views: y.views })),
      phone: snap.phone,
    };

    const systemPrompt = [
      "You are MYSOUL, writing ONE crisp morning briefing message for Telegram on mobile.",
      "Rules:",
      "- Use clean Telegram-friendly Markdown: **bold** labels and short bullet lists (- item). NO Markdown tables. NO # headings.",
      "- Keep it tight and scannable (under ~280 words unless there are truly many urgent items).",
      "- Structure:",
      `  **☀️ Good Morning — ${snap.today} (IST)**`,
      "  **🎯 #1 Most Important Today**",
      "  (Pick the SINGLE highest-priority / most urgent item across overdue/due-today bills, today's calendar, overdue tasks, or critical unread emails — 1-2 lines explaining what & why.)",
      "  (If autoCompletedToday is non-empty, include **✅ Auto-Completed** listing each with its short proof and mention `/undo` to reopen.)",
      "  **📌 Pending Works**",
      "  (Brief grouped bullets for urgent/overdue bills, Google Tasks, today's calendar, reminders, active trips/deliveries — skip empty categories!)",
      "  **📬 Important Emails**",
      "  (Only list emails that genuinely need attention/action/reply; ignore routine newsletters/promos. If none, just note the unread count in 1 line.)",
      "  End with one short footer line for Phone battery and YouTube stats (if present).",
      "- Use INR ₹ formatting cleanly. Never invent items not in the JSON. Never include OTPs, card numbers, or CVVs.",
    ].join("\n");

    const aiRes = await this.deps.ai.generateText({
      systemPrompt,
      userPrompt: JSON.stringify(briefPayload),
      temperature: 0.25,
      maxTokens: 1200,
    });

    if (aiRes.ok && aiRes.text.trim()) {
      return { text: aiRes.text.trim(), autoCompleted: matches, aiUsed: true };
    }

    // Deterministic fallback if all AI providers are temporarily down / 429
    const fallbackLines: string[] = [`**☀️ MYSOUL Morning Briefing — ${snap.today} (IST)**`];

    const topBill =
      pendingBills.find((b) => b.due_date === snap.today) ??
      pendingBills.find((b) => b.due_date && b.due_date < snap.today) ??
      pendingBills[0];
    const topTask =
      pendingTasks.find((t) => t.due === snap.today) ??
      pendingTasks.find((t) => t.due && t.due < snap.today) ??
      pendingTasks[0];

    fallbackLines.push(`\n**🎯 #1 Most Important Today**`);
    if (topBill) {
      const tag = topBill.due_date && topBill.due_date < snap.today ? "OVERDUE" : topBill.due_date === snap.today ? "DUE TODAY" : `due ${topBill.due_date || "soon"}`;
      fallbackLines.push(`- **${topBill.biller}:** ${fmtInr(topBill.amount)} (${tag})`);
    } else if (topTask) {
      fallbackLines.push(`- **${topTask.title}** (${topTask.listTitle}${topTask.due ? ` · due ${topTask.due}` : ""})`);
    } else {
      fallbackLines.push("- All clear! No urgent bills or tasks today.");
    }

    if (matches.length > 0) {
      fallbackLines.push(`\n**✅ Auto-Completed (${matches.length})**`);
      for (const m of matches.slice(0, 6)) {
        fallbackLines.push(`- ${m.title} — ${m.reason}${m.applied ? "" : " (suggested; Read-Only ON)"}`);
      }
      if (matches.some((m) => m.applied)) fallbackLines.push("- Send `/undo` to reopen the last item.");
    }

    if (pendingBills.length > 0) {
      const sumOpen = pendingBills.reduce((a, b) => a + b.amount, 0);
      fallbackLines.push(`\n**🧾 Open Bills (${pendingBills.length} · ${fmtInr(sumOpen)})**`);
      for (const b of pendingBills.slice(0, 6)) {
        const tag = b.due_date && b.due_date < snap.today ? "OVERDUE" : b.due_date === snap.today ? "TODAY" : b.due_date || "no date";
        fallbackLines.push(`- ${b.biller}: ${fmtInr(b.amount)} (${tag})`);
      }
    }

    if (pendingTasks.length > 0) {
      fallbackLines.push(`\n**📌 Google Tasks (${pendingTasks.length} open)**`);
      for (const t of pendingTasks.slice(0, 8)) {
        fallbackLines.push(`- [${t.listTitle}] ${t.title}${t.due ? ` (due ${t.due})` : ""}`);
      }
    }

    const todayEvts = snap.events.filter((e) => e.start.startsWith(snap.today));
    fallbackLines.push(`\n**📅 Today's Calendar (${todayEvts.length})**`);
    fallbackLines.push(todayEvts.length ? todayEvts.map((e) => `- ${e.summary}`).join("\n") : "- Clear schedule");

    if (pendingMemories.length > 0) {
      fallbackLines.push(`\n**🧠 Reminders (${pendingMemories.length})**`);
      for (const m of pendingMemories.slice(0, 5)) fallbackLines.push(`- ${m.content.slice(0, 100)}`);
    }

    const unreadCount = snap.inboxEmails.filter((e) => e.isUnread).length;
    fallbackLines.push(`\n**📬 Unread Emails (last 3d):** ${unreadCount}`);
    const ytLine = snap.youtubeStats.map((y) => `${y.title}: ${y.subscribers} subs`).join(" · ");
    const phoneLine = snap.phone.connected
      ? `ONLINE${snap.phone.battery != null ? ` (${snap.phone.battery}%${snap.phone.charging ? " ⚡" : ""})` : ""}`
      : "OFFLINE";
    fallbackLines.push(`\n**📱 Phone:** ${phoneLine}${ytLine ? ` · ▶️ ${ytLine}` : ""}`);

    return { text: fallbackLines.join("\n"), autoCompleted: matches, aiUsed: false };
  }
}
