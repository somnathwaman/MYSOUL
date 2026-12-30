import type { ContentBlock, ToolResultPayload } from "./bridge.js";
import { sanitizeForAi, type MemoryRow, type MySoulDB } from "./db.js";

const HANDLED_TOOLS = new Set(["memory_save", "memory_search", "memory_list", "memory_complete", "memory_delete"]);

export class MemoryManager {
  constructor(private readonly store: MySoulDB) {}

  isMemoryTool(name: string): boolean {
    return HANDLED_TOOLS.has(name);
  }

  save(opts: { content: string; category?: string; tags?: string; source?: string }): { memory: MemoryRow; redacted: boolean } {
    const raw = opts.content.trim();
    if (!raw) throw new Error("Memory content cannot be empty");
    const { text, redacted } = sanitizeForAi(raw);
    const category = (opts.category ?? "general").trim().toLowerCase() || "general";
    const tags = (opts.tags ?? "").trim();
    const source = (opts.source ?? "manual").trim() || "manual";
    const now = Date.now();
    const info = this.store.db
      .prepare("INSERT INTO memories (content, category, tags, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(text, category, tags, source, now, now);
    const id = Number(info.lastInsertRowid);
    const memory = this.store.db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as unknown as MemoryRow;
    return { memory, redacted };
  }

  update(id: number, opts: { content?: string; category?: string; tags?: string }): { memory: MemoryRow | null; redacted: boolean } {
    const existing = this.store.db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as unknown as MemoryRow | undefined;
    if (!existing) return { memory: null, redacted: false };
    let content = existing.content;
    let redacted = false;
    if (typeof opts.content === "string" && opts.content.trim()) {
      const san = sanitizeForAi(opts.content.trim());
      content = san.text;
      redacted = san.redacted;
    }
    const category = typeof opts.category === "string" && opts.category.trim() ? opts.category.trim().toLowerCase() : existing.category;
    const tags = typeof opts.tags === "string" ? opts.tags.trim() : existing.tags;
    this.store.db
      .prepare("UPDATE memories SET content = ?, category = ?, tags = ?, updated_at = ? WHERE id = ?")
      .run(content, category, tags, Date.now(), id);
    const memory = this.store.db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as unknown as MemoryRow;
    return { memory, redacted };
  }

  search(query: string, limit = 20, category?: string): MemoryRow[] {
    const cap = Math.min(100, Math.max(1, Number(limit) || 20));
    const q = query.trim();
    if (!q) return this.list(category, cap);

    // Safe FTS5 query: quote each alphanumeric token with prefix wildcard
    const tokens = q.match(/[\p{L}\p{N}]+/gu) ?? [];
    if (tokens.length > 0) {
      const ftsQuery = tokens.map((t) => `"${t}"*`).join(" AND ");
      try {
        if (category?.trim()) {
          return this.store.db
            .prepare(
              `SELECT m.* FROM memories_fts f
               JOIN memories m ON m.id = f.rowid
               WHERE memories_fts MATCH ? AND m.category = ?
               ORDER BY bm25(memories_fts), m.updated_at DESC
               LIMIT ?`,
            )
            .all(ftsQuery, category.trim().toLowerCase(), cap) as unknown as MemoryRow[];
        }
        return this.store.db
          .prepare(
            `SELECT m.* FROM memories_fts f
             JOIN memories m ON m.id = f.rowid
             WHERE memories_fts MATCH ?
             ORDER BY bm25(memories_fts), m.updated_at DESC
             LIMIT ?`,
          )
          .all(ftsQuery, cap) as unknown as MemoryRow[];
      } catch {
        // Fall through to LIKE query if FTS rejects input
      }
    }

    const like = `%${q}%`;
    if (category?.trim()) {
      return this.store.db
        .prepare("SELECT * FROM memories WHERE category = ? AND (content LIKE ? OR tags LIKE ?) ORDER BY updated_at DESC LIMIT ?")
        .all(category.trim().toLowerCase(), like, like, cap) as unknown as MemoryRow[];
    }
    return this.store.db
      .prepare("SELECT * FROM memories WHERE content LIKE ? OR tags LIKE ? OR category LIKE ? ORDER BY updated_at DESC LIMIT ?")
      .all(like, like, like, cap) as unknown as MemoryRow[];
  }

  list(category?: string, limit = 30): MemoryRow[] {
    const cap = Math.min(200, Math.max(1, Number(limit) || 30));
    if (category?.trim()) {
      return this.store.db
        .prepare("SELECT * FROM memories WHERE category = ? ORDER BY updated_at DESC LIMIT ?")
        .all(category.trim().toLowerCase(), cap) as unknown as MemoryRow[];
    }
    return this.store.db.prepare("SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?").all(cap) as unknown as MemoryRow[];
  }

  listOpen(limit = 30): MemoryRow[] {
    const cap = Math.min(200, Math.max(1, Number(limit) || 30));
    return this.store.db
      .prepare("SELECT * FROM memories WHERE COALESCE(status, 'open') = 'open' ORDER BY updated_at DESC LIMIT ?")
      .all(cap) as unknown as MemoryRow[];
  }

  markDone(id: number, reason = ""): MemoryRow | null {
    const existing = this.store.db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as unknown as MemoryRow | undefined;
    if (!existing) return null;
    const now = Date.now();
    this.store.db
      .prepare("UPDATE memories SET status = 'done', completed_at = ?, completed_reason = ?, updated_at = ? WHERE id = ?")
      .run(now, reason.slice(0, 240), now, id);
    return this.store.db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as unknown as MemoryRow;
  }

  reopen(id: number): MemoryRow | null {
    const existing = this.store.db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as unknown as MemoryRow | undefined;
    if (!existing) return null;
    this.store.db
      .prepare("UPDATE memories SET status = 'open', completed_at = NULL, completed_reason = '', updated_at = ? WHERE id = ?")
      .run(Date.now(), id);
    return this.store.db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as unknown as MemoryRow;
  }

  delete(id: number): boolean {
    const res = this.store.db.prepare("DELETE FROM memories WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResultPayload> {
    const started = Date.now();
    try {
      let data: unknown;
      switch (name) {
        case "memory_save": {
          const content = String(args.content ?? "");
          const res = this.save({
            content,
            category: typeof args.category === "string" ? args.category : "general",
            tags: Array.isArray(args.tags) ? args.tags.map(String).join(", ") : typeof args.tags === "string" ? args.tags : "",
            source: typeof args.source === "string" ? args.source : "mcp",
          });
          data = {
            saved: true,
            redactedSensitiveData: res.redacted,
            memory: res.memory,
          };
          break;
        }
        case "memory_search": {
          const q = String(args.query ?? "");
          const results = this.search(q, Number(args.limit ?? 20), typeof args.category === "string" ? args.category : undefined);
          data = { query: q, count: results.length, memories: results };
          break;
        }
        case "memory_list": {
          const results = this.list(typeof args.category === "string" ? args.category : undefined, Number(args.limit ?? 30));
          data = { count: results.length, memories: results };
          break;
        }
        case "memory_complete": {
          const id = Number(args.id);
          if (!Number.isFinite(id) || id <= 0) throw new Error("Valid numeric 'id' is required");
          const reopen = args.reopen === true;
          const reason = typeof args.reason === "string" ? args.reason : "";
          const updated = reopen ? this.reopen(id) : this.markDone(id, reason);
          data = { id, updated: Boolean(updated), memory: updated };
          break;
        }
        case "memory_delete": {
          const id = Number(args.id);
          if (!Number.isFinite(id) || id <= 0) throw new Error("Valid numeric 'id' is required");
          const deleted = this.delete(id);
          data = { id, deleted };
          break;
        }
        default:
          throw new Error(`Unknown memory tool: ${name}`);
      }
      const content: ContentBlock[] = [{ type: "text", text: JSON.stringify(data, null, 2) }];
      return { ok: true, content, durationMs: Date.now() - started };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - started };
    }
  }
}
