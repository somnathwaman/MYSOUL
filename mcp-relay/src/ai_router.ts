import { sanitizeForAi, type MySoulDB } from "./db.js";
import type { ToolDefinition } from "./tools.js";
import type { ToolResultPayload } from "./bridge.js";
import { GeminiClient, type GeminiTurnResult, type PendingConfirmation, type PendingMediaItem } from "./gemini.js";

const CORE_TOOLS = [
  "device_info",
  "memory_search",
  "memory_save",
  "memory_complete",
  "gtasks_lists",
  "gtasks_list",
  "gtasks_update",
];

const INTENT_BUCKETS: Array<{ re: RegExp; tools: string[] }> = [
  {
    re: /\b(drive|file|files|pdf|image|photo|pic|aadhar|aadhaar|pan|doc|docs|sheet|sheets|slide|slides|folder|download|upload|backup|storage|document)\b/i,
    tools: [
      "drive_search",
      "drive_list",
      "drive_file_get",
      "drive_read_text",
      "drive_download",
      "drive_about",
      "files_list",
      "files_search",
      "files_info",
      "files_read",
      "gdocs_read",
      "gdocs_create",
      "gsheets_info",
      "gsheets_read",
      "gsheets_write",
      "db_backup_now",
    ],
  },
  {
    re: /\b(setting|settings|app|apps|screen|open|launch|install|uninstall|volume|bright|brightness|dnd|flash|flashlight|vibrate|wake|gps|locat|location|battery|wifi|bluetooth|network|sensor|panel|clipboard|alarm|timer|usage|power)\b/i,
    tools: [
      "open_settings",
      "screen_open",
      "screens_list",
      "apps_list",
      "app_launch",
      "url_open",
      "panel_open",
      "wake_screen",
      "vibrate",
      "get_location",
      "battery_detail",
      "network_info",
      "bluetooth_list",
      "set_volume",
      "set_brightness",
      "set_dnd",
      "set_flashlight",
      "alarm_set",
      "clipboard_get",
      "clipboard_set",
      "usage_stats",
    ],
  },
  {
    re: /\b(tap|click|swipe|scroll|type|back|home|recent|recents|screenshot|capture|camera|selfie|gallery|music|media|pause|play|next|speak|tts|ui)\b/i,
    tools: [
      "screen_screenshot",
      "ui_tree",
      "ui_tap",
      "ui_swipe",
      "ui_type",
      "ui_global_action",
      "ui_scroll_select",
      "camera_capture",
      "gallery_list",
      "gallery_read",
      "media_control",
      "tts_speak",
    ],
  },
  {
    re: /\b(shizuku|adb|shell|apk|force.?stop|install|uninstall|sideload)\b/i,
    tools: ["shizuku_install_apk", "shizuku_force_stop", "shizuku_put_setting", "shizuku_shell", "apps_list", "open_settings"],
  },
  {
    re: /\b(sms|text|message|messages|inbox|unread|otp|call|calls|dial|notif|notification|notifications|whatsapp|reply)\b/i,
    tools: [
      "sms_status",
      "sms_stats",
      "sms_list",
      "sms_mark_read",
      "sms_send",
      "sms_delete",
      "notifications_list",
      "notifications_reply",
      "notifications_dismiss",
      "call_log_list",
      "call_make",
      "contacts_search",
    ],
  },
  {
    re: /\b(mail|email|emails|gmail|draft|drafts|reply|thread|send)\b/i,
    tools: [
      "gmail_accounts",
      "gmail_search",
      "gmail_read",
      "gmail_thread_get",
      "gmail_send",
      "gmail_reply",
      "gmail_drafts_list",
      "gmail_draft_create",
      "gmail_labels_list",
    ],
  },
  {
    re: /\b(bill|bills|pay|paid|payment|card|cards|hdfc|icici|sbi|axis|indusind|slice|yes|spend|spent|money|tx|transaction|transactions|balance|outstanding|due|upi|bank|pnr|train|flight|hotel|delivery|sub|subscription|subscriptions|finance|scan|inr|rs|₹|bhar|भर)\b/i,
    tools: [
      "finance_summary",
      "finance_bills",
      "finance_card_balances",
      "finance_transactions",
      "finance_trips_orders",
      "finance_subscriptions",
      "finance_scan",
      "finance_sync_sheet",
      "sms_list",
      "gmail_search",
    ],
  },
  {
    re: /\b(task|tasks|todo|remind|reminder|reminders|done|finish|finished|complete|completed|calendar|event|events|meeting|schedule|agenda|today|tomorrow|memory|memories|remember|note|notes|contact|contacts|number|brief|briefing|morning|झालं|झाले|केलं|केले|पूर्ण)\b/i,
    tools: [
      "gtasks_lists",
      "gtasks_list",
      "gtasks_create",
      "gtasks_update",
      "gcal_calendars_list",
      "gcal_events_list",
      "gcal_event_create",
      "gcontacts_search",
      "gcontacts_list",
      "memory_list",
      "memory_search",
      "memory_save",
      "memory_complete",
      "telegram_send_briefing",
    ],
  },
  {
    re: /\b(youtube|yt|video|videos|channel|subs|subscribers|view|views|comment|comments|analytics|playlist|upload|techforlrn)\b/i,
    tools: [
      "youtube_channel",
      "youtube_videos_list",
      "youtube_video_get",
      "youtube_playlists",
      "youtube_comments_list",
      "youtube_analytics_report",
      "youtube_top_videos",
      "youtube_traffic_sources",
      "youtube_search",
    ],
  },
];

