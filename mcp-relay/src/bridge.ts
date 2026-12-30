import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import { DEFAULT_TOOLS, type ToolDefinition } from "./tools.js";

export interface ContentBlock {
  type: "text" | "image";
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface ToolResultPayload {
  ok: boolean;
  content?: ContentBlock[];
  error?: string;
  durationMs: number;
}

export interface AuditEntry {
  id: string;
  ts: number;
  source: "mcp" | "rest" | "dashboard";
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  durationMs: number;
  error?: string;
  summary?: string;
}

export interface DeviceInfo {
  model?: string;
  manufacturer?: string;
  androidVersion?: string;
  sdkInt?: number;
  appVersion?: string;
  shizukuAvailable?: boolean;
  accessibilityEnabled?: boolean;
  notificationsEnabled?: boolean;
  [key: string]: unknown;
}

export interface Telemetry {
  battery?: number;
  charging?: boolean;
  temperatureC?: number;
  network?: string;
  storageFreeMb?: number;
  ramFreeMb?: number;
  screenOn?: boolean;
  foregroundApp?: string;
  masterActive?: boolean;
  [key: string]: unknown;
}

interface PendingCall {
  resolve: (value: ToolResultPayload) => void;
  timer: NodeJS.Timeout;
  startedAt: number;
  tool: string;
  args: Record<string, unknown>;
  source: "mcp" | "rest" | "dashboard";
}

const MAX_AUDIT = 200;

export class PhoneBridge {
  private ws: WebSocket | null = null;
  private connectedAt: number | null = null;
  private lastSeenAt: number | null = null;
  private device: DeviceInfo = {};
  private telemetry: Telemetry = {};
  private tools: ToolDefinition[] = [...DEFAULT_TOOLS];
  private pending = new Map<string, PendingCall>();
  private audit: AuditEntry[] = [];
  private pingTimer: NodeJS.Timeout | null = null;
  private recentNotifications: unknown[] = [];

