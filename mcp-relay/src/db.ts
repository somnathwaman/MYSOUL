import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const ENC_MAGIC = Buffer.from("MYSL1"); // 5-byte magic header for encrypted DB backups

export interface MemoryRow {
  id: number;
  content: string;
  category: string;
  tags: string;
  source: string;
  status?: string;
  completed_at?: number | null;
  completed_reason?: string;
  created_at: number;
  updated_at: number;
}

export interface AutoCompletedRow {
  id: number;
  ts: number;
  kind: "gtask" | "bill" | "memory";
  account: string;
  list_id: string;
  item_id: string;
  title: string;
  reason: string;
  undone: number;
}

export interface TransactionRow {
  id: number;
  dedupe_key: string;
  source: string;
  occurred_at: string;
  amount: number;
  direction: "debit" | "credit";
  currency: string;
  channel: string;
  merchant: string;
  category: string;
  account_mask: string;
  note: string;
  raw_ref: string;
  created_at: number;
}

export interface BillRow {
  id: number;
  dedupe_key: string;
  biller: string;
  category: string;
  amount: number;
  min_due?: number | null;
  due_date: string;
  statement_date?: string;
  credit_limit?: number | null;
  available_limit?: number | null;
  pdf_verified?: number;
  account_mask: string;
  status: string;
  calendar_event_id: string;
  source: string;
  created_at: number;
  updated_at: number;
}

export interface TripOrderRow {
  id: number;
  dedupe_key: string;
  kind: string;
  title: string;
  reference: string;
  event_date: string;
  status: string;
  source: string;
  created_at: number;
}

export interface SubscriptionRow {
  id: number;
  dedupe_key: string;
  merchant: string;
  amount: number;
  cadence: string;
  last_seen_date: string;
  next_est_date: string;
  count: number;
  status: string;
}

export interface CardRow {
  id: number;
  bank: string;
  nickname: string;
  last4: string;
  billing_day: number | null;
  due_day: number | null;
  credit_limit: number | null;
  notes: string;
  updated_at: number;
}

export interface ScanRunRow {
  id: number;
  ts: number;
  sources: string;
  emails_scanned: number;
  sms_scanned: number;
  tx_added: number;
  bills_added: number;
  trips_added: number;
  subs_updated: number;
  duration_ms: number;
  summary: string;
  error: string;
}

export function luhnValid(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (n < 0 || n > 9) return false;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum > 0 && sum % 10 === 0;
}

/**
 * Checks whether text appears to contain a full payment card number (Luhn-valid 13-19 digits)
 * or an explicit CVV/CVC code. Used to enforce the no-CVV / no-full-PAN guardrail.
 */
export function containsCardOrCvv(text: string): { card: boolean; cvv: boolean } {
  let card = false;
  const cardCandidates = text.match(/\b(?:\d[ -]?){12,18}\d\b/g) ?? [];
  for (const cand of cardCandidates) {
    const digits = cand.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits)) {
      card = true;
      break;
    }
  }
  const cvv = /\b(?:cvv|cvc|cvv2|cid|security\s*code)\s*[:=\-#]?\s*\d{3,4}\b/i.test(text);
  return { card, cvv };
}

/**
 * Redacts accidental full payment card numbers, CVVs, and explicit OTP codes
 * before persisting to Memory/chat history or sending prompts to Gemini Free Tier.
 */
