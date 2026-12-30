package com.mysoul.companion.tools

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.Looper
import android.os.PowerManager
import android.os.StatFs
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.bridge.ToolOutcome
import com.mysoul.companion.services.MySoulAccessibilityService
import com.mysoul.companion.services.MySoulNotificationListener
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

object SystemTools {
    fun collectTelemetry(context: Context): JSONObject {
        val batteryIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val batteryPct = if (level >= 0 && scale > 0) (level * 100) / scale else -1
        val status = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        val tempTenths = batteryIntent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0

        val am = context.getSystemService(ActivityManager::class.java)
        val memInfo = ActivityManager.MemoryInfo()
        am?.getMemoryInfo(memInfo)

        val stat = StatFs(Environment.getDataDirectory().path)
        val freeStorageMb = (stat.availableBytes / (1024L * 1024L))

        val pm = context.getSystemService(PowerManager::class.java)
        val network = detectNetwork(context)

        return JSONObject().apply {
            put("battery", batteryPct)
            put("charging", charging)
            put("temperatureC", tempTenths / 10.0)
            put("network", network)
            put("ramFreeMb", memInfo.availMem / (1024L * 1024L))
            put("storageFreeMb", freeStorageMb)
            put("screenOn", pm?.isInteractive ?: true)
            put("foregroundApp", MySoulAccessibilityService.currentPackage)
            put("masterActive", MySoulApp.instance.masterActive.value)
        }
    }

    fun deviceInfo(context: Context): ToolOutcome {
        val tel = collectTelemetry(context)
        val audio = context.getSystemService(AudioManager::class.java)
        val nm = context.getSystemService(NotificationManager::class.java)
        val brightness = runCatching {
            Settings.System.getInt(context.contentResolver, Settings.System.SCREEN_BRIGHTNESS)
        }.getOrDefault(-1)

        val volumes = JSONObject().apply {
            if (audio != null) {
                put("media", volumePercent(audio, AudioManager.STREAM_MUSIC))
                put("ring", volumePercent(audio, AudioManager.STREAM_RING))
                put("alarm", volumePercent(audio, AudioManager.STREAM_ALARM))
                put("notification", volumePercent(audio, AudioManager.STREAM_NOTIFICATION))
            }
        }

        val info = JSONObject().apply {
            put("manufacturer", Build.MANUFACTURER)
            put("model", Build.MODEL)
            put("device", Build.DEVICE)
            put("androidVersion", Build.VERSION.RELEASE)
            put("sdkInt", Build.VERSION.SDK_INT)
            put("telemetry", tel)
            put("brightness", brightness)
            put("volumes", volumes)
            put("dndEnabled", nm?.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL)
            put("accessibilityEnabled", MySoulAccessibilityService.connected.value)
            put("notificationsEnabled", MySoulNotificationListener.connected.value)
            put("allFilesAccess", Environment.isExternalStorageManager())
            put("writeSettingsAllowed", Settings.System.canWrite(context))
            put("isDefaultSmsApp", CommsTools.isDefaultSmsApp(context))
            put("shizukuAvailable", ShizukuTools.isAvailable())
        }
        return ToolOutcome.Text(info.toString(2))
    }

    fun setVolume(context: Context, args: JSONObject): ToolOutcome {
        val audio = context.getSystemService(AudioManager::class.java)
            ?: throw IllegalStateException("AudioManager unavailable")
        val stream = when (args.optString("stream", "media").lowercase()) {
            "ring" -> AudioManager.STREAM_RING
            "alarm" -> AudioManager.STREAM_ALARM
            "notification" -> AudioManager.STREAM_NOTIFICATION
            else -> AudioManager.STREAM_MUSIC
        }
        val pct = args.optInt("percent", 50).coerceIn(0, 100)
        val max = audio.getStreamMaxVolume(stream)
        val target = (max * pct) / 100
        audio.setStreamVolume(stream, target, 0)
        return ToolOutcome.Text("Set ${args.optString("stream", "media")} volume to $pct% ($target/$max)")
    }

