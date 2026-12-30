import { sanitizeForAi, type MySoulDB } from "./db.js";
import type { ToolDefinition } from "./tools.js";
import type { ToolResultPayload } from "./bridge.js";

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

export interface PendingConfirmation {
  toolName: string;
  args: Record<string, unknown>;
  reason: string;
}

export interface PendingMediaItem {
  kind: "photo" | "document";
  base64: string;
  mimeType: string;
  filename: string;
  caption?: string;
}

export interface GeminiTurnResult {
  reply: string;
  fallback?: boolean;
  rateLimited?: boolean;
  redactedWarning?: boolean;
  pendingConfirmations: PendingConfirmation[];
  pendingMedia?: PendingMediaItem[];
  toolsExecuted: string[];
}

function toGeminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const t = String(schema.type ?? "object").toUpperCase();
  const out: Record<string, unknown> = { type: t };
  if (typeof schema.description === "string") out.description = schema.description;
  if (Array.isArray(schema.enum)) out.enum = schema.enum.map(String);
  if (t === "OBJECT" && schema.properties && typeof schema.properties === "object") {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema.properties as Record<string, unknown>)) {
      if (v && typeof v === "object") props[k] = toGeminiSchema(v as Record<string, unknown>);
    }
    out.properties = props;
    if (Array.isArray(schema.required)) {
      out.required = schema.required.filter((r) => typeof r === "string" && r in props);
    }
  } else if (t === "ARRAY" && schema.items && typeof schema.items === "object") {
    out.items = toGeminiSchema(schema.items as Record<string, unknown>);
  }
  return out;
}

function buildSystemPrompt(): string {
  const ist = new Date(Date.now() + 5.5 * 3_600_000).toISOString().replace("T", " ").slice(0, 16);
  return [
    "You are MYSOUL, the user's personal AI companion running on their private Oracle VPS.",
    `Current local time (IST): ${ist}.`,
    "You can call MYSOUL tools for Personal Memory (memory_*), Finance & Life Admin (finance_*, db_backup_now), Google Workspace (gmail_*, drive_*, gcal_*, gcontacts_*, gtasks_*, gdocs_*, gsheets_*, gslides_*), YouTube (youtube_*), and the user's spare Android phone (when online).",
    "Rules:",
    "- Keep replies concise, practical, and friendly (user is in India, INR ₹, IST timezone). Reply in English or Marathi matching the user's language.",
    "- Format replies cleanly for Telegram mobile chat: use short paragraphs, bullet points, and **bold** labels. Do NOT use Markdown tables (use clean bullet lists instead) or deeply nested # headings.",
    "- When the user shares lasting personal preferences, goals, video ideas, reminders, or facts worth remembering across sessions, call memory_save cleanly (never save OTPs, CVVs, passwords, or full card numbers).",
    "- When the user asks to recall something they told you earlier, call memory_search first.",
    "- When the user indicates they finished/paid/sent/submitted/did something (in English, Marathi, or Hinglish — e.g. 'done', 'paid', 'sent', 'झाले', 'केले', 'भरले', 'पाठवले'), proactively check open Google Tasks (gtasks_lists + gtasks_list), open bills (finance_bills), and open reminders (memory_list). Automatically mark clear matches complete (gtasks_update with status='completed', finance_bills with markPaidId, memory_complete) and tell the user exactly what you marked done (and mention /undo).",
    "- Never ask for or repeat full credit card numbers, CVVs, or OTPs. The local /vault command on Telegram handles private document lookups without sending them to Gemini.",
    "- Finance scans are strictly read-only and manual (omwaman1@gmail.com + Android SMS).",
    "- If a tool requires confirmation, clearly summarize what is waiting for the user to tap Confirm.",
  ].join("\n");
}

// Keep function declarations focused to stay well under Gemini's declaration/token sweet spot
const PRIORITY_PREFIXES = [
  "memory_",
  "finance_",
  "db_backup_now",
  "telegram_send_briefing",
  "gmail_search",
  "gmail_read",
  "gmail_send",
  "gmail_profile",
  "gcal_events_list",
  "gcal_event_create",
  "gtasks_",
  "drive_search",
  "drive_about",
  "youtube_channel",
  "youtube_videos_list",
  "youtube_comments_list",
  "youtube_analytics_report",
  "youtube_top_videos",
  "device_info",
  "sms_list",
  "sms_stats",
  "notifications_list",
  "app_launch",
  "ui_open_screen",
];

