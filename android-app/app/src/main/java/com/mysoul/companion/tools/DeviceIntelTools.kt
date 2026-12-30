package com.mysoul.companion.tools

import android.annotation.SuppressLint
import android.app.AppOpsManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.usage.UsageStatsManager
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Process
import android.provider.Settings
import android.telephony.TelephonyManager
import android.view.KeyEvent
import android.webkit.MimeTypeMap
import androidx.core.app.NotificationCompat
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.R
import com.mysoul.companion.bridge.ToolOutcome
import com.mysoul.companion.ui.MainActivity
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.concurrent.atomic.AtomicInteger

object DeviceIntelTools {
    private val customNotifId = AtomicInteger(8000)

    fun usageStats(context: Context, args: JSONObject): ToolOutcome {
        val appOps = context.getSystemService(AppOpsManager::class.java)
        val ok = runCatching {
            appOps?.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName) == AppOpsManager.MODE_ALLOWED
        }.getOrDefault(false)
        if (!ok) {
            throw IllegalStateException("Grant 'Usage Stats Access' in MYSOUL -> Perms tab first.")
        }

        val days = args.optInt("days", 7).coerceIn(1, 30)
        val limit = args.optInt("limit", 25).coerceIn(1, 100)
        val usm = context.getSystemService(UsageStatsManager::class.java)
            ?: throw IllegalStateException("UsageStatsManager unavailable")
        val end = System.currentTimeMillis()
        val start = end - days * 86_400_000L
        val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, start, end).orEmpty()
        val pm = context.packageManager

        val agg = mutableMapOf<String, Pair<Long, Long>>()
        for (s in stats) {
            if (s.totalTimeInForeground <= 0L) continue
            val prev = agg[s.packageName] ?: (0L to 0L)
            agg[s.packageName] = (prev.first + s.totalTimeInForeground) to maxOf(prev.second, s.lastTimeUsed)
        }

        val arr = JSONArray()
        agg.entries
            .sortedByDescending { it.value.first }
            .take(limit)
            .forEach { (pkg, pair) ->
                val label = runCatching {
                    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
                }.getOrDefault(pkg)
                arr.put(
                    JSONObject().apply {
                        put("label", label)
                        put("packageName", pkg)
                        put("foregroundMinutes", Math.round((pair.first / 60_000.0) * 10.0) / 10.0)
                        put("lastUsedMs", pair.second)
                    },
                )
            }
        return ToolOutcome.Text(JSONObject().put("days", days).put("apps", arr).toString(2))
    }

    @Suppress("DEPRECATION")
    fun networkInfo(context: Context): ToolOutcome {
        val cm = context.getSystemService(ConnectivityManager::class.java)
        val wm = context.applicationContext.getSystemService(WifiManager::class.java)
        val tm = context.getSystemService(TelephonyManager::class.java)
        val net = cm?.activeNetwork
        val caps = net?.let { cm.getNetworkCapabilities(it) }

        val ips = JSONArray()
        runCatching {
            NetworkInterface.getNetworkInterfaces()?.toList()?.forEach { nif ->
                if (!nif.isUp || nif.isLoopback) return@forEach
                nif.inetAddresses.toList().forEach { addr ->
                    if (addr is Inet4Address) ips.put("${nif.name}:${addr.hostAddress}")
                }
            }
        }

        val out = JSONObject().apply {
            put("connected", caps != null)
            put("wifi", caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true)
            put("cellular", caps?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true)
            put("vpn", caps?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true)
            put("downstreamKbps", caps?.linkDownstreamBandwidthKbps ?: -1)
            put("upstreamKbps", caps?.linkUpstreamBandwidthKbps ?: -1)
            put("dataSaver", cm?.restrictBackgroundStatus == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED)
            put("ipv4", ips)
            wm?.connectionInfo?.let { info ->
                put("wifiSsid", info.ssid ?: "")
                put("wifiRssiDbm", info.rssi)
                put("wifiLinkSpeedMbps", info.linkSpeed)
            }
            tm?.let {
                put("carrier", it.networkOperatorName ?: "")
                put("simCountry", it.simCountryIso ?: "")
            }
        }
        return ToolOutcome.Text(out.toString(2))
    }

    @SuppressLint("MissingPermission")
    fun bluetoothList(context: Context): ToolOutcome {
        val bm = context.getSystemService(BluetoothManager::class.java)
            ?: throw IllegalStateException("BluetoothManager unavailable")
        val adapter = bm.adapter ?: throw IllegalStateException("No Bluetooth adapter")
        val devices = JSONArray()
        runCatching {
            adapter.bondedDevices?.forEach { dev ->
                devices.put(
                    JSONObject().apply {
                        put("name", dev.name ?: "Unknown")
                        put("address", dev.address ?: "")
                        put("type", dev.type)
                    },
                )
            }
        }.onFailure {
            throw IllegalStateException("Grant BLUETOOTH_CONNECT permission in MYSOUL -> Perms: ${it.message}")
        }
        return ToolOutcome.Text(
            JSONObject()
                .put("enabled", adapter.isEnabled)
                .put("pairedCount", devices.length())
                .put("devices", devices)
                .toString(2),
        )
    }

    fun panelOpen(context: Context, args: JSONObject): ToolOutcome {
        val action = when (args.optString("panel", "internet").lowercase()) {
            "wifi" -> Settings.Panel.ACTION_WIFI
            "nfc" -> Settings.Panel.ACTION_NFC
            "volume" -> Settings.Panel.ACTION_VOLUME
            else -> Settings.Panel.ACTION_INTERNET_CONNECTIVITY
        }
        context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return ToolOutcome.Text("Opened panel: ${args.optString("panel", "internet")}")
    }

    suspend fun sensorsRead(context: Context, args: JSONObject): ToolOutcome {
        val sm = context.getSystemService(SensorManager::class.java)
            ?: throw IllegalStateException("SensorManager unavailable")
        val requested = args.optString("sensor", "all").lowercase()
        val sensorTypes = listOf(
            "light" to Sensor.TYPE_LIGHT,
            "proximity" to Sensor.TYPE_PROXIMITY,
            "accelerometer" to Sensor.TYPE_ACCELEROMETER,
            "gyroscope" to Sensor.TYPE_GYROSCOPE,
            "magnetic" to Sensor.TYPE_MAGNETIC_FIELD,
            "step_counter" to Sensor.TYPE_STEP_COUNTER,
        ).filter { requested == "all" || it.first == requested }

        val readings = JSONObject()
        for ((label, type) in sensorTypes) {
            val sensor = sm.getDefaultSensor(type) ?: continue
            val deferred = CompletableDeferred<FloatArray?>()
            val listener = object : SensorEventListener {
                override fun onSensorChanged(event: SensorEvent?) {
                    deferred.complete(event?.values?.clone())
                }
                override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
            }
            sm.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_NORMAL)
            val vals = withTimeoutOrNull(1_500L) { deferred.await() }
            sm.unregisterListener(listener)
            if (vals != null) {
                readings.put(label, JSONArray(vals.map { Math.round(it * 1000.0) / 1000.0 }))
            }
        }
        return ToolOutcome.Text(readings.toString(2))
    }

    fun batteryDetail(context: Context): ToolOutcome {
        val bm = context.getSystemService(BatteryManager::class.java)
        val bi = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val health = when (bi?.getIntExtra(BatteryManager.EXTRA_HEALTH, -1)) {
            BatteryManager.BATTERY_HEALTH_GOOD -> "good"
            BatteryManager.BATTERY_HEALTH_OVERHEAT -> "overheat"
            BatteryManager.BATTERY_HEALTH_DEAD -> "dead"
            BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "over_voltage"
            BatteryManager.BATTERY_HEALTH_COLD -> "cold"
            else -> "unknown"
        }
        val plugged = when (bi?.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1)) {
            BatteryManager.BATTERY_PLUGGED_AC -> "ac"
            BatteryManager.BATTERY_PLUGGED_USB -> "usb"
            BatteryManager.BATTERY_PLUGGED_WIRELESS -> "wireless"
            else -> "unplugged"
        }
        val out = JSONObject().apply {
            put("level", bi?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1)
            put("scale", bi?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100)
            put("plugged", plugged)
            put("health", health)
            put("temperatureC", (bi?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0) / 10.0)
            put("voltageMv", bi?.getIntExtra(BatteryManager.EXTRA_VOLTAGE, 0) ?: 0)
            put("technology", bi?.getStringExtra(BatteryManager.EXTRA_TECHNOLOGY) ?: "")
            if (bm != null) {
                put("currentNowUa", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW))
                put("currentAvgUa", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_AVERAGE))
                put("chargeCounterUah", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER))
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                put("cycleCount", bi?.getIntExtra(BatteryManager.EXTRA_CYCLE_COUNT, -1) ?: -1)
            }
        }
        return ToolOutcome.Text(out.toString(2))
    }

    fun mediaControl(context: Context, args: JSONObject): ToolOutcome {
        val audio = context.getSystemService(AudioManager::class.java)
            ?: throw IllegalStateException("AudioManager unavailable")
        val keyCode = when (args.optString("command").lowercase()) {
            "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
            "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
            "play_pause" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
            "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
            "previous", "prev" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
            "stop" -> KeyEvent.KEYCODE_MEDIA_STOP
            else -> throw IllegalArgumentException("Use play, pause, play_pause, next, previous, or stop")
        }
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, keyCode))
        return ToolOutcome.Text("Sent media command: ${args.optString("command")}")
    }

    fun notificationPost(context: Context, args: JSONObject): ToolOutcome {
        val title = args.optString("title").ifBlank { "MYSOUL" }
        val body = args.optString("body")
        if (body.isBlank()) throw IllegalArgumentException("'body' is required")
        val nm = context.getSystemService(NotificationManager::class.java)
            ?: throw IllegalStateException("NotificationManager unavailable")
        val id = customNotifId.incrementAndGet()
        val openIntent = PendingIntent.getActivity(
            context,
            id,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notif = NotificationCompat.Builder(context, MySoulApp.CHANNEL_APPROVAL)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(
                if (args.optString("priority", "default") == "high") NotificationCompat.PRIORITY_HIGH
                else NotificationCompat.PRIORITY_DEFAULT,
            )
            .setAutoCancel(true)
            .setContentIntent(openIntent)
            .build()
        nm.notify(id, notif)
        return ToolOutcome.Text(JSONObject().put("posted", true).put("id", id).toString(2))
    }

    fun shareContent(context: Context, args: JSONObject): ToolOutcome {
        val text = args.optString("text").ifBlank { null }
        val filePath = args.optString("filePath").ifBlank { null }
        if (text == null && filePath == null) throw IllegalArgumentException("Provide text or filePath")

        val send = Intent(Intent.ACTION_SEND).apply {
            if (filePath != null) {
                val f = File(filePath)
                if (!f.exists()) throw IllegalStateException("File not found: $filePath")
                val mime = args.optString("mimeType").ifBlank {
                    MimeTypeMap.getSingleton().getMimeTypeFromExtension(f.extension.lowercase()) ?: "*/*"
                }
                type = mime
                val uri = androidx.core.content.FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    f,
                )
                putExtra(Intent.EXTRA_STREAM, uri)
                if (text != null) putExtra(Intent.EXTRA_TEXT, text)
            } else {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, text)
            }
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(send, args.optString("title", "Share via")).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(chooser)
        return ToolOutcome.Text("Opened share sheet")
    }

    fun urlOpen(context: Context, args: JSONObject): ToolOutcome {
        val url = args.optString("url").trim()
        if (url.isBlank()) throw IllegalArgumentException("'url' is required")
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        return ToolOutcome.Text("Opened URL: $url")
    }
}
