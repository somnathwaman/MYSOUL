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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.ui.theme.BorderDark
import com.mysoul.companion.ui.theme.PanelDark
import com.mysoul.companion.ui.theme.StatusGreen
import com.mysoul.companion.ui.theme.StatusRed
import com.mysoul.companion.ui.theme.TextMuted
import com.mysoul.companion.ui.theme.TextPrimary
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun AuditScreen() {
    val store = MySoulApp.instance.auditStore
    val records by store.records.collectAsState()
    val fmt = SimpleDateFormat("HH:mm:ss", Locale.getDefault())

    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column {
                Text("Live Audit Log", color = TextPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                Text("${records.size} recent tool calls", color = TextMuted, fontSize = 12.sp)
            }
            OutlinedButton(onClick = { store.clear() }) { Text("Clear") }
        }
        Spacer(Modifier.height(10.dp))

        if (records.isEmpty()) {
            Text("No AI tool calls logged yet.", color = TextMuted, fontSize = 13.sp, modifier = Modifier.padding(top = 20.dp))
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(records, key = { it.id }) { rec ->
                    Card(
                        colors = CardDefaults.cardColors(containerColor = PanelDark),
                        border = BorderStroke(1.dp, BorderDark),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(Modifier.padding(12.dp)) {
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    rec.tool,
                                    color = TextPrimary,
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 13.sp,
                                )
                                Text(
                                    "${if (rec.ok) "OK" else "ERR"} · ${rec.durationMs}ms",
                                    color = if (rec.ok) StatusGreen else StatusRed,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                )
                            }
                            Text(
                                "${fmt.format(Date(rec.timestamp))} · ${rec.source} · args=${rec.argsJson.take(100)}",
                                color = TextMuted,
                                fontSize = 11.sp,
                            )
                            if (rec.summary.isNotBlank()) {
                                Spacer(Modifier.height(2.dp))
                                Text(rec.summary.take(160), color = TextPrimary, fontSize = 11.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}
