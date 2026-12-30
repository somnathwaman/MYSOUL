package com.mysoul.companion.data

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.R
import com.mysoul.companion.ui.MainActivity
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

data class PendingApproval(
    val id: String,
    val tool: String,
    val argsPreview: String,
    val source: String,
    val createdAt: Long,
    val notificationId: Int,
)

class ApprovalManager(private val context: Context) {
    private val waiters = ConcurrentHashMap<String, CompletableDeferred<Boolean>>()
    private val _pending = MutableStateFlow<List<PendingApproval>>(emptyList())
    val pending: StateFlow<List<PendingApproval>> = _pending.asStateFlow()
    private val nextNotifId = AtomicInteger(5000)

    suspend fun requestApproval(id: String, tool: String, argsPreview: String, source: String): Boolean {
        val deferred = CompletableDeferred<Boolean>()
        val notifId = nextNotifId.incrementAndGet()
        val item = PendingApproval(id, tool, argsPreview.take(240), source, System.currentTimeMillis(), notifId)
        waiters[id] = deferred
        _pending.value = _pending.value + item
        showNotification(item)

        val approved = withTimeoutOrNull(60_000L) { deferred.await() } ?: false
        remove(id, notifId)
        return approved
    }

    fun resolve(id: String, approved: Boolean) {
        val item = _pending.value.firstOrNull { it.id == id }
        waiters.remove(id)?.complete(approved)
        if (item != null) remove(id, item.notificationId)
    }

    fun denyAllPending(reason: String = "Denied") {
        val items = _pending.value
        for (item in items) {
            waiters.remove(item.id)?.complete(false)
            cancelNotification(item.notificationId)
        }
        _pending.value = emptyList()
    }

    private fun remove(id: String, notifId: Int) {
        waiters.remove(id)
        _pending.value = _pending.value.filterNot { it.id == id }
        cancelNotification(notifId)
    }

    private fun showNotification(item: PendingApproval) {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        val openIntent = PendingIntent.getActivity(
            context,
            item.notificationId,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val approveIntent = PendingIntent.getBroadcast(
            context,
            item.notificationId * 10 + 1,
            Intent(context, ApprovalReceiver::class.java).apply {
                action = ACTION_APPROVE
                putExtra(EXTRA_ID, item.id)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val denyIntent = PendingIntent.getBroadcast(
            context,
            item.notificationId * 10 + 2,
            Intent(context, ApprovalReceiver::class.java).apply {
                action = ACTION_DENY
                putExtra(EXTRA_ID, item.id)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notif = NotificationCompat.Builder(context, MySoulApp.CHANNEL_APPROVAL)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle("Approve AI Action: ${item.tool}")
            .setContentText(item.argsPreview)
            .setStyle(NotificationCompat.BigTextStyle().bigText("Source: ${item.source}\nArgs: ${item.argsPreview}"))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openIntent)
            .addAction(0, "Allow", approveIntent)
            .addAction(0, "Deny", denyIntent)
            .build()
        runCatching { nm.notify(item.notificationId, notif) }
    }

    private fun cancelNotification(notifId: Int) {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        nm.cancel(notifId)
    }

    companion object {
        const val ACTION_APPROVE = "com.mysoul.companion.APPROVE"
        const val ACTION_DENY = "com.mysoul.companion.DENY"
        const val EXTRA_ID = "approval_id"
    }
}

class ApprovalReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra(ApprovalManager.EXTRA_ID) ?: return
        when (intent.action) {
            ApprovalManager.ACTION_APPROVE -> MySoulApp.instance.approvalManager.resolve(id, true)
            ApprovalManager.ACTION_DENY -> MySoulApp.instance.approvalManager.resolve(id, false)
        }
    }
}
