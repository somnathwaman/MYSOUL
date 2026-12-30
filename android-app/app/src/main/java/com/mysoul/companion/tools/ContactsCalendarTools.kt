package com.mysoul.companion.tools

import android.content.ContentProviderOperation
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.provider.CalendarContract
import android.provider.CallLog
import android.provider.ContactsContract
import com.mysoul.companion.bridge.ToolOutcome
import org.json.JSONArray
import org.json.JSONObject

object ContactsCalendarTools {
    fun contactsCreate(context: Context, args: JSONObject): ToolOutcome {
        val name = args.optString("name").trim()
        val phone = args.optString("phone").trim()
        val email = args.optString("email").trim()
        if (name.isBlank() && phone.isBlank()) {
            throw IllegalArgumentException("At least 'name' or 'phone' is required")
        }

        val ops = arrayListOf<ContentProviderOperation>()
        ops.add(
            ContentProviderOperation.newInsert(ContactsContract.RawContacts.CONTENT_URI)
                .withValue(ContactsContract.RawContacts.ACCOUNT_TYPE, null)
                .withValue(ContactsContract.RawContacts.ACCOUNT_NAME, null)
                .build(),
        )
        if (name.isNotBlank()) {
            ops.add(
                ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                    .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                    .withValue(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE)
                    .withValue(ContactsContract.CommonDataKinds.StructuredName.DISPLAY_NAME, name)
                    .build(),
            )
        }
        if (phone.isNotBlank()) {
            ops.add(
                ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                    .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                    .withValue(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE)
                    .withValue(ContactsContract.CommonDataKinds.Phone.NUMBER, phone)
                    .withValue(ContactsContract.CommonDataKinds.Phone.TYPE, ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE)
                    .build(),
            )
        }
        if (email.isNotBlank()) {
            ops.add(
                ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                    .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                    .withValue(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.Email.CONTENT_ITEM_TYPE)
                    .withValue(ContactsContract.CommonDataKinds.Email.ADDRESS, email)
                    .withValue(ContactsContract.CommonDataKinds.Email.TYPE, ContactsContract.CommonDataKinds.Email.TYPE_WORK)
                    .build(),
            )
        }

        val res = context.contentResolver.applyBatch(ContactsContract.AUTHORITY, ops)
        val rawUri = res.firstOrNull()?.uri?.toString().orEmpty()
        return ToolOutcome.Text(
            JSONObject().put("created", true).put("name", name).put("phone", phone).put("rawContactUri", rawUri).toString(2),
        )
    }

    fun contactsUpdate(context: Context, args: JSONObject): ToolOutcome {
        val rawContactId = resolveRawContactId(context, args)
        val newName = args.optString("name").trim()
        val newPhone = args.optString("phone").trim()
        if (newName.isBlank() && newPhone.isBlank()) {
            throw IllegalArgumentException("Provide new 'name' and/or 'phone'")
        }
        val ops = arrayListOf<ContentProviderOperation>()
        if (newName.isNotBlank()) {
            ops.add(
                ContentProviderOperation.newUpdate(ContactsContract.Data.CONTENT_URI)
                    .withSelection(
                        "${ContactsContract.Data.RAW_CONTACT_ID} = ? AND ${ContactsContract.Data.MIMETYPE} = ?",
                        arrayOf(rawContactId.toString(), ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE),
                    )
                    .withValue(ContactsContract.CommonDataKinds.StructuredName.DISPLAY_NAME, newName)
                    .build(),
            )
        }
        if (newPhone.isNotBlank()) {
            val updated = context.contentResolver.update(
                ContactsContract.Data.CONTENT_URI,
                ContentValues().apply { put(ContactsContract.CommonDataKinds.Phone.NUMBER, newPhone) },
                "${ContactsContract.Data.RAW_CONTACT_ID} = ? AND ${ContactsContract.Data.MIMETYPE} = ?",
                arrayOf(rawContactId.toString(), ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE),
            )
            if (updated == 0) {
                ops.add(
                    ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                        .withValue(ContactsContract.Data.RAW_CONTACT_ID, rawContactId)
                        .withValue(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE)
                        .withValue(ContactsContract.CommonDataKinds.Phone.NUMBER, newPhone)
                        .withValue(ContactsContract.CommonDataKinds.Phone.TYPE, ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE)
                        .build(),
                )
            }
        }
        if (ops.isNotEmpty()) context.contentResolver.applyBatch(ContactsContract.AUTHORITY, ops)
        return ToolOutcome.Text(JSONObject().put("updated", true).put("rawContactId", rawContactId).toString(2))
    }

    fun contactsDelete(context: Context, args: JSONObject): ToolOutcome {
        val rawContactId = resolveRawContactId(context, args)
        val uri = ContentUris.withAppendedId(ContactsContract.RawContacts.CONTENT_URI, rawContactId)
        val deleted = context.contentResolver.delete(uri, null, null)
        return ToolOutcome.Text(JSONObject().put("deleted", deleted > 0).put("rawContactId", rawContactId).put("rows", deleted).toString(2))
    }

