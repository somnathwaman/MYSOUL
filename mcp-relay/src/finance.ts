import crypto from "node:crypto";
import type { ContentBlock, PhoneBridge, ToolResultPayload } from "./bridge.js";
import {
  containsCardOrCvv,
  sanitizeForAi,
  type BillRow,
  type CardRow,
  type MySoulDB,
  type ScanRunRow,
  type SubscriptionRow,
  type TransactionRow,
  type TripOrderRow,
} from "./db.js";
import type { GmailManager } from "./gmail.js";
import type { PrivateVault } from "./vault.js";
import { detectBank, extractTextFromPdfBuffer, parseStatementText } from "./statement_pdf.js";

const DEFAULT_FINANCE_ACCOUNT = "omwaman1@gmail.com";

const HANDLED_TOOLS = new Set([
  "finance_scan",
  "finance_summary",
  "finance_transactions",
  "finance_bills",
  "finance_trips_orders",
  "finance_subscriptions",
  "finance_cards_manage",
  "finance_card_balances",
  "finance_sync_sheet",
  "db_backup_now",
]);

interface ParsedEmail {
  id: string;
  subject: string;
  from: string;
  date: string;
  body: string;
}

interface ParsedSms {
  id: number;
  address: string;
  body: string;
  timestamp: number;
}

const MONTH_MAP: Record<string, string> = {
  jan: "01", january: "01", feb: "02", february: "02", mar: "03", march: "03",
  apr: "04", april: "04", may: "05", jun: "06", june: "06", jul: "07", july: "07",
  aug: "08", august: "08", sep: "09", sept: "09", september: "09", oct: "10",
  october: "10", nov: "11", november: "11", dec: "12", december: "12",
};

function isOtpOrVerification(text: string): boolean {
  const low = text.toLowerCase();
  if (/(debited|credited|spent|received rs|upi\/|stmt|statement|total due|bill due|pnr)/i.test(low)) {
    return false;
  }
  return /\b(otp|one[- ]time password|verification code|verify your|login code|2fa code|secret code|do not share)\b/i.test(low);
}

