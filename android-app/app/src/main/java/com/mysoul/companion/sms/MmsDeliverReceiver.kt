package com.mysoul.companion.sms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Minimal stub required by Android ROLE_SMS qualification.
 */
class MmsDeliverReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // Intentionally minimal for temporary SMS automation mode.
    }
}