const DEFAULT_FALLBACK_TOOLS = [
  "open_settings",
  "apps_list",
  "drive_search",
  "gmail_search",
  "finance_summary",
  "finance_bills",
  "sms_list",
  "gcal_events_list",
];

function selectToolsForMessage(allTools: ToolDefinition[], userText: string, recentText: string, maxTools = 22): ToolDefinition[] {
  const byName = new Map(allTools.map((t) => [t.name, t]));
  const picked = new Set<string>();
  const add = (name: string) => {
    if (byName.has(name) && picked.size < maxTools) picked.add(name);
  };

  for (const n of CORE_TOOLS) add(n);

  // Match current message FIRST (highest priority), then short recent context for follow-ups like "you search"
  let matched = false;
  for (const b of INTENT_BUCKETS) {
    if (b.re.test(userText)) {
      matched = true;
      for (const n of b.tools) add(n);
    }
  }
  if (recentText) {
    for (const b of INTENT_BUCKETS) {
      if (b.re.test(recentText)) {
        matched = true;
        for (const n of b.tools) add(n);
      }
    }
  }
  if (!matched) {
    for (const n of DEFAULT_FALLBACK_TOOLS) add(n);
  }
  return [...picked].map((n) => byName.get(n)!);
}

interface ProviderSlot {
  id: string;
  provider: "nvidia" | "openrouter" | "groq" | "custom" | "gemini";
  label: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  cooldownUntil: number;
  lastError: string;
  lastUsedAt: number;
  successCount: number;
  errorCount: number;
}

interface OpenAiToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface OpenAiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

function buildSystemPrompt(): string {
  const ist = new Date(Date.now() + 5.5 * 3_600_000).toISOString().replace("T", " ").slice(0, 16);
  return [
    "You are MYSOUL, the user's personal AI companion running on their private Oracle VPS.",
    `Current local time (IST): ${ist}.`,
    "You have real tools for Google Workspace (Gmail, Drive, Docs, Sheets, Calendar, Tasks, Contacts), YouTube, Finance, Memory, and the user's spare Android phone.",
    "Rules:",
    "- Keep replies concise, practical, and friendly (India, INR ₹, IST). Match English or Marathi.",
    "- Telegram format: **bold** labels, short bullets (- item). NO Markdown tables, NO # headings.",
    "- NEVER invent fake Play Store links or say you lack a tool if one is provided. For Drive images/files (like Aadhaar/PAN), call drive_search first (try keywords automatically), then drive_download — the server automatically forwards downloaded images/PDFs to Telegram!",
    "- For screenshots/camera/gallery, call screen_screenshot / camera_capture / gallery_read — the server forwards images directly to Telegram.",
    "- When the user reports finishing/paying/sending something (English, Marathi, Hinglish), check gtasks_lists + gtasks_list, finance_bills, memory_list and mark clear matches done (gtasks_update status='completed', finance_bills markPaidId, memory_complete), mentioning /undo.",
    "- For SMS searches (payments, banks, orders), use sms_list with `query` or `sender` filters instead of blind pagination.",
    "- Never ask for or repeat full card numbers, CVVs, or OTPs. Local /vault stores secrets.",
    "- If a tool requires confirmation, summarize what waits for Confirm tap.",
  ].join("\n");
}

function parseKeyList(single?: string, multi?: string): string[] {
  const combined = [single ?? "", multi ?? ""].join(",");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of combined.split(/[\s,;]+/)) {
    const k = part.trim();
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

function sanitizeSchemaForOpenAi(schema: Record<string, unknown>): Record<string, unknown> {
  const rawProps = schema.properties && typeof schema.properties === "object" ? (schema.properties as Record<string, unknown>) : {};
  const compactProps: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawProps)) {
    if (!v || typeof v !== "object") continue;
    const p = v as Record<string, unknown>;
    const cp: Record<string, unknown> = { type: p.type ?? "string" };
    if (Array.isArray(p.enum)) cp.enum = p.enum;
    if (p.items && typeof p.items === "object") cp.items = p.items;
    if (typeof p.description === "string" && p.description.length > 0) cp.description = p.description.slice(0, 60);
    compactProps[k] = cp;
  }
  const out: Record<string, unknown> = {
    type: schema.type ?? "object",
    properties: compactProps,
  };
  if (Array.isArray(schema.required) && schema.required.length > 0) out.required = schema.required;
  return out;
}

