package com.mysoul.companion.tools

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import com.mysoul.companion.MySoulApp
import com.mysoul.companion.bridge.ToolOutcome
import com.mysoul.companion.services.MySoulAccessibilityService
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

object AutomationTools {
    fun screensList(): ToolOutcome {
        val arr = JSONArray()
        for (route in MySoulApp.instance.screenRegistry.listAll()) {
            arr.put(route.toJson())
        }
        return ToolOutcome.Text(JSONObject().put("count", arr.length()).put("screens", arr).toString(2))
    }

    fun screenSave(args: JSONObject): ToolOutcome {
        val id = args.optString("id").trim().lowercase()
        val label = args.optString("label").trim()
        if (id.isBlank() || label.isBlank()) throw IllegalArgumentException("id and label are required")
        val intentObj = args.optJSONObject("intent")
        val steps = args.optJSONArray("steps")
        val route = com.mysoul.companion.data.ScreenRoute(
            id = id,
            label = label,
            builtIn = false,
            intentAction = intentObj?.optString("action")?.ifBlank { null },
            intentPackage = intentObj?.optString("packageName")?.ifBlank { null },
            intentClass = intentObj?.optString("className")?.ifBlank { null },
            dataUriTemplate = intentObj?.optString("dataUri")?.ifBlank { null },
            fallbackSteps = steps,
        )
        MySoulApp.instance.screenRegistry.saveCustom(route)
        return ToolOutcome.Text(JSONObject().put("saved", true).put("screen", route.toJson()).toString(2))
    }

    fun openIntent(context: Context, args: JSONObject): ToolOutcome {
        val action = args.optString("action").ifBlank { null }
        val pkg = args.optString("packageName").ifBlank { null }
        val cls = args.optString("className").ifBlank { null }
        val dataUri = args.optString("dataUri").ifBlank { null }
        if (action == null && cls == null && pkg == null && dataUri == null) {
            throw IllegalArgumentException("Provide at least one of action, packageName, className, or dataUri")
        }

        val intent = Intent().apply {
            if (action != null) this.action = action
            if (pkg != null && cls != null) {
                component = ComponentName(pkg, cls)
            } else if (pkg != null) {
                `package` = pkg
            }
            if (dataUri != null) data = Uri.parse(dataUri)
            args.optJSONObject("extras")?.let { extras ->
                val keys = extras.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    putExtra(k, extras.optString(k))
                }
            }
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }

