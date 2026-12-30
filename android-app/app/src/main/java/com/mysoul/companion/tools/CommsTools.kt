package com.mysoul.companion.tools

import android.content.ContentValues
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
    fun isDefaultSmsApp(context: Context): Boolean {
        return runCatching { Telephony.Sms.getDefaultSmsPackage(context) == context.packageName }.getOrDefault(false)
    }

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

    fun smsStatus(context: Context): ToolOutcome {
        var total = 0
        var inbox = 0
        var sent = 0
        var unread = 0
        val threads = mutableSetOf<Long>()
        context.contentResolver.query(
            Telephony.Sms.CONTENT_URI,
            arrayOf(Telephony.Sms.TYPE, Telephony.Sms.READ, Telephony.Sms.THREAD_ID),
            null,
            null,
            null,
        )?.use { c ->
            while (c.moveToNext()) {
                total++
                when (c.getInt(0)) {
                    Telephony.Sms.MESSAGE_TYPE_INBOX -> inbox++
                    Telephony.Sms.MESSAGE_TYPE_SENT -> sent++
                }
                if (c.getInt(1) == 0) unread++
                threads.add(c.getLong(2))
            }
        } ?: throw IllegalStateException("Unable to read SMS (check READ_SMS permission)")

        val out = JSONObject().apply {
            put("isDefaultSmsApp", isDefaultSmsApp(context))
            put("currentDefaultSmsPackage", Telephony.Sms.getDefaultSmsPackage(context) ?: "")
            put("totalCount", total)
            put("inboxCount", inbox)
            put("sentCount", sent)
            put("unreadCount", unread)
            put("threadCount", threads.size)
        }
        return ToolOutcome.Text(out.toString(2))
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
        val threadFilter = if (args.has("threadId")) args.optLong("threadId", -1L) else -1L
        val limit = args.optInt("limit", 20).coerceIn(1, 500)
        val offset = args.optInt("offset", 0).coerceAtLeast(0)

        val out = JSONArray()
        var matched = 0
        context.contentResolver.query(
            uri,
            arrayOf(
                Telephony.Sms._ID,
                Telephony.Sms.THREAD_ID,
                Telephony.Sms.ADDRESS,
                Telephony.Sms.BODY,
                Telephony.Sms.DATE,
                Telephony.Sms.TYPE,
                Telephony.Sms.READ,
            ),
            null,
            null,
            "${Telephony.Sms.DATE} DESC",
        )?.use { c ->
            while (c.moveToNext() && out.length() < limit) {
                val tid = c.getLong(1)
                val addr = c.getString(2).orEmpty()
                val body = c.getString(3).orEmpty()
                if (threadFilter >= 0L && tid != threadFilter) continue
                if (sender.isNotEmpty() && !addr.lowercase().contains(sender)) continue
                if (query.isNotEmpty() && !body.lowercase().contains(query) && !addr.lowercase().contains(query)) continue
                if (matched < offset) {
                    matched++
                    continue
                }
                matched++
                val type = when (c.getInt(5)) {
                    Telephony.Sms.MESSAGE_TYPE_INBOX -> "inbox"
                    Telephony.Sms.MESSAGE_TYPE_SENT -> "sent"
                    else -> "other"
                }
                out.put(
                    JSONObject().apply {
                        put("id", c.getLong(0))
                        put("threadId", tid)
                        put("address", addr)
                        put("body", body)
                        put("timestamp", c.getLong(4))
                        put("type", type)
                        put("read", c.getInt(6) == 1)
                    },
                )
            }
        } ?: throw IllegalStateException("Unable to read SMS (check READ_SMS permission)")

        return ToolOutcome.Text(out.toString(2))
    }

    fun smsDelete(context: Context, args: JSONObject): ToolOutcome {
        val defaultOk = isDefaultSmsApp(context)
        val dryRun = args.optBoolean("dryRun", true)
        if (!dryRun && !defaultOk) {
            throw IllegalStateException(
                "MYSOUL is not the Default SMS app. Open MYSOUL -> Perms -> Temporary Default SMS App to enable native delete, then switch back when done.",
            )
        }

        val idSet = mutableSetOf<Long>()
        args.optJSONArray("ids")?.let { arr ->
            for (i in 0 until arr.length()) idSet.add(arr.optLong(i))
        }
        val threadSet = mutableSetOf<Long>()
        args.optJSONArray("threadIds")?.let { arr ->
            for (i in 0 until arr.length()) threadSet.add(arr.optLong(i))
        }
        val senderFilter = args.optString("sender").trim().lowercase()
        val olderThanDays = if (args.has("olderThanDays")) args.optDouble("olderThanDays", -1.0) else -1.0
        val cutoffMs = if (olderThanDays > 0.0) {
            System.currentTimeMillis() - (olderThanDays * 86_400_000.0).toLong()
        } else {
            -1L
        }

        if (idSet.isEmpty() && threadSet.isEmpty() && senderFilter.isEmpty() && cutoffMs <= 0L) {
            throw IllegalArgumentException("Provide at least one filter: ids, threadIds, sender, or olderThanDays")
        }

        val matchingIds = mutableListOf<Long>()
        val senderCounts = linkedMapOf<String, Int>()
        context.contentResolver.query(
            Telephony.Sms.CONTENT_URI,
            arrayOf(Telephony.Sms._ID, Telephony.Sms.THREAD_ID, Telephony.Sms.ADDRESS, Telephony.Sms.DATE),
            null,
            null,
            "${Telephony.Sms.DATE} DESC",
        )?.use { c ->
            while (c.moveToNext()) {
                val id = c.getLong(0)
                val tid = c.getLong(1)
                val addr = c.getString(2).orEmpty()
                val date = c.getLong(3)

                var match = true
                if (idSet.isNotEmpty()) match = match && idSet.contains(id)
                if (threadSet.isNotEmpty()) match = match && threadSet.contains(tid)
                if (senderFilter.isNotEmpty()) match = match && addr.lowercase().contains(senderFilter)
                if (cutoffMs > 0L) match = match && date < cutoffMs

                if (match) {
                    matchingIds.add(id)
                    senderCounts[addr] = (senderCounts[addr] ?: 0) + 1
                }
            }
        } ?: throw IllegalStateException("Unable to query SMS")

        if (dryRun) {
            val topSenders = JSONObject()
            senderCounts.entries.sortedByDescending { it.value }.take(20).forEach { (k, v) ->
                topSenders.put(k.ifBlank { "(unknown)" }, v)
            }
            return ToolOutcome.Text(
                JSONObject().apply {
                    put("dryRun", true)
                    put("isDefaultSmsApp", defaultOk)
                    put("matchedCount", matchingIds.size)
                    put("sampleIds", JSONArray(matchingIds.take(25)))
                    put("senders", topSenders)
                }.toString(2),
            )
        }

        var deleted = 0
        for (chunk in matchingIds.chunked(100)) {
            val placeholders = chunk.joinToString(",") { "?" }
            val argsArr = chunk.map { it.toString() }.toTypedArray()
            deleted += context.contentResolver.delete(
                Telephony.Sms.CONTENT_URI,
                "${Telephony.Sms._ID} IN ($placeholders)",
                argsArr,
            )
        }
        return ToolOutcome.Text(
            JSONObject().apply {
                put("dryRun", false)
                put("matchedCount", matchingIds.size)
                put("deletedCount", deleted)
            }.toString(2),
        )
    }

    fun smsMarkRead(context: Context, args: JSONObject): ToolOutcome {
        if (!isDefaultSmsApp(context)) {
            throw IllegalStateException(
                "MYSOUL is not the Default SMS app. Enable Temporary Default SMS App in MYSOUL -> Perms first.",
            )
        }
        val values = ContentValues().apply {
            put(Telephony.Sms.READ, 1)
            put(Telephony.Sms.SEEN, 1)
        }
        val updated = when {
            args.optBoolean("allUnread", false) -> {
                context.contentResolver.update(Telephony.Sms.CONTENT_URI, values, "${Telephony.Sms.READ} = 0", null)
            }
            args.has("threadId") -> {
                val tid = args.optLong("threadId")
                context.contentResolver.update(
                    Telephony.Sms.CONTENT_URI,
                    values,
                    "${Telephony.Sms.THREAD_ID} = ?",
                    arrayOf(tid.toString()),
                )
            }
            args.has("ids") -> {
                val arr = args.optJSONArray("ids") ?: JSONArray()
                val ids = (0 until arr.length()).map { arr.optLong(it).toString() }
                if (ids.isEmpty()) throw IllegalArgumentException("ids array is empty")
                val placeholders = ids.joinToString(",") { "?" }
                context.contentResolver.update(
                    Telephony.Sms.CONTENT_URI,
                    values,
                    "${Telephony.Sms._ID} IN ($placeholders)",
                    ids.toTypedArray(),
                )
            }
            else -> throw IllegalArgumentException("Provide ids, threadId, or allUnread=true")
        }
        return ToolOutcome.Text(JSONObject().put("updatedCount", updated).toString(2))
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
