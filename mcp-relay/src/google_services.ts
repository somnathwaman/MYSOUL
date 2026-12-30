import type { ContentBlock, ToolResultPayload } from "./bridge.js";
import type { GmailManager } from "./gmail.js";

const PREFIXES = ["gcal_", "gcontacts_", "gtasks_", "gdocs_", "gsheets_", "gslides_", "youtube_"];

export class GoogleServicesManager {
  constructor(private readonly google: GmailManager) {}

  isGoogleServiceTool(name: string): boolean {
    return PREFIXES.some((p) => name.startsWith(p));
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
    const { email, token } = await this.google.getAuthorizedAccount(
      typeof args.account === "string" ? args.account : undefined,
    );

    // ---- GOOGLE CALENDAR ----
    if (name === "gcal_calendars_list") {
      const res = await this.req(token, "GET", "https://www.googleapis.com/calendar/v3/users/me/calendarList");
      return { account: email, items: res.items ?? [] };
    }
    if (name === "gcal_events_list") {
      const calId = optStr(args.calendarId) ?? "primary";
      const params = new URLSearchParams({
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: String(Math.min(100, Math.max(1, Number(args.maxResults ?? 25)))),
      });
      if (optStr(args.timeMin)) params.set("timeMin", optStr(args.timeMin)!);
      else if (!optStr(args.q)) params.set("timeMin", new Date().toISOString());
      if (optStr(args.timeMax)) params.set("timeMax", optStr(args.timeMax)!);
      if (optStr(args.q)) params.set("q", optStr(args.q)!);
      const res = await this.req(
        token,
        "GET",
        `https://www.googleapis.com/calendar/v3/calendars/${enc(calId)}/events?${params.toString()}`,
      );
      return { account: email, calendarId: calId, items: res.items ?? [] };
    }
    if (name === "gcal_event_create") {
      const calId = optStr(args.calendarId) ?? "primary";
      const body: Record<string, unknown> = {
        summary: reqStr(args, "summary"),
        start: parseCalTime(reqStr(args, "start"), optStr(args.timeZone)),
        end: parseCalTime(reqStr(args, "end"), optStr(args.timeZone)),
      };
      if (optStr(args.description)) body.description = optStr(args.description);
      if (optStr(args.location)) body.location = optStr(args.location);
      if (Array.isArray(args.attendees)) {
        body.attendees = args.attendees.map((e) => ({ email: String(e).trim() })).filter((a) => a.email);
      }
      const res = await this.req(
        token,
        "POST",
        `https://www.googleapis.com/calendar/v3/calendars/${enc(calId)}/events`,
        body,
      );
      return { account: email, created: true, ...res };
    }
    if (name === "gcal_event_update") {
      const calId = optStr(args.calendarId) ?? "primary";
      const eventId = reqStr(args, "eventId");
      const body: Record<string, unknown> = {};
      if (optStr(args.summary)) body.summary = optStr(args.summary);
      if (args.description !== undefined) body.description = String(args.description);
      if (args.location !== undefined) body.location = String(args.location);
      if (optStr(args.start)) body.start = parseCalTime(optStr(args.start)!, optStr(args.timeZone));
      if (optStr(args.end)) body.end = parseCalTime(optStr(args.end)!, optStr(args.timeZone));
      const res = await this.req(
        token,
        "PATCH",
        `https://www.googleapis.com/calendar/v3/calendars/${enc(calId)}/events/${enc(eventId)}`,
        body,
      );
      return { account: email, updated: true, ...res };
    }
    if (name === "gcal_event_delete") {
      const calId = optStr(args.calendarId) ?? "primary";
      const eventId = reqStr(args, "eventId");
      await this.req(
        token,
        "DELETE",
        `https://www.googleapis.com/calendar/v3/calendars/${enc(calId)}/events/${enc(eventId)}`,
      );
      return { account: email, deleted: true, calendarId: calId, eventId };
    }
    if (name === "gcal_freebusy") {
      const timeMin = reqStr(args, "timeMin");
      const timeMax = reqStr(args, "timeMax");
      const calIds = Array.isArray(args.calendarIds) && args.calendarIds.length > 0
        ? args.calendarIds.map(String)
        : ["primary"];
      const res = await this.req(token, "POST", "https://www.googleapis.com/calendar/v3/freeBusy", {
        timeMin,
        timeMax,
        items: calIds.map((id) => ({ id })),
      });
      return { account: email, ...res };
    }

    // ---- GOOGLE CONTACTS (PEOPLE API) ----
    if (name === "gcontacts_list") {
      const pageSize = Math.min(200, Math.max(1, Number(args.pageSize ?? 50)));
      const params = new URLSearchParams({
        personFields: "names,emailAddresses,phoneNumbers,organizations,biographies",
        pageSize: String(pageSize),
      });
      if (optStr(args.pageToken)) params.set("pageToken", optStr(args.pageToken)!);
      const res = await this.req(
        token,
        "GET",
        `https://people.googleapis.com/v1/people/me/connections?${params.toString()}`,
      );
      return {
        account: email,
        nextPageToken: res.nextPageToken ?? null,
        totalPeople: res.totalPeople ?? null,
        contacts: ((res.connections as Array<Record<string, unknown>>) ?? []).map(simplifyPerson),
      };
    }
    if (name === "gcontacts_search") {
      const q = reqStr(args, "query");
      const params = new URLSearchParams({
        query: q,
        readMask: "names,emailAddresses,phoneNumbers,organizations",
        pageSize: String(Math.min(30, Math.max(1, Number(args.pageSize ?? 15)))),
      });
      const res = await this.req(
        token,
        "GET",
        `https://people.googleapis.com/v1/people:searchContacts?${params.toString()}`,
      );
      const results = ((res.results as Array<{ person?: Record<string, unknown> }>) ?? [])
        .map((r) => (r.person ? simplifyPerson(r.person) : null))
        .filter(Boolean);
      return { account: email, count: results.length, contacts: results };
    }
    if (name === "gcontacts_create") {
      const body: Record<string, unknown> = {};
      const givenName = optStr(args.givenName) ?? "";
      const familyName = optStr(args.familyName) ?? "";
      if (givenName || familyName) body.names = [{ givenName, familyName }];
      if (optStr(args.phone)) body.phoneNumbers = [{ value: optStr(args.phone), type: "mobile" }];
      if (optStr(args.email)) body.emailAddresses = [{ value: optStr(args.email), type: "work" }];
      if (optStr(args.organization)) body.organizations = [{ name: optStr(args.organization) }];
      if (optStr(args.notes)) body.biographies = [{ value: optStr(args.notes) }];
      const res = await this.req(
        token,
        "POST",
        "https://people.googleapis.com/v1/people:createContact",
        body,
      );
      return { account: email, created: true, contact: simplifyPerson(res) };
    }
    if (name === "gcontacts_update") {
      const resourceName = reqStr(args, "resourceName");
      const cur = await this.req(
        token,
        "GET",
        `https://people.googleapis.com/v1/${resourceName}?personFields=names,emailAddresses,phoneNumbers,organizations`,
      );
      const body: Record<string, unknown> = { etag: cur.etag };
      const fields: string[] = [];
      if (args.givenName !== undefined || args.familyName !== undefined) {
        body.names = [{ givenName: String(args.givenName ?? ""), familyName: String(args.familyName ?? "") }];
        fields.push("names");
      }
      if (optStr(args.phone)) {
        body.phoneNumbers = [{ value: optStr(args.phone), type: "mobile" }];
        fields.push("phoneNumbers");
      }
      if (optStr(args.email)) {
        body.emailAddresses = [{ value: optStr(args.email), type: "work" }];
        fields.push("emailAddresses");
      }
      if (fields.length === 0) throw new Error("Provide givenName/familyName, phone, or email");
      const res = await this.req(
        token,
        "PATCH",
        `https://people.googleapis.com/v1/${resourceName}:updateContact?updatePersonFields=${fields.join(",")}`,
        body,
      );
      return { account: email, updated: true, contact: simplifyPerson(res) };
    }
    if (name === "gcontacts_delete") {
      const resourceName = reqStr(args, "resourceName");
      await this.req(token, "DELETE", `https://people.googleapis.com/v1/${resourceName}:deleteContact`);
      return { account: email, deleted: true, resourceName };
    }

    // ---- GOOGLE TASKS ----
    if (name === "gtasks_lists") {
      const res = await this.req(token, "GET", "https://tasks.googleapis.com/tasks/v1/users/@me/lists");
      return { account: email, lists: res.items ?? [] };
    }
    if (name === "gtasks_list") {
      const listId = optStr(args.tasklistId) ?? "@default";
      const params = new URLSearchParams({
        maxResults: String(Math.min(100, Math.max(1, Number(args.maxResults ?? 50)))),
        showCompleted: args.showCompleted === true ? "true" : "false",
      });
      const res = await this.req(
        token,
        "GET",
        `https://tasks.googleapis.com/tasks/v1/lists/${enc(listId)}/tasks?${params.toString()}`,
      );
      return { account: email, tasklistId: listId, tasks: res.items ?? [] };
    }
    if (name === "gtasks_create") {
      const listId = optStr(args.tasklistId) ?? "@default";
      const body: Record<string, unknown> = { title: reqStr(args, "title") };
      if (optStr(args.notes)) body.notes = optStr(args.notes);
      if (optStr(args.due)) body.due = optStr(args.due);
      const res = await this.req(
        token,
        "POST",
        `https://tasks.googleapis.com/tasks/v1/lists/${enc(listId)}/tasks`,
        body,
      );
      return { account: email, created: true, ...res };
    }
    if (name === "gtasks_update") {
      const listId = optStr(args.tasklistId) ?? "@default";
      const taskId = reqStr(args, "taskId");
      const body: Record<string, unknown> = {};
      if (optStr(args.title)) body.title = optStr(args.title);
      if (args.notes !== undefined) body.notes = String(args.notes);
      if (optStr(args.due)) body.due = optStr(args.due);
      if (optStr(args.status)) {
        const st = optStr(args.status);
        body.status = st;
        if (st === "completed") body.completed = new Date().toISOString();
        else if (st === "needsAction") body.completed = null;
      }
      const res = await this.req(
        token,
        "PATCH",
        `https://tasks.googleapis.com/tasks/v1/lists/${enc(listId)}/tasks/${enc(taskId)}`,
        body,
      );
      return { account: email, updated: true, ...res };
    }
    if (name === "gtasks_delete") {
      const listId = optStr(args.tasklistId) ?? "@default";
      const taskId = reqStr(args, "taskId");
      await this.req(
        token,
        "DELETE",
        `https://tasks.googleapis.com/tasks/v1/lists/${enc(listId)}/tasks/${enc(taskId)}`,
      );
      return { account: email, deleted: true, tasklistId: listId, taskId };
    }

    // ---- GOOGLE DOCS ----
    if (name === "gdocs_create") {
      const title = reqStr(args, "title");
      const doc = await this.req(token, "POST", "https://docs.googleapis.com/v1/documents", { title });
      const docId = String(doc.documentId ?? "");
      const initialText = optStr(args.text);
      if (initialText && docId) {
        await this.req(token, "POST", `https://docs.googleapis.com/v1/documents/${enc(docId)}:batchUpdate`, {
          requests: [{ insertText: { location: { index: 1 }, text: initialText } }],
        });
      }
      return { account: email, created: true, documentId: docId, title, url: `https://docs.google.com/document/d/${docId}/edit` };
    }
    if (name === "gdocs_read") {
      const docId = reqStr(args, "documentId");
      const doc = await this.req(token, "GET", `https://docs.googleapis.com/v1/documents/${enc(docId)}`);
      return {
        account: email,
        documentId: doc.documentId,
        title: doc.title,
        text: extractDocsText(doc),
      };
    }
    if (name === "gdocs_append") {
      const docId = reqStr(args, "documentId");
      const text = reqStr(args, "text");
      const doc = await this.req(token, "GET", `https://docs.googleapis.com/v1/documents/${enc(docId)}`);
      const bodyContent = ((doc.body as { content?: Array<{ endIndex?: number }> })?.content ?? []);
      const lastEnd = bodyContent.length > 0 ? (bodyContent[bodyContent.length - 1].endIndex ?? 2) : 2;
      const insertIndex = Math.max(1, lastEnd - 1);
      await this.req(token, "POST", `https://docs.googleapis.com/v1/documents/${enc(docId)}:batchUpdate`, {
        requests: [{ insertText: { location: { index: insertIndex }, text: `\n${text}` } }],
      });
      return { account: email, appended: true, documentId: docId };
    }

    // ---- GOOGLE SHEETS ----
    if (name === "gsheets_create") {
      const title = reqStr(args, "title");
      const sheetNames = Array.isArray(args.sheetNames) ? args.sheetNames.map(String).filter(Boolean) : [];
      const body: Record<string, unknown> = { properties: { title } };
      if (sheetNames.length > 0) {
        body.sheets = sheetNames.map((n) => ({ properties: { title: n } }));
      }
      const res = await this.req(token, "POST", "https://sheets.googleapis.com/v4/spreadsheets", body);
      return { account: email, created: true, spreadsheetId: res.spreadsheetId, title, spreadsheetUrl: res.spreadsheetUrl };
    }
    if (name === "gsheets_info") {
      const id = reqStr(args, "spreadsheetId");
      const res = await this.req(
        token,
        "GET",
        `https://sheets.googleapis.com/v4/spreadsheets/${enc(id)}?fields=spreadsheetId,properties.title,spreadsheetUrl,sheets.properties`,
      );
      return { account: email, ...res };
    }
    if (name === "gsheets_read") {
      const id = reqStr(args, "spreadsheetId");
      const range = reqStr(args, "range");
      const res = await this.req(
        token,
        "GET",
        `https://sheets.googleapis.com/v4/spreadsheets/${enc(id)}/values/${enc(range)}`,
      );
      return { account: email, ...res };
    }
    if (name === "gsheets_write") {
      const id = reqStr(args, "spreadsheetId");
      const range = reqStr(args, "range");
      const values = Array.isArray(args.values) ? args.values : [];
      const res = await this.req(
        token,
        "PUT",
        `https://sheets.googleapis.com/v4/spreadsheets/${enc(id)}/values/${enc(range)}?valueInputOption=USER_ENTERED`,
        { values },
      );
      return { account: email, ...res };
    }
    if (name === "gsheets_append") {
      const id = reqStr(args, "spreadsheetId");
      const range = reqStr(args, "range");
      const values = Array.isArray(args.values) ? args.values : [];
      const res = await this.req(
        token,
        "POST",
        `https://sheets.googleapis.com/v4/spreadsheets/${enc(id)}/values/${enc(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        { values },
      );
      return { account: email, ...res };
    }

    // ---- GOOGLE SLIDES ----
    if (name === "gslides_create") {
      const title = reqStr(args, "title");
      const res = await this.req(token, "POST", "https://slides.googleapis.com/v1/presentations", { title });
      const id = String(res.presentationId ?? "");
      return { account: email, created: true, presentationId: id, title, url: `https://docs.google.com/presentation/d/${id}/edit` };
    }
    if (name === "gslides_read") {
      const id = reqStr(args, "presentationId");
      const res = await this.req(token, "GET", `https://slides.googleapis.com/v1/presentations/${enc(id)}`);
      const slides = ((res.slides as Array<Record<string, unknown>>) ?? []).map((sl, idx) => ({
        index: idx + 1,
        objectId: sl.objectId,
        text: extractSlideText(sl),
      }));
      return { account: email, presentationId: res.presentationId, title: res.title, slideCount: slides.length, slides };
    }
    if (name === "gslides_add_slide") {
      const id = reqStr(args, "presentationId");
      const slideId = `slide_${Date.now().toString(36)}`;
      const titleText = optStr(args.title) ?? "";
      const bodyText = optStr(args.body) ?? "";
      const titlePhId = `${slideId}_title`;
      const bodyPhId = `${slideId}_body`;
      const requests: Array<Record<string, unknown>> = [
        {
          createSlide: {
            objectId: slideId,
            slideLayoutReference: { predefinedLayout: "TITLE_AND_BODY" },
            placeholderIdMappings: [
              { layoutPlaceholder: { type: "TITLE", index: 0 }, objectId: titlePhId },
              { layoutPlaceholder: { type: "BODY", index: 0 }, objectId: bodyPhId },
            ],
          },
        },
      ];
      if (titleText) requests.push({ insertText: { objectId: titlePhId, insertionIndex: 0, text: titleText } });
      if (bodyText) requests.push({ insertText: { objectId: bodyPhId, insertionIndex: 0, text: bodyText } });
      await this.req(token, "POST", `https://slides.googleapis.com/v1/presentations/${enc(id)}:batchUpdate`, { requests });
      return { account: email, added: true, presentationId: id, slideId };
    }

    // ---- YOUTUBE ----
    if (name === "youtube_channel") {
      const res = await this.req(
        token,
        "GET",
        "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true",
      );
      return { account: email, items: res.items ?? [] };
    }
    if (name === "youtube_playlists") {
      const maxResults = Math.min(50, Math.max(1, Number(args.maxResults ?? 25)));
      const res = await this.req(
        token,
        "GET",
        `https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=${maxResults}`,
      );
      return { account: email, items: res.items ?? [] };
    }
    if (name === "youtube_subscriptions") {
      const maxResults = Math.min(50, Math.max(1, Number(args.maxResults ?? 25)));
      const res = await this.req(
        token,
        "GET",
        `https://www.googleapis.com/youtube/v3/subscriptions?part=snippet&mine=true&maxResults=${maxResults}`,
      );
      return { account: email, items: res.items ?? [] };
    }
    if (name === "youtube_search") {
      const q = reqStr(args, "q");
      const type = optStr(args.type) ?? "video";
      const maxResults = Math.min(25, Math.max(1, Number(args.maxResults ?? 10)));
      const params = new URLSearchParams({ part: "snippet", q, type, maxResults: String(maxResults) });
      const res = await this.req(token, "GET", `https://www.googleapis.com/youtube/v3/search?${params.toString()}`);
      return { account: email, items: res.items ?? [] };
    }

    throw new Error(`Unknown Google service tool: ${name}`);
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
        throw new Error(`Google API 403 (scope missing): Click '+ Connect Google' in /dashboard to refresh scopes.`);
      }
      throw new Error(`Google API ${res.status}: ${msg}`);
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

function parseCalTime(val: string, timeZone?: string): Record<string, string> {
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return { date: val };
  const obj: Record<string, string> = { dateTime: val };
  if (timeZone) obj.timeZone = timeZone;
  return obj;
}

function simplifyPerson(p: Record<string, unknown>) {
  const names = (p.names as Array<{ displayName?: string }> | undefined) ?? [];
  const phones = (p.phoneNumbers as Array<{ value?: string; type?: string }> | undefined) ?? [];
  const emails = (p.emailAddresses as Array<{ value?: string; type?: string }> | undefined) ?? [];
  const orgs = (p.organizations as Array<{ name?: string; title?: string }> | undefined) ?? [];
  return {
    resourceName: p.resourceName ?? "",
    name: names[0]?.displayName ?? "",
    phones: phones.map((x) => x.value).filter(Boolean),
    emails: emails.map((x) => x.value).filter(Boolean),
    organization: orgs[0]?.name ?? "",
  };
}

function extractDocsText(doc: Record<string, unknown>): string {
  const body = doc.body as { content?: Array<{ paragraph?: { elements?: Array<{ textRun?: { content?: string } }> } }> } | undefined;
  const parts: string[] = [];
  for (const el of body?.content ?? []) {
    for (const pe of el.paragraph?.elements ?? []) {
      if (pe.textRun?.content) parts.push(pe.textRun.content);
    }
  }
  return parts.join("");
}

function extractSlideText(slide: Record<string, unknown>): string {
  const elements = (slide.pageElements as Array<{
    shape?: { text?: { textElements?: Array<{ textRun?: { content?: string } }> } };
  }>) ?? [];
  const parts: string[] = [];
  for (const el of elements) {
    for (const te of el.shape?.text?.textElements ?? []) {
      if (te.textRun?.content) parts.push(te.textRun.content);
    }
  }
  return parts.join("").trim();
}
