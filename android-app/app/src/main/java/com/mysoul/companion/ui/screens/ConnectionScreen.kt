package com.mysoul.companion.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.ui.theme.BorderDark
import com.mysoul.companion.ui.theme.PanelDark
import com.mysoul.companion.ui.theme.TextMuted
import com.mysoul.companion.ui.theme.TextPrimary

@Composable
fun ConnectionScreen() {
    val context = LocalContext.current
    val prefs = MySoulApp.instance.prefs
    val savedUrl by prefs.serverUrl.collectAsState()
    val savedKey by prefs.apiKey.collectAsState()

    var url by remember(savedUrl) { mutableStateOf(savedUrl) }
    var apiKey by remember(savedKey) { mutableStateOf(savedKey) }
    var showKey by remember { mutableStateOf(false) }

    val cleanHost = url.trim().trimEnd('/').ifBlank { "https://<YOUR_ORACLE_IP>.sslip.io" }
    val tokenPreview = apiKey.trim().ifBlank { "<YOUR_API_KEY>" }

    val mcpConfig = """
        {
          "mcpServers": {
            "mysoul-phone": {
              "serverUrl": "$cleanHost/mcp",
              "headers": {
                "Authorization": "Bearer $tokenPreview"
              }
            }
          }
        }
    """.trimIndent()

    val curlExample = """curl -X POST "$cleanHost/api/tools/device_info" -H "Authorization: Bearer $tokenPreview" -H "Content-Type: application/json" -d '{}'"""

    fun copy(label: String, text: String) {
        val cm = context.getSystemService(ClipboardManager::class.java)
        cm?.setPrimaryClip(ClipData.newPlainText(label, text))
        Toast.makeText(context, "Copied $label", Toast.LENGTH_SHORT).show()
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Oracle VPS Connection", color = TextPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold)
        Text("Point this spare phone directly to your Oracle VPS relay.", color = TextMuted, fontSize = 12.sp)

        OutlinedTextField(
            value = url,
            onValueChange = { url = it },
            label = { Text("Oracle VPS URL") },
            placeholder = { Text("https://203.0.113.10.sslip.io") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )

        OutlinedTextField(
            value = apiKey,
            onValueChange = { apiKey = it },
            label = { Text("Single API Key") },
            placeholder = { Text("Same API_KEY as VPS .env") },
            singleLine = true,
            visualTransformation = if (showKey) VisualTransformation.None else PasswordVisualTransformation(),
            trailingIcon = {
                OutlinedButton(onClick = { showKey = !showKey }, modifier = Modifier.padding(end = 6.dp)) {
                    Text(if (showKey) "Hide" else "Show", fontSize = 11.sp)
                }
            },
            modifier = Modifier.fillMaxWidth(),
        )

        Button(
            onClick = {
                prefs.setConnection(url, apiKey)
                Toast.makeText(context, "Saved encrypted connection settings", Toast.LENGTH_SHORT).show()
            },
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text("Save Connection")
        }

        Spacer(Modifier.height(4.dp))

        Card(
            colors = CardDefaults.cardColors(containerColor = PanelDark),
            border = BorderStroke(1.dp, BorderDark),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("ANTIGRAVITY MCP CONFIG", color = TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Text(mcpConfig, color = TextPrimary, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                OutlinedButton(onClick = { copy("MCP config", mcpConfig) }, modifier = Modifier.fillMaxWidth()) {
                    Text("Copy mcp_config.json Snippet")
                }
            }
        }

        Card(
            colors = CardDefaults.cardColors(containerColor = PanelDark),
            border = BorderStroke(1.dp, BorderDark),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("REST API (SCRIPTS / N8N / BOTS)", color = TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Text(curlExample, color = TextPrimary, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                OutlinedButton(onClick = { copy("curl snippet", curlExample) }, modifier = Modifier.fillMaxWidth()) {
                    Text("Copy curl Example")
                }
            }
        }
    }
}