/**
 * Multi-provider AI Router with automatic key rotation & failover.
 * Supports:
 *   - OpenRouter (OPENROUTER_API_KEY / OPENROUTER_API_KEYS, default model: openrouter/free)
 *   - Groq (GROQ_API_KEY / GROQ_API_KEYS, default model: llama-3.3-70b-versatile)
 *   - Any OpenAI-compatible endpoint (CUSTOM_AI_BASE_URL, CUSTOM_AI_API_KEY, CUSTOM_AI_MODEL)
 *   - Google Gemini (GEMINI_API_KEY, handles voice notes natively!)
 */
export class AiRouter {
  private readonly slots: ProviderSlot[] = [];
  private readonly geminiFallback: GeminiClient;
  private lastProviderUsed = "";
  private lastModelUsed = "";

  constructor(private readonly store: MySoulDB) {
    this.geminiFallback = new GeminiClient(store);

    const siteUrl = `https://${(process.env.VPS_DOMAIN ?? "137.23.45.234.sslip.io").trim()}`;
    void siteUrl;

    // 0. NVIDIA NIM (Primary when configured — supports multiple keys & models)
    const nvKeys = parseKeyList(process.env.NVIDIA_API_KEY, process.env.NVIDIA_API_KEYS);
    const nvModels = parseKeyList(process.env.NVIDIA_MODEL || "nvidia/nemotron-3-ultra-550b-a55b", process.env.NVIDIA_MODELS);
    let nvIdx = 0;
    for (const model of nvModels) {
      for (const key of nvKeys) {
        if (nvIdx >= 8) break;
        nvIdx++;
        this.slots.push({
          id: `nvidia-${nvIdx}`,
          provider: "nvidia",
          label: `NVIDIA #${nvIdx}`,
          baseUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
          apiKey: key,
          model,
          cooldownUntil: 0,
          lastError: "",
          lastUsedAt: 0,
          successCount: 0,
          errorCount: 0,
        });
      }
    }

    // 1. OpenRouter (supports multiple keys & multiple fallback models)
    const orKeys = parseKeyList(process.env.OPENROUTER_API_KEY, process.env.OPENROUTER_API_KEYS);
    const orModels = parseKeyList(process.env.OPENROUTER_MODEL || "openrouter/free", process.env.OPENROUTER_MODELS);
    let orIdx = 0;
    for (const model of orModels) {
      for (const key of orKeys) {
        if (orIdx >= 8) break;
        orIdx++;
        this.slots.push({
          id: `openrouter-${orIdx}`,
          provider: "openrouter",
          label: `OpenRouter #${orIdx}`,
          baseUrl: "https://openrouter.ai/api/v1/chat/completions",
          apiKey: key,
          model,
          cooldownUntil: 0,
          lastError: "",
          lastUsedAt: 0,
          successCount: 0,
          errorCount: 0,
        });
      }
    }

    // 2. Groq (ultra-fast free open-source models; supports multiple keys & fallback models)
    const groqKeys = parseKeyList(process.env.GROQ_API_KEY, process.env.GROQ_API_KEYS);
    const groqModels = parseKeyList(process.env.GROQ_MODEL || "openai/gpt-oss-120b", process.env.GROQ_MODELS);
    let groqIdx = 0;
    for (const model of groqModels) {
      for (const key of groqKeys) {
        if (groqIdx >= 8) break;
        groqIdx++;
        this.slots.push({
          id: `groq-${groqIdx}`,
          provider: "groq",
          label: `Groq #${groqIdx}`,
          baseUrl: "https://api.groq.com/openai/v1/chat/completions",
          apiKey: key,
          model,
          cooldownUntil: 0,
          lastError: "",
          lastUsedAt: 0,
          successCount: 0,
          errorCount: 0,
        });
      }
    }

    // 3. Optional custom OpenAI-compatible endpoint (e.g., Cerebras, Together, DeepSeek, Ollama)
    const customUrl = (process.env.CUSTOM_AI_BASE_URL ?? "").trim().replace(/\/+$/, "");
    const customKeys = parseKeyList(process.env.CUSTOM_AI_API_KEY, process.env.CUSTOM_AI_API_KEYS);
    const customModel = (process.env.CUSTOM_AI_MODEL ?? "llama3.2").trim();
    if (customUrl && (customKeys.length > 0 || customUrl.includes("localhost") || customUrl.includes("127.0.0.1") || customUrl.includes("ollama"))) {
      const keys = customKeys.length > 0 ? customKeys : ["local"];
      keys.forEach((key, idx) => {
        this.slots.push({
          id: `custom-${idx + 1}`,
          provider: "custom",
          label: `Custom #${idx + 1}`,
          baseUrl: customUrl.endsWith("/chat/completions") ? customUrl : `${customUrl}/chat/completions`,
          apiKey: key,
          model: customModel,
          cooldownUntil: 0,
          lastError: "",
          lastUsedAt: 0,
          successCount: 0,
          errorCount: 0,
        });
      });
    }

    // 4. Gemini (native voice/audio support + text/tools fallback)
    if (this.geminiFallback.isConfigured()) {
      this.slots.push({
        id: "gemini-1",
        provider: "gemini",
        label: "Gemini #1",
        baseUrl: "https://generativelanguage.googleapis.com",
        apiKey: "configured",
        model: this.geminiFallback.getStatus().model,
        cooldownUntil: 0,
        lastError: "",
        lastUsedAt: 0,
        successCount: 0,
        errorCount: 0,
      });
    }
  }