  attach(ws: WebSocket): void {
    if (this.ws && this.ws !== ws) {
      try {
        this.ws.close(1000, "Replaced by newer phone connection");
      } catch {
        // ignore
      }
    }
    this.ws = ws;
    this.connectedAt = Date.now();
    this.lastSeenAt = Date.now();

    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === this.ws.OPEN) {
        this.sendJson({ type: "ping", ts: Date.now() });
      }
    }, 20_000);

    ws.on("message", (raw) => this.handleMessage(ws, raw.toString("utf8")));
    ws.on("close", () => this.handleClose(ws));
    ws.on("error", (err) => {
      console.error("[bridge] WebSocket error:", err.message);
    });
  }

  private handleClose(ws: WebSocket): void {
    if (this.ws !== ws) return;
    this.ws = null;
    this.connectedAt = null;
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    for (const [id, pending] of this.pending.entries()) {
      clearTimeout(pending.timer);
      const durationMs = Date.now() - pending.startedAt;
      const error = "Phone disconnected before finishing tool call";
      this.pushAudit({
        id,
        ts: Date.now(),
        source: pending.source,
        tool: pending.tool,
        args: pending.args,
        ok: false,
        durationMs,
        error,
      });
      pending.resolve({ ok: false, error, durationMs });
    }
    this.pending.clear();
    console.log("[bridge] Phone disconnected");
  }

  private handleMessage(ws: WebSocket, raw: string): void {
    if (this.ws !== ws) return;
    this.lastSeenAt = Date.now();
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    switch (msg.type) {
      case "hello": {
        if (msg.device && typeof msg.device === "object") {
          this.device = msg.device as DeviceInfo;
        }
        if (Array.isArray(msg.tools) && msg.tools.length > 0) {
          this.mergeTools(msg.tools as ToolDefinition[]);
        }
        console.log(
          `[bridge] Phone connected: ${this.device.manufacturer ?? ""} ${this.device.model ?? "Android"} (tools=${this.tools.length})`,
        );
        this.sendJson({ type: "hello_ack", serverTime: Date.now(), version: "1.0.0" });
        break;
      }
      case "heartbeat": {
        if (msg.telemetry && typeof msg.telemetry === "object") {
          this.telemetry = msg.telemetry as Telemetry;
        }
        if (msg.device && typeof msg.device === "object") {
          this.device = { ...this.device, ...(msg.device as DeviceInfo) };
        }
        break;
      }
      case "event": {
        if (msg.event === "notification" && msg.data) {
          this.recentNotifications.unshift(msg.data);
          if (this.recentNotifications.length > 50) {
            this.recentNotifications.length = 50;
          }
        }
        break;
      }
      case "tool_result": {
        const id = typeof msg.id === "string" ? msg.id : "";
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);
        clearTimeout(pending.timer);
        const durationMs =
          typeof msg.durationMs === "number" ? msg.durationMs : Date.now() - pending.startedAt;
        const ok = Boolean(msg.ok);
        const content = Array.isArray(msg.content) ? (msg.content as ContentBlock[]) : undefined;
        const error = typeof msg.error === "string" ? msg.error : undefined;

        const firstText = content?.find((c) => c.type === "text")?.text;
        const hasImage = content?.some((c) => c.type === "image");
        const summary = ok
          ? hasImage
            ? `[image] ${firstText ? firstText.slice(0, 120) : ""}`.trim()
            : (firstText ?? "ok").slice(0, 180)
          : error;

        this.pushAudit({
          id,
          ts: Date.now(),
          source: pending.source,
          tool: pending.tool,
          args: pending.args,
          ok,
          durationMs,
          error,
          summary,
        });

        pending.resolve({ ok, content, error, durationMs });
        break;
      }
      default:
        break;
    }
  }

  private mergeTools(incoming: ToolDefinition[]): void {
    const map = new Map<string, ToolDefinition>();
    for (const t of DEFAULT_TOOLS) map.set(t.name, t);
    for (const t of incoming) {
      if (t && typeof t.name === "string") {
        map.set(t.name, {
          name: t.name,
          description: t.description ?? "",
          category: t.category ?? "system",
          risky: Boolean(t.risky),
          inputSchema: t.inputSchema ?? { type: "object", properties: {} },
        });
      }
    }
    this.tools = Array.from(map.values());
  }

  private sendJson(payload: unknown): boolean {
    if (!this.ws || this.ws.readyState !== this.ws.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  private pushAudit(entry: AuditEntry): void {
    this.audit.unshift(entry);
    if (this.audit.length > MAX_AUDIT) {
      this.audit.length = MAX_AUDIT;
    }
  }

  isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === this.ws.OPEN);
  }

  getTools(): ToolDefinition[] {
    return this.tools;
  }

  getAudit(limit = 100): AuditEntry[] {
    return this.audit.slice(0, limit);
  }

  getStatus() {
    return {
      connected: this.isConnected(),
      connectedAt: this.connectedAt,
      lastSeenAt: this.lastSeenAt,
      pendingCalls: this.pending.size,
      toolCount: this.tools.length,
      device: this.device,
      telemetry: this.telemetry,
      recentNotifications: this.recentNotifications.slice(0, 15),
    };
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    source: "mcp" | "rest" | "dashboard",
    timeoutMs = 60_000,
  ): Promise<ToolResultPayload> {
    const id = randomUUID();
    const startedAt = Date.now();

    if (!this.isConnected()) {
      const error = "Android companion phone is offline or Master Switch is stopped.";
      this.pushAudit({
        id,
        ts: Date.now(),
        source,
        tool: name,
        args,
        ok: false,
        durationMs: 0,
        error,
      });
      return { ok: false, error, durationMs: 0 };
    }

    // No action lock: raw parallel execution per design decision.
    return new Promise<ToolResultPayload>((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        const durationMs = Date.now() - startedAt;
        const error = `Tool '${name}' timed out after ${Math.round(timeoutMs / 1000)}s`;
        this.pushAudit({
          id,
          ts: Date.now(),
          source,
          tool: name,
          args,
          ok: false,
          durationMs,
          error,
        });
        resolve({ ok: false, error, durationMs });
      }, timeoutMs);

      this.pending.set(id, { resolve, timer, startedAt, tool: name, args, source });
      const sent = this.sendJson({
        type: "tool_call",
        id,
        name,
        arguments: args,
        source,
        timeoutMs,
      });

      if (!sent) {
        clearTimeout(timer);
        this.pending.delete(id);
        const error = "Failed to send tool call over WebSocket.";
        this.pushAudit({ id, ts: Date.now(), source, tool: name, args, ok: false, durationMs: 0, error });
        resolve({ ok: false, error, durationMs: 0 });
      }
    });
  }
}