function parseAmount(text: string): number | null {
  const m = text.match(/(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
  if (!m) return null;
  const val = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(val) && val > 0 && val < 100_000_000 ? Math.round(val * 100) / 100 : null;
}

function parseAccountMask(text: string): string {
  const m = text.match(/(?:a\/c|acct|account|card|ending(?:\s+with|\s+in)?)\s*(?:no\.?|number)?\s*[x*•]{0,6}\s*(\d{4})\b/i);
  if (m) return `XX${m[1]}`;
  const m2 = text.match(/\b[xX*•]{2,}(\d{4})\b/);
  return m2 ? `XX${m2[1]}` : "";
}

function parseDateIso(text: string, fallbackIso: string): string {
  // dd-mm-yyyy or dd/mm/yyyy or dd-mm-yy
  const num = text.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
  if (num) {
    const d = num[1].padStart(2, "0");
    const mo = num[2].padStart(2, "0");
    const y = num[3].length === 2 ? `20${num[3]}` : num[3];
    if (Number(mo) >= 1 && Number(mo) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      return `${y}-${mo}-${d}`;
    }
  }
  // dd Mon yyyy or dd Mon
  const alpha = text.match(/\b(\d{1,2})[\s\-]([A-Za-z]{3,9})(?:[\s\-,]+(\d{2,4}))?\b/);
  if (alpha && MONTH_MAP[alpha[2].toLowerCase()]) {
    const d = alpha[1].padStart(2, "0");
    const mo = MONTH_MAP[alpha[2].toLowerCase()];
    const y = alpha[3] ? (alpha[3].length === 2 ? `20${alpha[3]}` : alpha[3]) : fallbackIso.slice(0, 4);
    return `${y}-${mo}-${d}`;
  }
  return fallbackIso.slice(0, 10);
}

function classifyCategory(text: string, merchant: string): string {
  const s = `${merchant} ${text}`.toLowerCase();
  if (/swiggy|zomato|dominos|pizza|restaurant|cafe|starbucks|mcdonald|kfc|food|dining|blinkit|zepto|instamart/.test(s)) return "Food & Dining";
  if (/bigbasket|dmart|grocery|supermarket|mart|milk|fresh/.test(s)) return "Groceries";
  if (/irctc|indigo|air india|spicejet|vistara|akasa|uber|ola|rapido|makemytrip|goibibo|yatra|redbus|flight|train|hotel|oyo|airbnb/.test(s)) return "Travel";
  if (/electricity|mseb|mahavitaran|tata power|adani|bescom|water bill|gas|indane|bharatgas|hp gas|broadband|jio|airtel|vodafone|vi |recharge|mobile bill|postpaid|dth|tataplay|fastag/.test(s)) return "Bills & Utilities";
  if (/amazon|flipkart|myntra|ajio|nykaa|meesho|croma|reliance digital|decathlon|apple/.test(s)) return "Shopping";
  if (/petrol|diesel|fuel|hpcl|bpcl|ioc|indian oil|shell/.test(s)) return "Fuel";
  if (/netflix|prime video|hotstar|spotify|youtube|apple\.com\/bill|google play|chatgpt|openai|claude|bookmyshow|pvr|inox|cinema|movie/.test(s)) return "Entertainment & Subs";
  if (/salary|payroll|interest|dividend|refund|cashback/.test(s)) return "Income & Refunds";
  if (/insurance|lic|policy|mutual fund|sip|zerodha|groww|upstox|nps|emi|loan/.test(s)) return "Finance & Investments";
  if (/hospital|clinic|pharmacy|apollo|1mg|pharmeasy|medplus|doctor|health/.test(s)) return "Health";
  return "Other";
}

function extractMerchant(text: string, fallback: string): string {
  const patterns = [
    /(?:to|at|towards|paid to|sent to|merchant|vpa)\s+([A-Za-z0-9@._&\- ]{2,36}?)(?:\s+(?:on|via|ref|upi|using|from|for|dt|avl|bal)|[.,;\n]|$)/i,
    /(?:from)\s+([A-Za-z0-9@._&\- ]{2,32}?)(?:\s+(?:on|via|ref|upi|into|to)|[.,;\n]|$)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const cleaned = m[1].replace(/\s+/g, " ").trim();
      if (cleaned.length >= 2 && !/^(rs|inr|your|a\/c|acct|account|card)$/i.test(cleaned)) {
        return cleaned.slice(0, 40);
      }
    }
  }
  return fallback.slice(0, 40);
}

function dedupeHash(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex").slice(0, 24);
}

function istNowDate(): string {
  return new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

function colLetter(n: number): string {
  let s = "";
  let x = n;
  while (x > 0) {
    const r = (x - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

export class FinanceManager {
  constructor(
    private readonly store: MySoulDB,
    private readonly gmail: GmailManager,
    private readonly bridge: PhoneBridge,
    private readonly vault?: PrivateVault,
  ) {}

  isFinanceTool(name: string): boolean {
    return HANDLED_TOOLS.has(name);
  }

  /**
   * Manual read-only scan of omwaman1@gmail.com + Android SMS.
   * Uses pure local regex parsing (zero Gemini/cloud LLM calls; skips OTPs; masks account numbers).
   */
  async scan(opts: {
    account?: string;
    includeSms?: boolean;
    includeEmail?: boolean;
    maxEmails?: number;
    maxSms?: number;
    createCalendarReminders?: boolean;
    syncSheet?: boolean;
  } = {}): Promise<Record<string, unknown>> {
    const started = Date.now();
    const accountRef = opts.account?.trim() || DEFAULT_FINANCE_ACCOUNT;
    const includeSms = opts.includeSms !== false;
    const includeEmail = opts.includeEmail !== false;
    const maxEmails = Math.min(80, Math.max(5, Number(opts.maxEmails ?? 40)));
    const maxSms = Math.min(500, Math.max(20, Number(opts.maxSms ?? 250)));

    let emailsScanned = 0;
    let smsScanned = 0;
    let txAdded = 0;
    let billsAdded = 0;
    let tripsAdded = 0;
    const errors: string[] = [];
    const sourcesUsed: string[] = [];

    let pdfParsed = 0;
    const pdfLockedBanks = new Set<string>();

    // 1. Scan omwaman1 Gmail (read-only)
    if (includeEmail) {
      try {
        const query =
          '(debited OR credited OR UPI OR "statement" OR "bill due" OR "payment due" OR PNR OR IRCTC OR "order shipped" OR "out for delivery" OR "subscription" OR "auto-pay" OR "invoice") newer_than:60d';
        const searchRes = await this.gmail.callTool("gmail_search", {
          account: accountRef,
          q: query,
          maxResults: Math.min(30, maxEmails),
        });
        if (!searchRes.ok) throw new Error(searchRes.error || "gmail_search failed");
        const parsed = JSON.parse(searchRes.content?.[0]?.text ?? "{}") as { messages?: Array<{ id: string; subject?: string; from?: string; date?: string; snippet?: string }> };
        const msgs = parsed.messages ?? [];
        sourcesUsed.push(`gmail:${accountRef}`);

        for (const m of msgs) {
          emailsScanned++;
          const combinedHeader = `${m.subject ?? ""}\n${m.from ?? ""}\n${m.snippet ?? ""}`;
          let body = combinedHeader;
          let attachments: Array<{ attachmentId: string; filename: string; mimeType: string; size: number }> = [];
          const parsedDate = m.date ? new Date(m.date) : new Date();
          const isoDate = Number.isNaN(parsedDate.getTime()) ? istNowDate() : parsedDate.toISOString().slice(0, 10);

          // Fetch full message only for statement/bill/PNR candidates to stay fast & light on API calls
          if (/(due|statement|pnr|irctc|flight|booking|bill|invoice|renewal|autopay)/i.test(combinedHeader)) {
            const full = await this.gmail.callTool("gmail_read", { account: accountRef, id: m.id });
            if (full.ok && full.content?.[0]?.text) {
              try {
                const emailObj = JSON.parse(full.content[0].text) as {
                  body?: string;
                  bodyText?: string;
                  snippet?: string;
                  subject?: string;
                  from?: string;
                  attachments?: Array<{ attachmentId: string; filename: string; mimeType: string; size: number }>;
                };
                const emailBody = emailObj.body ?? emailObj.bodyText ?? emailObj.snippet ?? m.snippet ?? "";
                body = `${emailObj.subject ?? m.subject ?? ""}\n${emailObj.from ?? m.from ?? ""}\n${emailBody.slice(0, 4000)}`;
                attachments = emailObj.attachments ?? [];
              } catch {
                // stick with snippet
              }
            }
          }

          // Parse attached credit card statement PDFs locally (zero LLM calls, temp file deleted immediately)
          const isStmtCandidate = /(statement|credit\s*card|total.*due|bill)/i.test(combinedHeader);
          if (isStmtCandidate && attachments.length > 0) {
            const pdfs = attachments.filter(
              (a) => a.mimeType === "application/pdf" || a.filename.toLowerCase().endsWith(".pdf"),
            );
            for (const att of pdfs.slice(0, 2)) {
              if (att.size > 8 * 1024 * 1024) continue;
              const dl = await this.gmail.callTool("gmail_attachment_download", {
                account: accountRef,
                messageId: m.id,
                attachmentId: att.attachmentId,
              });
              if (!dl.ok || !dl.content?.[0]?.text) continue;
              try {
                const dlObj = JSON.parse(dl.content[0].text) as { base64?: string };
                if (!dlObj.base64) continue;
                const pdfBuf = Buffer.from(dlObj.base64, "base64");
                const bankHint = `${m.from ?? ""} ${m.subject ?? ""} ${att.filename}`;
                const last4Hint = parseAccountMask(body).replace(/^XX/, "");
                const ext = extractTextFromPdfBuffer(pdfBuf, { vault: this.vault, bankHint, last4Hint });
                if (ext.ok) {
                  const stmt = parseStatementText(ext.text, isoDate, bankHint);
                  if (stmt) {
                    const billerName = `${stmt.bank.toUpperCase()} Card${stmt.last4 ? ` XX${stmt.last4}` : ""}`;
                    const mask = stmt.last4 ? `XX${stmt.last4}` : "";
                    const dedupeKey = dedupeHash(`pdfbill|${stmt.bank}|${mask}|${stmt.statementDate}|${stmt.dueDate}`);
                    this.store.db
                      .prepare(
                        `INSERT INTO bills
                         (dedupe_key, biller, category, amount, min_due, due_date, statement_date, credit_limit, available_limit, pdf_verified, account_mask, status, calendar_event_id, source, created_at, updated_at)
                         VALUES (?, ?, 'Credit Card', ?, ?, ?, ?, ?, ?, 1, ?, 'open', '', ?, ?, ?)
                         ON CONFLICT(dedupe_key) DO UPDATE SET
                           amount = excluded.amount,
                           min_due = COALESCE(excluded.min_due, bills.min_due),
                           due_date = CASE WHEN excluded.due_date != '' THEN excluded.due_date ELSE bills.due_date END,
                           credit_limit = COALESCE(excluded.credit_limit, bills.credit_limit),
                           available_limit = COALESCE(excluded.available_limit, bills.available_limit),
                           pdf_verified = 1,
                           updated_at = excluded.updated_at`,
                      )
                      .run(
                        dedupeKey,
                        billerName,
                        stmt.totalDue,
                        stmt.minDue,
                        stmt.dueDate,
                        stmt.statementDate,
                        stmt.creditLimit,
                        stmt.availableLimit,
                        mask,
                        `gmail-pdf:${accountRef}`,
                        Date.now(),
                        Date.now(),
                      );
                    pdfParsed++;
                    billsAdded++;
                  }
                } else if (ext.locked) {
                  const slug = detectBank(bankHint) || "default";
                  pdfLockedBanks.add(`pdf-pw-${slug}`);
                }
              } catch {
                // skip unreadable PDF cleanly
              }
            }
          }

          const res = this.ingestText({
            source: `gmail:${accountRef}`,
            sender: m.from ?? "",
            text: body,
            fallbackDate: isoDate,
            rawRef: `gmail:${m.id}`,
          });
          txAdded += res.tx;
          billsAdded += res.bills;
          tripsAdded += res.trips;
        }
      } catch (err) {
        errors.push(`Gmail scan skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 2. Scan Phone SMS (read-only) if connected
    if (includeSms) {
      if (!this.bridge.isConnected()) {
        errors.push("Phone offline — SMS scan skipped");
      } else {
        try {
          const smsRes = await this.bridge.callTool("sms_list", { box: "inbox", limit: maxSms, offset: 0 }, "rest", 30_000);
          if (!smsRes.ok) throw new Error(smsRes.error || "sms_list failed");
          const rows = JSON.parse(smsRes.content?.[0]?.text ?? "[]") as ParsedSms[];
          sourcesUsed.push("phone:sms");
          for (const s of rows) {
            smsScanned++;
            const iso = s.timestamp ? new Date(s.timestamp).toISOString().slice(0, 10) : istNowDate();
            const res = this.ingestText({
              source: "phone:sms",
              sender: s.address ?? "",
              text: s.body ?? "",
              fallbackDate: iso,
              rawRef: `sms:${s.id}`,
            });
            txAdded += res.tx;
            billsAdded += res.bills;
            tripsAdded += res.trips;
          }
        } catch (err) {
          errors.push(`SMS scan skipped: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    // 3. Refresh subscription detection from stored debit history
    const subsUpdated = this.recomputeSubscriptions();

    // 4. Optional Calendar reminders for open bills with future due dates
    let calendarCreated = 0;
    if (opts.createCalendarReminders !== false && billsAdded > 0) {
      calendarCreated = await this.syncBillRemindersToCalendar(accountRef).catch((err) => {
        errors.push(`Calendar reminder skipped: ${err instanceof Error ? err.message : String(err)}`);
        return 0;
      });
    }

    // 5. Optional Google Sheet sync
    let sheetInfo: Record<string, unknown> | null = null;
    if (opts.syncSheet) {
      try {
        sheetInfo = await this.syncToSheet(accountRef);
      } catch (err) {
        errors.push(`Sheet sync skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const durationMs = Date.now() - started;
    const lockedHints = [...pdfLockedBanks];
    const summary = `Scanned ${emailsScanned} emails (${pdfParsed} PDFs parsed${lockedHints.length ? `, ${lockedHints.length} locked: add ${lockedHints.join("/")}` : ""}), ${smsScanned} SMS -> +${txAdded} tx, +${billsAdded} bills, +${tripsAdded} trips/orders, ${subsUpdated} subscriptions${calendarCreated ? `, +${calendarCreated} cal reminders` : ""}`;
    this.store.db
      .prepare(
        `INSERT INTO scan_runs (ts, sources, emails_scanned, sms_scanned, tx_added, bills_added, trips_added, subs_updated, duration_ms, summary, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        Date.now(),
        sourcesUsed.join(","),
        emailsScanned,
        smsScanned,
        txAdded,
        billsAdded,
        tripsAdded,
        subsUpdated,
        durationMs,
        summary,
        errors.join(" | ").slice(0, 500),
      );

    return {
      ok: true,
      sources: sourcesUsed,
      emailsScanned,
      pdfParsed,
      pdfLockedVaultLabels: lockedHints,
      smsScanned,
      txAdded,
      billsAdded,
      tripsAdded,
      subsUpdated,
      calendarRemindersCreated: calendarCreated,
      sheet: sheetInfo,
      errors,
      durationMs,
      summary,
    };
  }

  private ingestText(input: {
    source: string;
    sender: string;
    text: string;
    fallbackDate: string;
    rawRef: string;
  }): { tx: number; bills: number; trips: number } {
    const rawText = input.text.replace(/\s+/g, " ").trim();
    if (!rawText || isOtpOrVerification(rawText)) return { tx: 0, bills: 0, trips: 0 };

    // Always redact accidental PAN/CVV before storing anything
    const safeText = sanitizeForAi(rawText).text;
    const low = safeText.toLowerCase();
    let tx = 0;
    let bills = 0;
    let trips = 0;

    // A. Transactions (INR debit / credit)
    const isDebit = /\b(debited|spent|paid|withdrawn|sent rs|purchase of|txn of|transaction of|charged)\b/i.test(low);
    const isCredit = /\b(credited|received|refund|cashback|deposited)\b/i.test(low) && !isDebit;
    const amount = parseAmount(safeText);
    const isStmtOnly = /\b(total amount due|min(?:imum)? amount due|bill amount|statement for|payment due)\b/i.test(low) && !/\b(debited|paid|spent|received)\b/i.test(low);

    if (amount && (isDebit || isCredit) && !isStmtOnly) {
      const direction: "debit" | "credit" = isDebit ? "debit" : "credit";
      const channel = /\bupi\b/i.test(low)
        ? "UPI"
        : /\b(credit card|debit card|card ending|pos|ecom)\b/i.test(low)
          ? "CARD"
          : /\b(neft|rtgs|imps|a\/c|acct|account)\b/i.test(low)
            ? "BANK"
            : "OTHER";
      const accountMask = parseAccountMask(safeText);
      const merchant = extractMerchant(safeText, input.sender.replace(/<[^>]+>/g, "").trim() || channel);
      const category = classifyCategory(safeText, merchant);
      const occurredAt = parseDateIso(safeText, input.fallbackDate);
      const dedupeKey = dedupeHash(`${direction}|${amount}|${occurredAt}|${accountMask}|${merchant.toLowerCase().slice(0, 16)}`);

      const info = this.store.db
        .prepare(
          `INSERT OR IGNORE INTO transactions
           (dedupe_key, source, occurred_at, amount, direction, currency, channel, merchant, category, account_mask, note, raw_ref, created_at)
           VALUES (?, ?, ?, ?, ?, 'INR', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          dedupeKey,
          input.source,
          occurredAt,
          amount,
          direction,
          channel,
          merchant,
          category,
          accountMask,
          safeText.slice(0, 140),
          input.rawRef,
          Date.now(),
        );
      tx += Number(info.changes ?? 0);
    }

    // B. Bills & Credit Card Statements
    if (amount && /\b(due date|payment due|total amount due|bill due|electricity bill|broadband bill|postpaid bill|statement.*due)\b/i.test(low)) {
      const dueMatch = safeText.match(/(?:due(?:\s+on|\s+date|\s+by)?[:\s]+)([0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4}|[0-9]{1,2}[\s\-][A-Za-z]{3,9}(?:[\s\-,]+[0-9]{2,4})?)/i);
      const dueDate = dueMatch ? parseDateIso(dueMatch[1], input.fallbackDate) : "";
      const accountMask = parseAccountMask(safeText);
      const biller = /credit card|card ending|statement/i.test(low)
        ? `${(input.sender.split(/[@<]/)[0] || "Credit Card").replace(/["']/g, "").trim().slice(0, 28)} ${accountMask}`.trim()
        : (input.sender.split(/[@<]/)[0] || classifyCategory(safeText, "")).replace(/["']/g, "").trim().slice(0, 32);
      const category = /card/i.test(low) ? "Credit Card" : classifyCategory(safeText, biller);
      const dedupeKey = dedupeHash(`bill|${biller.toLowerCase()}|${amount}|${dueDate || input.fallbackDate.slice(0, 7)}`);
      const info = this.store.db
        .prepare(
          `INSERT OR IGNORE INTO bills
           (dedupe_key, biller, category, amount, due_date, account_mask, status, calendar_event_id, source, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'open', '', ?, ?, ?)`,
        )
        .run(dedupeKey, biller || "Bill", category, amount, dueDate, accountMask, input.source, Date.now(), Date.now());
      bills += Number(info.changes ?? 0);
    }

    // C. Travel PNRs & Package Deliveries
    const pnrMatch = safeText.match(/\bpnr\s*(?:no\.?|number|#|:|-)?\s*([A-Z0-9]{6,10})\b/i);
    if (pnrMatch) {
      const ref = pnrMatch[1].toUpperCase();
      const kind = /irctc|train|coach|berth|rail/i.test(low)
        ? "train"
        : /flight|indigo|air india|spicejet|vistara|boarding|airline|akasa/i.test(low)
          ? "flight"
          : /bus|redbus/i.test(low)
            ? "bus"
            : "hotel";
      const title = safeText.slice(0, 80);
      const dedupeKey = dedupeHash(`trip|${kind}|${ref}`);
      const info = this.store.db
        .prepare(
          `INSERT OR IGNORE INTO trips_orders (dedupe_key, kind, title, reference, event_date, status, source, created_at)
           VALUES (?, ?, ?, ?, ?, 'confirmed', ?, ?)`,
        )
        .run(dedupeKey, kind, title, ref, parseDateIso(safeText, input.fallbackDate), input.source, Date.now());
      trips += Number(info.changes ?? 0);
    } else if (/\b(shipped|out for delivery|dispatched|delivered|arriving today|tracking (?:id|number))\b/i.test(low) && /\b(amazon|flipkart|myntra|ajio|nykaa|bluedart|delhivery|ekart|order|package|parcel)\b/i.test(low)) {
      const orderMatch = safeText.match(/(?:order|awb|tracking)\s*(?:id|no\.?|number|#|:)?\s*([A-Z0-9\-]{6,22})/i);
      const ref = orderMatch ? orderMatch[1].toUpperCase() : input.rawRef;
      const status = /delivered/i.test(low) ? "delivered" : /out for delivery|arriving today/i.test(low) ? "out_for_delivery" : "in_transit";
      const dedupeKey = dedupeHash(`delivery|${ref}|${status}`);
      const info = this.store.db
        .prepare(
          `INSERT OR IGNORE INTO trips_orders (dedupe_key, kind, title, reference, event_date, status, source, created_at)
           VALUES (?, 'delivery', ?, ?, ?, ?, ?, ?)`,
        )
        .run(dedupeKey, safeText.slice(0, 80), ref, input.fallbackDate, status, input.source, Date.now());
      trips += Number(info.changes ?? 0);
    }

    return { tx, bills, trips };
  }

  recomputeSubscriptions(): number {
    const rows = this.store.db
      .prepare("SELECT merchant, amount, occurred_at, note FROM transactions WHERE direction = 'debit' ORDER BY occurred_at ASC")
      .all() as Array<{ merchant: string; amount: number; occurred_at: string; note: string }>;

    const byKey = new Map<string, { merchant: string; amounts: number[]; dates: string[]; explicit: boolean }>();
    for (const r of rows) {
      const norm = r.merchant.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
      if (norm.length < 3) continue;
      const explicit = /subscription|autopay|auto-pay|recurring|renewal|netflix|spotify|prime|hotstar|youtube premium|icloud|google one|chatgpt/i.test(`${r.merchant} ${r.note}`);
      const bucket = byKey.get(norm) ?? { merchant: r.merchant, amounts: [], dates: [], explicit: false };
      bucket.amounts.push(r.amount);
      bucket.dates.push(r.occurred_at);
      bucket.explicit = bucket.explicit || explicit;
      byKey.set(norm, bucket);
    }

    let updated = 0;
    for (const [key, b] of byKey.entries()) {
      const uniqueMonths = new Set(b.dates.map((d) => d.slice(0, 7)));
      if (!b.explicit && uniqueMonths.size < 2) continue;
      const latest = b.dates[b.dates.length - 1] ?? istNowDate();
      const avgAmt = Math.round((b.amounts.reduce((a, c) => a + c, 0) / b.amounts.length) * 100) / 100;
      const dObj = new Date(latest);
      const nextEst = Number.isNaN(dObj.getTime()) ? "" : new Date(dObj.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
      this.store.db
        .prepare(
          `INSERT INTO subscriptions (dedupe_key, merchant, amount, cadence, last_seen_date, next_est_date, count, status)
           VALUES (?, ?, ?, 'monthly', ?, ?, ?, 'active')
           ON CONFLICT(dedupe_key) DO UPDATE SET
             amount = excluded.amount,
             last_seen_date = excluded.last_seen_date,
             next_est_date = excluded.next_est_date,
             count = excluded.count`,
        )
        .run(key, b.merchant, avgAmt, latest, nextEst, b.dates.length);
      updated++;
    }
    return updated;
  }

  getSummary(month?: string) {
    const targetMonth = (month?.trim() || istNowDate().slice(0, 7));
    const txRows = this.store.db
      .prepare("SELECT * FROM transactions WHERE occurred_at LIKE ? ORDER BY occurred_at DESC")
      .all(`${targetMonth}%`) as unknown as TransactionRow[];

    let totalDebit = 0;
    let totalCredit = 0;
    const byCategory: Record<string, number> = {};
    const byChannel: Record<string, number> = {};
    for (const t of txRows) {
      if (t.direction === "debit") {
        totalDebit += t.amount;
        byCategory[t.category] = Math.round(((byCategory[t.category] ?? 0) + t.amount) * 100) / 100;
        byChannel[t.channel] = Math.round(((byChannel[t.channel] ?? 0) + t.amount) * 100) / 100;
      } else {
        totalCredit += t.amount;
      }
    }
    const topCategories = Object.entries(byCategory)
      .sort((a, b) => b[1] - a[1])
      .map(([category, amount]) => ({ category, amount }));

    const openBills = this.store.db
      .prepare("SELECT * FROM bills WHERE status = 'open' ORDER BY CASE WHEN due_date = '' THEN 1 ELSE 0 END, due_date ASC LIMIT 20")
      .all() as unknown as BillRow[];

    return {
      month: targetMonth,
      currency: "INR",
      txCount: txRows.length,
      totalSpent: Math.round(totalDebit * 100) / 100,
      totalIncome: Math.round(totalCredit * 100) / 100,
      net: Math.round((totalCredit - totalDebit) * 100) / 100,
      byChannel,
      topCategories,
      openBillsCount: openBills.length,
      openBillsTotal: Math.round(openBills.reduce((a, b) => a + b.amount, 0) * 100) / 100,
      upcomingBills: openBills.slice(0, 5),
      cardBalances: this.getCardBalances(),
    };
  }

  /**
   * Computes exact latest generated bill + running unbilled spend estimate per card mask.
   * Uses registered cards plus any auto-discovered credit card masks (XX1234) from bills.
   */
  getCardBalances() {
    const today = istNowDate();
    const cards = this.listCards();
    const billRows = this.store.db
      .prepare("SELECT * FROM bills WHERE category = 'Credit Card' ORDER BY CASE WHEN statement_date != '' THEN statement_date ELSE due_date END DESC, id DESC")
      .all() as unknown as BillRow[];

    const masks = new Map<string, { bank: string; nickname: string; last4: string; billingDay: number | null; dueDay: number | null; creditLimit: number | null }>();
    for (const c of cards) {
      masks.set(`XX${c.last4}`, {
        bank: c.bank,
        nickname: c.nickname,
        last4: c.last4,
        billingDay: c.billing_day,
        dueDay: c.due_day,
        creditLimit: c.credit_limit,
      });
    }
    for (const b of billRows) {
      if (b.account_mask && /^XX\d{4}$/.test(b.account_mask) && !masks.has(b.account_mask)) {
        masks.set(b.account_mask, {
          bank: b.biller.split(" ")[0] || "Card",
          nickname: b.biller,
          last4: b.account_mask.slice(2),
          billingDay: null,
          dueDay: null,
          creditLimit: b.credit_limit ?? null,
        });
      }
    }

    const out: Array<Record<string, unknown>> = [];
    for (const [mask, meta] of masks.entries()) {
      const latestBill = billRows.find((b) => b.account_mask === mask) ?? null;
      let cycleStart = latestBill?.statement_date || "";
      if (!cycleStart && meta.billingDay) {
        const y = Number(today.slice(0, 4));
        const m = Number(today.slice(5, 7));
        const d = Number(today.slice(8, 10));
        const dt = d >= meta.billingDay
          ? new Date(Date.UTC(y, m - 1, Math.min(28, meta.billingDay)))
          : new Date(Date.UTC(y, m - 2, Math.min(28, meta.billingDay)));
        cycleStart = dt.toISOString().slice(0, 10);
      }
      if (!cycleStart) {
        cycleStart = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
      }

      const txRows = this.store.db
        .prepare("SELECT direction, amount, note, occurred_at FROM transactions WHERE account_mask = ? AND occurred_at >= ?")
        .all(mask, cycleStart) as Array<{ direction: string; amount: number; note: string; occurred_at: string }>;

      let unbilledSpend = 0;
      let paymentsSince = 0;
      for (const t of txRows) {
        if (t.direction === "debit") unbilledSpend += t.amount;
        else if (/payment|bill\s*pay|cred|cheq|received|neft|imps|thank/i.test(t.note)) paymentsSince += t.amount;
      }

      const statementDue = latestBill?.status === "open" ? latestBill.amount : 0;
      const estimatedOutstanding = Math.max(0, Math.round((statementDue + unbilledSpend - paymentsSince) * 100) / 100);
      const limit = latestBill?.credit_limit ?? meta.creditLimit ?? null;

      out.push({
        mask,
        bank: meta.bank,
        nickname: meta.nickname,
        statementDate: latestBill?.statement_date || null,
        dueDate: latestBill?.due_date || null,
        statementTotalDue: latestBill ? latestBill.amount : null,
        minDue: latestBill?.min_due ?? null,
        statementStatus: latestBill?.status ?? "none",
        pdfVerified: Boolean(latestBill?.pdf_verified),
        cycleStart,
        unbilledSpend: Math.round(unbilledSpend * 100) / 100,
        paymentsSinceStatement: Math.round(paymentsSince * 100) / 100,
        estimatedOutstanding,
        creditLimit: limit,
        availableLimit: latestBill?.available_limit ?? (limit != null ? Math.max(0, Math.round((limit - estimatedOutstanding) * 100) / 100) : null),
      });
    }
    return out;
  }

  listTransactions(opts: { month?: string; category?: string; limit?: number } = {}): TransactionRow[] {
    const cap = Math.min(200, Math.max(1, Number(opts.limit ?? 40)));
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (opts.month?.trim()) {
      where.push("occurred_at LIKE ?");
      params.push(`${opts.month.trim()}%`);
    }
    if (opts.category?.trim()) {
      where.push("category = ?");
      params.push(opts.category.trim());
    }
    const sql = `SELECT * FROM transactions ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY occurred_at DESC, id DESC LIMIT ?`;
    params.push(cap);
    return this.store.db.prepare(sql).all(...params) as unknown as TransactionRow[];
  }

  listBills(status?: string): BillRow[] {
    if (status?.trim()) {
      return this.store.db
        .prepare("SELECT * FROM bills WHERE status = ? ORDER BY CASE WHEN due_date = '' THEN 1 ELSE 0 END, due_date ASC")
        .all(status.trim()) as unknown as BillRow[];
    }
    return this.store.db
      .prepare("SELECT * FROM bills ORDER BY status ASC, CASE WHEN due_date = '' THEN 1 ELSE 0 END, due_date ASC LIMIT 100")
      .all() as unknown as BillRow[];
  }

  markBillPaid(id: number): boolean {
    const res = this.store.db.prepare("UPDATE bills SET status = 'paid', updated_at = ? WHERE id = ?").run(Date.now(), id);
    return Number(res.changes ?? 0) > 0;
  }

  markBillOpen(id: number): boolean {
    const res = this.store.db.prepare("UPDATE bills SET status = 'open', updated_at = ? WHERE id = ?").run(Date.now(), id);
    return Number(res.changes ?? 0) > 0;
  }

  listRecentTransactions(days = 21, limit = 60): TransactionRow[] {
    const cutoff = new Date(Date.now() + 5.5 * 3_600_000 - days * 86_400_000).toISOString().slice(0, 10);
    return this.store.db
      .prepare("SELECT * FROM transactions WHERE occurred_at >= ? ORDER BY occurred_at DESC, id DESC LIMIT ?")
      .all(cutoff, Math.min(200, Math.max(1, limit))) as unknown as TransactionRow[];
  }

  listTripsOrders(kind?: string, limit = 40): TripOrderRow[] {
    const cap = Math.min(100, Math.max(1, Number(limit) || 40));
    if (kind?.trim()) {
      return this.store.db
        .prepare("SELECT * FROM trips_orders WHERE kind = ? ORDER BY event_date DESC, id DESC LIMIT ?")
        .all(kind.trim(), cap) as unknown as TripOrderRow[];
    }
    return this.store.db
      .prepare("SELECT * FROM trips_orders ORDER BY event_date DESC, id DESC LIMIT ?")
      .all(cap) as unknown as TripOrderRow[];
  }

  listSubscriptions(): SubscriptionRow[] {
    return this.store.db
      .prepare("SELECT * FROM subscriptions ORDER BY last_seen_date DESC LIMIT 100")
      .all() as unknown as SubscriptionRow[];
  }

  listScanRuns(limit = 20): ScanRunRow[] {
    return this.store.db
      .prepare("SELECT * FROM scan_runs ORDER BY ts DESC LIMIT ?")
      .all(Math.min(100, Math.max(1, limit))) as unknown as ScanRunRow[];
  }

  // ---- Masked Cards ONLY (No CVV / No Full PAN) ----
  listCards(): CardRow[] {
    return this.store.db.prepare("SELECT * FROM cards ORDER BY due_day ASC, bank ASC").all() as unknown as CardRow[];
  }

  addCard(input: {
    bank: string;
    nickname?: string;
    last4: string;
    billingDay?: number;
    dueDay?: number;
    creditLimit?: number;
    notes?: string;
  }): CardRow {
    const rawCheck = `${input.bank} ${input.nickname ?? ""} ${input.last4} ${input.notes ?? ""}`;
    const c = containsCardOrCvv(rawCheck);
    if (c.card || c.cvv) {
      throw new Error("Blocked: never enter full card numbers or CVV. Only provide the last 4 digits.");
    }
    const last4 = input.last4.replace(/\D/g, "");
    if (last4.length !== 4) {
      throw new Error("last4 must be exactly 4 digits");
    }
    const bank = input.bank.trim();
    if (!bank) throw new Error("bank is required");
    const nickname = (input.nickname ?? `${bank} ${last4}`).trim();
    const billingDay = input.billingDay ? Math.min(31, Math.max(1, Math.round(input.billingDay))) : null;
    const dueDay = input.dueDay ? Math.min(31, Math.max(1, Math.round(input.dueDay))) : null;
    const creditLimit = input.creditLimit != null && Number.isFinite(input.creditLimit) ? Number(input.creditLimit) : null;
    const notes = (input.notes ?? "").trim().slice(0, 200);
    const info = this.store.db
      .prepare(
        "INSERT INTO cards (bank, nickname, last4, billing_day, due_day, credit_limit, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(bank, nickname, last4, billingDay, dueDay, creditLimit, notes, Date.now());
    return this.store.db.prepare("SELECT * FROM cards WHERE id = ?").get(Number(info.lastInsertRowid)) as unknown as CardRow;
  }

  deleteCard(id: number): boolean {
    const res = this.store.db.prepare("DELETE FROM cards WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  // ---- Google Calendar Due-Date Reminders (omwaman1) ----
  async syncBillRemindersToCalendar(accountRef = DEFAULT_FINANCE_ACCOUNT): Promise<number> {
    const { token } = await this.gmail.getAuthorizedAccount(accountRef);
    const today = istNowDate();
    const bills = this.store.db
      .prepare("SELECT * FROM bills WHERE status = 'open' AND calendar_event_id = '' AND due_date >= ? ORDER BY due_date ASC LIMIT 10")
      .all(today) as unknown as BillRow[];
    let created = 0;
    for (const b of bills) {
      const event = {
        summary: `Bill Due: ${b.biller} (₹${b.amount})`,
        description: `Auto-detected by MYSOUL Finance (masked ${b.account_mask || "n/a"}, source: ${b.source}).`,
        start: { date: b.due_date },
        end: { date: b.due_date },
        reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 1440 }] },
      };
      const res = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(event),
      });
      if (res.ok) {
        const createdEvt = (await res.json()) as { id?: string };
        if (createdEvt.id) {
          this.store.db.prepare("UPDATE bills SET calendar_event_id = ?, updated_at = ? WHERE id = ?").run(createdEvt.id, Date.now(), b.id);
          created++;
        }
      }
    }
    return created;
  }

  // ---- Google Drive Encrypted DB Backup (omwaman1) ----
  async backupToDrive(accountRef = DEFAULT_FINANCE_ACCOUNT): Promise<{ fileId: string; name: string; sizeBytes: number; account: string }> {
    const { email, token } = await this.gmail.getAuthorizedAccount(accountRef);
    const folderId = await this.ensureDriveFolder(token, "MYSOUL-Backups");
    const encrypted = this.store.createEncryptedBackupBuffer();
    const name = `mysoul-backup-${istNowDate()}.db.enc`;

    // Upload via multipart/related
    const boundary = `mysoul_${crypto.randomBytes(8).toString("hex")}`;
    const metadata = JSON.stringify({
      name,
      parents: [folderId],
      mimeType: "application/octet-stream",
      description: "MYSOUL AES-256-GCM encrypted SQLite backup",
    });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
      encrypted,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`Drive backup upload failed (${res.status}): ${(await res.text()).slice(0, 250)}`);
    }
    const uploaded = (await res.json()) as { id: string; name: string; size?: string };
    this.store.setSetting("last_backup_at", String(Date.now()));
    this.store.setSetting("last_backup_file", uploaded.name);

    // Keep latest 14 backups to stay tidy
    await this.pruneDriveBackups(token, folderId, 14).catch(() => {});

    return {
      fileId: uploaded.id,
      name: uploaded.name,
      sizeBytes: encrypted.length,
      account: email,
    };
  }

  private async ensureDriveFolder(token: string, folderName: string): Promise<string> {
    const cached = this.store.getSetting("backup_folder_id", "");
    if (cached) {
      const check = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cached)}?fields=id,trashed`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (check.ok) {
        const d = (await check.json()) as { id?: string; trashed?: boolean };
        if (d.id && !d.trashed) return d.id;
      }
    }
    const q = `name = '${folderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const listRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (listRes.ok) {
      const list = (await listRes.json()) as { files?: Array<{ id: string }> };
      if (list.files?.[0]?.id) {
        this.store.setSetting("backup_folder_id", list.files[0].id);
        return list.files[0].id;
      }
    }
    const createRes = await fetch("https://www.googleapis.com/drive/v3/files?fields=id", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: folderName, mimeType: "application/vnd.google-apps.folder" }),
    });
    if (!createRes.ok) throw new Error(`Failed creating Drive backup folder (${createRes.status})`);
    const created = (await createRes.json()) as { id: string };
    this.store.setSetting("backup_folder_id", created.id);
    return created.id;
  }

  private async pruneDriveBackups(token: string, folderId: string, keep: number): Promise<void> {
    const q = `'${folderId}' in parents and trashed = false and name contains 'mysoul-backup-'`;
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&orderBy=createdTime desc&fields=files(id,name)&pageSize=50`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const data = (await res.json()) as { files?: Array<{ id: string }> };
    const stale = (data.files ?? []).slice(keep);
    for (const f of stale) {
      await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
    }
  }

  // ---- Google Sheets Monthly Finance Dashboard (omwaman1) ----
  async syncToSheet(accountRef = DEFAULT_FINANCE_ACCOUNT): Promise<{ spreadsheetId: string; url: string; account: string; rowsWritten: number }> {
    const { email, token } = await this.gmail.getAuthorizedAccount(accountRef);
    const tabs = ["Summary", "Transactions", "Bills", "Trips & Orders", "Subscriptions", "Cards"];
    let sheetId = this.store.getSetting("finance_sheet_id", "");

    if (sheetId) {
      const check = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=spreadsheetId`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!check.ok) sheetId = "";
    }

    if (!sheetId) {
      const createRes = await fetch("https://sheets.googleapis.com/v4/spreadsheets", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          properties: { title: "MYSOUL Finance Dashboard" },
          sheets: tabs.map((title) => ({ properties: { title } })),
        }),
      });
      if (!createRes.ok) {
        throw new Error(`Sheet creation failed (${createRes.status}): ${(await createRes.text()).slice(0, 250)}`);
      }
      const created = (await createRes.json()) as { spreadsheetId: string };
      sheetId = created.spreadsheetId;
      this.store.setSetting("finance_sheet_id", sheetId);
    }

    const summary = this.getSummary();
    const txs = this.listTransactions({ limit: 200 });
    const bills = this.listBills();
    const trips = this.listTripsOrders(undefined, 100);
    const subs = this.listSubscriptions();
    const cards = this.listCards();

    const data: Array<{ range: string; values: Array<Array<string | number>> }> = [
      {
        range: "Summary!A1:C25",
        values: [
          ["MYSOUL Finance Dashboard", `Updated ${istNowDate()} IST`, "Read-Only Masked Export"],
          ["Month", summary.month, "INR"],
          ["Total Spent", summary.totalSpent, ""],
          ["Total Income", summary.totalIncome, ""],
          ["Net", summary.net, ""],
          ["Open Bills Count", summary.openBillsCount, ""],
          ["Open Bills Total", summary.openBillsTotal, ""],
          ["", "", ""],
          ["Category", "Spent (INR)", ""],
          ...summary.topCategories.map((c) => [c.category, c.amount, ""]),
        ],
      },
      {
        range: `Transactions!A1:${colLetter(8)}${txs.length + 1}`,
        values: [
          ["Date", "Direction", "Amount", "Channel", "Merchant", "Category", "Account Mask", "Source"],
          ...txs.map((t) => [t.occurred_at, t.direction, t.amount, t.channel, t.merchant, t.category, t.account_mask, t.source]),
        ],
      },
      {
        range: `Bills!A1:${colLetter(6)}${bills.length + 1}`,
        values: [
          ["Biller", "Category", "Amount", "Due Date", "Account Mask", "Status"],
          ...bills.map((b) => [b.biller, b.category, b.amount, b.due_date, b.account_mask, b.status]),
        ],
      },
      {
        range: `Trips & Orders!A1:${colLetter(5)}${trips.length + 1}`,
        values: [
          ["Kind", "Date", "Reference", "Status", "Title"],
          ...trips.map((x) => [x.kind, x.event_date, x.reference, x.status, x.title]),
        ],
      },
      {
        range: `Subscriptions!A1:${colLetter(6)}${subs.length + 1}`,
        values: [
          ["Merchant", "Amount", "Cadence", "Last Seen", "Next Est", "Count"],
          ...subs.map((s) => [s.merchant, s.amount, s.cadence, s.last_seen_date, s.next_est_date, s.count]),
        ],
      },
      {
        range: `Cards!A1:${colLetter(6)}${cards.length + 1}`,
        values: [
          ["Bank", "Nickname", "Last 4", "Billing Day", "Due Day", "Limit (INR)"],
          ...cards.map((c) => [c.bank, c.nickname, c.last4, c.billing_day ?? "", c.due_day ?? "", c.credit_limit ?? ""]),
        ],
      },
    ];

    // Clear old cells first so shrinking lists don't leave stale rows
    await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchClear`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ranges: tabs.map((t) => `${t}!A1:Z300`) }),
    });

    const upd = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ valueInputOption: "USER_ENTERED", data }),
    });
    if (!upd.ok) {
      throw new Error(`Sheet batchUpdate failed (${upd.status}): ${(await upd.text()).slice(0, 250)}`);
    }

    return {
      spreadsheetId: sheetId,
      url: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`,
      account: email,
      rowsWritten: txs.length + bills.length + trips.length + subs.length + cards.length,
    };
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResultPayload> {
    const started = Date.now();
    try {
      let data: unknown;
      switch (name) {
        case "finance_scan":
          data = await this.scan({
            account: typeof args.account === "string" ? args.account : DEFAULT_FINANCE_ACCOUNT,
            includeSms: args.includeSms !== false,
            includeEmail: args.includeEmail !== false,
            maxEmails: Number(args.maxEmails ?? 40),
            maxSms: Number(args.maxSms ?? 250),
            createCalendarReminders: args.createCalendarReminders !== false,
            syncSheet: Boolean(args.syncSheet),
          });
          break;
        case "finance_summary":
          data = this.getSummary(typeof args.month === "string" ? args.month : undefined);
          break;
        case "finance_transactions":
          data = {
            transactions: this.listTransactions({
              month: typeof args.month === "string" ? args.month : undefined,
              category: typeof args.category === "string" ? args.category : undefined,
              limit: Number(args.limit ?? 40),
            }),
          };
          break;
        case "finance_bills":
          if (args.markPaidId) {
            const ok = this.markBillPaid(Number(args.markPaidId));
            data = { updated: ok, bills: this.listBills() };
          } else {
            data = { bills: this.listBills(typeof args.status === "string" ? args.status : undefined) };
          }
          break;
        case "finance_trips_orders":
          data = {
            items: this.listTripsOrders(
              typeof args.kind === "string" ? args.kind : undefined,
              Number(args.limit ?? 40),
            ),
          };
          break;
        case "finance_subscriptions":
          data = { subscriptions: this.listSubscriptions() };
          break;
        case "finance_card_balances":
          data = { cardBalances: this.getCardBalances() };
          break;
        case "finance_cards_manage": {
          const action = String(args.action ?? "list");
          if (action === "add") {
            const card = this.addCard({
              bank: String(args.bank ?? ""),
              nickname: typeof args.nickname === "string" ? args.nickname : undefined,
              last4: String(args.last4 ?? ""),
              billingDay: args.billingDay != null ? Number(args.billingDay) : undefined,
              dueDay: args.dueDay != null ? Number(args.dueDay) : undefined,
              creditLimit: args.creditLimit != null ? Number(args.creditLimit) : undefined,
              notes: typeof args.notes === "string" ? args.notes : undefined,
            });
            data = { added: card, cards: this.listCards(), cardBalances: this.getCardBalances() };
          } else if (action === "delete") {
            const deleted = this.deleteCard(Number(args.id));
            data = { deleted, cards: this.listCards(), cardBalances: this.getCardBalances() };
          } else {
            data = { cards: this.listCards(), cardBalances: this.getCardBalances() };
          }
          break;
        }
        case "finance_sync_sheet":
          data = await this.syncToSheet(typeof args.account === "string" ? args.account : DEFAULT_FINANCE_ACCOUNT);
          break;
        case "db_backup_now":
          data = await this.backupToDrive(typeof args.account === "string" ? args.account : DEFAULT_FINANCE_ACCOUNT);
          break;
        default:
          throw new Error(`Unknown finance tool: ${name}`);
      }
      const content: ContentBlock[] = [{ type: "text", text: JSON.stringify(data, null, 2) }];
      return { ok: true, content, durationMs: Date.now() - started };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - started };
    }
  }
}
