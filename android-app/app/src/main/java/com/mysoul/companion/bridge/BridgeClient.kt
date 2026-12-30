package com.mysoul.companion.bridge

import android.content.Context
import android.os.Build
import com.mysoul.companion.BuildConfig
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.services.MySoulAccessibilityService
import com.mysoul.companion.services.MySoulNotificationListener
import com.mysoul.companion.tools.ShizukuTools
import com.mysoul.companion.tools.SystemTools
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

enum class ConnectionState { STOPPED, CONNECTING, CONNECTED, RECONNECTING, ERROR }

class BridgeClient(private val context: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val client = OkHttpClient.Builder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(30, TimeUnit.SECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var webSocket: WebSocket? = null
    private var loopJob: Job? = null
    private var heartbeatJob: Job? = null
    private var shouldRun = false

    private val _state = MutableStateFlow(ConnectionState.STOPPED)
    val state: StateFlow<ConnectionState> = _state.asStateFlow()

    private val _statusText = MutableStateFlow("Stopped")
    val statusText: StateFlow<String> = _statusText.asStateFlow()

    private val _lastConnectedAt = MutableStateFlow<Long?>(null)
    val lastConnectedAt: StateFlow<Long?> = _lastConnectedAt.asStateFlow()

    fun start() {
        val url = MySoulApp.instance.prefs.serverUrl.value.trim()
        val key = MySoulApp.instance.prefs.apiKey.value.trim()
        if (url.isBlank()) {
            _state.value = ConnectionState.ERROR
            _statusText.value = "Set Oracle VPS URL in Connection tab"
            return
        }
        shouldRun = true
        loopJob?.cancel()
        loopJob = scope.launch {
            var attempt = 0
            while (shouldRun && isActive) {
                attempt++
                val wsUrl = buildWsUrl(url, key)
                _state.value = if (attempt == 1) ConnectionState.CONNECTING else ConnectionState.RECONNECTING
                _statusText.value = if (attempt == 1) "Connecting to VPS..." else "Reconnecting (attempt $attempt)..."

                val done = connectOnce(wsUrl, key)
                if (!shouldRun) break
                if (done) attempt = 0
                val waitMs = (2_000L * (1L shl attempt.coerceAtMost(4))).coerceAtMost(30_000L)
                _state.value = ConnectionState.RECONNECTING
                _statusText.value = "Disconnected — retrying in ${waitMs / 1000}s"
                delay(waitMs)
            }
        }
    }

    fun stop() {
        shouldRun = false
        heartbeatJob?.cancel()
        heartbeatJob = null
        loopJob?.cancel()
        loopJob = null
        runCatching { webSocket?.close(1000, "Master STOP") }
        runCatching { webSocket?.cancel() }
        webSocket = null
        _state.value = ConnectionState.STOPPED
        _statusText.value = "Stopped"
    }

    fun sendEvent(event: String, data: JSONObject) {
        if (!shouldRun || !MySoulApp.instance.masterActive.value) return
        val msg = JSONObject().apply {
            put("type", "event")
            put("event", event)
            put("data", data)
        }
        runCatching { webSocket?.send(msg.toString()) }
    }

    private suspend fun connectOnce(wsUrl: String, apiKey: String): Boolean {
        val finished = kotlinx.coroutines.CompletableDeferred<Boolean>()
        var opened = false
        val reqBuilder = Request.Builder().url(wsUrl)
        if (apiKey.isNotBlank()) {
            reqBuilder.header("Authorization", "Bearer $apiKey")
        }

        val ws = client.newWebSocket(
            reqBuilder.build(),
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    opened = true
                    this@BridgeClient.webSocket = webSocket
                    _state.value = ConnectionState.CONNECTED
                    _statusText.value = "Connected to Oracle VPS"
                    _lastConnectedAt.value = System.currentTimeMillis()
                    sendHello(webSocket)
                    startHeartbeat(webSocket)
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    handleIncoming(webSocket, text)
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    val code = response?.code
                    _statusText.value = if (code == 401) "Auth failed (check API key)" else (t.message ?: "Connection error")
                    heartbeatJob?.cancel()
                    if (this@BridgeClient.webSocket === webSocket) {
                        this@BridgeClient.webSocket = null
                    }
                    finished.complete(opened)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    heartbeatJob?.cancel()
                    if (this@BridgeClient.webSocket === webSocket) {
                        this@BridgeClient.webSocket = null
                    }
                    finished.complete(opened)
                }
            },
        )
        webSocket = ws
        return finished.await()
    }

    private fun sendHello(ws: WebSocket) {
        val device = JSONObject().apply {
            put("model", Build.MODEL)
            put("manufacturer", Build.MANUFACTURER)
            put("androidVersion", Build.VERSION.RELEASE)
            put("sdkInt", Build.VERSION.SDK_INT)
            put("appVersion", BuildConfig.VERSION_NAME)
            put("accessibilityEnabled", MySoulAccessibilityService.connected.value)
            put("notificationsEnabled", MySoulNotificationListener.connected.value)
            put("shizukuAvailable", ShizukuTools.isAvailable())
        }
        val hello = JSONObject().apply {
            put("type", "hello")
            put("device", device)
        }
        runCatching { ws.send(hello.toString()) }
    }

    private fun startHeartbeat(ws: WebSocket) {
        heartbeatJob?.cancel()
        heartbeatJob = scope.launch {
            while (isActive && shouldRun && webSocket === ws) {
                val telemetry = SystemTools.collectTelemetry(context)
                val device = JSONObject().apply {
                    put("accessibilityEnabled", MySoulAccessibilityService.connected.value)
                    put("notificationsEnabled", MySoulNotificationListener.connected.value)
                    put("shizukuAvailable", ShizukuTools.isAvailable())
                    put("ecoMode", MySoulApp.instance.prefs.ecoMode.value)
                }
                val hb = JSONObject().apply {
                    put("type", "heartbeat")
                    put("ts", System.currentTimeMillis())
                    put("telemetry", telemetry)
                    put("device", device)
                }
                runCatching { ws.send(hb.toString()) }
                val screenOn = telemetry.optBoolean("screenOn", true)
                val intervalMs = if (screenOn) 30_000L else 60_000L
                delay(intervalMs)
            }
        }
    }

    private fun handleIncoming(ws: WebSocket, text: String) {
        val msg = runCatching { JSONObject(text) }.getOrNull() ?: return
        when (msg.optString("type")) {
            "ping" -> {
                val pong = JSONObject().put("type", "pong").put("ts", System.currentTimeMillis())
                runCatching { ws.send(pong.toString()) }
            }
            "tool_call" -> {
                // No action lock: each tool_call runs concurrently on Dispatchers.IO.
                scope.launch {
                    val result = ToolDispatcher.dispatch(context, msg)
                    runCatching { ws.send(result.toString()) }
                }
            }
        }
    }

    private fun buildWsUrl(rawUrl: String, apiKey: String): String {
        val base = rawUrl.trim().trimEnd('/')
        val wsBase = when {
            base.startsWith("https://", true) -> "wss://" + base.removePrefix("https://").removePrefix("HTTPS://")
            base.startsWith("http://", true) -> "ws://" + base.removePrefix("http://").removePrefix("HTTP://")
            base.startsWith("wss://", true) || base.startsWith("ws://", true) -> base
            else -> "wss://$base"
        }
        val path = if (wsBase.endsWith("/ws/phone")) wsBase else "$wsBase/ws/phone"
        return if (apiKey.isNotBlank()) {
            "$path?token=${URLEncoder.encode(apiKey, "UTF-8")}"
        } else {
            path
        }
    }
}
