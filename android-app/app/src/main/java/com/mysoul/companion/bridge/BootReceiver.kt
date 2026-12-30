package com.mysoul.companion.bridge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.mysoul.companion.MySoulApp

/**
 * Per design requirement: always stay STOPPED after reboot until the user manually taps START.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
            MySoulApp.instance.setMasterActive(false)
            MySoulApp.instance.bridgeClient.stop()
        }
    }
}
