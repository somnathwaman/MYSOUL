import type { ContentBlock, ToolResultPayload } from "./bridge.js";
import type { GmailManager } from "./gmail.js";

const YT_API = "https://www.googleapis.com/youtube/v3";
const YT_UPLOAD_API = "https://www.googleapis.com/upload/youtube/v3";
const YT_ANALYTICS_API = "https://youtubeanalytics.googleapis.com/v2/reports";

const HANDLED_TOOLS = new Set([
  "youtube_channel_by_handle",
  "youtube_videos_list",
  "youtube_video_get",
  "youtube_video_update",
  "youtube_video_delete",
  "youtube_video_upload",
  "youtube_thumbnail_set",
  "youtube_playlist_create",
  "youtube_playlist_update",
  "youtube_playlist_delete",
  "youtube_playlist_items_list",
  "youtube_playlist_item_add",
  "youtube_playlist_item_remove",
  "youtube_comments_list",
  "youtube_comment_reply",
  "youtube_comment_post",
  "youtube_comment_moderate",
  "youtube_comment_delete",
  "youtube_captions_list",
  "youtube_rate_video",
  "youtube_analytics_report",
  "youtube_top_videos",
  "youtube_traffic_sources",
]);

export class YouTubeManager {
  constructor(private readonly google: GmailManager) {}

