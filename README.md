# MYSOUL — Android MCP Companion & Oracle VPS Relay

Full deep-control Android MCP companion for a **dedicated spare always-on Android phone** (Android 11+, non-rooted), bridged through a lightweight **Node.js / TypeScript** relay running on your **Oracle VPS** with automatic HTTPS via **Caddy** (`<ORACLE_IP>.sslip.io`).

One single **API key** connects:
* Your spare Android phone (`wss://<host>/ws/phone`)
* **Antigravity**, Claude, Cursor, and any MCP client (`POST https://<host>/mcp` — Streamable HTTP)
* Any script, bot, or n8n workflow (`GET /api/tools`, `POST /api/tools/:name`)
* The live **Web Status & Screen Dashboard** (`https://<host>/dashboard`)

---

## Repository Layout

```text
MYSOUL/
├── android-app/    # Native Kotlin + Jetpack Compose companion APK (45 tools)
├── mcp-relay/      # TypeScript MCP Streamable HTTP + REST + WebSocket + Dashboard + Caddy Docker
└── docs/           # Oracle VPS deployment guide, Antigravity config example, full tool catalog
```

## Key Features

* **One Big Master START / STOP Button:** Instantly disconnects WebSocket, stops the Foreground Service, and halts all AI tool execution while keeping Android OS permissions registered for one-tap restart. **Always stays STOPPED after reboot** until you tap START.
* **45 Deep-Control Tools:**
  * **System:** telemetry, volume, brightness, DND, flashlight, vibrate, wake screen, GPS location, open settings
  * **UI Automation & Screen:** Accessibility UI tree, tap, long-press, swipe, type, Back/Home/Recents, Android 11+ `takeScreenshot` (no popup)
  * **Comms:** Notification Listener (read/cache, inline reply, dismiss), SMS read/send, call log & dialer
  * **Apps & Productivity:** list/launch apps, clipboard read/write, contacts search, calendar list/create, alarms & timers
  * **Files:** full storage list, read, write, delete, search
  * **Media:** headless Camera2 capture (front/back), gallery list/read, mic recording, TTS speak
  * **Shizuku Power Control:** non-root ADB shell, force-stop app, APK install, `settings put`
* **Autonomous by Default + Optional Risky Approvals:** Runs autonomously when ON; toggle any tool (e.g., `sms_send`, `files_delete`, `shizuku_shell`, `call_make`) to require on-phone Allow/Deny confirmation.
* **Raw Parallel Execution:** No action lock — multiple AI systems can hit `/mcp` or `/api/tools/:name` concurrently.
* **Live Audit Log:** Logged both on the phone (SQLite) and in the Oracle VPS Web Dashboard.

## Quick Start

1. **Deploy Oracle VPS Relay:** See [docs/ORACLE_VPS_DEPLOY.md](docs/ORACLE_VPS_DEPLOY.md)
2. **Connect Antigravity / other AIs:** Copy [docs/antigravity_mcp_config.example.json](docs/antigravity_mcp_config.example.json) into `~/.gemini/config/mcp_config.json`
3. **Install Android App:** Build with `cd android-app && gradle :app:assembleDebug` (outputs `app/build/outputs/apk/debug/app-debug.apk`), install on your spare phone, complete the **Perms** checklist, enter your VPS URL & API key in **VPS**, and tap **START**.
