import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PrivateVault } from "./vault.js";

export interface ParsedStatement {
  bank: string;
  last4: string;
  totalDue: number;
  minDue: number | null;
  dueDate: string;
  statementDate: string;
  creditLimit: number | null;
  availableLimit: number | null;
  pdfVerified: boolean;
}

const MONTH_MAP: Record<string, string> = {
  jan: "01", january: "01", feb: "02", february: "02", mar: "03", march: "03",
  apr: "04", april: "04", may: "05", jun: "06", june: "06", jul: "07", july: "07",
  aug: "08", august: "08", sep: "09", sept: "09", september: "09", oct: "10",
  october: "10", nov: "11", november: "11", dec: "12", december: "12",
};

const BANK_PATTERNS: Array<[string, RegExp]> = [
  ["hdfc", /hdfc/i],
  ["icici", /icici/i],
  ["sbi", /\bsbi\b|state bank/i],
  ["axis", /\baxis\b/i],
  ["kotak", /kotak/i],
  ["onecard", /onecard|one card|federal.*fpl/i],
  ["amex", /american express|\bamex\b/i],
  ["indusind", /indusind/i],
  ["idfc", /idfc/i],
  ["rbl", /\brbl\b/i],
  ["hsbc", /hsbc/i],
  ["sc", /standard chartered/i],
  ["yes", /yes bank/i],
  ["federal", /federal bank/i],
  ["au", /au small finance|au bank/i],
  ["citi", /citibank|\bciti\b/i],
];

export function detectBank(hint: string): string {
  for (const [slug, re] of BANK_PATTERNS) {
    if (re.test(hint)) return slug;
  }
  return "";
}

function parseMoney(raw: string): number | null {
  const cleaned = raw.replace(/[, ]/g, "").replace(/[^\d.]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 && n < 50_000_000 ? Math.round(n * 100) / 100 : null;
}

function parseDateAny(raw: string, fallbackIso: string): string {
  const s = raw.trim();
  const num = s.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
  if (num) {
    const d = num[1].padStart(2, "0");
    const m = num[2].padStart(2, "0");
    const y = num[3].length === 2 ? `20${num[3]}` : num[3];
    if (Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      return `${y}-${m}-${d}`;
    }
  }
  const alpha = s.match(/\b(\d{1,2})[\s\-,]+([A-Za-z]{3,9})[\s\-,]*(\d{2,4})?\b/);
  if (alpha && MONTH_MAP[alpha[2].toLowerCase()]) {
    const d = alpha[1].padStart(2, "0");
    const m = MONTH_MAP[alpha[2].toLowerCase()];
    const y = alpha[3] ? (alpha[3].length === 2 ? `20${alpha[3]}` : alpha[3]) : fallbackIso.slice(0, 4);
    return `${y}-${m}-${d}`;
  }
  const mdy = s.match(/\b([A-Za-z]{3,9})[\s\-]+(\d{1,2})[\s\-,]+(\d{4})\b/);
  if (mdy && MONTH_MAP[mdy[1].toLowerCase()]) {
    return `${mdy[3]}-${MONTH_MAP[mdy[1].toLowerCase()]}-${mdy[2].padStart(2, "0")}`;
  }
  return "";
}

function matchAmount(text: string, patterns: RegExp[]): number | null {
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const val = parseMoney(m[1]);
      if (val !== null) return val;
    }
  }
  return null;
}

function matchDate(text: string, patterns: RegExp[], fallbackIso: string): string {
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const iso = parseDateAny(m[1], fallbackIso);
      if (iso) return iso;
    }
  }
  return "";
}

/**
 * Extracts exact Indian credit card statement summary fields from decrypted PDF text.
 */
