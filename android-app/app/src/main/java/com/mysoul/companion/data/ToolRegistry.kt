package com.mysoul.companion.data

data class ToolMeta(
    val name: String,
    val category: String,
    val description: String,
    val risky: Boolean = false,
)

object ToolRegistry {
    val all: List<ToolMeta> = listOf(
        ToolMeta("device_info", "system", "Battery, RAM, storage, network, screen, permissions"),
        ToolMeta("set_volume", "system", "Set media/ring/alarm/notification volume"),
        ToolMeta("set_brightness", "system", "Set screen brightness or auto mode"),
        ToolMeta("set_dnd", "system", "Toggle Do Not Disturb mode"),
        ToolMeta("set_flashlight", "system", "Turn flashlight on/off"),
        ToolMeta("vibrate", "system", "Vibrate device"),
        ToolMeta("wake_screen", "system", "Turn screen on briefly"),
        ToolMeta("get_location", "system", "Get GPS/network location"),
        ToolMeta("open_settings", "system", "Open an Android Settings screen"),

        ToolMeta("ui_tree", "ui", "Dump Accessibility UI tree"),
        ToolMeta("ui_tap", "ui", "Tap screen coordinates or matching element"),
        ToolMeta("ui_long_press", "ui", "Long-press coordinates or element"),
        ToolMeta("ui_swipe", "ui", "Swipe by coordinates or direction"),
        ToolMeta("ui_type", "ui", "Type text into focused or matched field"),
        ToolMeta("ui_global_action", "ui", "Back, home, recents, notifications, lock"),
        ToolMeta("screen_screenshot", "ui", "Capture screen via Accessibility API"),

        ToolMeta("notifications_list", "comms", "Read active and recent notifications"),
        ToolMeta("notifications_reply", "comms", "Reply inline to notification", risky = true),
        ToolMeta("notifications_dismiss", "comms", "Dismiss one or all notifications"),
        ToolMeta("sms_status", "comms", "Check Default SMS role & message counts"),
        ToolMeta("sms_list", "comms", "Read/search SMS messages with offset pagination"),
        ToolMeta("sms_delete", "comms", "Natively delete SMS (requires Default SMS app)", risky = true),
        ToolMeta("sms_mark_read", "comms", "Mark SMS messages as read (requires Default SMS app)"),
        ToolMeta("sms_send", "comms", "Send an SMS text message", risky = true),
        ToolMeta("call_log_list", "comms", "Read recent call history"),
        ToolMeta("call_make", "comms", "Place a phone call or open dialer", risky = true),

        ToolMeta("apps_list", "productivity", "List installed apps"),
        ToolMeta("app_launch", "productivity", "Launch an app"),
        ToolMeta("clipboard_get", "productivity", "Read clipboard text"),
        ToolMeta("clipboard_set", "productivity", "Write clipboard text"),
        ToolMeta("contacts_search", "productivity", "Search contacts"),
        ToolMeta("calendar_list", "productivity", "List calendar events"),
        ToolMeta("calendar_create", "productivity", "Create calendar event"),
        ToolMeta("alarm_set", "productivity", "Set alarm or timer"),

        ToolMeta("files_list", "files", "List directory contents"),
        ToolMeta("files_read", "files", "Read text or base64 file"),
        ToolMeta("files_write", "files", "Write or append file"),
        ToolMeta("files_delete", "files", "Delete file or folder", risky = true),
        ToolMeta("files_search", "files", "Search files by name"),

        ToolMeta("camera_capture", "media", "Capture front/back camera photo"),
        ToolMeta("gallery_list", "media", "List recent gallery photos"),
        ToolMeta("gallery_read", "media", "Read gallery photo by ID"),
        ToolMeta("audio_record", "media", "Record microphone clip (M4A)"),
        ToolMeta("tts_speak", "media", "Speak text via Text-to-Speech"),

        ToolMeta("shizuku_shell", "shizuku", "Run ADB shell command via Shizuku", risky = true),
        ToolMeta("shizuku_force_stop", "shizuku", "Force-stop app via Shizuku", risky = true),
        ToolMeta("shizuku_install_apk", "shizuku", "Install APK via Shizuku", risky = true),
        ToolMeta("shizuku_put_setting", "shizuku", "Modify system/secure/global setting", risky = true),

        ToolMeta("screens_list", "ui", "List mapped Android/Samsung screen shortcuts"),
        ToolMeta("screen_open", "ui", "Open mapped screen via direct Intent or local macro"),
        ToolMeta("screen_save", "ui", "Save custom screen shortcut/macro"),
        ToolMeta("open_intent", "system", "Launch any exported Android Intent directly"),
        ToolMeta("ui_batch", "ui", "Execute multi-step UI macro locally in 1 call"),
        ToolMeta("ui_scroll_select", "ui", "Scroll list and multi-select items on-device"),

        ToolMeta("contacts_create", "productivity", "Create a new contact"),
        ToolMeta("contacts_update", "productivity", "Update contact name or phone"),
        ToolMeta("contacts_delete", "productivity", "Delete a contact", risky = true),
        ToolMeta("call_log_delete", "comms", "Delete call log entries (dryRun default)", risky = true),
        ToolMeta("calendar_update", "productivity", "Update a calendar event"),
        ToolMeta("calendar_delete", "productivity", "Delete a calendar event", risky = true),

        ToolMeta("files_move", "files", "Move or rename a file/folder"),
        ToolMeta("files_copy", "files", "Copy a file/folder"),
        ToolMeta("files_mkdir", "files", "Create a directory"),
        ToolMeta("files_info", "files", "Get file metadata and optional SHA-256"),
        ToolMeta("files_zip", "files", "Create a ZIP archive"),
        ToolMeta("files_unzip", "files", "Extract a ZIP archive"),
        ToolMeta("files_duplicates", "files", "Find duplicate files wasting storage"),
        ToolMeta("media_scan", "files", "Refresh MediaStore index for paths"),

        ToolMeta("usage_stats", "system", "Screen time and app usage stats"),
        ToolMeta("network_info", "system", "Wi-Fi SSID, IPv4, RSSI, carrier, VPN, data saver"),
        ToolMeta("bluetooth_list", "system", "List paired Bluetooth devices"),
        ToolMeta("panel_open", "system", "Open floating Settings panel (internet/wifi/nfc/volume)"),
        ToolMeta("sensors_read", "system", "Read light, proximity, accel, gyro, compass, steps"),
        ToolMeta("battery_detail", "system", "Health, voltage, current mA, charge counter, cycles"),
        ToolMeta("media_control", "media", "Play, pause, next, previous, stop media"),
        ToolMeta("notification_post", "comms", "Post a custom notification on phone"),
        ToolMeta("share_content", "productivity", "Share text or file via Android share sheet"),
        ToolMeta("url_open", "system", "Open URL or deep-link in default handler"),
    )

    val riskyNames: Set<String> = all.filter { it.risky }.map { it.name }.toSet()
}
