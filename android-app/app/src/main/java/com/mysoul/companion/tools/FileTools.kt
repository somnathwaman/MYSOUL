package com.mysoul.companion.tools

import android.util.Base64
import com.mysoul.companion.bridge.ToolOutcome
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

object FileTools {
    private const val DEFAULT_ROOT = "/storage/emulated/0"

    fun filesList(args: JSONObject): ToolOutcome {
        val path = args.optString("path").ifBlank { DEFAULT_ROOT }
        val limit = args.optInt("limit", 100).coerceIn(1, 500)
        val dir = File(path)
        if (!dir.exists()) throw IllegalStateException("Path does not exist: $path")
        if (!dir.isDirectory) throw IllegalStateException("Not a directory: $path")

        val entries = JSONArray()
        dir.listFiles()
            ?.sortedWith(compareByDescending<File> { it.isDirectory }.thenBy { it.name.lowercase() })
            ?.take(limit)
            ?.forEach { f ->
                entries.put(
                    JSONObject().apply {
                        put("name", f.name)
                        put("path", f.absolutePath)
                        put("isDir", f.isDirectory)
                        put("size", if (f.isFile) f.length() else 0L)
                        put("modifiedMs", f.lastModified())
                    },
                )
            }
        return ToolOutcome.Text(JSONObject().put("path", dir.absolutePath).put("entries", entries).toString(2))
    }

    fun filesRead(args: JSONObject): ToolOutcome {
        val path = args.optString("path")
        if (path.isBlank()) throw IllegalArgumentException("'path' is required")
        val f = File(path)
        if (!f.exists() || !f.isFile) throw IllegalStateException("File not found: $path")
        val maxBytes = args.optInt("maxBytes", 262_144).coerceIn(1, 5_242_880)
        val encoding = args.optString("encoding", "utf8").lowercase()

        val len = f.length().coerceAtMost(maxBytes.toLong()).toInt()
        val buf = ByteArray(len)
        f.inputStream().use { it.read(buf) }
        val truncated = f.length() > maxBytes
        val data = if (encoding == "base64") {
            Base64.encodeToString(buf, Base64.NO_WRAP)
        } else {
            String(buf, Charsets.UTF_8)
        }
        return ToolOutcome.Text(
            JSONObject().apply {
                put("path", f.absolutePath)
                put("size", f.length())
                put("truncated", truncated)
                put("encoding", encoding)
                put("content", data)
            }.toString(2),
        )
    }

    fun filesWrite(args: JSONObject): ToolOutcome {
        val path = args.optString("path")
        val content = args.optString("content")
        if (path.isBlank()) throw IllegalArgumentException("'path' is required")
        val encoding = args.optString("encoding", "utf8").lowercase()
        val append = args.optBoolean("append", false)
        val f = File(path)
        f.parentFile?.mkdirs()

        val bytes = if (encoding == "base64") Base64.decode(content, Base64.DEFAULT) else content.toByteArray(Charsets.UTF_8)
        f.outputStream().let { os ->
            if (append && f.exists()) {
                java.io.FileOutputStream(f, true).use { it.write(bytes) }
                os.close()
            } else {
                os.use { it.write(bytes) }
            }
        }
        return ToolOutcome.Text("Wrote ${bytes.size} bytes to ${f.absolutePath}")
    }

    fun filesDelete(args: JSONObject): ToolOutcome {
        val path = args.optString("path")
        if (path.isBlank()) throw IllegalArgumentException("'path' is required")
        val f = File(path)
        if (!f.exists()) throw IllegalStateException("Path not found: $path")
        val ok = if (args.optBoolean("recursive", false)) f.deleteRecursively() else f.delete()
        if (!ok) throw IllegalStateException("Failed to delete $path")
        return ToolOutcome.Text("Deleted $path")
    }

    fun filesSearch(args: JSONObject): ToolOutcome {
        val rootPath = args.optString("root").ifBlank { DEFAULT_ROOT }
        val query = args.optString("query").trim().lowercase()
        if (query.isBlank()) throw IllegalArgumentException("'query' is required")
        val maxResults = args.optInt("maxResults", 50).coerceIn(1, 200)
        val root = File(rootPath)
        if (!root.exists()) throw IllegalStateException("Root does not exist: $rootPath")

        val results = JSONArray()
        val stack = ArrayDeque<File>()
        stack.add(root)
        var scanned = 0
        while (stack.isNotEmpty() && results.length() < maxResults && scanned < 8000) {
            val cur = stack.removeFirst()
            val children = cur.listFiles() ?: continue
            for (child in children) {
                scanned++
                if (child.name.lowercase().contains(query)) {
                    results.put(
                        JSONObject()
                            .put("path", child.absolutePath)
                            .put("isDir", child.isDirectory)
                            .put("size", if (child.isFile) child.length() else 0L),
                    )
                    if (results.length() >= maxResults) break
                }
                if (child.isDirectory && !child.name.startsWith(".") && child.name != "Android") {
                    stack.add(child)
                }
            }
        }
        return ToolOutcome.Text(results.toString(2))
    }
}
