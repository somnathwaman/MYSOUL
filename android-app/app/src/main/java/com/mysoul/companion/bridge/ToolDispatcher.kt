package com.mysoul.companion.bridge

import android.content.Context
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.data.AuditRecord
import com.mysoul.companion.tools.AutomationTools
import com.mysoul.companion.tools.CommsTools
import com.mysoul.companion.tools.ContactsCalendarTools
import com.mysoul.companion.tools.DeviceIntelTools
import com.mysoul.companion.tools.FileProTools
import com.mysoul.companion.tools.FileTools
import com.mysoul.companion.tools.MediaTools
import com.mysoul.companion.tools.ProductivityTools
import com.mysoul.companion.tools.ShizukuTools
import com.mysoul.companion.tools.SystemTools
import com.mysoul.companion.tools.UiTools
import org.json.JSONArray
import org.json.JSONObject

sealed class ToolOutcome {
    data class Text(val text: String) : ToolOutcome()
    data class Image(val metaJson: String, val base64Jpeg: String, val mimeType: String = "image/jpeg") : ToolOutcome()
}

object ToolDispatcher {
    suspend fun dispatch(context: Context, msg: JSONObject): JSONObject {
        val id = msg.optString("id")
        val name = msg.optString("name")
        val source = msg.optString("source", "mcp")
        val args = msg.optJSONObject("arguments") ?: JSONObject()
        val start = System.currentTimeMillis()
        val app = MySoulApp.instance

        if (!app.masterActive.value) {
            return errorResponse(id, name, source, args, start, "MYSOUL master switch is STOPPED")
        }

        if (app.prefs.requiresApproval(name)) {
            val allowed = app.approvalManager.requestApproval(id, name, args.toString(), source)
            if (!allowed) {
                return errorResponse(id, name, source, args, start, "Action '$name' was denied or timed out on the phone")
            }
        }

        return try {
            val outcome = execute(context, name, args)
            val durationMs = System.currentTimeMillis() - start
            val content = JSONArray()
            val summary: String
            when (outcome) {
                is ToolOutcome.Text -> {
                    content.put(JSONObject().put("type", "text").put("text", outcome.text))
                    summary = outcome.text.take(180)
                }
                is ToolOutcome.Image -> {
                    content.put(JSONObject().put("type", "text").put("text", outcome.metaJson))
                    content.put(
                        JSONObject()
                            .put("type", "image")
                            .put("data", outcome.base64Jpeg)
                            .put("mimeType", outcome.mimeType),
                    )
                    summary = "[image] ${outcome.metaJson.take(120)}"
                }
            }
            app.auditStore.record(AuditRecord(id, System.currentTimeMillis(), source, name, args.toString(), true, durationMs, summary))
            JSONObject()
                .put("type", "tool_result")
                .put("id", id)
                .put("ok", true)
                .put("content", content)
                .put("durationMs", durationMs)
        } catch (e: Throwable) {
            errorResponse(id, name, source, args, start, e.message ?: e.javaClass.simpleName)
        }
    }

    private fun errorResponse(
        id: String,
        name: String,
        source: String,
        args: JSONObject,
        start: Long,
        error: String,
    ): JSONObject {
        val durationMs = System.currentTimeMillis() - start
        MySoulApp.instance.auditStore.record(
            AuditRecord(id, System.currentTimeMillis(), source, name, args.toString(), false, durationMs, error),
        )
        return JSONObject()
            .put("type", "tool_result")
            .put("id", id)
            .put("ok", false)
            .put("error", error)
            .put("durationMs", durationMs)
    }

