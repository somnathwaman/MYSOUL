package com.mysoul.companion.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PowerSettingsNew
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.bridge.CompanionService
import com.mysoul.companion.bridge.ConnectionState
import com.mysoul.companion.data.ToolRegistry
import com.mysoul.companion.services.MySoulAccessibilityService
import com.mysoul.companion.services.MySoulNotificationListener
import com.mysoul.companion.tools.ShizukuTools
import com.mysoul.companion.ui.theme.AccentBlue
import com.mysoul.companion.ui.theme.BorderDark
import com.mysoul.companion.ui.theme.PanelAlt
import com.mysoul.companion.ui.theme.PanelDark
import com.mysoul.companion.ui.theme.StatusAmber
import com.mysoul.companion.ui.theme.StatusGreen
import com.mysoul.companion.ui.theme.StatusRed
import com.mysoul.companion.ui.theme.TextMuted
import com.mysoul.companion.ui.theme.TextPrimary

@Composable
fun HomeScreen(onOpenConnection: () -> Unit, onOpenPermissions: () -> Unit) {
    val context = LocalContext.current
    val app = MySoulApp.instance
    val masterActive by app.masterActive.collectAsState()
    val connState by app.bridgeClient.state.collectAsState()
    val statusText by app.bridgeClient.statusText.collectAsState()
    val serverUrl by app.prefs.serverUrl.collectAsState()
    val pending by app.approvalManager.pending.collectAsState()
    val accConnected by MySoulAccessibilityService.connected.collectAsState()
    val notifConnected by MySoulNotificationListener.connected.collectAsState()
    val approvals by app.prefs.approvalRequiredTools.collectAsState()
    val ecoMode by app.prefs.ecoMode.collectAsState()
    val audit by app.auditStore.records.collectAsState()

    val stateColor = when {
        !masterActive -> StatusRed
        connState == ConnectionState.CONNECTED -> StatusGreen
        connState == ConnectionState.CONNECTING || connState == ConnectionState.RECONNECTING -> StatusAmber
        else -> StatusRed
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            "MYSOUL COMPANION",
            color = TextMuted,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 1.6.sp,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            if (masterActive) "AI Control Active" else "Completely Stopped",
            color = TextPrimary,
            fontSize = 24.sp,
            fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            statusText,
            color = stateColor,
            fontSize = 14.sp,
            fontWeight = FontWeight.Medium,
            textAlign = TextAlign.Center,
        )

        Spacer(Modifier.height(28.dp))

        // Master One-Tap START / STOP Button
        Surface(
            onClick = {
                if (masterActive) {
                    CompanionService.stop(context)
                } else {
                    if (serverUrl.isBlank()) {
                        onOpenConnection()
                    } else {
                        CompanionService.start(context)
                    }
                }
            },
            shape = CircleShape,
            color = if (masterActive) Color(0xFF102A1A) else Color(0xFF281316),
            border = BorderStroke(3.dp, stateColor),
            modifier = Modifier.size(196.dp),
        ) {
            Column(
                modifier = Modifier.fillMaxSize(),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Icon(
                    imageVector = Icons.Filled.PowerSettingsNew,
                    contentDescription = if (masterActive) "Stop" else "Start",
                    tint = stateColor,
                    modifier = Modifier.size(64.dp),
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    text = if (masterActive) "STOP" else "START",
                    color = stateColor,
                    fontSize = 26.sp,
                    fontWeight = FontWeight.ExtraBold,
                    letterSpacing = 2.sp,
                )
                Text(
                    text = if (masterActive) "Tap to halt all access" else "Tap to connect VPS",
                    color = TextMuted,
                    fontSize = 11.sp,
                )
            }
        }

        Spacer(Modifier.height(24.dp))

        // Pending Approvals Banner
        for (item in pending) {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFF2A2010)),
                border = BorderStroke(1.dp, StatusAmber),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
            ) {
                Column(Modifier.padding(14.dp)) {
                    Text(
                        "Approval Required: ${item.tool}",
                        color = StatusAmber,
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text("Source: ${item.source} · ${item.argsPreview}", color = TextPrimary, fontSize = 12.sp)
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(
                            onClick = { app.approvalManager.resolve(item.id, true) },
                            colors = ButtonDefaults.buttonColors(containerColor = StatusGreen),
                            modifier = Modifier.weight(1f),
                        ) { Text("Allow") }
                        OutlinedButton(
                            onClick = { app.approvalManager.resolve(item.id, false) },
                            border = BorderStroke(1.dp, StatusRed),
                            modifier = Modifier.weight(1f),
                        ) { Text("Deny", color = StatusRed) }
                    }
                }
            }
        }

        if (serverUrl.isBlank()) {
            Card(
                colors = CardDefaults.cardColors(containerColor = PanelDark),
                border = BorderStroke(1.dp, AccentBlue),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
            ) {
                Column(Modifier.padding(14.dp)) {
                    Text("Setup Required", color = TextPrimary, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(4.dp))
                    Text("Add your Oracle VPS URL and API key before starting.", color = TextMuted, fontSize = 13.sp)
                    Spacer(Modifier.height(10.dp))
                    Button(onClick = onOpenConnection) { Text("Open Connection Setup") }
                }
            }
        }

        // Quick Status Grid
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            StatusTile("Tools Ready", "${ToolRegistry.all.size}", Modifier.weight(1f))
            StatusTile("Approvals", if (approvals.isEmpty()) "Auto" else "${approvals.size} gated", Modifier.weight(1f))
            StatusTile("Calls Logged", "${audit.size}", Modifier.weight(1f))
        }
        Spacer(Modifier.height(12.dp))

        Card(
            colors = CardDefaults.cardColors(containerColor = PanelDark),
            border = BorderStroke(1.dp, BorderDark),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(
                Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Eco Battery Mode", color = TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    Text(
                        if (ecoMode) "No continuous wake lock · 30/60s heartbeat" else "Instant Wake · continuous wake lock",
                        color = TextMuted,
                        fontSize = 11.sp,
                    )
                }
                Switch(
                    checked = ecoMode,
                    onCheckedChange = { enabled ->
                        app.prefs.setEcoMode(enabled)
                        CompanionService.refreshWakeMode(context)
                    },
                )
            }
        }
        Spacer(Modifier.height(12.dp))

        Card(
            colors = CardDefaults.cardColors(containerColor = PanelDark),
            border = BorderStroke(1.dp, BorderDark),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("DEEP CONTROL STATUS (v1.3.1)", color = TextMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                ServiceRow("Accessibility UI & Screenshots", accConnected)
                ServiceRow("Notification Listener", notifConnected)
                ServiceRow("Shizuku Non-Root Shell", ShizukuTools.isAvailable())
                if (!accConnected || !notifConnected) {
                    Spacer(Modifier.height(4.dp))
                    OutlinedButton(onClick = onOpenPermissions, modifier = Modifier.fillMaxWidth()) {
                        Text("Open Permissions Checklist")
                    }
                }
            }
        }
    }
}

@Composable
private fun StatusTile(label: String, value: String, modifier: Modifier = Modifier) {
    Card(
        colors = CardDefaults.cardColors(containerColor = PanelAlt),
        border = BorderStroke(1.dp, BorderDark),
        shape = RoundedCornerShape(10.dp),
        modifier = modifier,
    ) {
        Column(Modifier.padding(12.dp)) {
            Text(label, color = TextMuted, fontSize = 11.sp)
            Spacer(Modifier.height(2.dp))
            Text(value, color = TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun ServiceRow(name: String, ok: Boolean) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(
            modifier = Modifier
                .size(9.dp)
                .clip(CircleShape)
                .background(if (ok) StatusGreen else StatusAmber),
        )
        Spacer(Modifier.size(10.dp))
        Text(name, color = TextPrimary, fontSize = 13.sp, modifier = Modifier.weight(1f))
        Text(if (ok) "READY" else "OFF", color = if (ok) StatusGreen else StatusAmber, fontSize = 11.sp, fontWeight = FontWeight.Bold)
    }
}
