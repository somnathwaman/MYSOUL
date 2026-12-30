package com.mysoul.companion.tools

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.CallLog
import android.provider.Telephony
import android.telephony.SmsManager
import com.mysoul.companion.bridge.ToolOutcome
import com.mysoul.companion.services.MySoulNotificationListener
import org.json.JSONArray
import org.json.JSONObject

object CommsTools {
    private fun requireNotifListener(): MySoulNotificationListener {
        return MySoulNotificationListener.instance
            ?: throw IllegalStateException("Notification Listener is not enabled. Enable 'MYSOUL Notifications' in Permissions tab.")
    }

    fun notificationsList(args: JSONObject): ToolOutcome {
        val listener = requireNotifListener()
        val pkg = args.optString("packageName").ifBlank { null }
        val limit = args.optInt("limit", 30).coerceIn(1, 100)
        val includeHistory = args.optBoolean("includeHistory", true)
        val arr = listener.listNotifications(pkg, limit, includeHistory)
        return ToolOutcome.Text(arr.toString(2))
    }

    fun notificationsReply(args: JSONObject): ToolOutcome {
        val listener = requireNotifListener()
        val key = args.optString("key")
        val text = args.optString("text")
        if (key.isBlank() || text.isBlank()) throw IllegalArgumentException("key and text are required")
        val ok = listener.replyToNotification(key, text)
        if (!ok) throw IllegalStateException("Notification not found or does not support inline reply")
        return ToolOutcome.Text("Replied to notification")
    }

    fun notificationsDismiss(args: JSONObject): ToolOutcome {
        val listener = requireNotifListener()
        val ok = listener.dismiss(args.optString("key").ifBlank { null }, args.optBoolean("all", false))
        if (!ok) throw IllegalStateException("Provide key or set all=true")
        return ToolOutcome.Text("Notification(s) dismissed")
    }

    fun smsList(context: Context, args: JSONObject): ToolOutcome {
        val box = args.optString("box", "inbox").lowercase()
        val uri = when (box) {
            "sent" -> Telephony.Sms.Sent.CONTENT_URI
            "all" -> Telephony.Sms.CONTENT_URI
            else -> Telephony.Sms.Inbox.CONTENT_URI
        }
        val query = args.optString("query").trim().lowercase()
        val sender = args.optString("sender").trim().lowercase()
        val limit = args.optInt("limit", 20).coerceIn(1, 100)

        val out = JSONArray()
        context.contentResolver.query(
            uri,
            arrayOf(Telephony.Sms._ID, Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE, Telephony.Sms.TYPE),
            null,
            null,
            "${Telephony.Sms.DATE} DESC",
        )?.use { c ->
            while (c.moveToNext() && out.length() < limit) {
                val addr = c.getString(1).orEmpty()
                val body = c.getString(2).orEmpty()
                if (sender.isNotEmpty() && !addr.lowercase().contains(sender)) continue
                if (query.isNotEmpty() && !body.lowercase().contains(query) && !addr.lowercase().contains(query)) continue
                val type = when (c.getInt(4)) {
                    Telephony.Sms.MESSAGE_TYPE_INBOX -> "inbox"
                    Telephony.Sms.MESSAGE_TYPE_SENT -> "sent"
                    else -> "other"
                }
                out.put(
                    JSONObject().apply {
                        put("id", c.getLong(0))
                        put("address", addr)
                        put("body", body)
                        put("timestamp", c.getLong(3))
                        put("type", type)
                    },
                )
            }
        } ?: throw IllegalStateException("Unable to read SMS (check READ_SMS permission)")

        return ToolOutcome.Text(out.toString(2))
    }

    @Suppress("DEPRECATION")
    fun smsSend(context: Context, args: JSONObject): ToolOutcome {
        val to = args.optString("to").trim()
        val body = args.optString("body")
        if (to.isBlank() || body.isBlank()) throw IllegalArgumentException("'to' and 'body' are required")
        val smsManager = context.getSystemService(SmsManager::class.java) ?: SmsManager.getDefault()
        val parts = smsManager.divideMessage(body)
        if (parts.size > 1) {
            smsManager.sendMultipartTextMessage(to, null, parts, null, null)
        } else {
            smsManager.sendTextMessage(to, null, body, null, null)
        }
        return ToolOutcome.Text("SMS sent to $to (${parts.size} part(s))")
    }

    fun callLogList(context: Context, args: JSONObject): ToolOutcome {
        val limit = args.optInt("limit", 25).coerceIn(1, 100)
        val out = JSONArray()
        context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.CACHED_NAME, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION),
            null,
            null,
            "${CallLog.Calls.DATE} DESC",
        )?.use { c ->
            while (c.moveToNext() && out.length() < limit) {
                val type = when (c.getInt(2)) {
                    CallLog.Calls.INCOMING_TYPE -> "incoming"
                    CallLog.Calls.OUTGOING_TYPE -> "outgoing"
                    CallLog.Calls.MISSED_TYPE -> "missed"
                    CallLog.Calls.REJECTED_TYPE -> "rejected"
                    else -> "other"
                }
                out.put(
                    JSONObject().apply {
                        put("number", c.getString(0).orEmpty())
                        put("name", c.getString(1).orEmpty())
                        put("type", type)
                        put("timestamp", c.getLong(3))
                        put("durationSec", c.getLong(4))
                    },
                )
            }
        } ?: throw IllegalStateException("Unable to read call log (check READ_CALL_LOG permission)")
        return ToolOutcome.Text(out.toString(2))
    }

    fun callMake(context: Context, args: JSONObject): ToolOutcome {
        val number = args.optString("number").trim()
        if (number.isBlank()) throw IllegalArgumentException("'number' is required")
        val dialOnly = args.optBoolean("dialOnly", false)
        val action = if (dialOnly) Intent.ACTION_DIAL else Intent.ACTION_CALL
        val intent = Intent(action, Uri.parse("tel:$number")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        return ToolOutcome.Text(if (dialOnly) "Opened dialer for $number" else "Calling $number")
    }
}
