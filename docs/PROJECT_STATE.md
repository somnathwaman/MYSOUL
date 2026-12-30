# MYSOUL — Project State Document

> **Last updated:** 2026-12-30 (IST: 2026-12-31)
> **Relay version:** `v3.2.0`
> **Branch / Commit:** `main` @ `5c8b1ef`
> **Note:** This document intentionally contains **no secrets, API keys, tokens, or private keys**. Store live secret values only in `~/MYSOUL/mcp-relay/.env` on the VPS and in a password manager (e.g., Bitwarden / 1Password / KeePassXC).

---

## 1. Live Deployment Snapshot

| Component | Details |
| :--- | :--- |
| **Oracle VPS Host** | `manohar` (`ubuntu@137.23.45.234`) |
| **Relay Base URL** | `https://137.23.45.234.sslip.io` |
| **Health Endpoint** | `https://137.23.45.234.sslip.io/health` (`ok: true`) |
| **Dashboard** | `https://137.23.45.234.sslip.io/dashboard` |
| **MCP Endpoint** | `https://137.23.45.234.sslip.io/mcp` (Streamable HTTP, `182` tools) |
| **REST API** | `GET /api/tools`, `POST /api/tools/:name` |
| **Phone WebSocket** | `wss://137.23.45.234.sslip.io/ws/phone` |
| **Docker Containers** | `mysoul-mcp-relay` (healthy, Node.js 22 Alpine + `poppler-utils`), `mysoul-caddy` (auto-HTTPS) |
| **Telegram Bot** | `@Mysoulaicompanionbot` (`ONLINE`, locked to `1` allowed user ID) |
| **Connected Google Accounts** | `omwaman1@gmail.com`, `techforlrn@gmail.com` (Gmail, Drive, Calendar, Contacts, Tasks, Docs, Sheets, Slides, YouTube Data & Analytics) |
| **Spare Android Device** | `samsung SM-M346B` (intermittent connection depending on Master Switch / network) |
| **AI Provider Pool** | `2` active slots (`OpenRouter #1: nvidia/nemotron-3-ultra-550b-a55b:free`, `OpenRouter #2: openrouter/free`) with automatic failover |
| **Daily Smart Brief** | Scheduled daily at `08:00 AM IST` (configurable via `/brief hour <0-23>`) |
| **Daily Encrypted Backup** | Scheduled daily at `03:00 AM IST` to `omwaman1` Google Drive |

---

## 2. System Architecture

```mermaid
flowchart LR
    Phone["Android Companion App\n(samsung SM-M346B)"] <-->|WSS /ws/phone| Relay["mysoul-mcp-relay\n(Node 22 / TypeScript)"]
    Caddy["mysoul-caddy\n(Auto-HTTPS 80/443)"] <--> Relay
    Clients["Antigravity / Claude / Cursor / n8n"] -->|POST /mcp & REST| Caddy
    TG["Telegram App\n(@Mysoulaicompanionbot)"] <-->|Long Polling| Relay
    Relay <--> DB["SQLite /data/mysoul.db\n(FTS5 + AES-256-GCM Vault)"]
    Relay <--> AI["Multi-Provider AI Router\n(OpenRouter / Groq / Custom / Gemini)"]
    Relay <--> Google["Google Workspace & YouTube\n(2 OAuth Accounts)"]
    Relay --> PDF["poppler-utils\n(Local Statement PDF Parser)"]
```

---

## 3. Repository Layout

