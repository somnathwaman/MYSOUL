package com.mysoul.companion.tools

import android.content.pm.PackageManager
import com.mysoul.companion.bridge.ToolOutcome
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import rikka.shizuku.Shizuku
import java.io.BufferedReader
import java.io.InputStreamReader

object ShizukuTools {
    fun isAvailable(): Boolean {
        return runCatching {
            Shizuku.pingBinder() && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED
        }.getOrDefault(false)
    }

    suspend fun shell(args: JSONObject): ToolOutcome {
        val cmd = args.optString("command").trim()
        if (cmd.isBlank()) throw IllegalArgumentException("'command' is required")
        val timeoutMs = args.optLong("timeoutMs", 15_000L).coerceIn(1_000L, 60_000L)
        val result = execShell(cmd, timeoutMs)
        return ToolOutcome.Text(result.toString(2))
    }

    suspend fun forceStop(args: JSONObject): ToolOutcome {
        val pkg = args.optString("packageName").trim()
        if (pkg.isBlank()) throw IllegalArgumentException("'packageName' is required")
        val result = execShell("am force-stop ${shellQuote(pkg)}", 10_000L)
        return ToolOutcome.Text(result.toString(2))
    }

    suspend fun installApk(args: JSONObject): ToolOutcome {
        val apkPath = args.optString("apkPath").trim()
        if (apkPath.isBlank()) throw IllegalArgumentException("'apkPath' is required")
        val result = execShell("pm install -r ${shellQuote(apkPath)}", 60_000L)
        return ToolOutcome.Text(result.toString(2))
    }

    suspend fun putSetting(args: JSONObject): ToolOutcome {
        val ns = args.optString("namespace").lowercase()
        val key = args.optString("key").trim()
        val value = args.optString("value")
        if (ns !in listOf("system", "secure", "global")) {
            throw IllegalArgumentException("namespace must be system, secure, or global")
        }
        if (key.isBlank()) throw IllegalArgumentException("'key' is required")
        val result = execShell("settings put $ns ${shellQuote(key)} ${shellQuote(value)}", 10_000L)
        return ToolOutcome.Text(result.toString(2))
    }

    private suspend fun execShell(command: String, timeoutMs: Long): JSONObject = withContext(Dispatchers.IO) {
        if (!Shizuku.pingBinder()) {
            throw IllegalStateException("Shizuku is not running. Start Shizuku via Wireless ADB first.")
        }
        if (Shizuku.checkSelfPermission() != PackageManager.PERMISSION_GRANTED) {
            throw IllegalStateException("Shizuku permission not granted. Tap 'Grant Shizuku' in Permissions tab.")
        }
        val method = Shizuku::class.java.getDeclaredMethod(
            "newProcess",
            Array<String>::class.java,
            Array<String>::class.java,
            String::class.java,
        )
        method.isAccessible = true
        val process = method.invoke(null, arrayOf("sh", "-c", command), null, null) as Process

        val out = withTimeoutOrNull(timeoutMs) {
            val stdout = BufferedReader(InputStreamReader(process.inputStream)).readText()
            val stderr = BufferedReader(InputStreamReader(process.errorStream)).readText()
            val code = process.waitFor()
            JSONObject().apply {
                put("exitCode", code)
                put("stdout", stdout.take(16_000))
                put("stderr", stderr.take(8_000))
            }
        }
        if (out == null) {
            runCatching { process.destroyForcibly() }
            throw IllegalStateException("Shizuku command timed out after ${timeoutMs / 1000}s")
        }
        out
    }

    private fun shellQuote(s: String): String = "'" + s.replace("'", "'\"'\"'") + "'"
}
