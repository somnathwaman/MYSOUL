package com.mysoul.companion.tools

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.provider.AlarmClock
import android.provider.CalendarContract
import android.provider.ContactsContract
import com.mysoul.companion.bridge.ToolOutcome
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.TimeZone

object ProductivityTools {
    fun appsList(context: Context, args: JSONObject): ToolOutcome {
        val includeSystem = args.optBoolean("includeSystem", false)
        val query = args.optString("query").trim().lowercase()
        val pm = context.packageManager
        val out = JSONArray()
        pm.getInstalledApplications(0)
            .sortedBy { pm.getApplicationLabel(it).toString().lowercase() }
            .forEach { info ->
                val isSystem = (info.flags and ApplicationInfo.FLAG_SYSTEM) != 0
                if (!includeSystem && isSystem) return@forEach
                val label = pm.getApplicationLabel(info).toString()
                if (query.isNotEmpty() && !label.lowercase().contains(query) && !info.packageName.lowercase().contains(query)) return@forEach
                out.put(
                    JSONObject().apply {
                        put("label", label)
                        put("packageName", info.packageName)
                        put("system", isSystem)
                    },
                )
            }
        return ToolOutcome.Text(out.toString(2))
    }

    fun appLaunch(context: Context, args: JSONObject): ToolOutcome {
        val pm = context.packageManager
        var pkg = args.optString("packageName").trim()
        if (pkg.isBlank()) {
            val labelQuery = args.optString("label").trim().lowercase()
            if (labelQuery.isBlank()) throw IllegalArgumentException("Provide packageName or label")
            pkg = pm.getInstalledApplications(0)
                .firstOrNull { pm.getApplicationLabel(it).toString().lowercase().contains(labelQuery) }
                ?.packageName ?: throw IllegalStateException("No app matching '$labelQuery'")
        }
        val intent = pm.getLaunchIntentForPackage(pkg)
            ?: throw IllegalStateException("App '$pkg' has no launchable activity")
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        return ToolOutcome.Text("Launched $pkg")
    }

    suspend fun clipboardGet(context: Context): ToolOutcome = withContext(Dispatchers.Main) {
        val cm = context.getSystemService(ClipboardManager::class.java)
            ?: throw IllegalStateException("ClipboardManager unavailable")
        val clip = cm.primaryClip
        val text = clip?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
        ToolOutcome.Text(text)
    }

    suspend fun clipboardSet(context: Context, args: JSONObject): ToolOutcome = withContext(Dispatchers.Main) {
        val cm = context.getSystemService(ClipboardManager::class.java)
            ?: throw IllegalStateException("ClipboardManager unavailable")
        val text = args.optString("text")
        cm.setPrimaryClip(ClipData.newPlainText("MYSOUL", text))
        ToolOutcome.Text("Copied ${text.length} chars to clipboard")
    }