```text
MYSOUL/
├── android-app/              # Native Kotlin + Jetpack Compose companion APK (Master START/STOP switch)
├── releases/                 # Built APKs: MYSOUL-v1.1.0.apk, MYSOUL-v1.3.0.apk, MYSOUL-v1.3.1.apk
├── docs/
│   ├── PROJECT_STATE.md      # This file — live architecture, state, and operations guide
│   ├── ORACLE_VPS_DEPLOY.md  # VPS deployment steps
│   ├── GMAIL_SETUP.md        # Gmail OAuth setup guide
│   ├── GOOGLE_SERVICES_SETUP.md # All Google Workspace & YouTube scopes setup
│   ├── MCP_TOOLS.md          # Tool catalog documentation
│   └── antigravity_mcp_config.example.json
└── mcp-relay/
    ├── Dockerfile            # node:22-alpine + poppler-utils
    ├── docker-compose.yml    # mysoul-mcp-relay + mysoul-caddy
    ├── Caddyfile             # TLS reverse proxy config
    ├── deploy-oracle.sh      # One-command VPS installer
    ├── .env.example          # Env variable template
    └── src/
        ├── index.ts          # Express 5 + MCP Streamable HTTP + REST + WS server
        ├── bridge.ts         # Android WebSocket bridge & tool dispatch
        ├── tools.ts          # 182 MCP tool schemas & definitions
        ├── dashboard.ts      # Live Web Status & Screen Dashboard (/dashboard)
        ├── db.ts             # Node 22 node:sqlite DB, FTS5, AES-256-GCM helpers, sanitization, migrations
        ├── vault.ts          # Local-only encrypted vault (blocks full PAN/CVV; never sent to AI)
        ├── memory.ts         # FTS5 personal memory & reminder completion (memory_complete)
        ├── finance.ts        # Read-only Gmail/SMS finance scanner, bills, trips, subscriptions, card balances
        ├── statement_pdf.ts  # Local locked PDF statement parser using poppler-utils + vault passwords
        ├── gmail.ts          # Multi-account Gmail OAuth 2.0 & API tools
        ├── drive.ts          # Multi-account Google Drive API v3 tools
        ├── google_services.ts# Calendar, Contacts, Tasks (with completed timestamps), Docs, Sheets, Slides
        ├── youtube.ts        # YouTube Data API v3 & Analytics API v2 tools
        ├── ai_router.ts      # Multi-provider AI failover pool (OpenRouter, Groq, Custom, Gemini) + generateText
        ├── gemini.ts         # Google Gemini client (multimodal voice notes + fallback + generateText)
        ├── briefing.ts       # Smart AI Morning Brief, #1 priority picker, Workspace auto-completion, /undo
        ├── telegram_format.ts# Markdown → Telegram HTML converter (tables → bullet cards, safe chunking)
        └── telegram.ts       # Locked Telegram bot polling, HTML rendering, chat auto-completion hook, scheduler
```

---

## 4. MCP Tool Catalog (182 Total)

| Category | Count | Highlights |
| :--- | ---: | :--- |
| `youtube` | 27 | Channels, videos, playlists, comments, captions, analytics reports, top videos, traffic sources |
| `gmail` | 19 | Multi-account search (`q` or `query`), read, thread, labels, drafts, send/reply |
| `system` | 17 | Device telemetry, volume, brightness, DND, flashlight, GPS, settings, battery, network, sensors |
| `drive` | 15 | Multi-account Drive search, list, metadata, read/download, upload, folders |
| `productivity` | 14 | Apps list/launch, usage stats, clipboard, contacts, calendar, alarms & timers |
| `files` | 13 | Storage list, info, read, write, search, delete |
| `ui` | 12 | Accessibility UI tree, tap, swipe, long-press, type, Back/Home/Recents, screenshots, `screen_open` |
| `comms` | 12 | Notification Listener (read/reply/dismiss), SMS list/stats/send/delete, call log & dialer |
| `finance` | 10 | Local read-only scan, summary, transactions, bills (`markPaidId`), trips/orders, subscriptions, cards |
| `gcal` | 6 | Google Calendar list/create/update/delete events |
| `media` | 6 | Camera2 capture (front/back), gallery, mic recording, TTS |
| `gcontacts` | 5 | Google Contacts list/search/create/update/delete |
| `gtasks` | 5 | Google Task lists & tasks CRUD (sets/clears `completed` ISO timestamp on status change) |
| `gsheets` | 5 | Create, info, read, write, append |
| `memory` | 5 | `memory_save`, `memory_search` (FTS5), `memory_list`, `memory_complete`, `memory_delete` |
| `shizuku` | 4 | Non-root ADB shell, force-stop, APK install, `settings put` |
| `gdocs` | 3 | Create, read, append |
| `gslides` | 3 | Create, read, add slide |
| `telegram` | 1 | `telegram_send_briefing` |
| **Total** | **182** | |

---

## 5. Google Tasks Lists Discovered

- **`omwaman1@gmail.com`:** `STUDY`, `SCHOOL`, `HOME`
- **`techforlrn@gmail.com`:** `My Tasks`

The Smart Morning Brief and Auto-Completion engine scan **all lists across all connected accounts** (not just `@default`).

---

## 6. Telegram Bot Features & Commands

