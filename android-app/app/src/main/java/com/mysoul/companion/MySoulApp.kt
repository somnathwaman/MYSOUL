package com.mysoul.companion

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import com.mysoul.companion.data.AppPrefs
import com.mysoul.companion.data.ApprovalManager
import com.mysoul.companion.data.AuditStore
import com.mysoul.companion.data.ScreenRegistry
import com.mysoul.companion.bridge.BridgeClient
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

class MySoulApp : Application() {
    lateinit var prefs: AppPrefs
        private set
    lateinit var auditStore: AuditStore
        private set
    lateinit var approvalManager: ApprovalManager
        private set
    lateinit var screenRegistry: ScreenRegistry
        private set
    lateinit var bridgeClient: BridgeClient
        private set

    private val _masterActive = MutableStateFlow(false)
    val masterActive: StateFlow<Boolean> = _masterActive.asStateFlow()

    override fun onCreate() {
        super.onCreate()
        instance = this
        createNotificationChannels()
        prefs = AppPrefs(this)
        auditStore = AuditStore(this)
        approvalManager = ApprovalManager(this)
        screenRegistry = ScreenRegistry(this)
        bridgeClient = BridgeClient(this)
        // Always start STOPPED on fresh app launch/reboot until user explicitly taps START.
        _masterActive.value = false
    }

    fun setMasterActive(active: Boolean) {
        _masterActive.value = active
        if (!active) {
            approvalManager.denyAllPending("Master STOP pressed")
        }
    }

    private fun createNotificationChannels() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(
            NotificationChannel(
                CHANNEL_SERVICE,
                "MYSOUL Bridge Service",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Shows while MYSOUL is actively connected to your Oracle VPS relay."
                setShowBadge(false)
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(
                CHANNEL_APPROVAL,
                "MYSOUL Action Approvals",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "Prompts when an AI tries to execute a risky action requiring approval."
            },
        )
    }

    companion object {
        const val CHANNEL_SERVICE = "mysoul_service"
        const val CHANNEL_APPROVAL = "mysoul_approval"
        lateinit var instance: MySoulApp
            private set
    }
}