    private fun resolveRawContactId(context: Context, args: JSONObject): Long {
        if (args.has("contactId")) return args.optLong("contactId")
        val matchName = args.optString("matchName").trim()
        if (matchName.isBlank()) throw IllegalArgumentException("Provide contactId or matchName")
        context.contentResolver.query(
            ContactsContract.RawContacts.CONTENT_URI,
            arrayOf(ContactsContract.RawContacts._ID, ContactsContract.RawContacts.DISPLAY_NAME_PRIMARY),
            "${ContactsContract.RawContacts.DISPLAY_NAME_PRIMARY} LIKE ?",
            arrayOf("%$matchName%"),
            null,
        )?.use { c ->
            if (c.moveToFirst()) return c.getLong(0)
        }
        throw IllegalStateException("No contact found matching '$matchName'")
    }

    fun callLogDelete(context: Context, args: JSONObject): ToolOutcome {
        val dryRun = args.optBoolean("dryRun", true)
        val idSet = mutableSetOf<Long>()
        args.optJSONArray("ids")?.let { arr ->
            for (i in 0 until arr.length()) idSet.add(arr.optLong(i))
        }
        val numFilter = args.optString("number").trim().lowercase()
        val olderThanDays = if (args.has("olderThanDays")) args.optDouble("olderThanDays", -1.0) else -1.0
        val cutoffMs = if (olderThanDays > 0.0) {
            System.currentTimeMillis() - (olderThanDays * 86_400_000.0).toLong()
        } else {
            -1L
        }
        if (idSet.isEmpty() && numFilter.isEmpty() && cutoffMs <= 0L) {
            throw IllegalArgumentException("Provide at least one filter: ids, number, or olderThanDays")
        }

        val matchingIds = mutableListOf<Long>()
        context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            arrayOf(CallLog.Calls._ID, CallLog.Calls.NUMBER, CallLog.Calls.DATE),
            null,
            null,
            "${CallLog.Calls.DATE} DESC",
        )?.use { c ->
            while (c.moveToNext()) {
                val id = c.getLong(0)
                val num = c.getString(1).orEmpty().lowercase()
                val date = c.getLong(2)
                var match = true
                if (idSet.isNotEmpty()) match = match && idSet.contains(id)
                if (numFilter.isNotEmpty()) match = match && num.contains(numFilter)
                if (cutoffMs > 0L) match = match && date < cutoffMs
                if (match) matchingIds.add(id)
            }
        } ?: throw IllegalStateException("Unable to query call log (check READ_CALL_LOG permission)")

        if (dryRun) {
            return ToolOutcome.Text(
                JSONObject()
                    .put("dryRun", true)
                    .put("matchedCount", matchingIds.size)
                    .put("sampleIds", JSONArray(matchingIds.take(25)))
                    .toString(2),
            )
        }

        var deleted = 0
        for (chunk in matchingIds.chunked(100)) {
            val placeholders = chunk.joinToString(",") { "?" }
            deleted += context.contentResolver.delete(
                CallLog.Calls.CONTENT_URI,
                "${CallLog.Calls._ID} IN ($placeholders)",
                chunk.map { it.toString() }.toTypedArray(),
            )
        }
        return ToolOutcome.Text(JSONObject().put("dryRun", false).put("deletedCount", deleted).toString(2))
    }

    fun calendarUpdate(context: Context, args: JSONObject): ToolOutcome {
        val id = args.optLong("id", -1L)
        if (id < 0L) throw IllegalArgumentException("'id' is required")
        val cv = ContentValues()
        if (args.has("title")) cv.put(CalendarContract.Events.TITLE, args.optString("title"))
        if (args.has("description")) cv.put(CalendarContract.Events.DESCRIPTION, args.optString("description"))
        if (args.has("location")) cv.put(CalendarContract.Events.EVENT_LOCATION, args.optString("location"))
        if (args.has("startMs")) cv.put(CalendarContract.Events.DTSTART, args.optLong("startMs"))
        if (args.has("endMs")) cv.put(CalendarContract.Events.DTEND, args.optLong("endMs"))
        if (cv.size() == 0) throw IllegalArgumentException("Provide at least one field to update")
        val uri: Uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id)
        val rows = context.contentResolver.update(uri, cv, null, null)
        return ToolOutcome.Text(JSONObject().put("updated", rows > 0).put("rows", rows).put("id", id).toString(2))
    }

    fun calendarDelete(context: Context, args: JSONObject): ToolOutcome {
        val id = args.optLong("id", -1L)
        if (id < 0L) throw IllegalArgumentException("'id' is required")
        val uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id)
        val rows = context.contentResolver.delete(uri, null, null)
        return ToolOutcome.Text(JSONObject().put("deleted", rows > 0).put("rows", rows).put("id", id).toString(2))
    }
}