- **Formatting:** All AI replies and briefings convert Markdown → valid Telegram HTML (`<b>`, `<i>`, `<s>`, `<code>`, `<pre>`, `<a>`, `<blockquote>`, `<tg-spoiler>`). Markdown tables convert to mobile-friendly bullet cards, fenced code blocks split cleanly across chunks, and entity parse failures automatically fall back to plain text. `/vault get` stays raw plain text so secrets are never altered.
- **Smart Auto-Completion:**
  - In normal chat (English, Marathi, or Hinglish — e.g., *"done"*, *"paid"*, *"झालं"*, *"भरले"*), MYSOUL matches open Google Tasks, Bills, and Reminders and marks clear matches complete automatically.
  - During `/brief` or `/check`, checks Sent Gmail, inbox confirmations, finance transactions, phone SMS (OTP-filtered), YouTube uploads, and recent user chat.
  - **Guardrails:** Only `confidence: "high"` matches with verified live IDs are applied; overdue ≠ done; respects Read-Only Mode (suggests instead of mutating); every completion is logged in `auto_completed_log` and reversible via `/undo`.

| Command | Purpose |
| :--- | :--- |
| `/help` | Full command list |
| `/brief` | Generate & send Smart Morning Brief (`#1` priority + auto-completed items + pending works) |
| `/brief hour <0-23>` | Set daily automatic IST briefing hour (default `8`) |
| `/check` | Scan Workspace, Bills & SMS now and auto-mark clearly completed items |
| `/undo [id]` | Reopen the last (or specified) auto-completed Google Task, Bill, or Reminder |
| `/scan [sync]` | Local read-only scan of `omwaman1` Gmail + Android SMS (optional Sheet sync) |
| `/spend [YYYY-MM]` | Monthly INR spending summary |
| `/bills` | List open bills & due dates (PDF-verified tag supported) |
| `/pnr` | Travel PNRs & deliveries |
| `/subs` | Recurring subscriptions |
| `/cards` | Masked cards & running unbilled balance tracker (no CVV/PAN) |
| `/sync` | Export finance dashboard to `omwaman1` Google Sheet |
| `/remember <text>` | Save personal memory / reminder |
| `/search <query>` | Search memories (FTS5) |
| `/memories` | List recent memories |
| `/vault ...` | Local AES-256-GCM vault (`list`, `add`, `get`, `del`; never sent to AI) |
| `/backup` | Upload encrypted SQLite backup to `omwaman1` Google Drive |
| `/ai [mode]` | View or switch AI pool preference (`auto`, `openrouter`, `groq`, `custom`, `gemini`) |
| `/readonly [on\|off]` | Toggle Read-Only Mode |
| `/reset` | Clear recent chat context (keeps memories untouched) |
| `/status` | Live phone, DB, Google, brief schedule & AI pool status |

---

## 7. SQLite Database State (`/data/mysoul.db`)

Snapshot taken `2026-12-30` (WAL mode, FTS5 enabled, encrypted backups with `MYSL1` AES-256-GCM format):

| Table | Row Count | Notes |
| :--- | ---: | :--- |
| `transactions` | 127 | Masked INR debits/credits from Gmail + SMS |
| `bills` | 11 | Credit card & utility bills (includes `min_due`, `pdf_verified`, `status`) |
| `cards` | 15 | Masked card metadata (no CVV/PAN) |
| `trips_orders` | 5 | Travel PNRs & deliveries |
| `scan_runs` | 2 | Local finance scan history |
| `chat_history` | 16 | Recent Telegram chat context |
| `telegram_audit` | 13 | Command/briefing/confirm audit log |
| `memories` | 0 | Supports `status` (`open`/`done`), `completed_at`, `completed_reason` |
| `subscriptions` | 0 | Recurring charge detection |
| `vault_items` | 0 | AES-256-GCM encrypted local-only items |
| `auto_completed_log` | 0 | Undo log for auto-completed Google Tasks, Bills, Reminders |

Settings currently persisted:
- `last_brief_date`: `2026-12-31`

---

## 8. Configured Environment Variable Names (`~/MYSOUL/mcp-relay/.env`)

*(Names only — values are never committed or documented here.)*