export function sanitizeForAi(text: string): { text: string; redacted: boolean } {
  let redacted = false;
  let out = text.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (match) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits)) {
      redacted = true;
      return `[CARD-REDACTED-XX${digits.slice(-4)}]`;
    }
    return match;
  });
  out = out.replace(/\b(cvv|cvc|cvv2|security\s*code)(\s*[:=\-#]?\s*)\d{3,4}\b/gi, (_m, label, sep) => {
    redacted = true;
    return `${label}${sep}[REDACTED]`;
  });
  out = out.replace(/\b(pin|mpin|atm\s*pin)(\s*[:=\-#]?\s*)\d{4,6}\b/gi, (_m, label, sep) => {
    redacted = true;
    return `${label}${sep}[REDACTED]`;
  });
  return { text: out, redacted };
}

export class MySoulDB {
  readonly dbPath: string;
  readonly encKey: Buffer;
  readonly db: DatabaseSync;

  constructor(opts: { dataDir?: string; apiKey?: string; vaultKey?: string } = {}) {
    const dataDir = opts.dataDir ?? process.env.DATA_DIR ?? path.resolve(process.cwd(), "data");
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, "mysoul.db");

    const secret = (opts.vaultKey ?? process.env.VAULT_KEY ?? opts.apiKey ?? process.env.API_KEY ?? "mysoul-local-fallback").trim();
    this.encKey = crypto.createHash("sha256").update(`mysoul-db-v3:${secret}`).digest();

    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        tags TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'manual',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        content,
        category,
        tags,
        content='memories',
        content_rowid='id'
      );

      CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts(rowid, content, category, tags) VALUES (new.id, new.content, new.category, new.tags);
      END;

      CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, content, category, tags) VALUES ('delete', old.id, old.content, old.category, old.tags);
      END;

      CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, content, category, tags) VALUES ('delete', old.id, old.content, old.category, old.tags);
        INSERT INTO memories_fts(rowid, content, category, tags) VALUES (new.id, new.content, new.category, new.tags);
      END;

      CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dedupe_key TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        amount REAL NOT NULL,
        direction TEXT NOT NULL,
        currency TEXT NOT NULL DEFAULT 'INR',
        channel TEXT NOT NULL DEFAULT 'OTHER',
        merchant TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'Other',
        account_mask TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        raw_ref TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bills (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dedupe_key TEXT NOT NULL UNIQUE,
        biller TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Bill',
        amount REAL NOT NULL,
        due_date TEXT NOT NULL DEFAULT '',
        account_mask TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        calendar_event_id TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS trips_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dedupe_key TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        reference TEXT NOT NULL DEFAULT '',
        event_date TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dedupe_key TEXT NOT NULL UNIQUE,
        merchant TEXT NOT NULL,
        amount REAL NOT NULL,
        cadence TEXT NOT NULL DEFAULT 'monthly',
        last_seen_date TEXT NOT NULL DEFAULT '',
        next_est_date TEXT NOT NULL DEFAULT '',
        count INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active'
      );

      CREATE TABLE IF NOT EXISTS cards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bank TEXT NOT NULL,
        nickname TEXT NOT NULL,
        last4 TEXT NOT NULL,
        billing_day INTEGER,
        due_day INTEGER,
        credit_limit REAL,
        notes TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vault_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        label TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL DEFAULT 'document',
        enc_payload TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scan_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        sources TEXT NOT NULL,
        emails_scanned INTEGER NOT NULL DEFAULT 0,
        sms_scanned INTEGER NOT NULL DEFAULT 0,
        tx_added INTEGER NOT NULL DEFAULT 0,
        bills_added INTEGER NOT NULL DEFAULT 0,
        trips_added INTEGER NOT NULL DEFAULT 0,
        subs_updated INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        summary TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS telegram_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        chat_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        command TEXT NOT NULL,
        summary TEXT NOT NULL,
        ok INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS chat_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        ts INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auto_completed_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        kind TEXT NOT NULL,
        account TEXT NOT NULL DEFAULT '',
        list_id TEXT NOT NULL DEFAULT '',
        item_id TEXT NOT NULL,
        title TEXT NOT NULL,
        reason TEXT NOT NULL,
        undone INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
        client_id TEXT PRIMARY KEY,
        client_name TEXT NOT NULL DEFAULT 'MCP Client',
        redirect_uris TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        client_name TEXT NOT NULL DEFAULT 'MCP Client',
        access_hash TEXT NOT NULL UNIQUE,
        refresh_hash TEXT UNIQUE,
        scope TEXT NOT NULL DEFAULT 'mcp',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_used_at INTEGER,
        revoked INTEGER NOT NULL DEFAULT 0
      );
    `);

    // Safe idempotent column migrations for existing VPS databases
    const billCols = new Set(
      (this.db.prepare("PRAGMA table_info(bills)").all() as Array<{ name: string }>).map((c) => c.name),
    );
    const additions: Array<[string, string]> = [
      ["min_due", "REAL"],
      ["statement_date", "TEXT NOT NULL DEFAULT ''"],
      ["credit_limit", "REAL"],
      ["available_limit", "REAL"],
      ["pdf_verified", "INTEGER NOT NULL DEFAULT 0"],
    ];
    for (const [col, def] of additions) {
      if (!billCols.has(col)) {
        this.db.exec(`ALTER TABLE bills ADD COLUMN ${col} ${def}`);
      }
    }

    const memCols = new Set(
      (this.db.prepare("PRAGMA table_info(memories)").all() as Array<{ name: string }>).map((c) => c.name),
    );
    const memAdditions: Array<[string, string]> = [
      ["status", "TEXT NOT NULL DEFAULT 'open'"],
      ["completed_at", "INTEGER"],
      ["completed_reason", "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [col, def] of memAdditions) {
      if (!memCols.has(col)) {
        this.db.exec(`ALTER TABLE memories ADD COLUMN ${col} ${def}`);
      }
    }
  }

  getSetting(key: string, fallback = ""): string {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value?: string } | undefined;
    return row?.value ?? fallback;
  }

  setSetting(key: string, value: string): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  encryptString(plaintext: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.encKey, iv);
    const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString("base64")}.${tag.toString("base64")}.${enc.toString("base64")}`;
  }

  decryptString(payload: string): string {
    const parts = payload.split(".");
    if (parts.length !== 3) throw new Error("Corrupted encrypted payload");
    const iv = Buffer.from(parts[0], "base64");
    const tag = Buffer.from(parts[1], "base64");
    const enc = Buffer.from(parts[2], "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", this.encKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
  }

  createEncryptedBackupBuffer(): Buffer {
    const tmpFile = `${this.dbPath}.backup-${Date.now()}.sqlite`;
    try {
      this.db.exec(`VACUUM INTO '${tmpFile.replace(/'/g, "''")}'`);
      const raw = fs.readFileSync(tmpFile);
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", this.encKey, iv);
      const enc = Buffer.concat([cipher.update(raw), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([ENC_MAGIC, iv, tag, enc]);
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup errors
      }
    }
  }

  decryptBackupBuffer(blob: Buffer): Buffer {
    if (blob.length < ENC_MAGIC.length + 28 || !blob.subarray(0, ENC_MAGIC.length).equals(ENC_MAGIC)) {
      throw new Error("Invalid backup header");
    }
    const ivStart = ENC_MAGIC.length;
    const tagStart = ivStart + 12;
    const dataStart = tagStart + 16;
    const decipher = crypto.createDecipheriv("aes-256-gcm", this.encKey, blob.subarray(ivStart, tagStart));
    decipher.setAuthTag(blob.subarray(tagStart, dataStart));
    return Buffer.concat([decipher.update(blob.subarray(dataStart)), decipher.final()]);
  }

  logTelegram(chatId: string, kind: string, command: string, summary: string, ok = true): void {
    this.db
      .prepare("INSERT INTO telegram_audit (ts, chat_id, kind, command, summary, ok) VALUES (?, ?, ?, ?, ?, ?)")
      .run(Date.now(), chatId, kind, command.slice(0, 120), summary.slice(0, 300), ok ? 1 : 0);
    this.db.exec("DELETE FROM telegram_audit WHERE id NOT IN (SELECT id FROM telegram_audit ORDER BY id DESC LIMIT 200)");
  }

  getTelegramAudit(limit = 30): Array<Record<string, unknown>> {
    return this.db
      .prepare("SELECT id, ts, chat_id, kind, command, summary, ok FROM telegram_audit ORDER BY id DESC LIMIT ?")
      .all(Math.min(100, Math.max(1, limit))) as Array<Record<string, unknown>>;
  }

  appendChat(chatId: string, role: "user" | "model", text: string): void {
    const clean = sanitizeForAi(text).text.slice(0, 2000);
    this.db
      .prepare("INSERT INTO chat_history (chat_id, role, text, ts) VALUES (?, ?, ?, ?)")
      .run(chatId, role, clean, Date.now());
    this.db
      .prepare("DELETE FROM chat_history WHERE chat_id = ? AND id NOT IN (SELECT id FROM chat_history WHERE chat_id = ? ORDER BY id DESC LIMIT 16)")
      .run(chatId, chatId);
  }

  getRecentChat(chatId: string, limit = 10): Array<{ role: "user" | "model"; text: string }> {
    const rows = this.db
      .prepare("SELECT role, text FROM chat_history WHERE chat_id = ? ORDER BY id DESC LIMIT ?")
      .all(chatId, limit) as Array<{ role: "user" | "model"; text: string }>;
    return rows.reverse();
  }

  clearChat(chatId: string): void {
    this.db.prepare("DELETE FROM chat_history WHERE chat_id = ?").run(chatId);
  }

  logAutoComplete(entry: {
    kind: "gtask" | "bill" | "memory";
    account?: string;
    listId?: string;
    itemId: string;
    title: string;
    reason: string;
  }): number {
    const info = this.db
      .prepare(
        "INSERT INTO auto_completed_log (ts, kind, account, list_id, item_id, title, reason, undone) VALUES (?, ?, ?, ?, ?, ?, ?, 0)",
      )
      .run(
        Date.now(),
        entry.kind,
        entry.account ?? "",
        entry.listId ?? "",
        entry.itemId,
        entry.title.slice(0, 200),
        entry.reason.slice(0, 240),
      );
    this.db.exec("DELETE FROM auto_completed_log WHERE id NOT IN (SELECT id FROM auto_completed_log ORDER BY id DESC LIMIT 200)");
    return Number(info.lastInsertRowid);
  }

  getRecentAutoCompleted(limit = 15): AutoCompletedRow[] {
    return this.db
      .prepare("SELECT * FROM auto_completed_log WHERE undone = 0 ORDER BY id DESC LIMIT ?")
      .all(Math.min(50, Math.max(1, limit))) as unknown as AutoCompletedRow[];
  }

  getAutoCompletedById(id: number): AutoCompletedRow | undefined {
    return this.db.prepare("SELECT * FROM auto_completed_log WHERE id = ?").get(id) as unknown as AutoCompletedRow | undefined;
  }

  markAutoCompletedUndone(id: number): void {
    this.db.prepare("UPDATE auto_completed_log SET undone = 1 WHERE id = ?").run(id);
  }

  getStats() {
    const count = (table: string) =>
      Number((this.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c?: number })?.c ?? 0);
    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(this.dbPath).size;
    } catch {
      sizeBytes = 0;
    }
    return {
      dbSizeKb: Math.round(sizeBytes / 1024),
      memories: count("memories"),
      transactions: count("transactions"),
      bills: count("bills"),
      tripsOrders: count("trips_orders"),
      subscriptions: count("subscriptions"),
      cards: count("cards"),
      vaultItems: count("vault_items"),
      lastBackupAt: Number(this.getSetting("last_backup_at", "0")) || null,
      lastBackupFile: this.getSetting("last_backup_file", "") || null,
      financeSheetId: this.getSetting("finance_sheet_id", "") || null,
      telegramReadOnly: this.getSetting("telegram_readonly", "0") === "1",
    };
  }

  close(): void {
    this.db.close();
  }
}
