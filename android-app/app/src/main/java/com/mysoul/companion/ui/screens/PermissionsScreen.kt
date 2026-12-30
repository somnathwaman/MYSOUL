package com.mysoul.companion.ui.screens

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AppOpsManager
import android.app.NotificationManager
import android.app.role.RoleManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import com.mysoul.companion.tools.CommsTools
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.mysoul.companion.services.MySoulAccessibilityService
import com.mysoul.companion.services.MySoulNotificationListener
import com.mysoul.companion.tools.ShizukuTools
import com.mysoul.companion.ui.theme.BorderDark
import com.mysoul.companion.ui.theme.PanelDark
import com.mysoul.companion.ui.theme.StatusAmber
import com.mysoul.companion.ui.theme.StatusGreen
import com.mysoul.companion.ui.theme.TextMuted
import com.mysoul.companion.ui.theme.TextPrimary
import rikka.shizuku.Shizuku

@SuppressLint("BatteryLife")
@Composable
fun PermissionsScreen(onRequestRuntimePermissions: () -> Unit) {
    val context = LocalContext.current
    val accConnected by MySoulAccessibilityService.connected.collectAsState()
    val notifConnected by MySoulNotificationListener.connected.collectAsState()
    var tick by remember { mutableIntStateOf(0) }

    val allFilesOk = Environment.isExternalStorageManager()
    val writeSettingsOk = Settings.System.canWrite(context)
    val dndOk = context.getSystemService(NotificationManager::class.java)?.isNotificationPolicyAccessGranted == true
    val batteryOk = context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) == true
    val shizukuRunning = runCatching { Shizuku.pingBinder() }.getOrDefault(false)
    val shizukuGranted = ShizukuTools.isAvailable()

    val coreRuntimePerms = buildList {
        add(Manifest.permission.CAMERA)
        add(Manifest.permission.RECORD_AUDIO)
        add(Manifest.permission.ACCESS_FINE_LOCATION)
        add(Manifest.permission.READ_SMS)
        add(Manifest.permission.SEND_SMS)
        add(Manifest.permission.READ_CALL_LOG)
        add(Manifest.permission.CALL_PHONE)
        add(Manifest.permission.READ_CONTACTS)
        add(Manifest.permission.WRITE_CONTACTS)
        add(Manifest.permission.WRITE_CALL_LOG)
        add(Manifest.permission.READ_CALENDAR)
        add(Manifest.permission.WRITE_CALENDAR)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            add(Manifest.permission.POST_NOTIFICATIONS)
            add(Manifest.permission.READ_MEDIA_IMAGES)
        }
    }
    val grantedCount = coreRuntimePerms.count {
        ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
    }
    // Use tick to allow manual refresh
    val _refresh = tick

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Column {
                Text("Permissions Checklist", color = TextPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                Text("One-time setup for full spare-phone control", color = TextMuted, fontSize = 12.sp)
            }
            OutlinedButton(onClick = { tick++ }) { Text("Refresh") }
        }

        PermCard(
            title = "Runtime Permissions ($grantedCount/${coreRuntimePerms.size})",
            desc = "Camera, Mic, Location, SMS, Call Log, Contacts, Calendar, Media, Notifications.",
            ok = grantedCount == coreRuntimePerms.size,
            actionLabel = "Grant All",
            onAction = onRequestRuntimePermissions,
        )

        PermCard(
            title = "Accessibility UI Automation",
            desc = "Required for UI tree, tap, swipe, type, navigation, and Android 11+ screenshots.",
            ok = accConnected,
            actionLabel = "Open Settings",
            onAction = {
                context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            },
        )

        PermCard(
            title = "Notification Listener",
            desc = "Read incoming notifications (WhatsApp, OTPs, email) and reply inline.",
            ok = notifConnected,
            actionLabel = "Open Settings",
            onAction = {
                context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            },
        )

        PermCard(
            title = "All Files Access",
            desc = "Full read/write/delete/search across /storage/emulated/0.",
            ok = allFilesOk,
            actionLabel = "Allow Files",
            onAction = {
                val i = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${context.packageName}"))
                runCatching { context.startActivity(i) }.onFailure {
                    context.startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
                }
            },
        )

        PermCard(
            title = "Battery Optimization Exemption",
            desc = "Keeps the always-on bridge alive without Android Doze killing it.",
            ok = batteryOk,
            actionLabel = "Ignore Opt.",
            onAction = {
                val i = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
                runCatching { context.startActivity(i) }
            },
        )

        PermCard(
            title = "Modify System Settings",
            desc = "Required for controlling screen brightness.",
            ok = writeSettingsOk,
            actionLabel = "Allow",
            onAction = {
                context.startActivity(Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:${context.packageName}")))
            },
        )

        PermCard(
            title = "Do Not Disturb Access",
            desc = "Required for toggling DND mode.",
            ok = dndOk,
            actionLabel = "Allow",
            onAction = {
                context.startActivity(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
            },
        )

        val smsRoleLauncher = rememberLauncherForActivityResult(
            ActivityResultContracts.StartActivityForResult(),
        ) { result ->
            tick++
            if (result.resultCode == Activity.RESULT_OK) {
                Toast.makeText(context, "MYSOUL is now Temporary Default SMS app", Toast.LENGTH_SHORT).show()
            } else {
                Toast.makeText(context, "Pick MYSOUL in Default Apps -> SMS app if needed", Toast.LENGTH_SHORT).show()
            }
        }

        val isDefaultSms = CommsTools.isDefaultSmsApp(context)
        PermCard(
            title = "Temporary Default SMS App",
            desc = if (isDefaultSms) {
                "ACTIVE — native sms_delete & sms_mark_read unlocked. Switch back in Default Apps when done."
            } else {
                "Optional: temporarily make MYSOUL the default SMS app to natively delete/mark-read SMS (incoming SMS are saved safely)."
            },
            ok = isDefaultSms,
            actionLabel = "Set Default",
            onAction = {
                val rm = context.getSystemService(RoleManager::class.java)
                if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_SMS) && !rm.isRoleHeld(RoleManager.ROLE_SMS)) {
                    runCatching {
                        smsRoleLauncher.launch(rm.createRequestRoleIntent(RoleManager.ROLE_SMS))
                    }.onFailure { err ->
                        Toast.makeText(context, "Opening Default Apps (${err.message})", Toast.LENGTH_SHORT).show()
                        context.startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))
                    }
                } else {
                    context.startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))
                }
            },
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(
                onClick = { context.startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)) },
                modifier = Modifier.weight(1f),
            ) {
                Text(if (isDefaultSms) "Switch Back to Messages" else "Open Default Apps", fontSize = 12.sp)
            }
        }

        val appOps = context.getSystemService(AppOpsManager::class.java)
        val usageOk = runCatching {
            appOps?.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName) == AppOpsManager.MODE_ALLOWED
        }.getOrDefault(false)
        PermCard(
            title = "Usage Stats Access",
            desc = "Enables usage_stats (screen time, most-used apps, and idle apps for deep sleep).",
            ok = usageOk,
            actionLabel = "Open Settings",
            onAction = {
                context.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
            },
        )

        PermCard(
            title = "Shizuku (Non-Root Power Shell)",
            desc = when {
                shizukuGranted -> "Connected & granted — shell/force-stop/APK install ready."
                shizukuRunning -> "Shizuku is running! Tap Grant to authorize MYSOUL."
                else -> "Optional: install & start Shizuku via Wireless ADB for shell control."
            },
            ok = shizukuGranted,
            actionLabel = if (shizukuRunning) "Grant Shizuku" else "Recheck",
            onAction = {
                if (shizukuRunning && !shizukuGranted) {
                    runCatching { Shizuku.requestPermission(1001) }
                }
                tick++
            },
        )
        Spacer(Modifier.height(12.dp))
    }
}

@Composable
private fun PermCard(
    title: String,
    desc: String,
    ok: Boolean,
    actionLabel: String,
    onAction: () -> Unit,
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = PanelDark),
        border = BorderStroke(1.dp, if (ok) StatusGreen.copy(alpha = 0.4f) else BorderDark),
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f)) {
                Text(title, color = TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Spacer(Modifier.height(2.dp))
                Text(desc, color = TextMuted, fontSize = 12.sp)
                Spacer(Modifier.height(4.dp))
                Text(
                    if (ok) "GRANTED" else "ACTION NEEDED",
                    color = if (ok) StatusGreen else StatusAmber,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            if (!ok) {
                Button(onClick = onAction) { Text(actionLabel, fontSize = 12.sp) }
            }
        }
    }
}