        context.startActivity(intent)
        return ToolOutcome.Text("Launched intent (${action ?: "$pkg/$cls"})")
    }

    suspend fun screenOpen(context: Context, args: JSONObject): ToolOutcome {
        val id = args.optString("id").trim().lowercase()
        val pkgArg = args.optString("packageName").trim().ifBlank { context.packageName }
        if (id.isBlank()) throw IllegalArgumentException("'id' is required")
        val route = MySoulApp.instance.screenRegistry.find(id)
            ?: throw IllegalStateException("Unknown screen id '$id'. Call screens_list to see available screens.")

        // 1. Try direct exported Intent (~50-150ms)
        val hasIntent = !route.intentAction.isNullOrBlank() || (!route.intentPackage.isNullOrBlank() && !route.intentClass.isNullOrBlank())
        if (hasIntent) {
            val intentErr = runCatching {
                val intent = Intent().apply {
                    if (!route.intentAction.isNullOrBlank()) action = route.intentAction
                    if (!route.intentPackage.isNullOrBlank() && !route.intentClass.isNullOrBlank()) {
                        component = ComponentName(route.intentPackage, route.intentClass)
                    } else if (!route.intentPackage.isNullOrBlank()) {
                        `package` = route.intentPackage
                    }
                    if (!route.dataUriTemplate.isNullOrBlank()) {
                        data = Uri.parse(route.dataUriTemplate.replace("{packageName}", pkgArg))
                    }
                    if (route.id == "app_notifications") {
                        putExtra(Settings.EXTRA_APP_PACKAGE, pkgArg)
                    }
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
            }.exceptionOrNull()

            if (intentErr == null) {
                return ToolOutcome.Text(
                    JSONObject()
                        .put("screen", route.id)
                        .put("method", "direct_intent")
                        .put("ok", true)
                        .toString(2),
                )
            }
            if (route.fallbackSteps == null || route.fallbackSteps.length() == 0) {
                throw IllegalStateException("Direct intent for '${route.id}' failed: ${intentErr.message}")
            }
        }

        // 2. Fallback to saved local macro on-device (still 1 single MCP call!)
        val steps = route.fallbackSteps
            ?: throw IllegalStateException("Screen '$id' has neither direct Intent nor fallback macro")
        val trace = runBatchSteps(context, steps, stopOnError = true)
        val ok = trace.getBoolean("ok")
        if (!ok) {
            throw IllegalStateException("Macro fallback for '${route.id}' failed: $trace")
        }
        return ToolOutcome.Text(
            JSONObject()
                .put("screen", route.id)
                .put("method", "local_macro")
                .put("ok", true)
                .put("stepsRun", trace.getInt("stepsRun"))
                .put("durationMs", trace.getLong("durationMs"))
                .toString(2),
        )
    }

    suspend fun uiBatch(context: Context, args: JSONObject): ToolOutcome {
        val steps = args.optJSONArray("steps") ?: throw IllegalArgumentException("'steps' array is required")
        val stopOnError = args.optBoolean("stopOnError", true)
        val returnTree = args.optBoolean("returnTree", false)
        val trace = runBatchSteps(context, steps, stopOnError)
        if (returnTree) {
            MySoulAccessibilityService.instance?.let {
                trace.put("finalTree", it.dumpUiTree(120, false))
            }
        }
        return ToolOutcome.Text(trace.toString(2))
    }

    suspend fun uiScrollSelect(context: Context, args: JSONObject): ToolOutcome {
        val acc = MySoulAccessibilityService.instance
            ?: throw IllegalStateException("Accessibility Service is not enabled")
        val targetsArr = args.optJSONArray("targets") ?: throw IllegalArgumentException("'targets' array is required")
        val exact = args.optBoolean("exact", true)
        val maxScrolls = args.optInt("maxScrolls", 12).coerceIn(1, 25)
        val scrollToTopFirst = args.optBoolean("scrollToTopFirst", false)
        val confirmText = args.optString("confirmText").trim().ifBlank { null }

        val targets = mutableListOf<String>()
        for (i in 0 until targetsArr.length()) {
            val t = targetsArr.optString(i).trim()
            if (t.isNotEmpty()) targets.add(t)
        }
        val remaining = targets.toMutableSet()
        val selected = mutableListOf<String>()
        val seenAll = mutableSetOf<String>()
        var stagnant = 0

        val dm = context.resources.displayMetrics
        val cx = dm.widthPixels * 0.5f
        val h = dm.heightPixels.toFloat()

        if (scrollToTopFirst) {
            repeat(3) {
                acc.dispatchSwipe(cx, h * 0.26f, cx, h * 0.80f, 320L)
                delay(350L)
            }
        }

        for (stepIdx in 0 until maxScrolls) {
            val tree = acc.dumpUiTree(220, false)
            val nodes = tree.optJSONArray("nodes") ?: JSONArray()
            val visibleNow = mutableSetOf<String>()

            for (i in 0 until nodes.length()) {
                val n = nodes.optJSONObject(i) ?: continue
                val label = n.optString("text").trim()
                if (label.isEmpty()) continue
                val center = n.optJSONArray("center") ?: continue
                val cy = center.optInt(1)
                if (cy < (h * 0.14f) || cy > (h * 0.90f)) continue
                visibleNow.add(label)

                val matchedTarget = remaining.firstOrNull { tgt ->
                    if (exact) label.equals(tgt, ignoreCase = true) else label.contains(tgt, ignoreCase = true)
                }
                if (matchedTarget != null) {
                    val outcome = runCatching {
                        UiTools.uiTap(JSONObject().put("text", label).put("exact", true))
                    }
                    if (outcome.isSuccess) {
                        selected.add(label)
                        remaining.remove(matchedTarget)
                        delay(160L)
                    }
                }
            }

            if (remaining.isEmpty()) break
            val added = visibleNow - seenAll
            seenAll.addAll(visibleNow)
            if (stepIdx > 0 && added.isEmpty()) {
                stagnant++
                if (stagnant >= 2) break
            } else {
                stagnant = 0
            }

            acc.dispatchSwipe(cx, h * 0.72f, cx, h * 0.36f, 380L)
            delay(480L)
        }

        var confirmed = false
        if (confirmText != null && selected.isNotEmpty()) {
            delay(250L)
            confirmed = runCatching {
                UiTools.uiTap(JSONObject().put("text", confirmText).put("exact", true))
            }.isSuccess
        }

        val out = JSONObject().apply {
            put("selected", JSONArray(selected))
            put("missing", JSONArray(remaining.toList()))
            put("scannedCount", seenAll.size)
            put("confirmed", confirmed)
        }
        return ToolOutcome.Text(out.toString(2))
    }

    private suspend fun runBatchSteps(context: Context, steps: JSONArray, stopOnError: Boolean): JSONObject {
        val started = System.currentTimeMillis()
        val results = JSONArray()
        var allOk = true

        for (i in 0 until steps.length()) {
            val s = steps.optJSONObject(i) ?: continue
            val type = s.optString("type").lowercase()
            val stepStart = System.currentTimeMillis()
            val res = runCatching { executeSingleStep(context, type, s) }
            val dur = System.currentTimeMillis() - stepStart
            if (res.isSuccess) {
                results.put(
                    JSONObject()
                        .put("index", i)
                        .put("type", type)
                        .put("ok", true)
                        .put("durationMs", dur)
                        .put("detail", res.getOrNull() ?: "ok"),
                )
            } else {
                allOk = false
                results.put(
                    JSONObject()
                        .put("index", i)
                        .put("type", type)
                        .put("ok", false)
                        .put("durationMs", dur)
                        .put("error", res.exceptionOrNull()?.message ?: "Step failed"),
                )
                if (stopOnError) break
            }
        }

        return JSONObject().apply {
            put("ok", allOk)
            put("stepsRun", results.length())
            put("durationMs", System.currentTimeMillis() - started)
            put("results", results)
        }
    }

    private suspend fun executeSingleStep(context: Context, type: String, s: JSONObject): Any {
        return when (type) {
            "open_screen" -> {
                val out = screenOpen(context, s)
                (out as ToolOutcome.Text).text
            }
            "open_intent" -> {
                val out = openIntent(context, s)
                (out as ToolOutcome.Text).text
            }
            "wait" -> {
                val ms = s.optLong("ms", 400L).coerceIn(50L, 10_000L)
                delay(ms)
                "waited ${ms}ms"
            }
            "wait_for_text" -> {
                val acc = MySoulAccessibilityService.instance
                    ?: throw IllegalStateException("Accessibility Service not enabled")
                val timeoutMs = s.optLong("timeoutMs", 5_000L).coerceIn(300L, 15_000L)
                val deadline = System.currentTimeMillis() + timeoutMs
                val exact = s.optBoolean("exact", false)
                val text = s.optString("text").ifBlank { null }
                val desc = s.optString("contentDesc").ifBlank { null }
                val resId = s.optString("resourceId").ifBlank { null }
                while (System.currentTimeMillis() < deadline) {
                    val found = acc.findNode(text = text, contentDesc = desc, resourceId = resId, exact = exact)
                    if (found != null) return "found '${text ?: desc ?: resId}'"
                    delay(200L)
                }
                throw IllegalStateException("Timed out waiting for '${text ?: desc ?: resId}'")
            }
            "tap" -> (UiTools.uiTap(s) as ToolOutcome.Text).text
            "long_press" -> (UiTools.uiLongPress(s) as ToolOutcome.Text).text
            "swipe" -> (UiTools.uiSwipe(context, s) as ToolOutcome.Text).text
            "scroll_to" -> {
                val acc = MySoulAccessibilityService.instance
                    ?: throw IllegalStateException("Accessibility Service not enabled")
                val text = s.optString("text").ifBlank { null }
                val desc = s.optString("contentDesc").ifBlank { null }
                val resId = s.optString("resourceId").ifBlank { null }
                val exact = s.optBoolean("exact", false)
                val maxScrolls = s.optInt("maxScrolls", 6).coerceIn(1, 15)
                val dir = s.optString("direction", "up").lowercase()
                repeat(maxScrolls) {
                    if (acc.findNode(text = text, contentDesc = desc, resourceId = resId, exact = exact) != null) {
                        return "found '${text ?: desc ?: resId}'"
                    }
                    UiTools.uiSwipe(context, JSONObject().put("direction", dir).put("durationMs", 360))
                    delay(420L)
                }
                if (acc.findNode(text = text, contentDesc = desc, resourceId = resId, exact = exact) != null) {
                    return "found '${text ?: desc ?: resId}'"
                }
                throw IllegalStateException("Could not find '${text ?: desc ?: resId}' after $maxScrolls scrolls")
            }
            "type" -> (UiTools.uiType(s) as ToolOutcome.Text).text
            "global_action" -> (UiTools.uiGlobalAction(s) as ToolOutcome.Text).text
            "tree" -> (UiTools.uiTree(s) as ToolOutcome.Text).text
            "screenshot" -> {
                val img = UiTools.screenScreenshot(s) as ToolOutcome.Image
                img.metaJson
            }
            else -> throw IllegalArgumentException("Unknown batch step type: $type")
        }
    }
}
