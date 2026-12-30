package com.mysoul.companion.sms

import android.app.Service
import android.content.Intent
import android.os.IBinder

/**
 * Minimal stub required by Android ROLE_SMS qualification.
 */
class HeadlessSmsSendService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
}
