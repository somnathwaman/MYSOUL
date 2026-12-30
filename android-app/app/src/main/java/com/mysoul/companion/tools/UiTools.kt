package com.mysoul.companion.tools

import android.content.Context
import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo
import com.mysoul.companion.bridge.ToolOutcome
import com.mysoul.companion.services.MySoulAccessibilityService
import org.json.JSONObject

object UiTools {
    private fun requireAcc(): MySoulAccessibilityService {
        return MySoulAccessibilityService.instance
            ?: throw IllegalStateException("Accessibility Service is not enabled. Enable 'MYSOUL UI Automation' in Permissions tab.")
    }

    fun uiTree(args: JSONObject): ToolOutcome {
        val acc = requireAcc()
        val maxNodes = args.optInt("maxNodes", 200).coerceIn(20, 500)
        val includeEmpty = args.optBoolean("includeEmpty", false)
        return ToolOutcome.Text(acc.dumpUiTree(maxNodes, includeEmpty).toString(2))
    }

    suspend fun uiTap(args: JSONObject): ToolOutcome {
        val acc = requireAcc()
        if (args.has("x") && args.has("y")) {
            val x = args.optDouble("x").toFloat()
            val y = args.optDouble("y").toFloat()
            val ok = acc.dispatchTap(x, y)
            if (!ok) throw IllegalStateException("Tap gesture at ($x, $y) failed")
            return ToolOutcome.Text("Tapped ($x, $y)")
        }

        val node = findByArgs(acc, args)
            ?: throw IllegalStateException("No matching UI element found for selector")
        var clickable: AccessibilityNodeInfo? = node
        while (clickable != null && !clickable.isClickable) clickable = clickable.parent
        val clicked = clickable?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
        if (clicked) {
            return ToolOutcome.Text("Clicked element '${node.text ?: node.contentDescription ?: node.viewIdResourceName}'")
        }
        val rect = Rect()
        node.getBoundsInScreen(rect)
        val ok = acc.dispatchTap(rect.centerX().toFloat(), rect.centerY().toFloat())
        if (!ok) throw IllegalStateException("Fallback tap failed on element")
        return ToolOutcome.Text("Tapped element center (${rect.centerX()}, ${rect.centerY()})")
    }

    suspend fun uiLongPress(args: JSONObject): ToolOutcome {
        val acc = requireAcc()
        val duration = args.optLong("durationMs", 700L).coerceIn(300L, 5000L)
        val (x, y) = if (args.has("x") && args.has("y")) {
            args.optDouble("x").toFloat() to args.optDouble("y").toFloat()
        } else {
            val node = findByArgs(acc, args)
                ?: throw IllegalStateException("No matching UI element found for long press")
            val rect = Rect()
            node.getBoundsInScreen(rect)
            rect.centerX().toFloat() to rect.centerY().toFloat()
        }
        val ok = acc.dispatchTap(x, y, duration)
        if (!ok) throw IllegalStateException("Long press failed at ($x, $y)")
        return ToolOutcome.Text("Long-pressed ($x, $y) for ${duration}ms")
    }

    suspend fun uiSwipe(context: Context, args: JSONObject): ToolOutcome {
        val acc = requireAcc()
        val duration = args.optLong("durationMs", 350L).coerceIn(100L, 3000L)
        val dm = context.resources.displayMetrics
        val w = dm.widthPixels.toFloat()
        val h = dm.heightPixels.toFloat()

        val (x1, y1, x2, y2) = if (args.has("direction")) {
            when (args.optString("direction").lowercase()) {
                "up" -> listOf(w * 0.5f, h * 0.78f, w * 0.5f, h * 0.22f)
                "down" -> listOf(w * 0.5f, h * 0.25f, w * 0.5f, h * 0.80f)
                "left" -> listOf(w * 0.85f, h * 0.5f, w * 0.15f, h * 0.5f)
                "right" -> listOf(w * 0.15f, h * 0.5f, w * 0.85f, h * 0.5f)
                else -> throw IllegalArgumentException("Invalid direction. Use up, down, left, or right.")
            }
        } else {
            listOf(
                args.optDouble("x1").toFloat(),
                args.optDouble("y1").toFloat(),
                args.optDouble("x2").toFloat(),
                args.optDouble("y2").toFloat(),
            )
        }
        val ok = acc.dispatchSwipe(x1, y1, x2, y2, duration)
        if (!ok) throw IllegalStateException("Swipe failed")
        return ToolOutcome.Text("Swiped (${x1.toInt()},${y1.toInt()}) -> (${x2.toInt()},${y2.toInt()})")
    }

    fun uiType(args: JSONObject): ToolOutcome {
        val acc = requireAcc()
        val text = args.optString("text")
        val clear = args.optBoolean("clear", false)
        val node = if (args.has("resourceId") || args.has("targetText") || args.has("contentDesc")) {
            acc.findNode(
                text = args.optString("targetText").ifBlank { null },
                contentDesc = args.optString("contentDesc").ifBlank { null },
                resourceId = args.optString("resourceId").ifBlank { null },
            )
        } else {
            acc.findFocusedEditable()
        } ?: throw IllegalStateException("No editable input field found (focus a field or specify resourceId/targetText)")
        val ok = acc.setNodeText(node, text, clear)
        if (!ok) throw IllegalStateException("ACTION_SET_TEXT failed on target node")
        return ToolOutcome.Text("Typed ${text.length} chars")
    }

    fun uiGlobalAction(args: JSONObject): ToolOutcome {
        val acc = requireAcc()
        val action = args.optString("action")
        val ok = acc.performNavAction(action)
        if (!ok) throw IllegalStateException("Global action '$action' failed or unsupported")
        return ToolOutcome.Text("Performed global action: $action")
    }

    suspend fun screenScreenshot(args: JSONObject): ToolOutcome {
        val acc = requireAcc()
        val maxWidth = args.optInt("maxWidth", 720).coerceIn(320, 1440)
        val quality = args.optInt("quality", 65).coerceIn(20, 95)
        val (meta, b64) = acc.captureScreenshotBase64(maxWidth, quality)
        return ToolOutcome.Image(meta.toString(), b64, "image/jpeg")
    }

    private fun findByArgs(acc: MySoulAccessibilityService, args: JSONObject): AccessibilityNodeInfo? {
        return acc.findNode(
            text = args.optString("text").ifBlank { null },
            contentDesc = args.optString("contentDesc").ifBlank { null },
            resourceId = args.optString("resourceId").ifBlank { null },
            exact = args.optBoolean("exact", false),
        )
    }
}
