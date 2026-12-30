import { containsCardOrCvv, type MySoulDB } from "./db.js";

/**
 * Local-only AES-256-GCM Document Vault.
 * Intentionally NOT exposed as an MCP tool or Gemini function call so raw document
 * numbers stay strictly on the Oracle VPS and never reach cloud LLM APIs.
 */
export class PrivateVault {
  constructor(private readonly store: MySoulDB) {}

  set(label: string, value: string, category = "document"): { ok: boolean; label: string; category: string; message?: string } {
    const cleanLabel = label.trim().toLowerCase().replace(/\s+/g, "-");
    if (!cleanLabel) throw new Error("Vault label is required");
    const cleanVal = value.trim();
    if (!cleanVal) throw new Error("Vault value is required");

    const check = containsCardOrCvv(cleanVal);
    if (check.card || check.cvv) {
      return {
        ok: false,
        label: cleanLabel,
        category,
        message:
          "Blocked: full payment card numbers and CVV/CVC codes are not stored in MYSOUL. Store masked card details (bank, last 4 digits, due day) in /cards and keep full cards/CVVs in Bitwarden or Google Password Manager.",
      };
    }

    const now = Date.now();
    const enc = this.store.encryptString(cleanVal);
    this.store.db
      .prepare(
        `INSERT INTO vault_items (label, category, enc_payload, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(label) DO UPDATE SET category = excluded.category, enc_payload = excluded.enc_payload, updated_at = excluded.updated_at`,
      )
      .run(cleanLabel, category.trim() || "document", enc, now, now);

    return { ok: true, label: cleanLabel, category: category.trim() || "document" };
  }

  get(label: string): { label: string; category: string; value: string; updatedAt: number } | null {
    const cleanLabel = label.trim().toLowerCase().replace(/\s+/g, "-");
    const row = this.store.db
      .prepare("SELECT label, category, enc_payload, updated_at FROM vault_items WHERE label = ?")
      .get(cleanLabel) as { label: string; category: string; enc_payload: string; updated_at: number } | undefined;
    if (!row) return null;
    return {
      label: row.label,
      category: row.category,
      value: this.store.decryptString(row.enc_payload),
      updatedAt: row.updated_at,
    };
  }

  listLabels(): Array<{ label: string; category: string; updatedAt: number }> {
    const rows = this.store.db
      .prepare("SELECT label, category, updated_at FROM vault_items ORDER BY label ASC")
      .all() as Array<{ label: string; category: string; updated_at: number }>;
    return rows.map((r) => ({ label: r.label, category: r.category, updatedAt: r.updated_at }));
  }

  delete(label: string): boolean {
    const cleanLabel = label.trim().toLowerCase().replace(/\s+/g, "-");
    const res = this.store.db.prepare("DELETE FROM vault_items WHERE label = ?").run(cleanLabel);
    return Number(res.changes ?? 0) > 0;
  }
}
