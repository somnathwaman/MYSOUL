# MYSOUL MCP Tool Reference (181 Tools)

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
| comms | `sms_status` | | Default SMS role check + total/inbox/sent/unread/thread counts |
| comms | `sms_list` | | Search/list inbox, sent, or all SMS (`limit` up to 500 + `offset` pagination) |
| comms | `sms_delete` | ✓ | Native SMS delete by `ids`, `threadIds`, `sender`, `olderThanDays` (default `dryRun: true`; needs Temporary Default SMS) |
| comms | `sms_mark_read` | | Mark SMS as read by `ids`, `threadId`, or `allUnread: true` (needs Temporary Default SMS) |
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
| productivity | `contacts_create` | | Create a new contact (`name`, `phone`, `email`) |
| productivity | `contacts_update` | | Update contact name or phone (`contactId` or `matchName`) |
| productivity | `contacts_delete` | ✓ | Delete a contact (`contactId` or `matchName`) |
| comms | `call_log_delete` | ✓ | Delete call log entries (`ids`, `number`, `olderThanDays`, default `dryRun: true`) |
| productivity | `calendar_update` | | Update calendar event fields by `id` |
| productivity | `calendar_delete` | ✓ | Delete calendar event by `id` |
| files | `files_move` | | Move or rename file/folder |
| files | `files_copy` | | Copy file/folder |
| files | `files_mkdir` | | Create directory (including parents) |
| files | `files_info` | | File metadata + MIME + optional SHA-256 checksum |
| files | `files_zip` | | Compress files/folders into ZIP |
| files | `files_unzip` | | Extract ZIP safely (blocks path traversal) |
| files | `files_duplicates` | | Find duplicate files wasting storage (size + head/tail SHA-256) |
| files | `media_scan` | | Refresh MediaStore index for paths |
| system | `usage_stats` | | App screen time & last-used stats (needs Usage Stats Access) |
| system | `network_info` | | Wi‑Fi SSID, RSSI, link speed, IPv4, carrier, VPN, data saver |
| system | `bluetooth_list` | | Paired Bluetooth devices & adapter state |
| system | `panel_open` | | Floating Android Settings panel (`internet`, `wifi`, `nfc`, `volume`) |
| system | `sensors_read` | | Light, proximity, accel, gyro, compass, step counter |
| system | `battery_detail` | | Health, voltage, current uA, charge counter, technology, cycles |
| media | `media_control` | | `play`, `pause`, `play_pause`, `next`, `previous`, `stop` |
| comms | `notification_post` | | Post a custom notification/alert on phone |
| productivity | `share_content` | | Open Android share sheet for text/file (via `FileProvider`) |
| system | `url_open` | | Open any URL or deep-link in default handler |
| gmail | `gmail_accounts` | | List all connected Gmail accounts + OAuth setup status |
| gmail | `gmail_profile` | | Gmail profile (email, total messages, threads, historyId) |
| gmail | `gmail_search` | | Full Gmail query search (`q`, `labelIds`, `pageToken`, `includeSpamTrash`) |
| gmail | `gmail_read` | | Full decoded message body, headers, labels, attachment list |
| gmail | `gmail_attachment_download` | | Download Gmail attachment as base64 |
| gmail | `gmail_thread_get` | | Read full conversation thread chronologically |
| gmail | `gmail_send` | ✓ | Send email (plain or HTML, CC/BCC/replyTo/threadId) |
| gmail | `gmail_reply` | ✓ | Reply directly inside an existing thread (`replyAll` optional) |
| gmail | `gmail_drafts_list` | | List drafts |
| gmail | `gmail_draft_create` | | Create a draft |
| gmail | `gmail_draft_send` | ✓ | Send an existing draft by `draftId` |
| gmail | `gmail_modify` | | Bulk add/remove labels (mark read/unread, star, archive, move) |
| gmail | `gmail_trash` | ✓ | Trash or permanently delete messages (`dryRun: true` default) |
| gmail | `gmail_labels_list` | | List system and custom labels |
| gmail | `gmail_label_create` | | Create a custom label |
| gmail | `gmail_label_delete` | ✓ | Delete a custom label |
| gmail | `gmail_filters_list` | | List auto-routing Gmail filters |
| gmail | `gmail_filter_create` | | Create Gmail filter rule (auto-label, archive, mark read, star, forward) |
| gmail | `gmail_vacation_set` | | Get or update Out-of-Office vacation auto-responder |
| drive | `drive_about` | | Google Drive user info & storage quota |
| drive | `drive_search` | | Search/list Drive files & folders (`q`, `folderId`, `mimeType`, pagination) |
| drive | `drive_file_get` | | Full metadata for a Drive file/folder |
| drive | `drive_read_text` | | Read text file or auto-export Google Docs/Sheets/Slides to text/CSV |
| drive | `drive_download` | | Download binary Drive file as base64 (up to 10 MB) |
| drive | `drive_upload` | | Upload text or base64 file into Drive root or folder |
| drive | `drive_update` | | Rename, move, star, trash/untrash, or update description |
| drive | `drive_mkdir` | | Create a folder in Google Drive |
| drive | `drive_copy` | | Duplicate a file (optionally rename/move) |
| drive | `drive_trash` | ✓ | Trash, restore, or permanently delete (`dryRun: true` default) |
| drive | `drive_share` | ✓ | Share file/folder with email or anyone-with-link |
| drive | `drive_permissions_list` | | List sharing permissions on a file/folder |
| drive | `drive_permission_delete` | ✓ | Revoke sharing permission |
| drive | `drive_shared_drives` | | List Shared Drives (Team Drives) |
| drive | `drive_empty_trash` | ✓ | Preview or empty Drive Trash (`dryRun: true` default) |
| gcal | `gcal_calendars_list` | | List all Google Calendars |
| gcal | `gcal_events_list` | | List upcoming/date-range calendar events |
| gcal | `gcal_event_create` | | Create event (ISO datetime or all-day `YYYY-MM-DD`, attendees) |
| gcal | `gcal_event_update` | | Update existing event |
| gcal | `gcal_event_delete` | ✓ | Delete event |
| gcal | `gcal_freebusy` | | Check free/busy slots across calendars |
| gcontacts | `gcontacts_list` | | List Google Contacts |
| gcontacts | `gcontacts_search` | | Search Google Contacts by name/phone/email |
| gcontacts | `gcontacts_create` | | Create Google Contact |
| gcontacts | `gcontacts_update` | | Update Google Contact |
| gcontacts | `gcontacts_delete` | ✓ | Delete Google Contact |
| gtasks | `gtasks_lists` | | List Google Task lists |
| gtasks | `gtasks_list` | | List tasks inside a list |
| gtasks | `gtasks_create` | | Create Google Task |
| gtasks | `gtasks_update` | | Update/complete Google Task |
| gtasks | `gtasks_delete` | ✓ | Delete Google Task |
| gdocs | `gdocs_create` | | Create Google Doc (with optional initial text) |
| gdocs | `gdocs_read` | | Read extracted text from Google Doc |
| gdocs | `gdocs_append` | | Append text to Google Doc |
| gsheets | `gsheets_create` | | Create Google Sheet (optional tabs) |
| gsheets | `gsheets_info` | | Sheet metadata & tab dimensions |
| gsheets | `gsheets_read` | | Read cell range values |
| gsheets | `gsheets_write` | | Write/overwrite cell range values |
| gsheets | `gsheets_append` | | Append rows to sheet |
| gslides | `gslides_create` | | Create Google Slides presentation |
| gslides | `gslides_read` | | Read text per slide |
| gslides | `gslides_add_slide` | | Add title+body slide |
| youtube | `youtube_channel` | | Connected YouTube channel info & stats |
| youtube | `youtube_playlists` | | List YouTube playlists |
| youtube | `youtube_subscriptions` | | List YouTube subscriptions |
| youtube | `youtube_search` | | Search YouTube videos/channels/playlists |
| youtube | `youtube_channel_by_handle` | | Look up any public channel by `@handle` or `channelId` |
| youtube | `youtube_videos_list` | | List channel uploads with views, likes, comments, duration, privacy |
| youtube | `youtube_video_get` | | Full metadata & stats for video ID(s) |
| youtube | `youtube_video_update` | ✓ | Update title, description, tags, category, privacy, madeForKids |
| youtube | `youtube_video_delete` | ✓ | Delete video (`dryRun: true` default) |
| youtube | `youtube_video_upload` | ✓ | Resumable upload from `videoUrl` or `videoBase64` (default `private`) |
| youtube | `youtube_thumbnail_set` | | Upload custom thumbnail from `imageUrl` or `imageBase64` |
| youtube | `youtube_playlist_create` | | Create playlist |
| youtube | `youtube_playlist_update` | | Update playlist title/description/privacy |
| youtube | `youtube_playlist_delete` | ✓ | Delete playlist |
| youtube | `youtube_playlist_items_list` | | List items in playlist |
| youtube | `youtube_playlist_item_add` | | Add video to playlist |
| youtube | `youtube_playlist_item_remove` | ✓ | Remove item from playlist |
| youtube | `youtube_comments_list` | | List comments on a video or entire channel |
| youtube | `youtube_comment_reply` | ✓ | Reply to a comment |
| youtube | `youtube_comment_post` | ✓ | Post top-level comment |
| youtube | `youtube_comment_moderate` | ✓ | Publish, hold, reject comment (optional `banAuthor`) |
| youtube | `youtube_comment_delete` | ✓ | Delete comment |
| youtube | `youtube_captions_list` | | List caption/subtitle tracks |
| youtube | `youtube_rate_video` | | Like, dislike, or clear rating |
| youtube | `youtube_analytics_report` | | Custom YouTube Analytics v2 report (needs Analytics API + scope) |
| youtube | `youtube_top_videos` | | Top videos by views/watch time (Analytics API v2) |
| youtube | `youtube_traffic_sources` | | Traffic source breakdown (Analytics API v2) |
| memory | `memory_save` | | Save fact/note/idea to shared SQLite FTS5 memory (redacts card/CVV/PIN) |
| memory | `memory_search` | | Keyword search saved memories via SQLite FTS5 |
| memory | `memory_list` | | List recent saved memories |
| memory | `memory_delete` | ✓ | Delete a saved memory by ID |
| finance | `finance_scan` | | Manual read-only local scan of `omwaman1@gmail.com` Gmail + phone SMS (no LLM, skips OTPs) |
| finance | `finance_summary` | | Monthly INR spending summary, income, net, categories, open bills |
| finance | `finance_transactions` | | List masked INR transactions |
| finance | `finance_bills` | | List open/paid bills or mark a bill paid |
| finance | `finance_trips_orders` | | List travel PNRs and package deliveries |
| finance | `finance_subscriptions` | | List detected recurring subscriptions |
| finance | `finance_cards_manage` | | Manage masked card metadata ONLY (last 4, billing/due day, limit; blocks CVV/PAN) |
| finance | `finance_sync_sheet` | | Export Finance Dashboard to Google Sheet in `omwaman1@gmail.com` |
| finance | `db_backup_now` | | Upload AES-256-GCM encrypted SQLite backup to `omwaman1` Google Drive |
| telegram | `telegram_send_briefing` | | Generate and send morning briefing to locked Telegram chat |
| finance | `finance_card_balances` | | Exact latest credit card bill (PDF-verified) + running unbilled spend & estimated outstanding per card |