    fun contactsSearch(context: Context, args: JSONObject): ToolOutcome {
        val query = args.optString("query").trim().lowercase()
        val limit = args.optInt("limit", 25).coerceIn(1, 100)
        val out = JSONArray()
        context.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            arrayOf(
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                ContactsContract.CommonDataKinds.Phone.NUMBER,
            ),
            null,
            null,
            "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} ASC",
        )?.use { c ->
            while (c.moveToNext() && out.length() < limit) {
                val name = c.getString(0).orEmpty()
                val num = c.getString(1).orEmpty()
                if (query.isNotEmpty() && !name.lowercase().contains(query) && !num.lowercase().contains(query)) continue
                out.put(JSONObject().put("name", name).put("number", num))
            }
        } ?: throw IllegalStateException("Unable to read contacts (check READ_CONTACTS permission)")
        return ToolOutcome.Text(out.toString(2))
    }

    fun calendarList(context: Context, args: JSONObject): ToolOutcome {
        val daysAhead = args.optInt("daysAhead", 7).coerceIn(1, 365)
        val limit = args.optInt("limit", 30).coerceIn(1, 100)
        val now = System.currentTimeMillis()
        val end = now + daysAhead * 86_400_000L
        val out = JSONArray()

        context.contentResolver.query(
            CalendarContract.Events.CONTENT_URI,
            arrayOf(
                CalendarContract.Events._ID,
                CalendarContract.Events.TITLE,
                CalendarContract.Events.DTSTART,
                CalendarContract.Events.DTEND,
                CalendarContract.Events.EVENT_LOCATION,
                CalendarContract.Events.DESCRIPTION,
            ),
            "${CalendarContract.Events.DTSTART} >= ? AND ${CalendarContract.Events.DTSTART} <= ?",
            arrayOf(now.toString(), end.toString()),
            "${CalendarContract.Events.DTSTART} ASC",
        )?.use { c ->
            while (c.moveToNext() && out.length() < limit) {
                out.put(
                    JSONObject().apply {
                        put("id", c.getLong(0))
                        put("title", c.getString(1).orEmpty())
                        put("startMs", c.getLong(2))
                        put("endMs", c.getLong(3))
                        put("location", c.getString(4).orEmpty())
                        put("description", c.getString(5).orEmpty())
                    },
                )
            }
        } ?: throw IllegalStateException("Unable to read calendar (check READ_CALENDAR permission)")
        return ToolOutcome.Text(out.toString(2))
    }

    fun calendarCreate(context: Context, args: JSONObject): ToolOutcome {
        val title = args.optString("title").trim()
        val startMs = args.optLong("startMs", 0L)
        if (title.isBlank() || startMs <= 0L) throw IllegalArgumentException("title and startMs are required")
        val endMs = args.optLong("endMs", startMs + 3_600_000L)

        var calId = -1L
        context.contentResolver.query(
            CalendarContract.Calendars.CONTENT_URI,
            arrayOf(CalendarContract.Calendars._ID, CalendarContract.Calendars.IS_PRIMARY),
            "${CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL} >= ?",
            arrayOf(CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR.toString()),
            null,
        )?.use { c ->
            while (c.moveToNext()) {
                val id = c.getLong(0)
                if (calId == -1L || c.getInt(1) == 1) calId = id
            }
        }
        if (calId == -1L) throw IllegalStateException("No writable calendar found")

        val values = ContentValues().apply {
            put(CalendarContract.Events.CALENDAR_ID, calId)
            put(CalendarContract.Events.TITLE, title)
            put(CalendarContract.Events.DESCRIPTION, args.optString("description"))
            put(CalendarContract.Events.EVENT_LOCATION, args.optString("location"))
            put(CalendarContract.Events.DTSTART, startMs)
            put(CalendarContract.Events.DTEND, endMs)
            put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().id)
        }
        val uri = context.contentResolver.insert(CalendarContract.Events.CONTENT_URI, values)
            ?: throw IllegalStateException("Failed to create calendar event")
        return ToolOutcome.Text("Created calendar event: $uri")
    }

    fun alarmSet(context: Context, args: JSONObject): ToolOutcome {
        val msg = args.optString("message", "MYSOUL Reminder")
        if (args.has("timerSeconds")) {
            val sec = args.optInt("timerSeconds", 60).coerceIn(1, 86400)
            val intent = Intent(AlarmClock.ACTION_SET_TIMER).apply {
                putExtra(AlarmClock.EXTRA_LENGTH, sec)
                putExtra(AlarmClock.EXTRA_MESSAGE, msg)
                putExtra(AlarmClock.EXTRA_SKIP_UI, true)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            return ToolOutcome.Text("Set timer for ${sec}s ($msg)")
        }
        val hour = args.optInt("hour", 8).coerceIn(0, 23)
        val minute = args.optInt("minute", 0).coerceIn(0, 59)
        val intent = Intent(AlarmClock.ACTION_SET_ALARM).apply {
            putExtra(AlarmClock.EXTRA_HOUR, hour)
            putExtra(AlarmClock.EXTRA_MINUTES, minute)
            putExtra(AlarmClock.EXTRA_MESSAGE, msg)
            putExtra(AlarmClock.EXTRA_SKIP_UI, true)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        return ToolOutcome.Text("Set alarm for %02d:%02d (%s)".format(hour, minute, msg))
    }
}
