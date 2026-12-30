import type { ContentBlock, ToolResultPayload } from "./bridge.js";
import type { GmailManager } from "./gmail.js";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const FILE_FIELDS = "id,name,mimeType,size,parents,webViewLink,createdTime,modifiedTime,starred,trashed,shared,description";

const EXPORT_MIME_MAP: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
  "application/vnd.google-apps.drawing": "image/svg+xml",
};

export class DriveManager {
  constructor(private readonly google: GmailManager) {}

  isDriveTool(name: string): boolean {
    return name.startsWith("drive_");
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResultPayload> {
    const started = Date.now();
    try {
      const data = await this.executeTool(name, args);
      const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
      const content: ContentBlock[] = [{ type: "text", text }];
      return { ok: true, content, durationMs: Date.now() - started };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - started,
      };
    }
  }

  private async executeTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const { email, alias, token } = await this.google.getAuthorizedAccount(
      typeof args.account === "string" ? args.account : undefined,
    );

    switch (name) {
      case "drive_about": {
        const res = await this.apiJson(token, "GET", `${DRIVE_API}/about?fields=user,storageQuota`);
        return { account: email, alias, ...res };
      }

      case "drive_search": {
        const clauses: string[] = [];
        if (typeof args.q === "string" && args.q.trim()) clauses.push(`(${args.q.trim()})`);
        if (typeof args.folderId === "string" && args.folderId.trim()) {
          clauses.push(`'${escapeDriveQuery(args.folderId.trim())}' in parents`);
        }
        if (typeof args.mimeType === "string" && args.mimeType.trim()) {
          clauses.push(`mimeType = '${escapeDriveQuery(args.mimeType.trim())}'`);
        }
        if (args.includeTrashed !== true && !(typeof args.q === "string" && args.q.includes("trashed"))) {
          clauses.push("trashed = false");
        }
        const params = new URLSearchParams({
          pageSize: String(Math.min(100, Math.max(1, Number(args.pageSize ?? 30)))),
          fields: `nextPageToken,files(${FILE_FIELDS})`,
          supportsAllDrives: "true",
          includeItemsFromAllDrives: "true",
        });
        if (clauses.length > 0) params.set("q", clauses.join(" and "));
        if (typeof args.pageToken === "string" && args.pageToken.trim()) params.set("pageToken", args.pageToken.trim());
        if (typeof args.orderBy === "string" && args.orderBy.trim()) params.set("orderBy", args.orderBy.trim());
        const res = await this.apiJson(token, "GET", `${DRIVE_API}/files?${params.toString()}`);
        return { account: email, ...res };
      }

      case "drive_file_get": {
        const fileId = requireString(args, "fileId");
        const res = await this.apiJson(
          token,
          "GET",
          `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FILE_FIELDS)}&supportsAllDrives=true`,
        );
        return { account: email, ...res };
      }

      case "drive_read_text": {
        const fileId = requireString(args, "fileId");
        const meta = (await this.apiJson(
          token,
          "GET",
          `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`,
        )) as { id: string; name: string; mimeType: string; size?: string };

        const maxBytes = Math.min(5 * 1024 * 1024, Math.max(1024, Number(args.maxBytes ?? 512 * 1024)));
        const exportMime =
          (typeof args.exportMimeType === "string" && args.exportMimeType.trim()) ||
          EXPORT_MIME_MAP[meta.mimeType];

        const url = exportMime
          ? `${DRIVE_API}/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(exportMime)}`
          : `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;

        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) {
          throw new Error(`Drive API ${res.status}: ${(await res.text()).slice(0, 300)}`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        const truncated = buf.length > maxBytes;
        return {
          account: email,
          id: meta.id,
          name: meta.name,
          mimeType: meta.mimeType,
          exportedAs: exportMime ?? null,
          bytes: buf.length,
          truncated,
          content: buf.subarray(0, maxBytes).toString("utf8"),
        };
      }

      case "drive_download": {
        const fileId = requireString(args, "fileId");
        const maxBytes = Math.min(10 * 1024 * 1024, Math.max(1024, Number(args.maxBytes ?? 5 * 1024 * 1024)));
        const meta = (await this.apiJson(
          token,
          "GET",
          `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`,
        )) as { id: string; name: string; mimeType: string; size?: string };
        const res = await fetch(
          `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!res.ok) {
          throw new Error(`Drive API ${res.status}: ${(await res.text()).slice(0, 300)}`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > maxBytes) {
          throw new Error(`File size (${buf.length} bytes) exceeds maxBytes (${maxBytes}). Increase maxBytes (max 10 MB).`);
        }
        return {
          account: email,
          id: meta.id,
          name: meta.name,
          mimeType: meta.mimeType,
          bytes: buf.length,
          base64: buf.toString("base64"),
        };
      }

      case "drive_upload": {
        const fileName = requireString(args, "name");
        const contentRaw = typeof args.content === "string" ? args.content : "";
        const encoding = args.encoding === "base64" ? "base64" : "utf8";
        const mimeType = (typeof args.mimeType === "string" && args.mimeType.trim()) || "text/plain";
        const meta: Record<string, unknown> = { name: fileName, mimeType };
        if (typeof args.parentId === "string" && args.parentId.trim()) meta.parents = [args.parentId.trim()];
        if (typeof args.description === "string") meta.description = args.description;
        if (typeof args.convertToMimeType === "string" && args.convertToMimeType.trim()) {
          meta.mimeType = args.convertToMimeType.trim();
        }
        const dataBuf = Buffer.from(contentRaw, encoding);
        const created = await this.multipartUpload(token, meta, mimeType, dataBuf);
        return { account: email, uploaded: true, ...created };
      }

      case "drive_update": {
        const fileId = requireString(args, "fileId");
        const meta: Record<string, unknown> = {};
        if (typeof args.name === "string" && args.name.trim()) meta.name = args.name.trim();
        if (typeof args.description === "string") meta.description = args.description;
        if (typeof args.starred === "boolean") meta.starred = args.starred;
        if (typeof args.trashed === "boolean") meta.trashed = args.trashed;

        const params = new URLSearchParams({ fields: FILE_FIELDS, supportsAllDrives: "true" });
        if (typeof args.addParents === "string" && args.addParents.trim()) params.set("addParents", args.addParents.trim());
        if (typeof args.removeParents === "string" && args.removeParents.trim()) {
          params.set("removeParents", args.removeParents.trim());
        }

        const updated = await this.apiJson(
          token,
          "PATCH",
          `${DRIVE_API}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
          meta,
        );
        return { account: email, updated: true, ...updated };
      }

      case "drive_mkdir": {
        const folderName = requireString(args, "name");
        const meta: Record<string, unknown> = {
          name: folderName,
          mimeType: "application/vnd.google-apps.folder",
        };
        if (typeof args.parentId === "string" && args.parentId.trim()) meta.parents = [args.parentId.trim()];
        const created = await this.apiJson(
          token,
          "POST",
          `${DRIVE_API}/files?fields=${encodeURIComponent(FILE_FIELDS)}&supportsAllDrives=true`,
          meta,
        );
        return { account: email, created: true, ...created };
      }

      case "drive_copy": {
        const fileId = requireString(args, "fileId");
        const meta: Record<string, unknown> = {};
        if (typeof args.name === "string" && args.name.trim()) meta.name = args.name.trim();
        if (typeof args.parentId === "string" && args.parentId.trim()) meta.parents = [args.parentId.trim()];
        const copied = await this.apiJson(
          token,
          "POST",
          `${DRIVE_API}/files/${encodeURIComponent(fileId)}/copy?fields=${encodeURIComponent(FILE_FIELDS)}&supportsAllDrives=true`,
          meta,
        );
        return { account: email, copied: true, ...copied };
      }

      case "drive_trash": {
        const ids = requireStringArray(args, "fileIds");
        const permanent = args.permanent === true;
        const restore = args.restore === true;
        const dryRun = args.dryRun !== false;
        if (dryRun) {
          return { account: email, dryRun: true, permanent, restore, count: ids.length, fileIds: ids };
        }
        if (permanent) {
          await Promise.all(
            ids.map((id) =>
              this.apiJson(token, "DELETE", `${DRIVE_API}/files/${encodeURIComponent(id)}?supportsAllDrives=true`),
            ),
          );
          return { account: email, dryRun: false, permanent: true, deletedCount: ids.length };
        }
        await Promise.all(
          ids.map((id) =>
            this.apiJson(
              token,
              "PATCH",
              `${DRIVE_API}/files/${encodeURIComponent(id)}?supportsAllDrives=true`,
              { trashed: !restore },
            ),
          ),
        );
        return { account: email, dryRun: false, permanent: false, trashed: !restore, count: ids.length };
      }

      case "drive_share": {
        const fileId = requireString(args, "fileId");
        const type = typeof args.type === "string" ? args.type : args.emailAddress ? "user" : "anyone";
        const role = typeof args.role === "string" ? args.role : "reader";
        const body: Record<string, unknown> = { type, role };
        if (typeof args.emailAddress === "string" && args.emailAddress.trim()) {
          body.emailAddress = args.emailAddress.trim();
        }
        const sendNotify = args.sendNotificationEmail === true ? "true" : "false";
        const perm = await this.apiJson(
          token,
          "POST",
          `${DRIVE_API}/files/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=${sendNotify}&supportsAllDrives=true`,
          body,
        );
        return { account: email, shared: true, fileId, permission: perm };
      }

      case "drive_permissions_list": {
        const fileId = requireString(args, "fileId");
        const res = await this.apiJson(
          token,
          "GET",
          `${DRIVE_API}/files/${encodeURIComponent(fileId)}/permissions?fields=permissions(id,type,role,emailAddress,displayName)&supportsAllDrives=true`,
        );
        return { account: email, fileId, ...res };
      }

      case "drive_permission_delete": {
        const fileId = requireString(args, "fileId");
        const permissionId = requireString(args, "permissionId");
        await this.apiJson(
          token,
          "DELETE",
          `${DRIVE_API}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}?supportsAllDrives=true`,
        );
        return { account: email, removed: true, fileId, permissionId };
      }

      case "drive_shared_drives": {
        const res = await this.apiJson(token, "GET", `${DRIVE_API}/drives?pageSize=50`);
        return { account: email, ...res };
      }

      case "drive_empty_trash": {
        const dryRun = args.dryRun !== false;
        if (dryRun) {
          const preview = (await this.apiJson(
            token,
            "GET",
            `${DRIVE_API}/files?q=${encodeURIComponent("trashed = true")}&pageSize=50&fields=files(id,name,size)`,
          )) as { files?: Array<{ id: string; name: string; size?: string }> };
          return {
            account: email,
            dryRun: true,
            trashedPreviewCount: preview.files?.length ?? 0,
            sample: (preview.files ?? []).slice(0, 20),
          };
        }
        await this.apiJson(token, "DELETE", `${DRIVE_API}/files/trash`);
        return { account: email, dryRun: false, emptied: true };
      }

      default:
        throw new Error(`Unknown Drive tool: ${name}`);
    }
  }

  private async multipartUpload(
    token: string,
    meta: Record<string, unknown>,
    contentType: string,
    data: Buffer,
  ): Promise<Record<string, unknown>> {
    const boundary = `mysoul_${Date.now().toString(16)}`;
    const pre = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
      "utf8",
    );
    const post = Buffer.from(`\r\n--${boundary}--`, "utf8");
    const body = Buffer.concat([pre, data, post]);

    const res = await fetch(
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}&supportsAllDrives=true`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    const raw = await res.text();
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    if (!res.ok) {
      const errObj = parsed.error as { message?: string } | undefined;
      throw new Error(`Drive upload ${res.status}: ${errObj?.message ?? raw.slice(0, 300)}`);
    }
    return parsed;
  }

  private async apiJson(
    token: string,
    method: string,
    url: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 204) return {};
    const raw = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      parsed = { raw };
    }
    if (!res.ok) {
      const errObj = parsed.error as { message?: string } | undefined;
      const msg = errObj?.message ?? raw.slice(0, 300);
      if (res.status === 403 && msg.toLowerCase().includes("insufficient")) {
        throw new Error(
          `Drive API 403 (scope missing): Enable Google Drive API in Google Cloud Console and click '+ Connect / Reconnect Google' in /dashboard to grant Drive access.`,
        );
      }
      throw new Error(`Drive API ${res.status}: ${msg}`);
    }
    return parsed;
  }
}

function escapeDriveQuery(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function requireString(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || !v.trim()) throw new Error(`'${key}' is required`);
  return v.trim();
}

function requireStringArray(args: Record<string, unknown>, key: string): string[] {
  const v = args[key];
  if (!Array.isArray(v) || v.length === 0) throw new Error(`'${key}' non-empty array is required`);
  return v.map((x) => String(x).trim()).filter(Boolean);
}
