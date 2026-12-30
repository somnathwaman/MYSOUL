/**
 * Utilities for converting LLM Markdown into clean, mobile-friendly Telegram Bot API HTML.
 *
 * Telegram supports a strict HTML subset (b, i, u, s, code, pre, a, blockquote, tg-spoiler)
 * and does NOT support Markdown tables, # headings, or --- horizontal rules.
 * We convert those structures gracefully so AI replies and commands look crisp on mobile.
 */

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeUrl(raw: string): string | null {
  const url = raw.trim();
  if (/^(https?:\/\/|tg:\/\/|mailto:)/i.test(url)) return url;
  return null;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
  return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  // Split on unescaped pipe characters
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (s[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += s[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function stripOuterBoldMarkers(s: string): string {
  return s.replace(/^\*\*(.+)\*\*$/, "$1").replace(/^__(.+)__$/, "$1").trim();
}

/**
 * Converts a GFM Markdown table into readable mobile bullet cards.
 * Caller passes raw Markdown rows; returned text contains HTML-safe formatted lines
 * via the shared inline formatter callback.
 */
function renderTableAsCards(
  headerLine: string,
  bodyLines: string[],
  formatInline: (raw: string) => string,
): string[] {
  const headers = splitTableRow(headerLine).map((h) => stripOuterBoldMarkers(h));
  const out: string[] = [];

  for (const rowLine of bodyLines) {
    const cells = splitTableRow(rowLine);
    if (cells.every((c) => !c)) continue;

    const firstRaw = cells[0] ?? "";
    const firstHtml = formatInline(firstRaw).replace(/<\/?b>/g, "");

    if (headers.length === 2 && cells.length >= 2) {
      const valHtml = formatInline(cells[1] ?? "");
      out.push(`• <b>${firstHtml}</b>: ${valHtml}`);
      continue;
    }

    out.push(`• <b>${firstHtml}</b>`);
    for (let c = 1; c < Math.max(headers.length, cells.length); c++) {
      const val = (cells[c] ?? "").trim();
      if (!val) continue;
      const label = (headers[c] ?? "").trim();
      const valHtml = formatInline(val);
      if (label) {
        const labelHtml = escapeHtml(label);
        out.push(`  <b>${labelHtml}:</b> ${valHtml}`);
      } else {
        out.push(`  ${valHtml}`);
      }
    }
    out.push("");
  }

  // Drop trailing blank spacer from the last card
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out;
}

/**
 * Convert arbitrary LLM Markdown into valid Telegram Bot API HTML.
 */
export function markdownToTelegramHtml(markdown: string): string {
  const text = markdown.replace(/\r\n/g, "\n");
  const placeholders: string[] = [];
  const stash = (html: string): string => {
    const id = placeholders.length;
    placeholders.push(html);
    return `\u0000P${id}\u0000`;
  };
  const restore = (s: string): string => {
    // Up to 2 passes in case a placeholder wraps another (e.g., bold link)
    let cur = s;
    for (let pass = 0; pass < 3; pass++) {
      const next = cur.replace(/\u0000P(\d+)\u0000/g, (_m, idx) => placeholders[Number(idx)] ?? "");
      if (next === cur) break;
      cur = next;
    }
    return cur;
  };

  // 1. Protect fenced code blocks first (```lang\n...\n```)
  let stage = text.replace(/```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g, (_m, lang: string, code: string) => {
    const trimmed = code.replace(/\n$/, "");
    const esc = escapeHtml(trimmed);
    const html = lang
      ? `<pre><code class="language-${escapeAttr(lang)}">${esc}</code></pre>`
      : `<pre>${esc}</pre>`;
    return stash(html);
  });

  // Also handle unclosed trailing fenced code block cleanly
  stage = stage.replace(/```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]+)$/, (_m, lang: string, code: string) => {
    const esc = escapeHtml(code.replace(/\n$/, ""));
    const html = lang
      ? `<pre><code class="language-${escapeAttr(lang)}">${esc}</code></pre>`
      : `<pre>${esc}</pre>`;
    return stash(html);
  });

  const formatInline = (rawLine: string): string => {
    // Stash inline code spans before escaping or emphasis rules
    let s = rawLine.replace(/`([^`\n]+)`/g, (_m, code: string) => stash(`<code>${escapeHtml(code)}</code>`));

    // Stash Markdown links [label](url) so underscores/asterisks inside URLs aren't mangled
    s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (match, label: string, rawUrl: string) => {
      const cleanUrl = sanitizeUrl(rawUrl);
      if (!cleanUrl) return match;
      const labelHtml = formatInlinePlainEmphasis(escapeHtml(label));
      return stash(`<a href="${escapeAttr(cleanUrl)}">${labelHtml}</a>`);
    });

    // Escape remaining HTML special characters
    s = escapeHtml(s);

    // Inline emphasis / formatting
    s = formatInlinePlainEmphasis(s);
    return s;
  };

  const formatInlinePlainEmphasis = (escaped: string): string => {
    let s = escaped;
    // Bold + italic: ***text***
    s = s.replace(/\*\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*\*/g, "<b><i>$1</i></b>");
    // Bold: **text**
    s = s.replace(/\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g, "<b>$1</b>");
    // Bold: __text__ (word-boundary safe)
    s = s.replace(/(^|[\s([{"'])__([^\s_](?:[\s\S]*?[^\s_])?)__(?=$|[\s.,!?;:)\]}"'])/g, "$1<b>$2</b>");
    // Strikethrough: ~~text~~
    s = s.replace(/~~([^\s~](?:[\s\S]*?[^\s~])?)~~/g, "<s>$1</s>");
    // Spoiler: ||text||
    s = s.replace(/\|\|([^\s|](?:[\s\S]*?[^\s|])?)\|\|/g, "<tg-spoiler>$1</tg-spoiler>");
    // Italic: *text* (avoid matching list stars or math like "5 * 3")
    s = s.replace(/(^|[\s([{"'])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=$|[\s.,!?;:)\]}"'*<])/g, "$1<i>$2</i>");
    // Italic: _text_ (strict word boundaries so snake_case identifiers stay untouched)
    s = s.replace(/(^|[\s([{"'])_([^\s_](?:[^_\n]*?[^\s_])?)_(?=$|[\s.,!?;:)\]}"'<])/g, "$1<i>$2</i>");
    return s;
  };

  // 2. Process line-by-line for block structures (tables, headings, blockquotes, lists, hr)
  const lines = stage.split("\n");
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Standalone fenced code placeholder line
    if (/^\u0000P\d+\u0000$/.test(trimmed)) {
      out.push(trimmed);
      continue;
    }

    // Horizontal rule
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(trimmed)) {
      out.push("──────────");
      continue;
    }

    // GFM Markdown table: header row + separator row (+ 1 or more body rows)
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headerLine = line;
      i += 2; // skip separator
      const bodyLines: string[] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        bodyLines.push(lines[i]);
        i++;
      }
      i--; // compensate for loop increment
      if (bodyLines.length > 0) {
        out.push(...renderTableAsCards(headerLine, bodyLines, formatInline));
      } else {
        out.push(formatInline(headerLine));
      }
      continue;
    }

    // Headings (# .. ######)
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      const content = formatInline(heading[2]).replace(/<\/?b>/g, "");
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      out.push(`<b>${content}</b>`);
      continue;
    }

    // Blockquotes (group consecutive lines)
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(formatInline(lines[i].replace(/^\s*>\s?/, "")));
        i++;
      }
      i--;
      out.push(`<blockquote>${quoteLines.join("\n")}</blockquote>`);
      continue;
    }

    // Task list checkbox (- [ ] / - [x])
    const task = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (task) {
      const indent = task[1].length >= 2 ? "  " : "";
      const icon = task[2].toLowerCase() === "x" ? "☑" : "☐";
      out.push(`${indent}${icon} ${formatInline(task[3])}`);
      continue;
    }

    // Unordered bullet list (-, *, +)
    const bullet = line.match(/^(\s*)[-*+]\s+(.+)$/);
    if (bullet) {
      const depth = Math.floor(bullet[1].length / 2);
      const indent = depth > 0 ? "  ".repeat(Math.min(depth, 3)) : "";
      const marker = depth > 0 ? "◦" : "•";
      out.push(`${indent}${marker} ${formatInline(bullet[2])}`);
      continue;
    }

    // Ordered list (preserve number)
    const ordered = line.match(/^(\s*)(\d+)[.)]\s+(.+)$/);
    if (ordered) {
      const indent = ordered[1].length >= 2 ? "  " : "";
      out.push(`${indent}<b>${ordered[2]}.</b> ${formatInline(ordered[3])}`);
      continue;
    }

    // Regular line
    out.push(trimmed ? formatInline(line) : "");
  }

  // Collapse 3+ consecutive newlines and restore placeholders
  return restore(out.join("\n"))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Plain-text fallback if Telegram rejects HTML entities for any unexpected reason.
 */
export function stripMarkdownToPlain(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line).map(stripOuterBoldMarkers);
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const cells = splitTableRow(lines[i]);
        const head = stripOuterBoldMarkers(cells[0] ?? "");
        const rest = cells
          .slice(1)
          .map((c, idx) => (c ? `${headers[idx + 1] ? `${headers[idx + 1]}: ` : ""}${c}` : ""))
          .filter(Boolean)
          .join(" · ");
        out.push(rest ? `• ${head} — ${rest}` : `• ${head}`);
        i++;
      }
      i--;
      continue;
    }
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(line.trim())) {
      out.push("──────────");
      continue;
    }
    out.push(
      line
        .replace(/^\s{0,3}#{1,6}\s+/, "")
        .replace(/^(\s*)[-*+]\s+/, (_m, ind: string) => `${ind.length >= 2 ? "  ◦ " : "• "}`)
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/__([^_]+)__/g, "$1")
        .replace(/~~([^~]+)~~/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)"),
    );
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Split raw Markdown safely before HTML conversion so tags are never split across messages.
 * Properly closes and reopens fenced code blocks if a split falls inside one.
 */
export function splitMarkdownChunks(text: string, maxLen = 3500): string[] {
  const normalized = text.replace(/\r\n/g, "\n");
  if (normalized.length <= maxLen) return [normalized];

  const out: string[] = [];
  let rest = normalized;

  while (rest.length > maxLen) {
    // Prefer blank-line boundary, then newline, then space
    let idx = rest.lastIndexOf("\n\n", maxLen);
    if (idx < maxLen * 0.45) idx = rest.lastIndexOf("\n", maxLen);
    if (idx < maxLen * 0.45) idx = rest.lastIndexOf(" ", maxLen);
    if (idx <= 0) idx = maxLen;

    let chunk = rest.slice(0, idx);
    rest = rest.slice(idx).replace(/^\n+/, "");

    // Track fenced code blocks inside this chunk (reopening fence is prepended to `rest`)
    let openFenceLang: string | null = null;
    const fences = [...chunk.matchAll(/^[ \t]*```([a-zA-Z0-9_+-]*)[ \t]*$/gm)];
    for (const f of fences) {
      if (openFenceLang === null) {
        openFenceLang = f[1] ?? "";
      } else {
        openFenceLang = null;
      }
    }

    if (openFenceLang !== null) {
      chunk = `${chunk}\n\`\`\``;
      rest = `\`\`\`${openFenceLang}\n${rest}`;
    }

    if (chunk.trim()) out.push(chunk);
  }

  if (rest.trim()) out.push(rest);
  return out;
}