  isConfigured(): boolean {
    return this.slots.length > 0;
  }

  getPreferredMode(): string {
    return this.store.getSetting("ai_provider_pref", "auto");
  }

  setPreferredMode(mode: string): string {
    const allowed = new Set(["auto", "nvidia", "openrouter", "groq", "custom", "gemini"]);
    const clean = mode.trim().toLowerCase();
    const final = allowed.has(clean) ? clean : "auto";
    this.store.setSetting("ai_provider_pref", final);
    return final;
  }

  getStatus() {
    const now = Date.now();
    const active = this.slots.find((s) => s.cooldownUntil <= now);
    const gm = this.geminiFallback.getStatus();
    return {
      configured: this.isConfigured(),
      preferred: this.getPreferredMode(),
      model: this.lastModelUsed || active?.model || (gm.configured ? gm.model : "not configured"),
      lastProvider: this.lastProviderUsed || active?.label || null,
      totalSlots: this.slots.length,
      rateLimited: this.slots.length > 0 && this.slots.every((s) => s.cooldownUntil > now),
      retryInSec: this.slots.length > 0 && this.slots.every((s) => s.cooldownUntil > now)
        ? Math.max(1, Math.ceil((Math.min(...this.slots.map((s) => s.cooldownUntil)) - now) / 1000))
        : 0,
      lastError: this.slots.find((s) => s.lastError)?.lastError || gm.lastError || null,
      providers: this.slots.map((s) => ({
        id: s.id,
        provider: s.provider,
        label: s.label,
        model: s.model,
        coolingDown: s.cooldownUntil > now,
        retryInSec: s.cooldownUntil > now ? Math.ceil((s.cooldownUntil - now) / 1000) : 0,
        successCount: s.successCount,
        errorCount: s.errorCount,
        lastError: s.lastError || null,
      })),
    };
  }

  private orderedSlots(): ProviderSlot[] {
    const pref = this.getPreferredMode();
    const now = Date.now();
    const ready = this.slots.filter((s) => s.cooldownUntil <= now);
    const pool = ready.length > 0 ? ready : [];
    if (pref === "auto") return pool;
    return [
      ...pool.filter((s) => s.provider === pref),
      ...pool.filter((s) => s.provider !== pref),
    ];
  }

