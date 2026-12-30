# MYSOUL MCP Tool Reference (51 Tools)

All tools are exposed over both:
* **MCP Streamable HTTP:** `POST /mcp`
* **REST API:** `POST /api/tools/<tool_name>` with JSON arguments

| Category | Tool | Risky | Description |
| :--- | :--- | :---: | :--- |
| system | `device_info` | | Battery, charging, temp, RAM, storage, network, screen, brightness, volumes, DND, permissions, Shizuku status |
| system | `set_volume` | | Set `media`, `ring`, `alarm`, or `notification` volume (0–100%) |
| system | `set_brightness` | | Set screen brightness (0–255) or `auto: true` |
| system | `set_dnd` | | Enable/disable Do Not Disturb |
| system | `set_flashlight` | | Turn camera torch on/off |
| system | `vibrate` | | Vibrate for `durationMs` |
| system | `wake_screen` | | Wake screen briefly |
| system | `get_location` | | Get GPS/network coordinates (`fresh` optional) |
| system | `open_settings` | | Open Android settings page |
| ui | `ui_tree` | | Dump Accessibility UI hierarchy JSON |
| ui | `ui_tap` | | Tap `(x, y)` or match `text`/`contentDesc`/`resourceId` |
| ui | `ui_long_press` | | Long-press `(x, y)` or matching node |
| ui | `ui_swipe` | | Swipe by coordinates or `direction` (`up`/`down`/`left`/`right`) |
| ui | `ui_type` | | Type text into focused or matched input field |
| ui | `ui_global_action` | | `back`, `home`, `recents`, `notifications`, `quick_settings`, `power_dialog`, `lock_screen` |
| ui | `screen_screenshot` | | Android 11+ Accessibility screenshot returned as JPEG image |
| comms | `notifications_list` | | List active and cached notifications |
| comms | `notifications_reply` | ✓ | Inline reply to notification via `RemoteInput` |
| comms | `notifications_dismiss` | | Dismiss one notification by `key` or `all: true` |
| comms | `sms_list` | | Search/list inbox, sent, or all SMS |
| comms | `sms_send` | ✓ | Send SMS message |
| comms | `call_log_list` | | List recent call history |
| comms | `call_make` | ✓ | Make a phone call or open dialer (`dialOnly: true`) |
| productivity | `apps_list` | | List installed apps |
| productivity | `app_launch` | | Launch app by `packageName` or fuzzy `label` |
| productivity | `clipboard_get` | | Read clipboard text |
| productivity | `clipboard_set` | | Write clipboard text |
| productivity | `contacts_search` | | Search contacts by name or number |
| productivity | `calendar_list` | | List upcoming calendar events |
| productivity | `calendar_create` | | Create calendar event |
| productivity | `alarm_set` | | Set alarm (`hour`, `minute`) or countdown timer (`timerSeconds`) |
| files | `files_list` | | List directory contents |
| files | `files_read` | | Read UTF-8 text or base64 file |
| files | `files_write` | | Write/append UTF-8 or base64 file |
| files | `files_delete` | ✓ | Delete file or folder |
| files | `files_search` | | Search files under directory |
| media | `camera_capture` | | Headless Camera2 capture (`back`/`front`) returned as JPEG |
| media | `gallery_list` | | List recent MediaStore photos |
| media | `gallery_read` | | Read resized photo from MediaStore by ID |
| media | `audio_record` | | Record microphone clip (M4A, 1–30s) |
| media | `tts_speak` | | Speak text aloud via Android TTS |
| shizuku | `shizuku_shell` | ✓ | Run non-root ADB shell command via Shizuku |
| shizuku | `shizuku_force_stop` | ✓ | Force-stop app package via Shizuku |
| shizuku | `shizuku_install_apk` | ✓ | Install APK from device path via Shizuku |
| shizuku | `shizuku_put_setting` | ✓ | Modify `system`/`secure`/`global` setting via Shizuku |
| ui | `screens_list` | | List 37+ built-in Android/Samsung screen shortcuts + custom saved routes |
| ui | `screen_open` | | Jump directly to mapped screen via Intent (~100ms) with local macro fallback |
| ui | `screen_save` | | Persist custom screen shortcut (direct Intent and/or macro steps) on-device |
| system | `open_intent` | | Launch any exported Android Intent directly (`action`, `packageName`, `className`, `dataUri`, `extras`) |
| ui | `ui_batch` | | Execute multi-step UI macro locally on-device in 1 single API call |
| ui | `ui_scroll_select` | | Scroll a list, multi-select matching items, optionally tap confirm button in 1 call |