  isYouTubeTool(name: string): boolean {
    return HANDLED_TOOLS.has(name);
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
    const { email, token } = await this.google.getAuthorizedAccount(optStr(args.account));

    switch (name) {
      case "youtube_channel_by_handle": {
        const handle = optStr(args.handle);
        const channelId = optStr(args.channelId);
        if (!handle && !channelId) throw new Error("Provide handle (e.g. @roboticswithomsir) or channelId");
        const params = new URLSearchParams({ part: "snippet,statistics,contentDetails" });
        if (channelId) params.set("id", channelId);
        else params.set("forHandle", handle!.startsWith("@") ? handle! : `@${handle}`);
        const res = await this.req(token, "GET", `${YT_API}/channels?${params.toString()}`);
        return { account: email, items: res.items ?? [] };
      }

      case "youtube_videos_list": {
        const maxResults = Math.min(50, Math.max(1, Number(args.maxResults ?? 20)));
        const ch = await this.req(token, "GET", `${YT_API}/channels?part=id,snippet,contentDetails&mine=true`);
        const channel = ((ch.items as Array<Record<string, unknown>>) ?? [])[0];
        if (!channel) throw new Error("No YouTube channel found for this Google account");
        const uploadsId = ((channel.contentDetails as { relatedPlaylists?: { uploads?: string } })?.relatedPlaylists?.uploads) ?? "";
        if (!uploadsId) return { account: email, videos: [] };

        const params = new URLSearchParams({
          part: "snippet,contentDetails,status",
          playlistId: uploadsId,
          maxResults: String(maxResults),
        });
        if (optStr(args.pageToken)) params.set("pageToken", optStr(args.pageToken)!);
        const pl = await this.req(token, "GET", `${YT_API}/playlistItems?${params.toString()}`);
        const items = (pl.items as Array<{ contentDetails?: { videoId?: string } }>) ?? [];
        const ids = items.map((x) => x.contentDetails?.videoId).filter((x): x is string => Boolean(x));
        if (ids.length === 0) return { account: email, channelId: channel.id, videos: [] };

        const vids = await this.req(
          token,
          "GET",
          `${YT_API}/videos?part=snippet,statistics,contentDetails,status&id=${enc(ids.join(","))}`,
        );
        return {
          account: email,
          channelId: channel.id,
          channelTitle: (channel.snippet as { title?: string })?.title ?? "",
          nextPageToken: pl.nextPageToken ?? null,
          videos: ((vids.items as Array<Record<string, unknown>>) ?? []).map(simplifyVideo),
        };
      }

      case "youtube_video_get": {
        const ids = Array.isArray(args.videoIds)
          ? args.videoIds.map(String).filter(Boolean)
          : optStr(args.videoId)
            ? [optStr(args.videoId)!]
            : [];
        if (ids.length === 0) throw new Error("Provide videoId or videoIds[]");
        const vids = await this.req(
          token,
          "GET",
          `${YT_API}/videos?part=snippet,statistics,contentDetails,status&id=${enc(ids.join(","))}`,
        );
        return {
          account: email,
          videos: ((vids.items as Array<Record<string, unknown>>) ?? []).map(simplifyVideo),
        };
      }

      case "youtube_video_update": {
        const videoId = reqStr(args, "videoId");
        const curRes = await this.req(token, "GET", `${YT_API}/videos?part=snippet,status&id=${enc(videoId)}`);
        const cur = ((curRes.items as Array<Record<string, unknown>>) ?? [])[0];
        if (!cur) throw new Error(`Video '${videoId}' not found`);

        const curSnippet = (cur.snippet as Record<string, unknown>) ?? {};
        const curStatus = (cur.status as Record<string, unknown>) ?? {};

        const newSnippet: Record<string, unknown> = {
          title: optStr(args.title) ?? curSnippet.title,
          description: args.description !== undefined ? String(args.description) : curSnippet.description,
          categoryId: optStr(args.categoryId) ?? curSnippet.categoryId ?? "22",
        };
        if (Array.isArray(args.tags)) newSnippet.tags = args.tags.map(String);
        else if (curSnippet.tags) newSnippet.tags = curSnippet.tags;
        if (optStr(args.defaultLanguage)) newSnippet.defaultLanguage = optStr(args.defaultLanguage);

        const newStatus: Record<string, unknown> = {
          privacyStatus: optStr(args.privacyStatus) ?? curStatus.privacyStatus,
        };
        if (typeof args.madeForKids === "boolean") newStatus.selfDeclaredMadeForKids = args.madeForKids;

        const updated = await this.req(token, "PUT", `${YT_API}/videos?part=snippet,status`, {
          id: videoId,
          snippet: newSnippet,
          status: newStatus,
        });
        return { account: email, updated: true, video: simplifyVideo(updated) };
      }

      case "youtube_video_delete": {
        const videoId = reqStr(args, "videoId");
        const dryRun = args.dryRun !== false;
        if (dryRun) {
          const info = await this.req(token, "GET", `${YT_API}/videos?part=snippet,statistics&id=${enc(videoId)}`);
          const v = ((info.items as Array<Record<string, unknown>>) ?? [])[0];
          return { account: email, dryRun: true, videoId, video: v ? simplifyVideo(v) : null };
        }
        await this.req(token, "DELETE", `${YT_API}/videos?id=${enc(videoId)}`);
        return { account: email, dryRun: false, deleted: true, videoId };
      }

      case "youtube_video_upload": {
        const title = reqStr(args, "title");
        const description = typeof args.description === "string" ? args.description : "";
        const tags = Array.isArray(args.tags) ? args.tags.map(String) : [];
        const categoryId = optStr(args.categoryId) ?? "22";
        const privacyStatus = optStr(args.privacyStatus) ?? "private";
        const mimeType = optStr(args.mimeType) ?? "video/mp4";

        let videoBuf: Buffer;
        if (optStr(args.videoBase64)) {
          videoBuf = Buffer.from(optStr(args.videoBase64)!, "base64");
        } else if (optStr(args.videoUrl)) {
          const dl = await fetch(optStr(args.videoUrl)!);
          if (!dl.ok) throw new Error(`Failed downloading videoUrl (${dl.status})`);
          videoBuf = Buffer.from(await dl.arrayBuffer());
        } else {
          throw new Error("Provide videoBase64 or videoUrl");
        }

        const meta = {
          snippet: { title, description, tags, categoryId },
          status: {
            privacyStatus,
            ...(typeof args.madeForKids === "boolean" ? { selfDeclaredMadeForKids: args.madeForKids } : {}),
          },
        };

        const initRes = await fetch(`${YT_UPLOAD_API}/videos?uploadType=resumable&part=snippet,status`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Type": mimeType,
            "X-Upload-Content-Length": String(videoBuf.length),
          },
          body: JSON.stringify(meta),
        });
        if (!initRes.ok) {
          throw new Error(`YouTube upload init ${initRes.status}: ${(await initRes.text()).slice(0, 300)}`);
        }
        const uploadUrl = initRes.headers.get("location");
        if (!uploadUrl) throw new Error("YouTube upload did not return a resumable upload Location header");

        const putRes = await fetch(uploadUrl, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": mimeType,
            "Content-Length": String(videoBuf.length),
          },
          body: new Uint8Array(videoBuf),
        });
        const putRaw = await putRes.text();
        if (!putRes.ok) {
          throw new Error(`YouTube upload PUT ${putRes.status}: ${putRaw.slice(0, 300)}`);
        }
        const uploaded = JSON.parse(putRaw) as Record<string, unknown>;
        return { account: email, uploaded: true, video: simplifyVideo(uploaded) };
      }

      case "youtube_thumbnail_set": {
        const videoId = reqStr(args, "videoId");
        const mimeType = optStr(args.mimeType) ?? "image/jpeg";
        let imgBuf: Buffer;
        if (optStr(args.imageBase64)) {
          imgBuf = Buffer.from(optStr(args.imageBase64)!, "base64");
        } else if (optStr(args.imageUrl)) {
          const dl = await fetch(optStr(args.imageUrl)!);
          if (!dl.ok) throw new Error(`Failed downloading imageUrl (${dl.status})`);
          imgBuf = Buffer.from(await dl.arrayBuffer());
        } else {
          throw new Error("Provide imageBase64 or imageUrl");
        }
        const res = await fetch(`${YT_UPLOAD_API}/thumbnails/set?videoId=${enc(videoId)}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": mimeType,
            "Content-Length": String(imgBuf.length),
          },
          body: new Uint8Array(imgBuf),
        });
        const raw = await res.text();
        if (!res.ok) throw new Error(`YouTube thumbnail ${res.status}: ${raw.slice(0, 300)}`);
        return { account: email, updated: true, videoId, result: JSON.parse(raw) };
      }

      case "youtube_playlist_create": {
        const res = await this.req(token, "POST", `${YT_API}/playlists?part=snippet,status`, {
          snippet: {
            title: reqStr(args, "title"),
            description: typeof args.description === "string" ? args.description : "",
          },
          status: { privacyStatus: optStr(args.privacyStatus) ?? "private" },
        });
        return { account: email, created: true, playlistId: res.id, ...res };
      }

      case "youtube_playlist_update": {
        const playlistId = reqStr(args, "playlistId");
        const curRes = await this.req(token, "GET", `${YT_API}/playlists?part=snippet,status&id=${enc(playlistId)}`);
        const cur = ((curRes.items as Array<Record<string, unknown>>) ?? [])[0];
        if (!cur) throw new Error(`Playlist '${playlistId}' not found`);
        const sn = (cur.snippet as Record<string, unknown>) ?? {};
        const st = (cur.status as Record<string, unknown>) ?? {};
        const res = await this.req(token, "PUT", `${YT_API}/playlists?part=snippet,status`, {
          id: playlistId,
          snippet: {
            title: optStr(args.title) ?? sn.title,
            description: args.description !== undefined ? String(args.description) : sn.description,
          },
          status: {
            privacyStatus: optStr(args.privacyStatus) ?? st.privacyStatus,
          },
        });
        return { account: email, updated: true, playlistId: res.id, ...res };
      }

      case "youtube_playlist_delete": {
        const playlistId = reqStr(args, "playlistId");
        await this.req(token, "DELETE", `${YT_API}/playlists?id=${enc(playlistId)}`);
        return { account: email, deleted: true, playlistId };
      }

      case "youtube_playlist_items_list": {
        const playlistId = reqStr(args, "playlistId");
        const maxResults = Math.min(50, Math.max(1, Number(args.maxResults ?? 25)));
        const params = new URLSearchParams({
          part: "snippet,contentDetails",
          playlistId,
          maxResults: String(maxResults),
        });
        if (optStr(args.pageToken)) params.set("pageToken", optStr(args.pageToken)!);
        const res = await this.req(token, "GET", `${YT_API}/playlistItems?${params.toString()}`);
        const items = ((res.items as Array<Record<string, unknown>>) ?? []).map((it) => {
          const sn = (it.snippet as Record<string, unknown>) ?? {};
          const cd = (it.contentDetails as Record<string, unknown>) ?? {};
          return {
            playlistItemId: it.id,
            videoId: cd.videoId ?? "",
            title: sn.title ?? "",
            position: sn.position ?? 0,
            publishedAt: sn.publishedAt ?? "",
          };
        });
        return { account: email, playlistId, nextPageToken: res.nextPageToken ?? null, items };
      }

      case "youtube_playlist_item_add": {
        const playlistId = reqStr(args, "playlistId");
        const videoId = reqStr(args, "videoId");
        const snippet: Record<string, unknown> = {
          playlistId,
          resourceId: { kind: "youtube#video", videoId },
        };
        if (typeof args.position === "number") snippet.position = args.position;
        const res = await this.req(token, "POST", `${YT_API}/playlistItems?part=snippet`, { snippet });
        return { account: email, added: true, playlistItemId: res.id, playlistId, videoId };
      }

      case "youtube_playlist_item_remove": {
        const playlistItemId = reqStr(args, "playlistItemId");
        await this.req(token, "DELETE", `${YT_API}/playlistItems?id=${enc(playlistItemId)}`);
        return { account: email, removed: true, playlistItemId };
      }

      case "youtube_comments_list": {
        const maxResults = Math.min(100, Math.max(1, Number(args.maxResults ?? 20)));
        const params = new URLSearchParams({
          part: "snippet,replies",
          maxResults: String(maxResults),
          order: optStr(args.order) ?? "time",
        });
        if (optStr(args.videoId)) {
          params.set("videoId", optStr(args.videoId)!);
        } else if (args.allOnChannel === true || optStr(args.channelId)) {
          let chId = optStr(args.channelId);
          if (!chId) {
            const ch = await this.req(token, "GET", `${YT_API}/channels?part=id&mine=true`);
            chId = String(((ch.items as Array<{ id?: string }>) ?? [])[0]?.id ?? "");
          }
          if (!chId) throw new Error("Could not resolve channelId");
          params.set("allThreadsRelatedToChannelId", chId);
        } else {
          throw new Error("Provide videoId, channelId, or allOnChannel=true");
        }
        if (optStr(args.pageToken)) params.set("pageToken", optStr(args.pageToken)!);
        const res = await this.req(token, "GET", `${YT_API}/commentThreads?${params.toString()}`);
        const threads = ((res.items as Array<Record<string, unknown>>) ?? []).map((t) => {
          const sn = (t.snippet as Record<string, unknown>) ?? {};
          const top = ((sn.topLevelComment as { id?: string; snippet?: Record<string, unknown> }) ?? {});
          const ts = top.snippet ?? {};
          return {
            threadId: t.id,
            commentId: top.id ?? "",
            videoId: sn.videoId ?? "",
            author: ts.authorDisplayName ?? "",
            text: ts.textDisplay ?? ts.textOriginal ?? "",
            likeCount: ts.likeCount ?? 0,
            publishedAt: ts.publishedAt ?? "",
            totalReplyCount: sn.totalReplyCount ?? 0,
          };
        });
        return { account: email, nextPageToken: res.nextPageToken ?? null, comments: threads };
      }

      case "youtube_comment_reply": {
        const res = await this.req(token, "POST", `${YT_API}/comments?part=snippet`, {
          snippet: {
            parentId: reqStr(args, "parentId"),
            textOriginal: reqStr(args, "text"),
          },
        });
        return { account: email, replied: true, commentId: res.id, ...res };
      }

      case "youtube_comment_post": {
        const res = await this.req(token, "POST", `${YT_API}/commentThreads?part=snippet`, {
          snippet: {
            videoId: reqStr(args, "videoId"),
            topLevelComment: {
              snippet: { textOriginal: reqStr(args, "text") },
            },
          },
        });
        return { account: email, posted: true, threadId: res.id, ...res };
      }

      case "youtube_comment_moderate": {
        const commentId = reqStr(args, "commentId");
        const status = reqStr(args, "moderationStatus");
        const params = new URLSearchParams({ id: commentId, moderationStatus: status });
        if (typeof args.banAuthor === "boolean") params.set("banAuthor", String(args.banAuthor));
        await this.req(token, "POST", `${YT_API}/comments/setModerationStatus?${params.toString()}`);
        return { account: email, moderated: true, commentId, moderationStatus: status };
      }

      case "youtube_comment_delete": {
        const commentId = reqStr(args, "commentId");
        await this.req(token, "DELETE", `${YT_API}/comments?id=${enc(commentId)}`);
        return { account: email, deleted: true, commentId };
      }

      case "youtube_captions_list": {
        const videoId = reqStr(args, "videoId");
        const res = await this.req(token, "GET", `${YT_API}/captions?part=snippet&videoId=${enc(videoId)}`);
        return { account: email, videoId, captions: res.items ?? [] };
      }

      case "youtube_rate_video": {
        const videoId = reqStr(args, "videoId");
        const rating = optStr(args.rating) ?? "like";
        await this.req(token, "POST", `${YT_API}/videos/rate?id=${enc(videoId)}&rating=${enc(rating)}`);
        return { account: email, videoId, rating };
      }

      // ---- YOUTUBE ANALYTICS API v2 ----
      case "youtube_analytics_report": {
        const { startDate, endDate } = defaultDateRange(args);
        const params = new URLSearchParams({
          ids: optStr(args.ids) ?? "channel==MINE",
          startDate,
          endDate,
          metrics: optStr(args.metrics) ?? "views,estimatedMinutesWatched,averageViewDuration,likes,subscribersGained,subscribersLost",
        });
        if (optStr(args.dimensions)) params.set("dimensions", optStr(args.dimensions)!);
        if (optStr(args.filters)) params.set("filters", optStr(args.filters)!);
        if (optStr(args.sort)) params.set("sort", optStr(args.sort)!);
        if (typeof args.maxResults === "number") params.set("maxResults", String(Math.min(200, Math.max(1, args.maxResults))));
        const res = await this.req(token, "GET", `${YT_ANALYTICS_API}?${params.toString()}`);
        return { account: email, startDate, endDate, ...res };
      }

      case "youtube_top_videos": {
        const { startDate, endDate } = defaultDateRange(args);
        const maxResults = Math.min(50, Math.max(1, Number(args.maxResults ?? 10)));
        const params = new URLSearchParams({
          ids: "channel==MINE",
          startDate,
          endDate,
          dimensions: "video",
          metrics: "views,estimatedMinutesWatched,averageViewDuration,likes,comments,subscribersGained",
          sort: optStr(args.sort) ?? "-views",
          maxResults: String(maxResults),
        });
        const res = await this.req(token, "GET", `${YT_ANALYTICS_API}?${params.toString()}`);
        return { account: email, startDate, endDate, ...res };
      }

      case "youtube_traffic_sources": {
        const { startDate, endDate } = defaultDateRange(args);
        const params = new URLSearchParams({
          ids: "channel==MINE",
          startDate,
          endDate,
          dimensions: "insightTrafficSourceType",
          metrics: "views,estimatedMinutesWatched",
          sort: "-views",
        });
        if (optStr(args.videoId)) params.set("filters", `video==${optStr(args.videoId)}`);
        const res = await this.req(token, "GET", `${YT_ANALYTICS_API}?${params.toString()}`);
        return { account: email, startDate, endDate, ...res };
      }

      default:
        throw new Error(`Unknown YouTube tool: ${name}`);
    }
  }

  private async req(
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
        const needed = url.includes("youtubeanalytics.googleapis.com")
          ? "yt-analytics.readonly"
          : "youtube.force-ssl";
        throw new Error(`YouTube API 403 (missing ${needed} scope): Click '+ Connect Google' in /dashboard to grant updated YouTube scopes. (${msg})`);
      }
      throw new Error(`YouTube API ${res.status}: ${msg}`);
    }
    return parsed;
  }
}

function enc(s: string): string {
  return encodeURIComponent(s);
}

function optStr(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function reqStr(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || !v.trim()) throw new Error(`'${key}' is required`);
  return v.trim();
}

function defaultDateRange(args: Record<string, unknown>): { startDate: string; endDate: string } {
  const now = new Date();
  const end = optStr(args.endDate) ?? now.toISOString().slice(0, 10);
  const start = optStr(args.startDate) ?? new Date(now.getTime() - 28 * 86_400_000).toISOString().slice(0, 10);
  return { startDate: start, endDate: end };
}

function simplifyVideo(v: Record<string, unknown>) {
  const sn = (v.snippet as Record<string, unknown>) ?? {};
  const st = (v.statistics as Record<string, unknown>) ?? {};
  const cd = (v.contentDetails as Record<string, unknown>) ?? {};
  const status = (v.status as Record<string, unknown>) ?? {};
  return {
    id: v.id ?? "",
    title: sn.title ?? "",
    description: typeof sn.description === "string" ? sn.description.slice(0, 500) : "",
    publishedAt: sn.publishedAt ?? "",
    tags: sn.tags ?? [],
    duration: cd.duration ?? "",
    privacyStatus: status.privacyStatus ?? "",
    views: Number(st.viewCount ?? 0),
    likes: Number(st.likeCount ?? 0),
    comments: Number(st.commentCount ?? 0),
    url: v.id ? `https://youtu.be/${v.id}` : "",
  };
}