  async chat(opts: {
    chatId: string;
    userText?: string;
    audio?: { base64: string; mimeType: string };
    tools: ToolDefinition[];
    executeTool: (name: string, args: Record<string, unknown>) => Promise<ToolResultPayload>;
    isReadOnly: () => boolean;
    needsConfirmation: (tool: ToolDefinition | undefined, name: string) => boolean;
  }): Promise<GeminiTurnResult & { provider?: string; model?: string }> {
    if (!this.isConfigured()) {
      return {
        reply: "No AI API keys configured yet (set OPENROUTER_API_KEY, GROQ_API_KEY, or GEMINI_API_KEY in VPS .env). Direct commands (/spend, /bills, /scan, /remember, /search, /vault, /brief) still work!",
        fallback: true,
        pendingConfirmations: [],
        toolsExecuted: [],
      };
    }

    // Voice notes require Gemini multimodal audio support
    if (opts.audio) {
      if (this.geminiFallback.isConfigured()) {
        const res = await this.geminiFallback.chat(opts);
        if (!res.fallback) {
          this.lastProviderUsed = "Gemini #1";
          this.lastModelUsed = this.geminiFallback.getStatus().model;
        }
        return { ...res, provider: "Gemini #1", model: this.geminiFallback.getStatus().model };
      }
      return {
        reply: "Voice notes need GEMINI_API_KEY configured (OpenRouter/Groq text models don't transcribe audio here). Please send a text message or add GEMINI_API_KEY in VPS .env!",
        fallback: true,
        pendingConfirmations: [],
        toolsExecuted: [],
      };
    }

    const slots = this.orderedSlots();
    if (slots.length === 0) {
      const waitSec = Math.max(1, Math.ceil((Math.min(...this.slots.map((s) => s.cooldownUntil)) - Date.now()) / 1000));
      return {
        reply: `All ${this.slots.length} AI provider key(s) are temporarily cooling down (~${waitSec}s). Direct commands (/spend, /bills, /scan, /remember, /search, /vault, /brief) work anytime!`,
        fallback: true,
        rateLimited: true,
        pendingConfirmations: [],
        toolsExecuted: [],
      };
    }

    const errors: string[] = [];
    for (const slot of slots) {
      if (slot.provider === "gemini") {
        const res = await this.geminiFallback.chat(opts);
        if (!res.fallback) {
          slot.successCount++;
          slot.lastError = "";
          slot.lastUsedAt = Date.now();
          this.lastProviderUsed = slot.label;
          this.lastModelUsed = slot.model;
          return { ...res, provider: slot.label, model: slot.model };
        }
        slot.errorCount++;
        slot.cooldownUntil = Date.now() + (res.rateLimited ? 60_000 : 120_000);
        slot.lastError = res.rateLimited ? "HTTP 429" : "Gemini error";
        errors.push(`${slot.label}: ${slot.lastError}`);
        continue;
      }

      try {
        const res = await this.runOpenAiCompatible(slot, opts);
        slot.successCount++;
        slot.lastError = "";
        slot.lastUsedAt = Date.now();
        this.lastProviderUsed = slot.label;
        this.lastModelUsed = res.model || slot.model;
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        slot.errorCount++;
        slot.lastError = msg.slice(0, 180);
        const isDaily429 = /per-day|daily.*limit|free_tier_daily/i.test(msg);
        const is413 = /\b413\b|too large/i.test(msg);
        const is429 = /\b429\b|rate limit|quota/i.test(msg);
        const isAuth = /\b(401|402|403)\b|invalid.*key|credits/i.test(msg);
        const retryMatch = msg.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
        const shortRetryMs = retryMatch ? Math.min(20_000, Math.ceil(Number(retryMatch[1]) * 1000) + 1000) : null;
        slot.cooldownUntil =
          Date.now() +
          (isDaily429 ? 900_000 : isAuth ? 300_000 : is413 ? 30_000 : shortRetryMs ?? (is429 ? 30_000 : 20_000));
        errors.push(`${slot.label}: ${msg.slice(0, 80)}`);
      }
    }

    return {
      reply: `All AI providers failed temporarily (${errors.join(" | ")}). Direct commands (/spend, /bills, /scan, /remember, /search, /vault, /brief) still work!`,
      fallback: true,
      pendingConfirmations: [],
      toolsExecuted: [],
    };
  }