    private suspend fun execute(context: Context, name: String, args: JSONObject): ToolOutcome = when (name) {
        // System
        "device_info" -> SystemTools.deviceInfo(context)
        "set_volume" -> SystemTools.setVolume(context, args)
        "set_brightness" -> SystemTools.setBrightness(context, args)
        "set_dnd" -> SystemTools.setDnd(context, args)
        "set_flashlight" -> SystemTools.setFlashlight(context, args)
        "vibrate" -> SystemTools.vibrate(context, args)
        "wake_screen" -> SystemTools.wakeScreen(context, args)
        "get_location" -> SystemTools.getLocation(context, args)
        "open_settings" -> SystemTools.openSettings(context, args)

        // UI Automation & Screen
        "ui_tree" -> UiTools.uiTree(args)
        "ui_tap" -> UiTools.uiTap(args)
        "ui_long_press" -> UiTools.uiLongPress(args)
        "ui_swipe" -> UiTools.uiSwipe(context, args)
        "ui_type" -> UiTools.uiType(args)
        "ui_global_action" -> UiTools.uiGlobalAction(args)
        "screen_screenshot" -> UiTools.screenScreenshot(args)

        // Comms & Notifications
        "notifications_list" -> CommsTools.notificationsList(args)
        "notifications_reply" -> CommsTools.notificationsReply(args)
        "notifications_dismiss" -> CommsTools.notificationsDismiss(args)
        "sms_status" -> CommsTools.smsStatus(context)
        "sms_list" -> CommsTools.smsList(context, args)
        "sms_delete" -> CommsTools.smsDelete(context, args)
        "sms_mark_read" -> CommsTools.smsMarkRead(context, args)
        "sms_send" -> CommsTools.smsSend(context, args)
        "call_log_list" -> CommsTools.callLogList(context, args)
        "call_make" -> CommsTools.callMake(context, args)

        // Productivity
        "apps_list" -> ProductivityTools.appsList(context, args)
        "app_launch" -> ProductivityTools.appLaunch(context, args)
        "clipboard_get" -> ProductivityTools.clipboardGet(context)
        "clipboard_set" -> ProductivityTools.clipboardSet(context, args)
        "contacts_search" -> ProductivityTools.contactsSearch(context, args)
        "calendar_list" -> ProductivityTools.calendarList(context, args)
        "calendar_create" -> ProductivityTools.calendarCreate(context, args)
        "alarm_set" -> ProductivityTools.alarmSet(context, args)

        // Files
        "files_list" -> FileTools.filesList(args)
        "files_read" -> FileTools.filesRead(args)
        "files_write" -> FileTools.filesWrite(args)
        "files_delete" -> FileTools.filesDelete(args)
        "files_search" -> FileTools.filesSearch(args)

        // Media
        "camera_capture" -> MediaTools.cameraCapture(context, args)
        "gallery_list" -> MediaTools.galleryList(context, args)
        "gallery_read" -> MediaTools.galleryRead(context, args)
        "audio_record" -> MediaTools.audioRecord(context, args)
        "tts_speak" -> MediaTools.ttsSpeak(context, args)

        // Shizuku
        "shizuku_shell" -> ShizukuTools.shell(args)
        "shizuku_force_stop" -> ShizukuTools.forceStop(args)
        "shizuku_install_apk" -> ShizukuTools.installApk(args)
        "shizuku_put_setting" -> ShizukuTools.putSetting(args)

        // Lightning Speed Screen Map & On-Device Macros
        "screens_list" -> AutomationTools.screensList()
        "screen_open" -> AutomationTools.screenOpen(context, args)
        "screen_save" -> AutomationTools.screenSave(args)
        "open_intent" -> AutomationTools.openIntent(context, args)
        "ui_batch" -> AutomationTools.uiBatch(context, args)
        "ui_scroll_select" -> AutomationTools.uiScrollSelect(context, args)

        // Contacts, Call Log & Calendar Write/Delete (v1.3.0)
        "contacts_create" -> ContactsCalendarTools.contactsCreate(context, args)
        "contacts_update" -> ContactsCalendarTools.contactsUpdate(context, args)
        "contacts_delete" -> ContactsCalendarTools.contactsDelete(context, args)
        "call_log_delete" -> ContactsCalendarTools.callLogDelete(context, args)
        "calendar_update" -> ContactsCalendarTools.calendarUpdate(context, args)
        "calendar_delete" -> ContactsCalendarTools.calendarDelete(context, args)

        // Pro File Manager (v1.3.0)
        "files_move" -> FileProTools.move(args)
        "files_copy" -> FileProTools.copy(args)
        "files_mkdir" -> FileProTools.mkdir(args)
        "files_info" -> FileProTools.info(args)
        "files_zip" -> FileProTools.zip(args)
        "files_unzip" -> FileProTools.unzip(args)
        "files_duplicates" -> FileProTools.findDuplicates(args)
        "media_scan" -> FileProTools.mediaScan(context, args)

        // Device Intelligence, Network, Bluetooth, Sensors, Media & Share (v1.3.0)
        "usage_stats" -> DeviceIntelTools.usageStats(context, args)
        "network_info" -> DeviceIntelTools.networkInfo(context)
        "bluetooth_list" -> DeviceIntelTools.bluetoothList(context)
        "panel_open" -> DeviceIntelTools.panelOpen(context, args)
        "sensors_read" -> DeviceIntelTools.sensorsRead(context, args)
        "battery_detail" -> DeviceIntelTools.batteryDetail(context)
        "media_control" -> DeviceIntelTools.mediaControl(context, args)
        "notification_post" -> DeviceIntelTools.notificationPost(context, args)
        "share_content" -> DeviceIntelTools.shareContent(context, args)
        "url_open" -> DeviceIntelTools.urlOpen(context, args)

        else -> throw IllegalArgumentException("Unknown tool: $name")
    }
}