export function parseStatementText(text: string, fallbackIso: string, senderHint = ""): ParsedStatement | null {
  const flat = text.replace(/\r/g, "\n").replace(/[ \t]+/g, " ");
  const totalDue = matchAmount(flat, [
    /total\s+(?:amount\s+)?due[^\d\n]{0,40}(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
    /total\s+dues?[^\d\n]{0,30}(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
    /amount\s+payable[^\d\n]{0,30}(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
    /new\s+balance[^\d\n]{0,30}(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  ]);
  if (totalDue === null) return null;

  const minDue = matchAmount(flat, [
    /min(?:imum)?\s+(?:amount\s+)?due[^\d\n]{0,40}(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
    /mad\b[^\d\n]{0,20}(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  ]);

  const datePat = "([0-9]{1,2}[\\/\\-][0-9]{1,2}[\\/\\-][0-9]{2,4}|[0-9]{1,2}[\\s\\-,]+[A-Za-z]{3,9}[\\s\\-,]*[0-9]{2,4}|[A-Za-z]{3,9}[\\s\\-]+[0-9]{1,2}[\\s\\-,]+[0-9]{4})";
  const dueDate = matchDate(
    flat,
    [
      new RegExp(`payment\\s+due\\s+date[^0-9A-Za-z\\n]{0,30}${datePat}`, "i"),
      new RegExp(`due\\s+date[^0-9A-Za-z\\n]{0,30}${datePat}`, "i"),
      new RegExp(`pay\\s+by[^0-9A-Za-z\\n]{0,25}${datePat}`, "i"),
    ],
    fallbackIso,
  );
  const statementDate = matchDate(
    flat,
    [
      new RegExp(`statement\\s+(?:generation\\s+)?date[^0-9A-Za-z\\n]{0,30}${datePat}`, "i"),
      new RegExp(`billing\\s+date[^0-9A-Za-z\\n]{0,30}${datePat}`, "i"),
    ],
    fallbackIso,
  );

  const creditLimit = matchAmount(flat, [
    /(?<!available\s)credit\s+limit[^\d\n]{0,40}(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
    /total\s+credit\s+limit[^\d\n]{0,40}(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  ]);
  const availableLimit = matchAmount(flat, [
    /available\s+(?:credit\s+)?limit[^\d\n]{0,40}(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
    /avail\.?\s+credit[^\d\n]{0,40}(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  ]);

  const maskMatch = flat.match(/(?:card\s*(?:no\.?|number)?|ending(?:\s+with|\s+in)?|account)[^\n]{0,25}[xX*•]{2,}[ \-]?(\d{4})\b/i)
    ?? flat.match(/\b[xX*•]{4,}[ \-]?(\d{4})\b/);
  const last4 = maskMatch ? maskMatch[1] : "";
  const bank = detectBank(`${senderHint} ${flat.slice(0, 800)}`) || "card";

  return {
    bank,
    last4,
    totalDue,
    minDue,
    dueDate,
    statementDate: statementDate || fallbackIso.slice(0, 10),
    creditLimit,
    availableLimit,
    pdfVerified: true,
  };
}

/**
 * Unlocks & converts a PDF buffer using poppler-utils `pdftotext`.
 * Passwords are fetched strictly from the local AES-256-GCM PrivateVault (never sent to any LLM).
 */
export function extractTextFromPdfBuffer(
  pdfBuffer: Buffer,
  opts: { vault?: PrivateVault; bankHint?: string; last4Hint?: string },
): { ok: true; text: string } | { ok: false; locked: boolean; error: string } {
  const tmpPath = path.join(os.tmpdir(), `mysoul_stmt_${crypto.randomBytes(8).toString("hex")}.pdf`);
  fs.writeFileSync(tmpPath, pdfBuffer, { mode: 0o600 });

  const candidates: string[] = [""]; // Always try unencrypted first
  if (opts.vault) {
    const bank = detectBank(opts.bankHint ?? "");
    const labels = [
      opts.last4Hint ? `pdf-pw-${opts.last4Hint}` : "",
      bank ? `pdf-pw-${bank}` : "",
      "pdf-pw-default",
    ].filter(Boolean);
    for (const label of labels) {
      try {
        const item = opts.vault.get(label);
        if (item?.value) candidates.push(item.value.trim());
      } catch {
        // ignore bad vault entry
      }
    }
  }

  try {
    let lastErr = "";
    let sawPasswordErr = false;
    for (const pw of candidates) {
      try {
        const args = pw ? ["-upw", pw, "-layout", tmpPath, "-"] : ["-layout", tmpPath, "-"];
        const text = execFileSync("pdftotext", args, {
          encoding: "utf8",
          timeout: 15_000,
          maxBuffer: 4 * 1024 * 1024,
          stdio: ["ignore", "pipe", "pipe"],
        });
        if (text.trim().length > 0) {
          return { ok: true, text };
        }
      } catch (err) {
        const stderr = String((err as { stderr?: Buffer | string })?.stderr ?? "");
        const msg = stderr || (err instanceof Error ? err.message : String(err));
        if (/password/i.test(msg)) sawPasswordErr = true;
        if (/ENOENT/i.test(msg)) {
          return { ok: false, locked: false, error: "pdftotext (poppler-utils) not installed" };
        }
        lastErr = msg.slice(0, 120);
      }
    }
    return {
      ok: false,
      locked: sawPasswordErr,
      error: sawPasswordErr ? "PDF is password-protected (add password in Telegram /vault)" : (lastErr || "PDF unreadable"),
    };
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
  }
}