- `API_KEY`
- `VPS_DOMAIN`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `OPENROUTER_API_KEY`
- `OPENROUTER_MODEL`
- `OPENROUTER_MODELS`
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_ALLOWED_USER_ID`

Optional supported variables not currently set: `GEMINI_API_KEY`, `GEMINI_MODEL`, `GROQ_API_KEY` / `GROQ_API_KEYS`, `GROQ_MODEL`, `CUSTOM_AI_BASE_URL`, `CUSTOM_AI_API_KEY`, `CUSTOM_AI_MODEL`, `GMAIL_TOKEN_SECRET`, `VAULT_KEY`.

---

## 9. Operations & Update Commands

```bash
# SSH into Oracle VPS
ssh -i ssh-key-manohar.key ubuntu@137.23.45.234

# Pull latest main and rebuild relay
cd ~/MYSOUL && git pull --ff-only origin main && cd mcp-relay && sudo docker compose up -d --build mcp-relay

# Check container status & logs
cd ~/MYSOUL/mcp-relay && sudo docker ps && sudo docker logs --tail 50 mysoul-mcp-relay

# Health check
curl https://137.23.45.234.sslip.io/health

# View .env privately on your own terminal (never paste secrets into chat or Google Keep)
ssh -i ssh-key-manohar.key ubuntu@137.23.45.234 "cat ~/MYSOUL/mcp-relay/.env"
```

---

## 10. Security Posture & Recommended Follow-ups

- **Implemented guardrails:**
  - Single-owner Telegram allowlist (`TELEGRAM_ALLOWED_USER_ID`).
  - Luhn-based card number, CVV, PIN, and OTP redaction before sending data to any AI model (`sanitizeForAi`, `stripOtpAndSecrets`).
  - Local-only AES-256-GCM vault blocks full payment card numbers and CVVs and never sends vault entries to AI.
  - Risky tools (send email, delete files/SMS/videos, shell) require inline Confirm/Cancel buttons in Telegram.
  - Read-Only Mode blocks mutations and turns auto-completion into suggestions only.
  - Google Keep is **not** integrated (Google's Keep API is restricted to Workspace Enterprise accounts) and should **not** be used to store plaintext secrets.
- **Recommended next actions:**
  - Rotate `API_KEY` and `ssh-key-manohar.key` if they were previously shared in chat/logs.
  - Store all `.env` secret values and the SSH private key in a dedicated password manager.
  - Optional: add `GEMINI_API_KEY` in VPS `.env` to enable native Telegram voice note transcription (OpenRouter free text models don't process audio).
  - Optional: add locked credit-card statement PDF passwords via `/vault add pdf-pw-<bank> | <password>` locally on Telegram so `/scan` can verify statement totals accurately.

---

## 11. Recent Milestone History

- **`5c8b1ef`** — `feat(briefing)`: Smart AI morning brief with `#1` priority, full multi-account Google Tasks sync, auto-completion detection (`gtasks` / `bills` / `memories`), `memory_complete` (182 tools), `/brief hour`, `/check`, `/undo`
- **`301c45f`** — `fix(telegram)`: Markdown → Telegram HTML formatting, table-to-card rendering, safe code-fence chunking, entity-parse fallback (PR #1)
- **`745f907`** — `fix(gmail-search)`: accept `q` or `query`, fix finance scan & morning briefing Gmail filters
- **`8f889b6`** — `fix(ai-router)`: expose `apps_list` & everyday phone/Google tools, fix `screen_open`, summarize large arrays with exact counts
- **`5f08a46`** — `feat(v3.2.0)`: statement PDF parser (`poppler-utils` + local vault) & running unbilled card balance tracker (181 tools)
- **`a75d070`** — `feat(ai-router)`: multi-model OpenRouter fallback slots & `2048` `max_tokens` for Nemotron 3 Ultra
- **`0360d49`** — `feat(v3.1.0)`: multi-provider AI router (OpenRouter free, Groq, custom, Gemini) with failover & `/ai` command
- **`b62f08f`** — `feat(v3.0.0)`: SQLite FTS5 memory, read-only finance scanner, encrypted vault, Gemini Free & Telegram bot (180 tools)
- **`54c1b11` / `c348d51`** — `feat(v2.1.0)`: 23 YouTube Data API v3 & Analytics API v2 tools + `youtube.force-ssl` scope (166 total)
- **`dd13705`** — `feat(v2.0.0)`: Calendar, Contacts, Tasks, Docs, Sheets, Slides, YouTube (143 total tools)
- **`f973b29`** — `feat(v1.5.0)`: multi-account Google Drive API v3 (15 MCP tools, 112 total)