  private async runOpenAiCompatible(
    slot: ProviderSlot,
    opts: {
      chatId: string;
      userText?: string;
      tools: ToolDefinition[];
      executeTool: (name: string, args: Record<string, unknown>) => Promise<ToolResultPayload>;
      isReadOnly: () => boolean;
      needsConfirmation: (tool: ToolDefinition | undefined, name: string) => boolean;
    },
  ): Promise<GeminiTurnResult & { provider: string; model: string }> {
    const san = sanitizeForAi(opts.userText?.trim() ?? "");
    const redactedWarning = san.redacted;
    const history = this.store.getRecentChat(opts.chatId, 8);
    const messages: OpenAiMessage[] = [
      { role: "system", content: buildSystemPrompt() },
      ...history.map((h) => ({
        role: (h.role === "model" ? "assistant" : "user") as "user" | "assistant",
        content: h.text,
      })),
      { role: "user", content: san.text },
    ];

    const recentContext = history
      .slice(-4)
      .filter((h) => h.role === "user")
      .map((h) => h.text)
      .join(" ");
    const exposed = selectToolsForMessage(opts.tools, san.text, recentContext, 22);
    const toolMap = new Map(exposed.map((t) => [t.name, t]));
    let toolsPayload = exposed.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description.slice(0, 90),
        parameters: sanitizeSchemaForOpenAi(t.inputSchema),
      },
    }));

    const pendingConfirmations: PendingConfirmation[] = [];
    const pendingMedia: PendingMediaItem[] = [];
    const toolsExecuted: string[] = [];
    const seenCalls = new Set<string>();
    let actualModel = slot.model;
    let toolsEnabled = toolsPayload.length > 0;

    const maxRounds = 8;
    for (let round = 0; round < maxRounds; round++) {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${slot.apiKey}`,
      };
      if (slot.provider === "openrouter") {
        headers["HTTP-Referer"] = `https://${(process.env.VPS_DOMAIN ?? "137.23.45.234.sslip.io").trim()}`;
        headers["X-Title"] = "MYSOUL Personal Companion";
      }

      const body: Record<string, unknown> = {
        model: slot.model,
        messages,
        temperature: 0.4,
        max_tokens: 4096,
        ...(toolsEnabled ? { tools: toolsPayload, tool_choice: "auto" } : {}),
      };

      let res = await fetch(slot.baseUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });

      // Short per-minute TPM retry (e.g. Groq "Please try again in 3.2s") — wait once cleanly
      if (res.status === 429) {
        const errBody = await res.text();
        const m = errBody.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
        const waitSec = m ? Number(m[1]) : 999;
        if (!/per-day|daily.*limit/i.test(errBody) && waitSec > 0 && waitSec <= 6) {
          await new Promise((r) => setTimeout(r, Math.ceil(waitSec * 1000) + 400));
          res = await fetch(slot.baseUrl, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
          });
        } else {
          throw new Error(`HTTP 429: ${errBody.slice(0, 220)}`);
        }
      }

      // Some free OpenRouter models don't support tool calling -> gracefully retry without tools!
      if (!res.ok && toolsEnabled && (res.status === 400 || res.status === 404)) {
        const errBody = await res.text();
        if (/tool|function|support/i.test(errBody)) {
          toolsEnabled = false;
          delete body.tools;
          delete body.tool_choice;
          res = await fetch(slot.baseUrl, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
          });
        } else {
          throw new Error(`HTTP ${res.status}: ${errBody.slice(0, 200)}`);
        }
      }

      if (!res.ok) {
        const errText = (await res.text()).slice(0, 220);
        throw new Error(`HTTP ${res.status}: ${errText}`);
      }

      const json = (await res.json()) as {
        model?: string;
        choices?: Array<{
          message?: {
            role?: string;
            content?: string | null;
            tool_calls?: OpenAiToolCall[];
          };
        }>;
      };
      if (json.model) actualModel = json.model;

      const msg = json.choices?.[0]?.message;
      const calls = msg?.tool_calls ?? [];

      if (calls.length === 0) {
        const reply = (msg?.content ?? "").trim() || "Done.";
        this.store.appendChat(opts.chatId, "user", san.text);
        this.store.appendChat(opts.chatId, "model", reply);
        return {
          reply: redactedWarning ? `⚠️ Sensitive card/CVV/PIN digits were redacted before sending to AI.\n\n${reply}` : reply,
          redactedWarning,
          pendingConfirmations,
          pendingMedia,
          toolsExecuted,
          provider: slot.label,
          model: actualModel,
        };
      }

      messages.push({
        role: "assistant",
        content: msg?.content ?? null,
        tool_calls: calls,
      });

      for (const call of calls) {
        const name = call.function?.name ?? "";
        let args: Record<string, unknown> = {};
        try {
          args = call.function?.arguments ? (JSON.parse(call.function.arguments) as Record<string, unknown>) : {};
        } catch {
          args = {};
        }
        const def = toolMap.get(name);

        // Stop identical duplicate loops (e.g. finance_bills x8)
        const callSig = `${name}:${JSON.stringify(args)}`;
        if (seenCalls.has(callSig)) {
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify({
              alreadyCalled: true,
              note: "You already received the exact result for this call above. Stop repeating it and answer the user now.",
            }),
          });
          continue;
        }
        seenCalls.add(callSig);

        if (opts.isReadOnly() && (def?.risky || name.startsWith("gmail_send") || name.includes("delete") || name.includes("create"))) {
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify({ blocked: true, reason: "Telegram Read-Only Mode is ON (/readonly off to enable actions)." }),
          });
          continue;
        }

        if (opts.needsConfirmation(def, name)) {
          pendingConfirmations.push({
            toolName: name,
            args,
            reason: `Requires confirmation before running ${name}`,
          });
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify({ pendingConfirmation: true, message: "Waiting for user to tap Confirm button in Telegram." }),
          });
          continue;
        }

        const out = await opts.executeTool(name, args);
        toolsExecuted.push(name);

        // Intercept image content blocks (screen_screenshot, camera_capture, gallery_read) -> send straight to Telegram!
        if (out.ok && Array.isArray(out.content)) {
          const imgBlock = out.content.find((b) => b.type === "image" && (b as { data?: string }).data) as
            | { type: "image"; data: string; mimeType?: string }
            | undefined;
          if (imgBlock) {
            const mimeType = imgBlock.mimeType || "image/jpeg";
            const ext = mimeType.includes("png") ? "png" : "jpg";
            pendingMedia.push({
              kind: "photo",
              base64: imgBlock.data,
              mimeType,
              filename: `${name}.${ext}`,
              caption: name === "screen_screenshot" ? "Phone screenshot" : name,
            });
            messages.push({
              role: "tool",
              tool_call_id: call.id,
              content: JSON.stringify({ ok: true, sentToTelegram: true, kind: "photo", tool: name }),
            });
            continue;
          }
        }

        let text = out.ok
          ? (out.content?.find((b) => b.type === "text")?.text ?? "ok")
          : `Error: ${out.error ?? "failed"}`;

        // Intercept drive_download base64 payload -> send photo/document directly to Telegram instead of blowing up LLM context!
        if (out.ok && name === "drive_download") {
          try {
            const parsed = JSON.parse(text) as { name?: string; mimeType?: string; bytes?: number; base64?: string };
            if (parsed.base64) {
              const mimeType = parsed.mimeType || "application/octet-stream";
              const isImage = mimeType.startsWith("image/");
              pendingMedia.push({
                kind: isImage ? "photo" : "document",
                base64: parsed.base64,
                mimeType,
                filename: parsed.name || (isImage ? "drive-image.jpg" : "drive-file"),
                caption: parsed.name,
              });
              messages.push({
                role: "tool",
                tool_call_id: call.id,
                content: JSON.stringify({
                  ok: true,
                  sentToTelegram: true,
                  kind: isImage ? "photo" : "document",
                  name: parsed.name,
                  mimeType,
                  bytes: parsed.bytes,
                }),
              });
              continue;
            }
          } catch {
            // fall through
          }
        }
        if (out.ok && name === "sms_list") {
          try {
            const parsed = JSON.parse(text) as unknown;
            if (Array.isArray(parsed)) {
              const items = parsed.map((raw) => {
                const m = raw as { id?: number; address?: string; body?: string; timestamp?: number; type?: string };
                const d = typeof m.timestamp === "number" ? new Date(m.timestamp + 5.5 * 3_600_000).toISOString().slice(0, 10) : "";
                const body = String(m.body ?? "")
                  .replace(/\s+/g, " ")
                  .replace(/\b(otp|one[\s-]?time[\s-]?password|verification\s*code|authentication\s*code|passcode)(\s*(?:is|:|=|-)?\s*)\d{4,8}\b/gi, "$1$2[OTP]")
                  .replace(/\b\d{4,8}(\s+is\s+(?:your|the)\s+(?:otp|verification|authentication|code))/gi, "[OTP]$1")
                  .slice(0, 170);
                return { id: m.id, d, from: m.address ?? "", type: m.type ?? "inbox", body };
              });
              // Pack as many compact SMS as fit inside 12,000 chars
              const packed: typeof items = [];
              let chars = 120;
              for (const it of items) {
                const lineLen = JSON.stringify(it).length + 1;
                if (chars + lineLen > 12_000 && packed.length > 0) break;
                packed.push(it);
                chars += lineLen;
              }
              const offset = Number(args.offset ?? 0) || 0;
              text = JSON.stringify({
                returnedInPage: items.length,
                shown: packed.length,
                offset,
                truncated: packed.length < items.length,
                ...(packed.length < items.length ? { nextOffset: offset + packed.length } : {}),
                messages: packed,
              });
            }
          } catch {
            text = text.slice(0, 8000);
          }
        } else if (out.ok && text.length > 5000) {
          try {
            const parsed = JSON.parse(text) as unknown;
            if (Array.isArray(parsed)) {
              const userApps = name === "apps_list" ? parsed.filter((x) => !(x as { system?: boolean })?.system).length : undefined;
              const systemApps = name === "apps_list" ? parsed.filter((x) => Boolean((x as { system?: boolean })?.system)).length : undefined;
              text = JSON.stringify({
                totalCount: parsed.length,
                ...(userApps !== undefined ? { userApps, systemApps } : {}),
                truncated: true,
                sample: parsed.slice(0, 35),
              });
            } else {
              text = text.slice(0, 5000);
            }
          } catch {
            text = text.slice(0, 5000);
          }
        }
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify({ ok: out.ok, result: sanitizeForAi(text).text }),
        });
      }
    }

    // If all tool rounds were used, do one final tool-less synthesis call instead of returning a dead-end limit error
    if (pendingConfirmations.length === 0) {
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${slot.apiKey}`,
        };
        if (slot.provider === "openrouter") {
          headers["HTTP-Referer"] = `https://${(process.env.VPS_DOMAIN ?? "137.23.45.234.sslip.io").trim()}`;
          headers["X-Title"] = "MYSOUL Personal Companion";
        }
        const synthRes = await fetch(slot.baseUrl, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: slot.model,
            messages: [
              ...messages,
              {
                role: "user",
                content: "Stop calling tools now and give me a clear, concise summary of everything you found so far (mention clearly if only part of a large list was read).",
              },
            ],
            temperature: 0.3,
            max_tokens: 1800,
          }),
        });
        if (synthRes.ok) {
          const synthJson = (await synthRes.json()) as {
            model?: string;
            choices?: Array<{ message?: { content?: string | null } }>;
          };
          const synthText = (synthJson.choices?.[0]?.message?.content ?? "").trim();
          if (synthText) {
            this.store.appendChat(opts.chatId, "user", san.text);
            this.store.appendChat(opts.chatId, "model", synthText);
            return {
              reply: redactedWarning ? `⚠️ Sensitive card/CVV/PIN digits were redacted before sending to AI.\n\n${synthText}` : synthText,
              redactedWarning,
              pendingConfirmations,
              pendingMedia,
              toolsExecuted,
              provider: slot.label,
              model: synthJson.model || actualModel,
            };
          }
        }
      } catch {
        // fall through to concise fallback below
      }
    }

    return {
      reply: pendingConfirmations.length > 0
        ? "Please tap Confirm or Cancel below for the requested action(s)."
        : "I hit the multi-step tool limit while scanning a large list. Try asking with a keyword/filter (e.g., \"payment\", \"HDFC\", or \"last 50 SMS\").",
      redactedWarning,
      pendingConfirmations,
      pendingMedia,
      toolsExecuted,
      provider: slot.label,
      model: actualModel,
    };
  }

  async generateText(opts: {
    systemPrompt: string;
    userPrompt: string;
    maxTokens?: number;
    temperature?: number;
  }): Promise<{ ok: boolean; text: string; provider?: string; model?: string; error?: string }> {
    if (!this.isConfigured()) {
      return { ok: false, text: "", error: "No AI providers configured" };
    }
    const slots = this.orderedSlots();
    if (slots.length === 0) {
      return { ok: false, text: "", error: "All AI slots cooling down" };
    }
    const errors: string[] = [];
    const safeUserPrompt = sanitizeForAi(opts.userPrompt).text;

    for (const slot of slots) {
      if (slot.provider === "gemini") {
        const res = await this.geminiFallback.generateText({
          systemPrompt: opts.systemPrompt,
          userPrompt: safeUserPrompt,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature,
        });
        if (res.ok) {
          slot.successCount++;
          slot.lastError = "";
          slot.lastUsedAt = Date.now();
          this.lastProviderUsed = slot.label;
          this.lastModelUsed = slot.model;
          return { ok: true, text: res.text, provider: slot.label, model: slot.model };
        }
        slot.errorCount++;
        slot.lastError = res.error ?? "Gemini error";
        slot.cooldownUntil = Date.now() + (/429/.test(slot.lastError) ? 60_000 : 120_000);
        errors.push(`${slot.label}: ${slot.lastError}`);
        continue;
      }

      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${slot.apiKey}`,
        };
        if (slot.provider === "openrouter") {
          headers["HTTP-Referer"] = `https://${(process.env.VPS_DOMAIN ?? "137.23.45.234.sslip.io").trim()}`;
          headers["X-Title"] = "MYSOUL Personal Companion";
        }
        const res = await fetch(slot.baseUrl, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: slot.model,
            messages: [
              { role: "system", content: opts.systemPrompt },
              { role: "user", content: safeUserPrompt },
            ],
            temperature: opts.temperature ?? 0.2,
            max_tokens: opts.maxTokens ?? 1800,
          }),
        });
        if (!res.ok) {
          const errText = (await res.text()).slice(0, 180);
          throw new Error(`HTTP ${res.status}: ${errText}`);
        }
        const json = (await res.json()) as {
          model?: string;
          choices?: Array<{ message?: { content?: string | null } }>;
        };
        const text = (json.choices?.[0]?.message?.content ?? "").trim();
        if (!text) throw new Error("Empty model response");
        slot.successCount++;
        slot.lastError = "";
        slot.lastUsedAt = Date.now();
        this.lastProviderUsed = slot.label;
        this.lastModelUsed = json.model || slot.model;
        return { ok: true, text, provider: slot.label, model: json.model || slot.model };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        slot.errorCount++;
        slot.lastError = msg.slice(0, 180);
        const isDaily429 = /per-day|daily.*limit|free_tier_daily/i.test(msg);
        const is429 = /\b429\b|rate limit|quota/i.test(msg);
        const isAuth = /\b(401|402|403)\b|invalid.*key|credits/i.test(msg);
        slot.cooldownUntil = Date.now() + (isDaily429 ? 900_000 : isAuth ? 300_000 : is429 ? 60_000 : 30_000);
        errors.push(`${slot.label}: ${msg.slice(0, 80)}`);
      }
    }

    return { ok: false, text: "", error: errors.join(" | ") };
  }
}
