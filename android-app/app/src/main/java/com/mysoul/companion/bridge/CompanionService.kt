package com.mysoul.companion.bridge

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.R
import com.mysoul.companion.ui.MainActivity

class CompanionService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopCompletely()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_REFRESH_WAKE) {
            syncWakeLock()
            return START_NOT_STICKY
        }

        val modeLabel = if (MySoulApp.instance.prefs.ecoMode.value) "Eco Mode" else "Instant Wake"
        startForeground(NOTIF_ID, buildNotification("Active ($modeLabel) — Oracle VPS"))
        MySoulApp.instance.setMasterActive(true)
        syncWakeLock()
        MySoulApp.instance.bridgeClient.start()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        MySoulApp.instance.setMasterActive(false)
        MySoulApp.instance.bridgeClient.stop()
        releaseWakeLock()
        super.onDestroy()
    }

    private fun stopCompletely() {
        MySoulApp.instance.setMasterActive(false)
        MySoulApp.instance.bridgeClient.stop()
        releaseWakeLock()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun syncWakeLock() {
        if (MySoulApp.instance.prefs.ecoMode.value) {
            releaseWakeLock()
        } else {
            acquireWakeLock()
        }
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(PowerManager::class.java) ?: return
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MYSOUL::BridgeWakeLock").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseWakeLock() {
        runCatching {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        }
        wakeLock = null
    }

    private fun buildNotification(text: String) = NotificationCompat.Builder(this, MySoulApp.CHANNEL_SERVICE)
        .setSmallIcon(R.drawable.ic_launcher_foreground)
        .setContentTitle("MYSOUL Companion is ON")
        .setContentText(text)
        .setOngoing(true)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setContentIntent(
            PendingIntent.getActivity(
                this,
                0,
                Intent(this, MainActivity::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            ),
        )
        .addAction(
            0,
            "STOP",
            PendingIntent.getService(
                this,
                1,
                Intent(this, CompanionService::class.java).apply { action = ACTION_STOP },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            ),
        )
        .build()

    companion object {
        const val ACTION_START = "com.mysoul.companion.ACTION_START"
        const val ACTION_STOP = "com.mysoul.companion.ACTION_STOP"
        const val ACTION_REFRESH_WAKE = "com.mysoul.companion.ACTION_REFRESH_WAKE"
        private const val NOTIF_ID = 1001

        fun start(context: Context) {
            val intent = Intent(context, CompanionService::class.java).apply { action = ACTION_START }
            context.startForegroundService(intent)
        }

        fun refreshWakeMode(context: Context) {
            if (!MySoulApp.instance.masterActive.value) return
            val intent = Intent(context, CompanionService::class.java).apply { action = ACTION_REFRESH_WAKE }
            context.startService(intent)
        }

        fun stop(context: Context) {
            MySoulApp.instance.setMasterActive(false)
            MySoulApp.instance.bridgeClient.stop()
            context.stopService(Intent(context, CompanionService::class.java))
        }
    }
}