export class GeminiClient {
  private readonly apiKey: string;
  private readonly model: string;
  private quotaDegradedUntil = 0;
  private lastError = "";

  constructor(private readonly store: MySoulDB) {
    this.apiKey = (process.env.GEMINI_API_KEY ?? "").trim();
    this.model = (process.env.GEMINI_MODEL ?? "gemini-2.5-flash").trim() || "gemini-2.5-flash";
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  getStatus() {
    const degraded = Date.now() < this.quotaDegradedUntil;
    return {
      configured: this.isConfigured(),
      model: this.model,
      rateLimited: degraded,
      retryInSec: degraded ? Math.ceil((this.quotaDegradedUntil - Date.now()) / 1000) : 0,
      lastError: this.lastError || null,
    };
  }

  private selectTools(allTools: ToolDefinition[]): ToolDefinition[] {
    return allTools.filter((t) => PRIORITY_PREFIXES.some((p) => t.name === p || t.name.startsWith(p)));
  }

  async chat(opts: {
    chatId: string;
    userText?: string;
    audio?: { base64: string; mimeType: string };
    tools: ToolDefinition[];
    executeTool: (name: string, args: Record<string, unknown>) => Promise<ToolResultPayload>;
    isReadOnly: () => boolean;
    needsConfirmation: (tool: ToolDefinition | undefined, name: string) => boolean;
  }): Promise<GeminiTurnResult> {
    if (!this.isConfigured()) {
      return {
        reply: "Gemini API key is not configured yet (set GEMINI_API_KEY in VPS .env). Direct commands like /spend, /bills, /scan, /remember, /search, /vault, /brief still work right now!",
        fallback: true,
        pendingConfirmations: [],
        toolsExecuted: [],
      };
    }

    if (Date.now() < this.quotaDegradedUntil) {
      const waitSec = Math.ceil((this.quotaDegradedUntil - Date.now()) / 1000);
      return {
        reply: `Gemini Free quota temporarily hit 429 — retrying in ~${waitSec}s. Meanwhile use direct commands: /spend, /bills, /pnr, /subs, /scan, /remember, /search, /vault, /brief, /backup.`,
        fallback: true,
        rateLimited: true,
        pendingConfirmations: [],
        toolsExecuted: [],
      };
    }

    let redactedWarning = false;
    const rawUserText = opts.userText?.trim() ?? "";
    const san = sanitizeForAi(rawUserText);
    if (san.redacted) redactedWarning = true;

    const history = this.store.getRecentChat(opts.chatId, 8);
    const contents: GeminiContent[] = history.map((h) => ({
      role: h.role,
      parts: [{ text: h.text }],
    }));

    const userParts: GeminiPart[] = [];
    if (opts.audio) {
      userParts.push({ inlineData: { mimeType: opts.audio.mimeType, data: opts.audio.base64 } });
      userParts.push({ text: san.text || "Transcribe and respond to this voice note using tools if helpful." });
    } else {
      userParts.push({ text: san.text });
    }
    contents.push({ role: "user", parts: userParts });

    const exposed = this.selectTools(opts.tools);
    const toolMap = new Map(exposed.map((t) => [t.name, t]));
    const declarations = exposed.map((t) => ({
      name: t.name,
      description: t.description.slice(0, 220),
      parameters: toGeminiSchema(t.inputSchema),
    }));

    const pendingConfirmations: PendingConfirmation[] = [];
    const toolsExecuted: string[] = [];

    for (let round = 0; round < 5; round++) {
      const payload = {
        systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
        contents,
        tools: declarations.length > 0 ? [{ functionDeclarations: declarations }] : undefined,
        generationConfig: { temperature: 0.4, maxOutputTokens: 1024 },
      };

      const res = await fetch(`${GEMINI_BASE}/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.status === 429) {
        this.quotaDegradedUntil = Date.now() + 60_000;
        this.lastError = "HTTP 429 quota exceeded";
        return {
          reply: "Gemini Free Tier rate limit (429) reached — cooling down for 60s. Use direct commands anytime: /spend, /bills, /pnr, /subs, /scan, /remember, /search, /vault, /brief, /backup.",
          fallback: true,
          rateLimited: true,
          redactedWarning,
          pendingConfirmations,
          toolsExecuted,
        };
      }

      if (!res.ok) {
        const errText = (await res.text()).slice(0, 260);
        this.lastError = `HTTP ${res.status}: ${errText}`;
        return {
          reply: `Gemini returned HTTP ${res.status}. Direct commands (/spend, /bills, /scan, /remember, /search, /vault, /brief) still work.`,
          fallback: true,
          redactedWarning,
          pendingConfirmations,
          toolsExecuted,
        };
      }

      this.lastError = "";
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
      };
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const calls = parts.filter((p) => p.functionCall?.name);

      if (calls.length === 0) {
        const text = parts.map((p) => p.text ?? "").join("").trim() || "Done.";
        this.store.appendChat(opts.chatId, "user", opts.audio ? `[voice note] ${san.text}` : san.text);
        this.store.appendChat(opts.chatId, "model", text);
        return {
          reply: redactedWarning ? `⚠️ Sensitive card/CVV/PIN digits were redacted before sending to Gemini.\n\n${text}` : text,
          redactedWarning,
          pendingConfirmations,
          toolsExecuted,
        };
      }

      contents.push({ role: "model", parts });
      const responseParts: GeminiPart[] = [];

      for (const c of calls) {
        const fn = c.functionCall!;
        const name = fn.name;
        const args = (fn.args && typeof fn.args === "object") ? fn.args : {};
        const def = toolMap.get(name);

        if (opts.isReadOnly() && (def?.risky || name.startsWith("gmail_send") || name.includes("delete") || name.includes("create"))) {
          responseParts.push({
            functionResponse: {
              name,
              response: { blocked: true, reason: "Telegram Read-Only Mode is ON (/readonly off to enable actions)." },
            },
          });
          continue;
        }

        if (opts.needsConfirmation(def, name)) {
          pendingConfirmations.push({
            toolName: name,
            args,
            reason: `Requires your confirmation before executing ${name}`,
          });
          responseParts.push({
            functionResponse: {
              name,
              response: { pendingConfirmation: true, message: "Waiting for user to tap Confirm button in Telegram." },
            },
          });
          continue;
        }

        const out = await opts.executeTool(name, args);
        toolsExecuted.push(name);
        const text = out.ok
          ? (out.content?.find((b) => b.type === "text")?.text ?? "ok").slice(0, 6000)
          : `Error: ${out.error ?? "failed"}`;
        responseParts.push({
          functionResponse: {
            name,
            response: { ok: out.ok, result: sanitizeForAi(text).text },
          },
        });
      }

      contents.push({ role: "user", parts: responseParts });
    }

    return {
      reply: pendingConfirmations.length > 0
        ? "Please tap Confirm or Cancel below for the requested action(s)."
        : "Reached tool-call limit for this turn. Ask again to continue.",
      redactedWarning,
      pendingConfirmations,
      toolsExecuted,
    };
  }

  async generateText(opts: {
    systemPrompt: string;
    userPrompt: string;
    maxTokens?: number;
    temperature?: number;
  }): Promise<{ ok: boolean; text: string; error?: string }> {
    if (!this.isConfigured()) return { ok: false, text: "", error: "Gemini not configured" };
    if (Date.now() < this.quotaDegradedUntil) {
      return { ok: false, text: "", error: "Gemini cooling down (429)" };
    }
    const payload = {
      systemInstruction: { parts: [{ text: opts.systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: sanitizeForAi(opts.userPrompt).text }] }],
      generationConfig: {
        temperature: opts.temperature ?? 0.2,
        maxOutputTokens: opts.maxTokens ?? 1600,
      },
    };
    const res = await fetch(`${GEMINI_BASE}/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.status === 429) {
      this.quotaDegradedUntil = Date.now() + 60_000;
      this.lastError = "HTTP 429 quota exceeded";
      return { ok: false, text: "", error: "HTTP 429" };
    }
    if (!res.ok) {
      const errText = (await res.text()).slice(0, 200);
      this.lastError = `HTTP ${res.status}: ${errText}`;
      return { ok: false, text: "", error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
    };
    const text = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
    if (!text) return { ok: false, text: "", error: "Empty response" };
    this.lastError = "";
    return { ok: true, text };
  }
}
