package com.mysoul.companion.ui.screens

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
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.data.ToolRegistry
import com.mysoul.companion.ui.theme.BorderDark
import com.mysoul.companion.ui.theme.PanelDark
import com.mysoul.companion.ui.theme.StatusAmber
import com.mysoul.companion.ui.theme.TextMuted
import com.mysoul.companion.ui.theme.TextPrimary

@Composable
fun SecurityScreen() {
    val prefs = MySoulApp.instance.prefs
    val approvalSet by prefs.approvalRequiredTools.collectAsState()

    val riskyTools = ToolRegistry.all.filter { it.risky }
    val otherTools = ToolRegistry.all.filterNot { it.risky }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Approval Policy", color = TextPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold)
        Text(
            "Autonomous by default while Master START is ON. Toggle any tool below to require on-phone Allow/Deny confirmation.",
            color = TextMuted,
            fontSize = 12.sp,
        )

        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(
                onClick = { prefs.setAllApprovalTools(emptySet()) },
                modifier = Modifier.weight(1f),
            ) { Text("Full Auto") }
            OutlinedButton(
                onClick = { prefs.setAllApprovalTools(ToolRegistry.riskyNames) },
                modifier = Modifier.weight(1f),
            ) { Text("Gate Risky") }
        }

        Spacer(Modifier.height(4.dp))
        Text("SENSITIVE / HIGH-IMPACT TOOLS", color = StatusAmber, fontSize = 11.sp, fontWeight = FontWeight.Bold)
        riskyTools.forEach { tool ->
            ToolToggleRow(tool.name, tool.description, approvalSet.contains(tool.name)) { checked ->
                prefs.setToolApprovalRequired(tool.name, checked)
            }
        }

        Spacer(Modifier.height(6.dp))
        Text("ALL OTHER TOOLS", color = TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
        otherTools.forEach { tool ->
            ToolToggleRow(tool.name, tool.description, approvalSet.contains(tool.name)) { checked ->
                prefs.setToolApprovalRequired(tool.name, checked)
            }
        }
        Spacer(Modifier.height(12.dp))
    }
}

@Composable
private fun ToolToggleRow(name: String, desc: String, required: Boolean, onToggle: (Boolean) -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = PanelDark),
        border = BorderStroke(1.dp, BorderDark),
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(name, color = TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                Text(desc, color = TextMuted, fontSize = 11.sp)
            }
            Switch(checked = required, onCheckedChange = onToggle)
        }
    }
}
