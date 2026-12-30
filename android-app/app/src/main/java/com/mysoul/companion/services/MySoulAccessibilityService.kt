package com.mysoul.companion.services

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.mysoul.companion.MySoulApp
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors

class MySoulAccessibilityService : AccessibilityService() {
    private val screenshotExecutor = Executors.newSingleThreadExecutor()

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        _connected.value = true
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            event.packageName?.toString()?.let { pkg ->
                if (pkg.isNotBlank()) currentPackage = pkg
            }
        }
    }

    override fun onInterrupt() {}

    override fun onDestroy() {
        super.onDestroy()
        if (instance === this) {
            instance = null
            _connected.value = false
        }
        screenshotExecutor.shutdownNow()
    }

    fun dumpUiTree(maxNodes: Int = 200, includeEmpty: Boolean = false): JSONObject {
        val root = rootInActiveWindow ?: return JSONObject().put("error", "No active window available")
        val nodes = JSONArray()
        var visited = 0

        fun walk(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || visited >= maxNodes) return
            val rect = Rect()
            node.getBoundsInScreen(rect)
            val text = node.text?.toString()?.trim().orEmpty()
            val desc = node.contentDescription?.toString()?.trim().orEmpty()
            val resId = node.viewIdResourceName.orEmpty()
            val meaningful = includeEmpty || text.isNotEmpty() || desc.isNotEmpty() || resId.isNotEmpty() || node.isClickable || node.isEditable || node.isScrollable

            if (meaningful && rect.width() > 0 && rect.height() > 0) {
                visited++
                val obj = JSONObject().apply {
                    put("depth", depth)
                    if (text.isNotEmpty()) put("text", text.take(200))
                    if (desc.isNotEmpty()) put("contentDesc", desc.take(200))
                    if (resId.isNotEmpty()) put("resourceId", resId)
                    put("className", node.className?.toString()?.substringAfterLast('.') ?: "")
                    put("bounds", JSONArray(listOf(rect.left, rect.top, rect.right, rect.bottom)))
                    put("center", JSONArray(listOf(rect.centerX(), rect.centerY())))
                    if (node.isClickable) put("clickable", true)
                    if (node.isLongClickable) put("longClickable", true)
                    if (node.isEditable) put("editable", true)
                    if (node.isScrollable) put("scrollable", true)
                    if (node.isFocused) put("focused", true)
                    if (node.isChecked) put("checked", true)
                }
                nodes.put(obj)
            }
            for (i in 0 until node.childCount) {
                if (visited >= maxNodes) break
                walk(node.getChild(i), depth + 1)
            }
        }

        walk(root, 0)
        return JSONObject().apply {
            put("package", root.packageName?.toString() ?: currentPackage)
            put("nodeCount", nodes.length())
            put("nodes", nodes)
        }
    }

    fun findNode(
        text: String? = null,
        contentDesc: String? = null,
        resourceId: String? = null,
        exact: Boolean = false,
    ): AccessibilityNodeInfo? {
        val root = rootInActiveWindow ?: return null
        fun matches(node: AccessibilityNodeInfo): Boolean {
            if (!text.isNullOrBlank()) {
                val t = node.text?.toString().orEmpty()
                val ok = if (exact) t.equals(text, ignoreCase = true) else t.contains(text, ignoreCase = true)
                if (!ok) return false
            }
            if (!contentDesc.isNullOrBlank()) {
                val d = node.contentDescription?.toString().orEmpty()
                val ok = if (exact) d.equals(contentDesc, ignoreCase = true) else d.contains(contentDesc, ignoreCase = true)
                if (!ok) return false
            }
            if (!resourceId.isNullOrBlank()) {
                val r = node.viewIdResourceName.orEmpty()
                val ok = if (exact) r.equals(resourceId, ignoreCase = false) else r.contains(resourceId, ignoreCase = true)
                if (!ok) return false
            }
            return true
        }

        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        while (queue.isNotEmpty()) {
            val n = queue.removeFirst()
            if (matches(n)) return n
            for (i in 0 until n.childCount) {
                n.getChild(i)?.let { queue.add(it) }
            }
        }
        return null
    }

    fun findFocusedEditable(): AccessibilityNodeInfo? {
        val root = rootInActiveWindow ?: return null
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
        if (focused != null && focused.isEditable) return focused
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        while (queue.isNotEmpty()) {
            val n = queue.removeFirst()
            if (n.isEditable && n.isFocused) return n
            for (i in 0 until n.childCount) n.getChild(i)?.let { queue.add(it) }
        }
        return null
    }

    suspend fun dispatchTap(x: Float, y: Float, durationMs: Long = 80L): Boolean {
        val path = Path().apply { moveTo(x, y) }
        val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs.coerceIn(40L, 5000L))
        return dispatchGestureAsync(GestureDescription.Builder().addStroke(stroke).build())
    }

    suspend fun dispatchSwipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long = 350L): Boolean {
        val path = Path().apply {
            moveTo(x1, y1)
            lineTo(x2, y2)
        }
        val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs.coerceIn(80L, 4000L))
        return dispatchGestureAsync(GestureDescription.Builder().addStroke(stroke).build())
    }

    private suspend fun dispatchGestureAsync(gesture: GestureDescription): Boolean {
        val deferred = CompletableDeferred<Boolean>()
        val started = dispatchGesture(
            gesture,
            object : GestureResultCallback() {
                override fun onCompleted(gestureDescription: GestureDescription?) {
                    deferred.complete(true)
                }

                override fun onCancelled(gestureDescription: GestureDescription?) {
                    deferred.complete(false)
                }
            },
            null,
        )
        if (!started) return false
        return withTimeoutOrNull(8_000L) { deferred.await() } ?: false
    }

    fun setNodeText(node: AccessibilityNodeInfo, text: String, clear: Boolean): Boolean {
        node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        if (clear) {
            val clearArgs = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "")
            }
            node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, clearArgs)
        }
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    fun performNavAction(name: String): Boolean {
        val code = when (name.lowercase()) {
            "back" -> GLOBAL_ACTION_BACK
            "home" -> GLOBAL_ACTION_HOME
            "recents" -> GLOBAL_ACTION_RECENTS
            "notifications" -> GLOBAL_ACTION_NOTIFICATIONS
            "quick_settings" -> GLOBAL_ACTION_QUICK_SETTINGS
            "power_dialog" -> GLOBAL_ACTION_POWER_DIALOG
            "lock_screen" -> GLOBAL_ACTION_LOCK_SCREEN
            else -> return false
        }
        return performGlobalAction(code)
    }

    suspend fun captureScreenshotBase64(maxWidth: Int = 720, quality: Int = 65): Pair<JSONObject, String> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            throw IllegalStateException("Accessibility takeScreenshot requires Android 11+")
        }
        val deferred = CompletableDeferred<Pair<JSONObject, String>>()
        takeScreenshot(
            Display.DEFAULT_DISPLAY,
            screenshotExecutor,
            object : TakeScreenshotCallback {
                override fun onSuccess(screenshot: ScreenshotResult) {
                    try {
                        val buffer = screenshot.hardwareBuffer
                        val colorSpace = screenshot.colorSpace
                        val hwBitmap = Bitmap.wrapHardwareBuffer(buffer, colorSpace)
                            ?: throw IllegalStateException("Failed to wrap screenshot buffer")
                        val soft = hwBitmap.copy(Bitmap.Config.ARGB_8888, false)
                        val origW = soft.width
                        val origH = soft.height
                        buffer.close()
                        hwBitmap.recycle()

                        val scaled = if (origW > maxWidth) {
                            val ratio = maxWidth.toFloat() / origW.toFloat()
                            val newH = (origH * ratio).toInt().coerceAtLeast(1)
                            Bitmap.createScaledBitmap(soft, maxWidth, newH, true).also {
                                if (it !== soft) soft.recycle()
                            }
                        } else {
                            soft
                        }

                        val out = ByteArrayOutputStream()
                        scaled.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(20, 95), out)
                        val w = scaled.width
                        val h = scaled.height
                        scaled.recycle()

                        val meta = JSONObject().apply {
                            put("screenWidth", origW)
                            put("screenHeight", origH)
                            put("imageWidth", w)
                            put("imageHeight", h)
                            put("bytes", out.size())
                        }
                        val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                        deferred.complete(meta to b64)
                    } catch (e: Throwable) {
                        deferred.completeExceptionally(e)
                    }
                }

                override fun onFailure(errorCode: Int) {
                    deferred.completeExceptionally(
                        IllegalStateException("takeScreenshot failed with error code $errorCode"),
                    )
                }
            },
        )
        return withTimeoutOrNull(10_000L) { deferred.await() }
            ?: throw IllegalStateException("Screenshot timed out")
    }

    companion object {
        @Volatile
        var instance: MySoulAccessibilityService? = null
            private set

        @Volatile
        var currentPackage: String = ""
            private set

        private val _connected = MutableStateFlow(false)
        val connected: StateFlow<Boolean> = _connected.asStateFlow()

        fun isReady(): Boolean = instance != null && MySoulApp.instance.masterActive.value
    }
}
