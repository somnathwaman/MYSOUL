export type JsonSchema = Record<string, unknown>;

export interface ToolDefinition {
  name: string;
  description: string;
  category:
    | "system"
    | "ui"
    | "comms"
    | "productivity"
    | "files"
    | "media"
    | "shizuku"
    | "gmail"
    | "drive"
    | "gcal"
    | "gcontacts"
    | "gtasks"
    | "gdocs"
    | "gsheets"
    | "gslides"
    | "youtube"
    | "memory"
    | "finance"
    | "telegram"
    | "cheq";
  risky: boolean;
  inputSchema: JsonSchema;
}

export const DEFAULT_TOOLS: ToolDefinition[] = [
  // ---- SYSTEM & DEVICE ----
  {
    name: "device_info",
    description: "Get full Android device telemetry: model, OS, battery, charging, temperature, RAM, storage, network, screen state, brightness, volumes, DND, permissions, and Shizuku status.",
    category: "system",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "set_volume",
    description: "Set Android audio stream volume (0-100 percent).",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        stream: { type: "string", enum: ["media", "ring", "alarm", "notification"], default: "media" },
        percent: { type: "number", minimum: 0, maximum: 100 },
      },
      required: ["percent"],
    },
  },
  {
    name: "set_brightness",
    description: "Set screen brightness (0-255) or enable auto-brightness.",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        level: { type: "number", minimum: 0, maximum: 255 },
        auto: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "set_dnd",
    description: "Enable or disable Do Not Disturb mode.",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { enabled: { type: "boolean" } },
      required: ["enabled"],
    },
  },
  {
    name: "set_flashlight",
    description: "Turn the camera flashlight (torch) on or off.",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { enabled: { type: "boolean" } },
      required: ["enabled"],
    },
  },
  {
    name: "vibrate",
    description: "Vibrate the phone for a duration in milliseconds.",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { durationMs: { type: "number", minimum: 50, maximum: 5000, default: 250 } },
    },
  },
  {
    name: "wake_screen",
    description: "Turn the screen on briefly (wake lock).",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { durationMs: { type: "number", minimum: 1000, maximum: 60000, default: 10000 } },
    },
  },
  {
    name: "get_location",
    description: "Get the phone's current or last-known GPS/network coordinates.",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { fresh: { type: "boolean", default: false } },
    },
  },
  {
    name: "open_settings",
    description: "Open an Android Settings screen (main, wifi, bluetooth, accessibility, notifications, apps, battery, display, location).",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        page: {
          type: "string",
          enum: ["main", "wifi", "bluetooth", "accessibility", "notifications", "apps", "battery", "display", "location", "storage"],
          default: "main",
        },
      },
    },
  },

  // ---- UI AUTOMATION & SCREEN ----
  {
    name: "ui_tree",
    description: "Dump the current screen's Accessibility UI hierarchy as compact JSON nodes (text, contentDesc, resourceId, bounds, center [x,y], flags).",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        maxNodes: { type: "number", minimum: 20, maximum: 500, default: 200 },
        includeEmpty: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "ui_tap",
    description: "Tap the screen at (x, y) coordinates OR tap a UI element matching text, contentDesc, or resourceId.",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number" },
        y: { type: "number" },
        text: { type: "string" },
        contentDesc: { type: "string" },
        resourceId: { type: "string" },
        exact: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "ui_long_press",
    description: "Long-press at (x, y) coordinates or matching UI element.",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number" },
        y: { type: "number" },
        text: { type: "string" },
        contentDesc: { type: "string" },
        resourceId: { type: "string" },
        durationMs: { type: "number", minimum: 300, maximum: 5000, default: 700 },
      },
    },
  },
  {
    name: "ui_swipe",
    description: "Swipe on screen by coordinates (x1,y1 -> x2,y2) or by direction (up, down, left, right).",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        x1: { type: "number" },
        y1: { type: "number" },
        x2: { type: "number" },
        y2: { type: "number" },
        direction: { type: "string", enum: ["up", "down", "left", "right"] },
        durationMs: { type: "number", minimum: 100, maximum: 3000, default: 350 },
      },
    },
  },
  {
    name: "ui_type",
    description: "Type text into the currently focused input field or an element matching text/contentDesc/resourceId.",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        resourceId: { type: "string" },
        targetText: { type: "string" },
        contentDesc: { type: "string" },
        clear: { type: "boolean", default: false },
      },
      required: ["text"],
    },
  },
  {
    name: "ui_global_action",
    description: "Perform a global Android navigation action.",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["back", "home", "recents", "notifications", "quick_settings", "power_dialog", "lock_screen"],
        },
      },
      required: ["action"],
    },
  },
  {
    name: "screen_screenshot",
    description: "Take a screenshot of the phone screen via Android 11+ Accessibility API (no projection popup) and return it as a JPEG image.",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        maxWidth: { type: "number", minimum: 320, maximum: 1440, default: 720 },
        quality: { type: "number", minimum: 20, maximum: 95, default: 65 },
      },
    },
  },

  // ---- NOTIFICATIONS & COMMS ----
  {
    name: "notifications_list",
    description: "List active and recent notifications (app, title, text, key, timestamp, canReply).",
    category: "comms",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        packageName: { type: "string" },
        limit: { type: "number", minimum: 1, maximum: 100, default: 30 },
        includeHistory: { type: "boolean", default: true },
      },
    },
  },
  {
    name: "notifications_reply",
    description: "Reply inline to a notification that supports direct reply (e.g., WhatsApp, SMS, Telegram).",
    category: "comms",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string" },
        text: { type: "string" },
      },
      required: ["key", "text"],
    },
  },
  {
    name: "notifications_dismiss",
    description: "Dismiss a specific notification by key, or dismiss all dismissible notifications.",
    category: "comms",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string" },
        all: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "sms_status",
    description: "Check whether MYSOUL is currently the Default SMS app (needed for native delete/mark-read) plus total, inbox, sent, unread, and thread counts.",
    category: "comms",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "sms_list",
    description: "Read or search SMS messages with full pagination (up to 500 per page via limit + offset).",
    category: "comms",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        box: { type: "string", enum: ["inbox", "sent", "all"], default: "inbox" },
        query: { type: "string" },
        sender: { type: "string" },
        threadId: { type: "number" },
        limit: { type: "number", minimum: 1, maximum: 500, default: 20 },
        offset: { type: "number", minimum: 0, default: 0 },
      },
    },
  },
  {
    name: "sms_delete",
    description: "Natively delete SMS messages by ids, threadIds, sender substring, or olderThanDays (requires MYSOUL as Temporary Default SMS app). Defaults to dryRun=true to preview matches first.",
    category: "comms",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "number" } },
        threadIds: { type: "array", items: { type: "number" } },
        sender: { type: "string" },
        olderThanDays: { type: "number", minimum: 0.1 },
        dryRun: { type: "boolean", default: true },
      },
    },
  },
  {
    name: "sms_mark_read",
    description: "Mark SMS messages as read by ids, threadId, or allUnread=true (requires MYSOUL as Temporary Default SMS app).",
    category: "comms",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "number" } },
        threadId: { type: "number" },
        allUnread: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "sms_send",
    description: "Send an SMS text message to a phone number.",
    category: "comms",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        body: { type: "string" },
      },
      required: ["to", "body"],
    },
  },
  {
    name: "call_log_list",
    description: "List recent phone calls (incoming, outgoing, missed).",
    category: "comms",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number", minimum: 1, maximum: 100, default: 25 } },
    },
  },
  {
    name: "call_make",
    description: "Initiate a phone call (or open the dialer pre-filled if dialOnly is true).",
    category: "comms",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        number: { type: "string" },
        dialOnly: { type: "boolean", default: false },
      },
      required: ["number"],
    },
  },

  // ---- APPS, CLIPBOARD, CONTACTS, CALENDAR ----
  {
    name: "apps_list",
    description: "List installed Android apps with label, package name, and system flag.",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        includeSystem: { type: "boolean", default: false },
        query: { type: "string" },
      },
    },
  },
  {
    name: "app_launch",
    description: "Launch an installed app by packageName or fuzzy app label.",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        packageName: { type: "string" },
        label: { type: "string" },
      },
    },
  },
  {
    name: "clipboard_get",
    description: "Read current clipboard text (works best when app is foreground or Accessibility is active).",
    category: "productivity",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "clipboard_set",
    description: "Copy text to the Android clipboard.",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
  {
    name: "contacts_search",
    description: "Search contacts by name or phone number.",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number", minimum: 1, maximum: 100, default: 25 },
      },
    },
  },
  {
    name: "calendar_list",
    description: "List calendar events within a time window (epoch ms or days ahead).",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        daysAhead: { type: "number", minimum: 1, maximum: 365, default: 7 },
        limit: { type: "number", minimum: 1, maximum: 100, default: 30 },
      },
    },
  },
  {
    name: "calendar_create",
    description: "Create a new calendar event on the primary writable calendar.",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        location: { type: "string" },
        startMs: { type: "number" },
        endMs: { type: "number" },
      },
      required: ["title", "startMs"],
    },
  },
  {
    name: "alarm_set",
    description: "Set an alarm (hour/minute) or countdown timer (timerSeconds).",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        hour: { type: "number", minimum: 0, maximum: 23 },
        minute: { type: "number", minimum: 0, maximum: 59 },
        timerSeconds: { type: "number", minimum: 1, maximum: 86400 },
        message: { type: "string" },
      },
    },
  },

  // ---- FILES ----
  {
    name: "files_list",
    description: "List files and folders at a path (defaults to shared storage root /storage/emulated/0).",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", default: "/storage/emulated/0" },
        limit: { type: "number", minimum: 1, maximum: 500, default: 100 },
      },
    },
  },
  {
    name: "files_read",
    description: "Read a file as UTF-8 text or base64 (for small binaries).",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        encoding: { type: "string", enum: ["utf8", "base64"], default: "utf8" },
        maxBytes: { type: "number", minimum: 1, maximum: 5242880, default: 262144 },
      },
      required: ["path"],
    },
  },
  {
    name: "files_write",
    description: "Write or append text/base64 content to a file on device storage.",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
        encoding: { type: "string", enum: ["utf8", "base64"], default: "utf8" },
        append: { type: "boolean", default: false },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "files_delete",
    description: "Delete a file or directory on device storage.",
    category: "files",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        recursive: { type: "boolean", default: false },
      },
      required: ["path"],
    },
  },
  {
    name: "files_search",
    description: "Search for files by substring or extension under a directory.",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", default: "/storage/emulated/0" },
        query: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 200, default: 50 },
      },
      required: ["query"],
    },
  },

  // ---- CAMERA, AUDIO & MEDIA ----
  {
    name: "camera_capture",
    description: "Capture a photo from the back or front camera and return it as a JPEG image.",
    category: "media",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        lens: { type: "string", enum: ["back", "front"], default: "back" },
        maxWidth: { type: "number", minimum: 320, maximum: 1920, default: 960 },
        quality: { type: "number", minimum: 30, maximum: 95, default: 75 },
      },
    },
  },
  {
    name: "gallery_list",
    description: "List recent photos from MediaStore.",
    category: "media",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number", minimum: 1, maximum: 100, default: 20 } },
    },
  },
  {
    name: "gallery_read",
    description: "Read a photo from MediaStore by numeric ID and return a resized JPEG image.",
    category: "media",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "number" },
        maxWidth: { type: "number", minimum: 240, maximum: 1600, default: 800 },
        quality: { type: "number", minimum: 30, maximum: 95, default: 70 },
      },
      required: ["id"],
    },
  },
  {
    name: "audio_record",
    description: "Record an audio clip from the phone microphone (M4A/AAC) and return base64.",
    category: "media",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        durationSec: { type: "number", minimum: 1, maximum: 30, default: 5 },
      },
    },
  },
  {
    name: "tts_speak",
    description: "Speak text aloud using the phone's Text-to-Speech engine.",
    category: "media",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        rate: { type: "number", minimum: 0.5, maximum: 2.0, default: 1.0 },
      },
      required: ["text"],
    },
  },

  // ---- SHIZUKU POWER CONTROL ----
  {
    name: "shizuku_shell",
    description: "Execute a non-root ADB shell command through Shizuku.",
    category: "shizuku",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string" },
        timeoutMs: { type: "number", minimum: 1000, maximum: 60000, default: 15000 },
      },
      required: ["command"],
    },
  },
  {
    name: "shizuku_force_stop",
    description: "Force-stop an app package via Shizuku.",
    category: "shizuku",
    risky: true,
    inputSchema: {
      type: "object",
      properties: { packageName: { type: "string" } },
      required: ["packageName"],
    },
  },
  {
    name: "shizuku_install_apk",
    description: "Install an APK from a path on the phone via Shizuku (pm install -r).",
    category: "shizuku",
    risky: true,
    inputSchema: {
      type: "object",
      properties: { apkPath: { type: "string" } },
      required: ["apkPath"],
    },
  },
  {
    name: "shizuku_put_setting",
    description: "Update an Android system, secure, or global setting via Shizuku.",
    category: "shizuku",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        namespace: { type: "string", enum: ["system", "secure", "global"] },
        key: { type: "string" },
        value: { type: "string" },
      },
      required: ["namespace", "key", "value"],
    },
  },

  // ---- LIGHTNING SPEED SCREEN MAP & ON-DEVICE MACROS ----
  {
    name: "screens_list",
    description: "List all mapped Android & Samsung One UI screen shortcuts (direct Intents and cached local fallback macros), including user-saved custom screens.",
    category: "ui",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "screen_open",
    description: "Jump directly to a mapped screen by id (e.g. deep_sleep, background_limits, battery, app_info, wifi, bluetooth, accessibility, notifications, all_files, dnd, display, sound, storage, location, apps, power_saving, charging_settings). Tries direct Intent first (~100ms), then auto-runs its local fallback macro on-device if blocked.",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        packageName: { type: "string", description: "Optional target package for app_info or app_notifications." },
      },
      required: ["id"],
    },
  },
  {
    name: "screen_save",
    description: "Save or update a custom screen shortcut (direct Intent and/or fallback macro steps) persistently on the phone for instant future jumps.",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        label: { type: "string" },
        intent: {
          type: "object",
          properties: {
            action: { type: "string" },
            packageName: { type: "string" },
            className: { type: "string" },
            dataUri: { type: "string" },
          },
        },
        steps: { type: "array", items: { type: "object" } },
      },
      required: ["id", "label"],
    },
  },
  {
    name: "open_intent",
    description: "Launch any exported Android Intent directly (action, packageName, className, dataUri, string extras).",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string" },
        packageName: { type: "string" },
        className: { type: "string" },
        dataUri: { type: "string" },
        extras: { type: "object" },
      },
    },
  },
  {
    name: "ui_batch",
    description: "Execute a multi-step UI macro locally on the phone in ONE API call (zero network round-trips between steps). Step types: open_screen, open_intent, wait, wait_for_text, tap, long_press, swipe, scroll_to, type, global_action, tree, screenshot.",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          items: { type: "object" },
          description: "Ordered list of step objects, each containing a 'type' field plus step arguments.",
        },
        stopOnError: { type: "boolean", default: true },
        returnTree: { type: "boolean", default: false },
      },
      required: ["steps"],
    },
  },
  {
    name: "ui_scroll_select",
    description: "Scroll through a list on-device, tap every item matching targets[], optionally tap a confirm button (e.g. 'Add'), and return { selected, missing, scannedCount, confirmed } in ONE call.",
    category: "ui",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        targets: { type: "array", items: { type: "string" } },
        exact: { type: "boolean", default: true },
        maxScrolls: { type: "number", minimum: 1, maximum: 25, default: 12 },
        scrollToTopFirst: { type: "boolean", default: false },
        confirmText: { type: "string", description: "Optional button text to tap after selecting items (e.g. 'Add')." },
      },
      required: ["targets"],
    },
  },

  // ---- CONTACTS, CALL LOG & CALENDAR WRITE/DELETE (v1.3.0) ----
  {
    name: "contacts_create",
    description: "Create a new contact on the phone.",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
      },
    },
  },
  {
    name: "contacts_update",
    description: "Update an existing contact's name or phone by contactId or matchName.",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        contactId: { type: "number" },
        matchName: { type: "string" },
        name: { type: "string" },
        phone: { type: "string" },
      },
    },
  },
  {
    name: "contacts_delete",
    description: "Delete a contact by contactId or matchName.",
    category: "productivity",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        contactId: { type: "number" },
        matchName: { type: "string" },
      },
    },
  },
  {
    name: "call_log_delete",
    description: "Delete call log entries by ids, number substring, or olderThanDays (defaults to dryRun=true).",
    category: "comms",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "number" } },
        number: { type: "string" },
        olderThanDays: { type: "number", minimum: 0.1 },
        dryRun: { type: "boolean", default: true },
      },
    },
  },
  {
    name: "calendar_update",
    description: "Update an existing calendar event by id.",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "number" },
        title: { type: "string" },
        description: { type: "string" },
        location: { type: "string" },
        startMs: { type: "number" },
        endMs: { type: "number" },
      },
      required: ["id"],
    },
  },
  {
    name: "calendar_delete",
    description: "Delete a calendar event by id.",
    category: "productivity",
    risky: true,
    inputSchema: {
      type: "object",
      properties: { id: { type: "number" } },
      required: ["id"],
    },
  },

  // ---- PRO FILE MANAGER (v1.3.0) ----
  {
    name: "files_move",
    description: "Move or rename a file or folder.",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { src: { type: "string" }, dest: { type: "string" } },
      required: ["src", "dest"],
    },
  },
  {
    name: "files_copy",
    description: "Copy a file or folder.",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        src: { type: "string" },
        dest: { type: "string" },
        overwrite: { type: "boolean", default: false },
      },
      required: ["src", "dest"],
    },
  },
  {
    name: "files_mkdir",
    description: "Create a directory (including parent directories).",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  {
    name: "files_info",
    description: "Get file metadata (size, mimeType, modifiedMs, permissions) and optional SHA-256 checksum.",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        checksum: { type: "boolean", default: false },
      },
      required: ["path"],
    },
  },
  {
    name: "files_zip",
    description: "Compress one or more files/folders into a ZIP archive.",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        sources: { type: "array", items: { type: "string" } },
        destZip: { type: "string" },
      },
      required: ["sources", "destZip"],
    },
  },
  {
    name: "files_unzip",
    description: "Extract a ZIP archive into a destination directory.",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        zipPath: { type: "string" },
        destDir: { type: "string" },
      },
      required: ["zipPath", "destDir"],
    },
  },
  {
    name: "files_duplicates",
    description: "Scan storage for duplicate files (by size + head/tail SHA-256 hash) to find wasted space.",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", default: "/storage/emulated/0" },
        minSizeBytes: { type: "number", default: 102400 },
        maxResults: { type: "number", minimum: 1, maximum: 100, default: 25 },
      },
    },
  },
  {
    name: "media_scan",
    description: "Refresh Android MediaStore index for specified file paths so gallery/music updates immediately.",
    category: "files",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { paths: { type: "array", items: { type: "string" } } },
      required: ["paths"],
    },
  },

  // ---- DEVICE INTELLIGENCE, NETWORK, BLUETOOTH, SENSORS, MEDIA & SHARE (v1.3.0) ----
  {
    name: "usage_stats",
    description: "Get app screen time and last-used stats (requires Usage Stats Access in MYSOUL -> Perms).",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number", minimum: 1, maximum: 30, default: 7 },
        limit: { type: "number", minimum: 1, maximum: 100, default: 25 },
      },
    },
  },
  {
    name: "network_info",
    description: "Get detailed network status: Wi-Fi SSID, RSSI, link speed, IPv4 addresses, cellular carrier, VPN, data saver.",
    category: "system",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "bluetooth_list",
    description: "List paired Bluetooth devices and adapter status (requires BLUETOOTH_CONNECT).",
    category: "system",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "panel_open",
    description: "Open a floating Android Settings panel (internet, wifi, nfc, or volume).",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        panel: { type: "string", enum: ["internet", "wifi", "nfc", "volume"], default: "internet" },
      },
    },
  },
  {
    name: "sensors_read",
    description: "Read hardware sensors (all, light, proximity, accelerometer, gyroscope, magnetic, step_counter).",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        sensor: {
          type: "string",
          enum: ["all", "light", "proximity", "accelerometer", "gyroscope", "magnetic", "step_counter"],
          default: "all",
        },
      },
    },
  },
  {
    name: "battery_detail",
    description: "Get detailed battery info: health, voltage mV, current uA, charge counter uAh, technology, plug type, cycle count (Android 14+).",
    category: "system",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "media_control",
    description: "Control active media playback (play, pause, play_pause, next, previous, stop).",
    category: "media",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", enum: ["play", "pause", "play_pause", "next", "previous", "stop"] },
      },
      required: ["command"],
    },
  },
  {
    name: "notification_post",
    description: "Post a custom notification/alert directly on the phone.",
    category: "comms",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", default: "MYSOUL" },
        body: { type: "string" },
        priority: { type: "string", enum: ["default", "high"], default: "default" },
      },
      required: ["body"],
    },
  },
  {
    name: "share_content",
    description: "Open Android share sheet for text or a device file (uses FileProvider safely).",
    category: "productivity",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        filePath: { type: "string" },
        mimeType: { type: "string" },
        title: { type: "string", default: "Share via" },
      },
    },
  },
  {
    name: "url_open",
    description: "Open any URL or deep-link (https://, tel:, mailto:, geo:, app scheme) in its default handler.",
    category: "system",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
    },
  },

  // ---- MULTI-ACCOUNT GOOGLE GMAIL API v1 (SERVER-SIDE, v1.4.0) ----
  {
    name: "gmail_accounts",
    description: "List all connected Gmail accounts (email, alias, default flag) and OAuth setup status.",
    category: "gmail",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "gmail_profile",
    description: "Get Gmail account profile (emailAddress, messagesTotal, threadsTotal, historyId).",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { account: { type: "string", description: "Optional email or alias (defaults to default Gmail account)." } },
    },
  },
  {
    name: "gmail_search",
    description: "Search or list Gmail messages using full Gmail query syntax (e.g. 'is:unread from:hdfc newer_than:7d').",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        q: { type: "string" },
        labelIds: { type: "array", items: { type: "string" } },
        maxResults: { type: "number", minimum: 1, maximum: 100, default: 20 },
        pageToken: { type: "string" },
        includeSpamTrash: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "gmail_read",
    description: "Read a full Gmail message by id (decoded body, headers, labels, attachment metadata).",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        id: { type: "string" },
      },
      required: ["id"],
    },
  },
  {
    name: "gmail_attachment_download",
    description: "Download a Gmail attachment by messageId and attachmentId (returns base64).",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        messageId: { type: "string" },
        attachmentId: { type: "string" },
      },
      required: ["messageId", "attachmentId"],
    },
  },
  {
    name: "gmail_thread_get",
    description: "Read an entire Gmail conversation thread with all messages.",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        threadId: { type: "string" },
      },
      required: ["threadId"],
    },
  },
  {
    name: "gmail_send",
    description: "Send an email from a connected Gmail account.",
    category: "gmail",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        to: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
        cc: { type: "string" },
        bcc: { type: "string" },
        replyTo: { type: "string" },
        html: { type: "boolean", default: false },
        threadId: { type: "string" },
        inReplyTo: { type: "string" },
      },
      required: ["to", "subject", "body"],
    },
  },
  {
    name: "gmail_reply",
    description: "Reply directly inside an existing Gmail thread by messageId.",
    category: "gmail",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        messageId: { type: "string" },
        body: { type: "string" },
        replyAll: { type: "boolean", default: false },
        html: { type: "boolean", default: false },
      },
      required: ["messageId", "body"],
    },
  },
  {
    name: "gmail_drafts_list",
    description: "List Gmail drafts.",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 50, default: 20 },
      },
    },
  },
  {
    name: "gmail_draft_create",
    description: "Create a Gmail draft.",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        to: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
        cc: { type: "string" },
        bcc: { type: "string" },
        html: { type: "boolean", default: false },
        threadId: { type: "string" },
      },
      required: ["to", "subject", "body"],
    },
  },
  {
    name: "gmail_draft_send",
    description: "Send an existing Gmail draft by draftId.",
    category: "gmail",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        draftId: { type: "string" },
      },
      required: ["draftId"],
    },
  },
  {
    name: "gmail_modify",
    description: "Bulk add/remove Gmail labels on messages (mark read, unread, star, archive, move to label).",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        ids: { type: "array", items: { type: "string" } },
        addLabelIds: { type: "array", items: { type: "string" } },
        removeLabelIds: { type: "array", items: { type: "string" } },
      },
      required: ["ids"],
    },
  },
  {
    name: "gmail_trash",
    description: "Move Gmail messages to Trash or permanently delete (permanent=true). Defaults to dryRun=true.",
    category: "gmail",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        ids: { type: "array", items: { type: "string" } },
        permanent: { type: "boolean", default: false },
        dryRun: { type: "boolean", default: true },
      },
      required: ["ids"],
    },
  },
  {
    name: "gmail_labels_list",
    description: "List all system and custom Gmail labels.",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { account: { type: "string" } },
    },
  },
  {
    name: "gmail_label_create",
    description: "Create a custom Gmail label.",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        name: { type: "string" },
        labelListVisibility: { type: "string", enum: ["labelShow", "labelShowIfUnread", "labelHide"], default: "labelShow" },
        messageListVisibility: { type: "string", enum: ["show", "hide"], default: "show" },
      },
      required: ["name"],
    },
  },
  {
    name: "gmail_label_delete",
    description: "Delete a custom Gmail label by labelId.",
    category: "gmail",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        labelId: { type: "string" },
      },
      required: ["labelId"],
    },
  },
  {
    name: "gmail_filters_list",
    description: "List Gmail auto-routing filters.",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { account: { type: "string" } },
    },
  },
  {
    name: "gmail_filter_create",
    description: "Create a Gmail filter rule (auto-label, archive, mark read, forward, star).",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        criteria: { type: "object" },
        action: { type: "object" },
      },
      required: ["criteria", "action"],
    },
  },
  {
    name: "gmail_vacation_set",
    description: "Get (omit enableAutoReply) or update Gmail Out-of-Office vacation auto-responder.",
    category: "gmail",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        getOnly: { type: "boolean", default: false },
        enableAutoReply: { type: "boolean" },
        responseSubject: { type: "string" },
        responseBodyPlainText: { type: "string" },
        restrictToContacts: { type: "boolean", default: false },
        restrictToDomain: { type: "boolean", default: false },
      },
    },
  },

  // ---- MULTI-ACCOUNT GOOGLE DRIVE API v3 (SERVER-SIDE, v1.5.0) ----
  {
    name: "drive_about",
    description: "Get Google Drive user info and storage quota (used, limit, trash bytes).",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { account: { type: "string" } },
    },
  },
  {
    name: "drive_search",
    description: "Search or list Google Drive files/folders using Drive query syntax, folderId, or mimeType.",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        q: { type: "string", description: "Optional Drive query (e.g. \"name contains 'invoice'\")." },
        folderId: { type: "string" },
        mimeType: { type: "string" },
        includeTrashed: { type: "boolean", default: false },
        pageSize: { type: "number", minimum: 1, maximum: 100, default: 30 },
        pageToken: { type: "string" },
        orderBy: { type: "string" },
      },
    },
  },
  {
    name: "drive_file_get",
    description: "Get full metadata for a Google Drive file or folder.",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        fileId: { type: "string" },
      },
      required: ["fileId"],
    },
  },
  {
    name: "drive_read_text",
    description: "Read a text file or auto-export Google Docs/Sheets/Slides to text/CSV.",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        fileId: { type: "string" },
        exportMimeType: { type: "string" },
        maxBytes: { type: "number", minimum: 1024, maximum: 5242880, default: 524288 },
      },
      required: ["fileId"],
    },
  },
  {
    name: "drive_download",
    description: "Download a Google Drive binary file as base64 (up to 10 MB).",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        fileId: { type: "string" },
        maxBytes: { type: "number", minimum: 1024, maximum: 10485760, default: 5242880 },
      },
      required: ["fileId"],
    },
  },
  {
    name: "drive_upload",
    description: "Upload a new file (utf8 text or base64) to Google Drive root or a folder.",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        name: { type: "string" },
        content: { type: "string" },
        encoding: { type: "string", enum: ["utf8", "base64"], default: "utf8" },
        mimeType: { type: "string", default: "text/plain" },
        parentId: { type: "string" },
        description: { type: "string" },
        convertToMimeType: { type: "string" },
      },
      required: ["name", "content"],
    },
  },
  {
    name: "drive_update",
    description: "Rename, move (addParents/removeParents), star, trash/untrash, or update description of a Drive file.",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        fileId: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        starred: { type: "boolean" },
        trashed: { type: "boolean" },
        addParents: { type: "string" },
        removeParents: { type: "string" },
      },
      required: ["fileId"],
    },
  },
  {
    name: "drive_mkdir",
    description: "Create a new folder in Google Drive.",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        name: { type: "string" },
        parentId: { type: "string" },
      },
      required: ["name"],
    },
  },
  {
    name: "drive_copy",
    description: "Duplicate a Google Drive file (optionally rename or move to parentId).",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        fileId: { type: "string" },
        name: { type: "string" },
        parentId: { type: "string" },
      },
      required: ["fileId"],
    },
  },
  {
    name: "drive_trash",
    description: "Move Drive file(s) to Trash, restore (restore=true), or permanently delete (permanent=true). Defaults to dryRun=true.",
    category: "drive",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        fileIds: { type: "array", items: { type: "string" } },
        restore: { type: "boolean", default: false },
        permanent: { type: "boolean", default: false },
        dryRun: { type: "boolean", default: true },
      },
      required: ["fileIds"],
    },
  },
  {
    name: "drive_share",
    description: "Share a Drive file/folder with an email or anyone-with-link.",
    category: "drive",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        fileId: { type: "string" },
        type: { type: "string", enum: ["user", "group", "domain", "anyone"] },
        role: { type: "string", enum: ["reader", "commenter", "writer"], default: "reader" },
        emailAddress: { type: "string" },
        sendNotificationEmail: { type: "boolean", default: false },
      },
      required: ["fileId"],
    },
  },
  {
    name: "drive_permissions_list",
    description: "List sharing permissions on a Google Drive file/folder.",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        fileId: { type: "string" },
      },
      required: ["fileId"],
    },
  },
  {
    name: "drive_permission_delete",
    description: "Revoke a sharing permission from a Google Drive file/folder.",
    category: "drive",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        fileId: { type: "string" },
        permissionId: { type: "string" },
      },
      required: ["fileId", "permissionId"],
    },
  },
  {
    name: "drive_shared_drives",
    description: "List Shared Drives (Team Drives).",
    category: "drive",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { account: { type: "string" } },
    },
  },
  {
    name: "drive_empty_trash",
    description: "Preview or permanently empty Google Drive Trash (defaults to dryRun=true).",
    category: "drive",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        dryRun: { type: "boolean", default: true },
      },
    },
  },

  // ---- GOOGLE CALENDAR (v2.0.0) ----
  {
    name: "gcal_calendars_list",
    description: "List all Google Calendars for the account.",
    category: "gcal",
    risky: false,
    inputSchema: { type: "object", properties: { account: { type: "string" } } },
  },
  {
    name: "gcal_events_list",
    description: "List Google Calendar events (supports timeMin/timeMax ISO strings, query q, calendarId).",
    category: "gcal",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        calendarId: { type: "string", default: "primary" },
        timeMin: { type: "string" },
        timeMax: { type: "string" },
        q: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 100, default: 25 },
      },
    },
  },
  {
    name: "gcal_event_create",
    description: "Create a Google Calendar event (ISO datetime or YYYY-MM-DD for all-day).",
    category: "gcal",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        calendarId: { type: "string", default: "primary" },
        summary: { type: "string" },
        start: { type: "string" },
        end: { type: "string" },
        timeZone: { type: "string" },
        description: { type: "string" },
        location: { type: "string" },
        attendees: { type: "array", items: { type: "string" } },
      },
      required: ["summary", "start", "end"],
    },
  },
  {
    name: "gcal_event_update",
    description: "Update an existing Google Calendar event.",
    category: "gcal",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        calendarId: { type: "string", default: "primary" },
        eventId: { type: "string" },
        summary: { type: "string" },
        start: { type: "string" },
        end: { type: "string" },
        timeZone: { type: "string" },
        description: { type: "string" },
        location: { type: "string" },
      },
      required: ["eventId"],
    },
  },
  {
    name: "gcal_event_delete",
    description: "Delete a Google Calendar event.",
    category: "gcal",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        calendarId: { type: "string", default: "primary" },
        eventId: { type: "string" },
      },
      required: ["eventId"],
    },
  },
  {
    name: "gcal_freebusy",
    description: "Check free/busy intervals across Google Calendars.",
    category: "gcal",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        timeMin: { type: "string" },
        timeMax: { type: "string" },
        calendarIds: { type: "array", items: { type: "string" } },
      },
      required: ["timeMin", "timeMax"],
    },
  },

  // ---- GOOGLE CONTACTS (PEOPLE API, v2.0.0) ----
  {
    name: "gcontacts_list",
    description: "List Google Contacts (People API).",
    category: "gcontacts",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        pageSize: { type: "number", minimum: 1, maximum: 200, default: 50 },
        pageToken: { type: "string" },
      },
    },
  },
  {
    name: "gcontacts_search",
    description: "Search Google Contacts by name, phone, or email.",
    category: "gcontacts",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        query: { type: "string" },
        pageSize: { type: "number", minimum: 1, maximum: 30, default: 15 },
      },
      required: ["query"],
    },
  },
  {
    name: "gcontacts_create",
    description: "Create a Google Contact.",
    category: "gcontacts",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        givenName: { type: "string" },
        familyName: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        organization: { type: "string" },
        notes: { type: "string" },
      },
    },
  },
  {
    name: "gcontacts_update",
    description: "Update a Google Contact by resourceName.",
    category: "gcontacts",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        resourceName: { type: "string" },
        givenName: { type: "string" },
        familyName: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
      },
      required: ["resourceName"],
    },
  },
  {
    name: "gcontacts_delete",
    description: "Delete a Google Contact by resourceName.",
    category: "gcontacts",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        resourceName: { type: "string" },
      },
      required: ["resourceName"],
    },
  },

  // ---- GOOGLE TASKS (v2.0.0) ----
  {
    name: "gtasks_lists",
    description: "List Google Tasks lists.",
    category: "gtasks",
    risky: false,
    inputSchema: { type: "object", properties: { account: { type: "string" } } },
  },
  {
    name: "gtasks_list",
    description: "List tasks inside a Google Task list.",
    category: "gtasks",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        tasklistId: { type: "string", default: "@default" },
        showCompleted: { type: "boolean", default: false },
        maxResults: { type: "number", minimum: 1, maximum: 100, default: 50 },
      },
    },
  },
  {
    name: "gtasks_create",
    description: "Create a Google Task.",
    category: "gtasks",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        tasklistId: { type: "string", default: "@default" },
        title: { type: "string" },
        notes: { type: "string" },
        due: { type: "string", description: "RFC 3339 timestamp." },
      },
      required: ["title"],
    },
  },
  {
    name: "gtasks_update",
    description: "Update or complete a Google Task (status: 'needsAction' or 'completed').",
    category: "gtasks",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        tasklistId: { type: "string", default: "@default" },
        taskId: { type: "string" },
        title: { type: "string" },
        notes: { type: "string" },
        due: { type: "string" },
        status: { type: "string", enum: ["needsAction", "completed"] },
      },
      required: ["taskId"],
    },
  },
  {
    name: "gtasks_delete",
    description: "Delete a Google Task.",
    category: "gtasks",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        tasklistId: { type: "string", default: "@default" },
        taskId: { type: "string" },
      },
      required: ["taskId"],
    },
  },

  // ---- GOOGLE DOCS (v2.0.0) ----
  {
    name: "gdocs_create",
    description: "Create a Google Doc (with optional initial text).",
    category: "gdocs",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        title: { type: "string" },
        text: { type: "string" },
      },
      required: ["title"],
    },
  },
  {
    name: "gdocs_read",
    description: "Read extracted text from a Google Doc.",
    category: "gdocs",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        documentId: { type: "string" },
      },
      required: ["documentId"],
    },
  },
  {
    name: "gdocs_append",
    description: "Append text to the end of a Google Doc.",
    category: "gdocs",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        documentId: { type: "string" },
        text: { type: "string" },
      },
      required: ["documentId", "text"],
    },
  },

  // ---- GOOGLE SHEETS (v2.0.0) ----
  {
    name: "gsheets_create",
    description: "Create a Google Sheet (with optional sheet tab names).",
    category: "gsheets",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        title: { type: "string" },
        sheetNames: { type: "array", items: { type: "string" } },
      },
      required: ["title"],
    },
  },
  {
    name: "gsheets_info",
    description: "Get Google Sheet title, URL, and tab names/dimensions.",
    category: "gsheets",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        spreadsheetId: { type: "string" },
      },
      required: ["spreadsheetId"],
    },
  },
  {
    name: "gsheets_read",
    description: "Read cell values from a Google Sheet range (e.g. 'Sheet1!A1:D20').",
    category: "gsheets",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        spreadsheetId: { type: "string" },
        range: { type: "string" },
      },
      required: ["spreadsheetId", "range"],
    },
  },
  {
    name: "gsheets_write",
    description: "Write/overwrite cell values in a Google Sheet range.",
    category: "gsheets",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        spreadsheetId: { type: "string" },
        range: { type: "string" },
        values: { type: "array", items: { type: "array" } },
      },
      required: ["spreadsheetId", "range", "values"],
    },
  },
  {
    name: "gsheets_append",
    description: "Append rows to a Google Sheet.",
    category: "gsheets",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        spreadsheetId: { type: "string" },
        range: { type: "string" },
        values: { type: "array", items: { type: "array" } },
      },
      required: ["spreadsheetId", "range", "values"],
    },
  },

  // ---- GOOGLE SLIDES (v2.0.0) ----
  {
    name: "gslides_create",
    description: "Create a Google Slides presentation.",
    category: "gslides",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        title: { type: "string" },
      },
      required: ["title"],
    },
  },
  {
    name: "gslides_read",
    description: "Read extracted text per slide from a Google Slides presentation.",
    category: "gslides",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        presentationId: { type: "string" },
      },
      required: ["presentationId"],
    },
  },
  {
    name: "gslides_add_slide",
    description: "Add a new title+body slide to a Google Slides presentation.",
    category: "gslides",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        presentationId: { type: "string" },
        title: { type: "string" },
        body: { type: "string" },
      },
      required: ["presentationId"],
    },
  },

  // ---- YOUTUBE (v2.0.0) ----
  {
    name: "youtube_channel",
    description: "Get the connected Google account's YouTube channel info and statistics.",
    category: "youtube",
    risky: false,
    inputSchema: { type: "object", properties: { account: { type: "string" } } },
  },
  {
    name: "youtube_playlists",
    description: "List YouTube playlists on the connected account.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 50, default: 25 },
      },
    },
  },
  {
    name: "youtube_subscriptions",
    description: "List YouTube subscriptions on the connected account.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 50, default: 25 },
      },
    },
  },
  {
    name: "youtube_search",
    description: "Search YouTube videos, channels, or playlists.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        q: { type: "string" },
        type: { type: "string", enum: ["video", "channel", "playlist"], default: "video" },
        maxResults: { type: "number", minimum: 1, maximum: 25, default: 10 },
      },
      required: ["q"],
    },
  },
  {
    name: "youtube_channel_by_handle",
    description: "Look up any public YouTube channel by @handle or channelId.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        handle: { type: "string" },
        channelId: { type: "string" },
      },
    },
  },
  {
    name: "youtube_videos_list",
    description: "List uploaded videos on the connected YouTube channel with views, likes, comments, duration, and privacy status.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 50, default: 20 },
        pageToken: { type: "string" },
      },
    },
  },
  {
    name: "youtube_video_get",
    description: "Get full metadata and statistics for one or more YouTube video IDs.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        videoId: { type: "string" },
        videoIds: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "youtube_video_update",
    description: "Update a YouTube video's title, description, tags, categoryId, privacyStatus, or madeForKids.",
    category: "youtube",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        videoId: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        categoryId: { type: "string" },
        privacyStatus: { type: "string", enum: ["public", "unlisted", "private"] },
        madeForKids: { type: "boolean" },
        defaultLanguage: { type: "string" },
      },
      required: ["videoId"],
    },
  },
  {
    name: "youtube_video_delete",
    description: "Permanently delete a YouTube video (defaults to dryRun=true).",
    category: "youtube",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        videoId: { type: "string" },
        dryRun: { type: "boolean", default: true },
      },
      required: ["videoId"],
    },
  },
  {
    name: "youtube_video_upload",
    description: "Upload a video to YouTube via resumable upload from videoUrl or videoBase64 (defaults to private).",
    category: "youtube",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        categoryId: { type: "string", default: "22" },
        privacyStatus: { type: "string", enum: ["public", "unlisted", "private"], default: "private" },
        madeForKids: { type: "boolean" },
        mimeType: { type: "string", default: "video/mp4" },
        videoUrl: { type: "string" },
        videoBase64: { type: "string" },
      },
      required: ["title"],
    },
  },
  {
    name: "youtube_thumbnail_set",
    description: "Set a custom thumbnail image on a YouTube video (from imageUrl or imageBase64).",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        videoId: { type: "string" },
        imageUrl: { type: "string" },
        imageBase64: { type: "string" },
        mimeType: { type: "string", default: "image/jpeg" },
      },
      required: ["videoId"],
    },
  },
  {
    name: "youtube_playlist_create",
    description: "Create a new YouTube playlist.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        privacyStatus: { type: "string", enum: ["public", "unlisted", "private"], default: "private" },
      },
      required: ["title"],
    },
  },
  {
    name: "youtube_playlist_update",
    description: "Update a YouTube playlist title, description, or privacyStatus.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        playlistId: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        privacyStatus: { type: "string", enum: ["public", "unlisted", "private"] },
      },
      required: ["playlistId"],
    },
  },
  {
    name: "youtube_playlist_delete",
    description: "Delete a YouTube playlist.",
    category: "youtube",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        playlistId: { type: "string" },
      },
      required: ["playlistId"],
    },
  },
  {
    name: "youtube_playlist_items_list",
    description: "List videos inside a YouTube playlist.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        playlistId: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 50, default: 25 },
        pageToken: { type: "string" },
      },
      required: ["playlistId"],
    },
  },
  {
    name: "youtube_playlist_item_add",
    description: "Add a video to a YouTube playlist.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        playlistId: { type: "string" },
        videoId: { type: "string" },
        position: { type: "number" },
      },
      required: ["playlistId", "videoId"],
    },
  },
  {
    name: "youtube_playlist_item_remove",
    description: "Remove a video entry from a YouTube playlist by playlistItemId.",
    category: "youtube",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        playlistItemId: { type: "string" },
      },
      required: ["playlistItemId"],
    },
  },
  {
    name: "youtube_comments_list",
    description: "List comments on a YouTube video or across the entire connected channel (allOnChannel=true).",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        videoId: { type: "string" },
        channelId: { type: "string" },
        allOnChannel: { type: "boolean", default: false },
        order: { type: "string", enum: ["time", "relevance"], default: "time" },
        maxResults: { type: "number", minimum: 1, maximum: 100, default: 20 },
        pageToken: { type: "string" },
      },
    },
  },
  {
    name: "youtube_comment_reply",
    description: "Reply to a YouTube comment by parentId.",
    category: "youtube",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        parentId: { type: "string" },
        text: { type: "string" },
      },
      required: ["parentId", "text"],
    },
  },
  {
    name: "youtube_comment_post",
    description: "Post a top-level comment on a YouTube video.",
    category: "youtube",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        videoId: { type: "string" },
        text: { type: "string" },
      },
      required: ["videoId", "text"],
    },
  },
  {
    name: "youtube_comment_moderate",
    description: "Approve, hold, or reject a YouTube comment (optionally banAuthor).",
    category: "youtube",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        commentId: { type: "string" },
        moderationStatus: { type: "string", enum: ["published", "heldForReview", "rejected"] },
        banAuthor: { type: "boolean", default: false },
      },
      required: ["commentId", "moderationStatus"],
    },
  },
  {
    name: "youtube_comment_delete",
    description: "Delete a YouTube comment by commentId.",
    category: "youtube",
    risky: true,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        commentId: { type: "string" },
      },
      required: ["commentId"],
    },
  },
  {
    name: "youtube_captions_list",
    description: "List caption/subtitle tracks on a YouTube video.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        videoId: { type: "string" },
      },
      required: ["videoId"],
    },
  },
  {
    name: "youtube_rate_video",
    description: "Like, dislike, or clear rating on a YouTube video.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        videoId: { type: "string" },
        rating: { type: "string", enum: ["like", "dislike", "none"], default: "like" },
      },
      required: ["videoId"],
    },
  },
  {
    name: "youtube_analytics_report",
    description: "Run a custom YouTube Analytics v2 report (requires YouTube Analytics API + yt-analytics.readonly scope).",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        startDate: { type: "string", description: "YYYY-MM-DD (defaults to 28 days ago)." },
        endDate: { type: "string", description: "YYYY-MM-DD (defaults to today)." },
        metrics: { type: "string" },
        dimensions: { type: "string" },
        filters: { type: "string" },
        sort: { type: "string" },
        maxResults: { type: "number" },
      },
    },
  },
  {
    name: "youtube_top_videos",
    description: "Get top-performing videos by views/watch time over a date range (YouTube Analytics API v2).",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        startDate: { type: "string" },
        endDate: { type: "string" },
        sort: { type: "string", default: "-views" },
        maxResults: { type: "number", minimum: 1, maximum: 50, default: 10 },
      },
    },
  },
  {
    name: "youtube_traffic_sources",
    description: "Get YouTube traffic source breakdown (search, suggested, browse, external, shorts) for channel or a video.",
    category: "youtube",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string" },
        videoId: { type: "string" },
        startDate: { type: "string" },
        endDate: { type: "string" },
      },
    },
  },
  // ---- PERSONAL MEMORY & SECOND BRAIN (v3.0.0 — SQLite FTS5) ----
  {
    name: "memory_save",
    description: "Save a personal fact, preference, note, or idea into MYSOUL's shared SQLite FTS5 memory (redacts card/CVV/PIN digits automatically).",
    category: "memory",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string" },
        category: { type: "string", default: "general" },
        tags: { type: "string", description: "Comma-separated tags." },
        source: { type: "string", default: "mcp" },
      },
      required: ["content"],
    },
  },
  {
    name: "memory_search",
    description: "Search MYSOUL's shared personal memories using SQLite FTS5 keyword search.",
    category: "memory",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        category: { type: "string" },
        limit: { type: "number", minimum: 1, maximum: 100, default: 20 },
      },
      required: ["query"],
    },
  },
  {
    name: "memory_list",
    description: "List recent saved personal memories (optionally filtered by category).",
    category: "memory",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string" },
        limit: { type: "number", minimum: 1, maximum: 200, default: 30 },
      },
    },
  },
  {
    name: "memory_complete",
    description: "Mark a saved personal memory/reminder complete (status='done') or reopen it (reopen=true).",
    category: "memory",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "number" },
        reason: { type: "string" },
        reopen: { type: "boolean", default: false },
      },
      required: ["id"],
    },
  },
  {
    name: "memory_delete",
    description: "Delete a saved personal memory by numeric id.",
    category: "memory",
    risky: true,
    inputSchema: {
      type: "object",
      properties: { id: { type: "number" } },
      required: ["id"],
    },
  },
  // ---- PERSONAL FINANCE & LIFE ADMIN (v3.0.0 — read-only, masked, omwaman1 + SMS) ----
  {
    name: "finance_scan",
    description: "Manually run a read-only local scan over omwaman1@gmail.com Gmail and Android SMS to extract INR transactions, bills, travel PNRs, deliveries, and subscriptions. Skips OTPs and masks account numbers locally (zero LLM calls).",
    category: "finance",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string", default: "omwaman1@gmail.com" },
        includeSms: { type: "boolean", default: true },
        includeEmail: { type: "boolean", default: true },
        maxEmails: { type: "number", minimum: 5, maximum: 80, default: 40 },
        maxSms: { type: "number", minimum: 20, maximum: 500, default: 250 },
        createCalendarReminders: { type: "boolean", default: true },
        syncSheet: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "finance_summary",
    description: "Get monthly INR spending summary, income, net, top categories, channel breakdown, and open bills.",
    category: "finance",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { month: { type: "string", description: "YYYY-MM (defaults to current IST month)." } },
    },
  },
  {
    name: "finance_transactions",
    description: "List masked INR transactions parsed from omwaman1 Gmail and Android SMS.",
    category: "finance",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        month: { type: "string" },
        category: { type: "string" },
        limit: { type: "number", minimum: 1, maximum: 200, default: 40 },
      },
    },
  },
  {
    name: "finance_bills",
    description: "List detected bills & credit-card statements (due dates, masked account) or mark a bill paid.",
    category: "finance",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["open", "paid"] },
        markPaidId: { type: "number" },
      },
    },
  },
  {
    name: "finance_trips_orders",
    description: "List detected travel PNRs (flight, train, bus, hotel) and package deliveries.",
    category: "finance",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["flight", "train", "bus", "hotel", "delivery"] },
        limit: { type: "number", minimum: 1, maximum: 100, default: 40 },
      },
    },
  },
  {
    name: "finance_subscriptions",
    description: "List detected recurring subscriptions and estimated next renewal dates.",
    category: "finance",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "finance_cards_manage",
    description: "List, add, or delete masked card metadata ONLY (bank, nickname, last 4 digits, billing day, due day, credit limit). Full card numbers and CVVs are blocked.",
    category: "finance",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "add", "delete"], default: "list" },
        id: { type: "number" },
        bank: { type: "string" },
        nickname: { type: "string" },
        last4: { type: "string" },
        billingDay: { type: "number" },
        dueDay: { type: "number" },
        creditLimit: { type: "number" },
        notes: { type: "string" },
      },
    },
  },
  {
    name: "finance_card_balances",
    description: "Get exact latest generated credit card statement bill (total due, min due, due date, credit limit, PDF-verified flag) plus running unbilled spend estimate & estimated total outstanding per card.",
    category: "finance",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "finance_sync_sheet",
    description: "Export MYSOUL Finance Dashboard (Summary, Transactions, Bills, Trips & Orders, Subscriptions, Cards) to a Google Sheet in omwaman1@gmail.com.",
    category: "finance",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { account: { type: "string", default: "omwaman1@gmail.com" } },
    },
  },
  {
    name: "db_backup_now",
    description: "Create an AES-256-GCM encrypted backup of MYSOUL's SQLite database and upload it to MYSOUL-Backups in omwaman1@gmail.com Google Drive.",
    category: "finance",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { account: { type: "string", default: "omwaman1@gmail.com" } },
    },
  },
  // ---- TELEGRAM COMPANION (v3.0.0) ----
  {
    name: "telegram_send_briefing",
    description: "Generate and send the MYSOUL morning briefing (Finance, Calendar, Tasks, unread count, YouTube stats, phone battery) to the owner's locked Telegram chat.",
    category: "telegram",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
  // ---- CHEQ CREDIT CARD BILLS MCP (via https://mcp.cheq.one/mcp OAuth 2.1 CIMD) ----
  {
    name: "cheq_list_cards",
    description: "List credit cards linked in CheQ (card_id, issuer, masked last 4 digits).",
    category: "cheq",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { issuer: { type: "string", description: "Optional issuer filter (e.g. HDFC, SBI, Axis)." } },
    },
  },
  {
    name: "cheq_list_bills",
    description: "List live BBPS credit card bills from CheQ (bill_id, validation_id, due date, total/min due).",
    category: "cheq",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        card_id: { type: "string" },
        card_ids: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "cheq_fetch_bill",
    description: "Fetch fresh BBPS bill for a CheQ card_id if cheq_list_bills returned no bill.",
    category: "cheq",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { card_id: { type: "string" } },
      required: ["card_id"],
    },
  },
  {
    name: "cheq_get_rewards",
    description: "Get live CheQ points & chips balances (and optional chips earn estimate for a bill_id + amount).",
    category: "cheq",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        bill_id: { type: "string" },
        amount: { type: "string" },
      },
    },
  },
  {
    name: "cheq_create_quote",
    description: "Create a bill payment quote on CheQ showing payable amount, reward burn, and chips earned.",
    category: "cheq",
    risky: false,
    inputSchema: {
      type: "object",
      properties: {
        bill_id: { type: "string" },
        amount: { type: "string" },
        reward_selection: { type: "object" },
      },
      required: ["bill_id", "amount"],
    },
  },
  {
    name: "cheq_initiate_payment",
    description: "Start a CheQ credit card bill payment from a confirmed quote_id (returns a 10-min UPI link; user pays via UPI PIN).",
    category: "cheq",
    risky: true,
    inputSchema: {
      type: "object",
      properties: { quote_id: { type: "string" } },
      required: ["quote_id"],
    },
  },
  {
    name: "cheq_get_payment_status",
    description: "Check live payment status on CheQ (PAY_IN, PAYOUT, SUCCESS, FAILED, REFUNDED).",
    category: "cheq",
    risky: false,
    inputSchema: {
      type: "object",
      properties: { payment_id: { type: "string" } },
      required: ["payment_id"],
    },
  },
  {
    name: "cheq_list_transactions",
    description: "List past credit card bill payment transactions from CheQ.",
    category: "cheq",
    risky: false,
    inputSchema: { type: "object", properties: {} },
  },
];