    fun setBrightness(context: Context, args: JSONObject): ToolOutcome {
        if (!Settings.System.canWrite(context)) {
            throw IllegalStateException("Grant 'Modify system settings' permission in Permissions tab")
        }
        val cr = context.contentResolver
        if (args.optBoolean("auto", false)) {
            Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_AUTOMATIC)
            return ToolOutcome.Text("Auto-brightness enabled")
        }
        val level = args.optInt("level", 128).coerceIn(0, 255)
        Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
        Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS, level)
        return ToolOutcome.Text("Screen brightness set to $level/255")
    }

    fun setDnd(context: Context, args: JSONObject): ToolOutcome {
        val nm = context.getSystemService(NotificationManager::class.java)
            ?: throw IllegalStateException("NotificationManager unavailable")
        if (!nm.isNotificationPolicyAccessGranted) {
            throw IllegalStateException("Grant Do Not Disturb access in Permissions tab")
        }
        val enabled = args.optBoolean("enabled", false)
        nm.setInterruptionFilter(
            if (enabled) NotificationManager.INTERRUPTION_FILTER_PRIORITY
            else NotificationManager.INTERRUPTION_FILTER_ALL,
        )
        return ToolOutcome.Text("Do Not Disturb set to $enabled")
    }

    fun setFlashlight(context: Context, args: JSONObject): ToolOutcome {
        val cm = context.getSystemService(CameraManager::class.java)
            ?: throw IllegalStateException("CameraManager unavailable")
        val enabled = args.optBoolean("enabled", false)
        val camId = cm.cameraIdList.firstOrNull { id ->
            val chars = cm.getCameraCharacteristics(id)
            chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true &&
                chars.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
        } ?: throw IllegalStateException("No rear flashlight found")
        cm.setTorchMode(camId, enabled)
        return ToolOutcome.Text("Flashlight set to $enabled")
    }

    fun vibrate(context: Context, args: JSONObject): ToolOutcome {
        val duration = args.optLong("durationMs", 250L).coerceIn(50L, 5000L)
        val effect = VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = context.getSystemService(VibratorManager::class.java)
            vm?.defaultVibrator?.vibrate(effect)
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Vibrator::class.java)?.vibrate(effect)
        }
        return ToolOutcome.Text("Vibrated for ${duration}ms")
    }

    @Suppress("DEPRECATION")
    fun wakeScreen(context: Context, args: JSONObject): ToolOutcome {
        val duration = args.optLong("durationMs", 10_000L).coerceIn(1_000L, 60_000L)
        val pm = context.getSystemService(PowerManager::class.java)
            ?: throw IllegalStateException("PowerManager unavailable")
        val wl = pm.newWakeLock(
            PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "MYSOUL::WakeScreen",
        )
        wl.acquire(duration)
        return ToolOutcome.Text("Screen woken for ${duration}ms")
    }

    @SuppressLint("MissingPermission")
    suspend fun getLocation(context: Context, args: JSONObject): ToolOutcome {
        val lm = context.getSystemService(LocationManager::class.java)
            ?: throw IllegalStateException("LocationManager unavailable")
        val fresh = args.optBoolean("fresh", false)
        var best: Location? = null
        if (!fresh) {
            for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER)) {
                val loc = runCatching { lm.getLastKnownLocation(provider) }.getOrNull() ?: continue
                if (best == null || loc.time > best!!.time) best = loc
            }
        }
        if (best == null) {
            best = withContext(Dispatchers.Main) {
                val deferred = CompletableDeferred<Location?>()
                val provider = when {
                    lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
                    lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
                    else -> return@withContext null
                }
                val listener = LocationListener { loc -> deferred.complete(loc) }
                runCatching {
                    lm.requestSingleUpdate(provider, listener, Looper.getMainLooper())
                }.onFailure { deferred.complete(null) }
                val res = withTimeoutOrNull(12_000L) { deferred.await() }
                runCatching { lm.removeUpdates(listener) }
                res
            }
        }
        val loc = best ?: throw IllegalStateException("Location unavailable (check GPS & permissions)")
        return ToolOutcome.Text(
            JSONObject().apply {
                put("latitude", loc.latitude)
                put("longitude", loc.longitude)
                put("accuracyMeters", loc.accuracy.toDouble())
                put("altitude", loc.altitude)
                put("provider", loc.provider ?: "unknown")
                put("timestamp", loc.time)
            }.toString(2),
        )
    }

    fun openSettings(context: Context, args: JSONObject): ToolOutcome {
        val action = when (args.optString("page", "main").lowercase()) {
            "wifi" -> Settings.ACTION_WIFI_SETTINGS
            "bluetooth" -> Settings.ACTION_BLUETOOTH_SETTINGS
            "accessibility" -> Settings.ACTION_ACCESSIBILITY_SETTINGS
            "notifications" -> Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS
            "apps" -> Settings.ACTION_APPLICATION_SETTINGS
            "battery" -> Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS
            "display" -> Settings.ACTION_DISPLAY_SETTINGS
            "location" -> Settings.ACTION_LOCATION_SOURCE_SETTINGS
            "storage" -> Settings.ACTION_INTERNAL_STORAGE_SETTINGS
            else -> Settings.ACTION_SETTINGS
        }
        context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return ToolOutcome.Text("Opened settings: ${args.optString("page", "main")}")
    }

    private fun volumePercent(audio: AudioManager, stream: Int): Int {
        val max = audio.getStreamMaxVolume(stream).coerceAtLeast(1)
        return (audio.getStreamVolume(stream) * 100) / max
    }

    private fun detectNetwork(context: Context): String {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return "UNKNOWN"
        val net = cm.activeNetwork ?: return "OFFLINE"
        val caps = cm.getNetworkCapabilities(net) ?: return "OFFLINE"
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "WIFI"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "CELLULAR"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ETHERNET"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "VPN"
            else -> "OTHER"
        }
    }
}
