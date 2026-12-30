package com.mysoul.companion.sms

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import com.mysoul.companion.ui.MainActivity

/**
 * Minimal SMS compose handler required by Android ROLE_SMS qualification.
 */
class ComposeSmsActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        startActivity(Intent(this, MainActivity::class.java))
        finish()
    }
}
