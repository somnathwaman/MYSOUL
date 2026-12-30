package com.mysoul.companion.services

import android.app.Notification
import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.mysoul.companion.MySoulApp
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

data class CachedNotification(
    val key: String,
    val packageName: String,
    val title: String,
    val text: String,
    val timestamp: Long,
    val canReply: Boolean,
    val isActive: Boolean,
)

class MySoulNotificationListener : NotificationListenerService() {
    private val history = CopyOnWriteArrayList<CachedNotification>()

    override fun onListenerConnected() {
        super.onListenerConnected()
        instance = this
        _connected.value = true
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        if (instance === this) {
            instance = null
            _connected.value = false
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        if (!MySoulApp.instance.masterActive.value) return
        if (sbn.packageName == packageName) return

        val record = toCached(sbn, isActive = true) ?: return
        history.removeAll { it.key == record.key }
        history.add(0, record)
        while (history.size > 100) history.removeAt(history.lastIndex)

        MySoulApp.instance.bridgeClient.sendEvent(
            "notification",
            JSONObject().apply {
                put("key", record.key)
                put("packageName", record.packageName)
                put("title", record.title)
                put("text", record.text)
                put("timestamp", record.timestamp)
                put("canReply", record.canReply)
            },
        )
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val idx = history.indexOfFirst { it.key == sbn.key }
        if (idx >= 0) {
            history[idx] = history[idx].copy(isActive = false)
        }
    }

    fun listNotifications(packageFilter: String?, limit: Int, includeHistory: Boolean): JSONArray {
        val out = JSONArray()
        val activeMap = runCatching { activeNotifications?.associateBy { it.key } }.getOrNull().orEmpty()
        val combined = mutableListOf<CachedNotification>()

        for ((_, sbn) in activeMap) {
            if (sbn.packageName == packageName) continue
            toCached(sbn, isActive = true)?.let { combined.add(it) }
        }
        if (includeHistory) {
            for (h in history) {
                if (!activeMap.containsKey(h.key)) combined.add(h.copy(isActive = false))
            }
        }

        combined
            .filter { packageFilter.isNullOrBlank() || it.packageName.contains(packageFilter, ignoreCase = true) }
            .sortedByDescending { it.timestamp }
            .take(limit)
            .forEach { n ->
                out.put(
                    JSONObject().apply {
                        put("key", n.key)
                        put("packageName", n.packageName)
                        put("title", n.title)
                        put("text", n.text)
                        put("timestamp", n.timestamp)
                        put("canReply", n.canReply)
                        put("active", n.isActive)
                    },
                )
            }
        return out
    }

    fun replyToNotification(key: String, replyText: String): Boolean {
        val sbn = activeNotifications?.firstOrNull { it.key == key } ?: return false
        val action = sbn.notification.actions?.firstOrNull { !it.remoteInputs.isNullOrEmpty() } ?: return false
        val remoteInputs = action.remoteInputs ?: return false

        val intent = Intent()
        val bundle = Bundle()
        for (ri in remoteInputs) {
            bundle.putCharSequence(ri.resultKey, replyText)
        }
        RemoteInput.addResultsToIntent(remoteInputs, intent, bundle)
        action.actionIntent.send(this, 0, intent)
        return true
    }

    fun dismiss(key: String?, all: Boolean): Boolean {
        return if (all) {
            cancelAllNotifications()
            true
        } else if (!key.isNullOrBlank()) {
            cancelNotification(key)
            true
        } else {
            false
        }
    }

    private fun toCached(sbn: StatusBarNotification, isActive: Boolean): CachedNotification? {
        val extras = sbn.notification?.extras ?: return null
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString().orEmpty()
        if (title.isBlank() && text.isBlank()) return null
        val canReply = sbn.notification.actions?.any { !it.remoteInputs.isNullOrEmpty() } == true
        return CachedNotification(
            key = sbn.key,
            packageName = sbn.packageName,
            title = title.take(200),
            text = text.take(500),
            timestamp = sbn.postTime,
            canReply = canReply,
            isActive = isActive,
        )
    }

    companion object {
        @Volatile
        var instance: MySoulNotificationListener? = null
            private set

        private val _connected = MutableStateFlow(false)
        val connected: StateFlow<Boolean> = _connected.asStateFlow()
    }
}
