package com.mysoul.companion.tools

import android.content.Context
import android.media.MediaScannerConnection
import android.webkit.MimeTypeMap
import com.mysoul.companion.bridge.ToolOutcome
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

object FileProTools {
    fun move(args: JSONObject): ToolOutcome {
        val src = File(args.optString("src").ifBlank { throw IllegalArgumentException("'src' is required") })
        val dest = File(args.optString("dest").ifBlank { throw IllegalArgumentException("'dest' is required") })
        if (!src.exists()) throw IllegalStateException("Source does not exist: ${src.absolutePath}")
        dest.parentFile?.mkdirs()
        if (!src.renameTo(dest)) {
            src.copyRecursively(dest, overwrite = true)
            src.deleteRecursively()
        }
        return ToolOutcome.Text("Moved ${src.absolutePath} -> ${dest.absolutePath}")
    }

    fun copy(args: JSONObject): ToolOutcome {
        val src = File(args.optString("src").ifBlank { throw IllegalArgumentException("'src' is required") })
        val dest = File(args.optString("dest").ifBlank { throw IllegalArgumentException("'dest' is required") })
        val overwrite = args.optBoolean("overwrite", false)
        if (!src.exists()) throw IllegalStateException("Source does not exist: ${src.absolutePath}")
        dest.parentFile?.mkdirs()
        val ok = if (src.isDirectory) {
            src.copyRecursively(dest, overwrite = overwrite)
        } else {
            src.copyTo(dest, overwrite = overwrite)
            true
        }
        if (!ok) throw IllegalStateException("Copy failed")
        return ToolOutcome.Text("Copied ${src.absolutePath} -> ${dest.absolutePath}")
    }

    fun mkdir(args: JSONObject): ToolOutcome {
        val path = args.optString("path").ifBlank { throw IllegalArgumentException("'path' is required") }
        val dir = File(path)
        val ok = dir.exists() || dir.mkdirs()
        if (!ok) throw IllegalStateException("Failed to create directory: $path")
        return ToolOutcome.Text("Directory ready: ${dir.absolutePath}")
    }

    fun info(args: JSONObject): ToolOutcome {
        val path = args.optString("path").ifBlank { throw IllegalArgumentException("'path' is required") }
        val f = File(path)
        if (!f.exists()) throw IllegalStateException("Path does not exist: $path")
        val wantChecksum = args.optBoolean("checksum", false) && f.isFile && f.length() <= 200L * 1024L * 1024L
        val ext = f.extension.lowercase()
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
        val out = JSONObject().apply {
            put("path", f.absolutePath)
            put("name", f.name)
            put("isDir", f.isDirectory)
            put("size", if (f.isFile) f.length() else 0L)
            put("modifiedMs", f.lastModified())
            put("readable", f.canRead())
            put("writable", f.canWrite())
            put("mimeType", if (f.isDirectory) "inode/directory" else mime)
            if (wantChecksum) put("sha256", sha256(f))
        }
        return ToolOutcome.Text(out.toString(2))
    }

    fun zip(args: JSONObject): ToolOutcome {
        val sourcesArr = args.optJSONArray("sources") ?: throw IllegalArgumentException("'sources' array is required")
        val destZip = File(args.optString("destZip").ifBlank { throw IllegalArgumentException("'destZip' is required") })
        destZip.parentFile?.mkdirs()

        var filesAdded = 0
        ZipOutputStream(BufferedOutputStream(FileOutputStream(destZip))).use { zos ->
            fun addFile(file: File, entryName: String) {
                if (file.isDirectory) {
                    val dirName = if (entryName.endsWith("/")) entryName else "$entryName/"
                    zos.putNextEntry(ZipEntry(dirName))
                    zos.closeEntry()
                    file.listFiles()?.forEach { child ->
                        addFile(child, "$dirName${child.name}")
                    }
                } else if (file.isFile) {
                    zos.putNextEntry(ZipEntry(entryName))
                    BufferedInputStream(FileInputStream(file)).use { it.copyTo(zos) }
                    zos.closeEntry()
                    filesAdded++
                }
            }
            for (i in 0 until sourcesArr.length()) {
                val src = File(sourcesArr.optString(i))
                if (src.exists()) addFile(src, src.name)
            }
        }
        return ToolOutcome.Text(
            JSONObject()
                .put("zipPath", destZip.absolutePath)
                .put("filesAdded", filesAdded)
                .put("sizeBytes", destZip.length())
                .toString(2),
        )
    }

    fun unzip(args: JSONObject): ToolOutcome {
        val zipFile = File(args.optString("zipPath").ifBlank { throw IllegalArgumentException("'zipPath' is required") })
        val destDir = File(args.optString("destDir").ifBlank { throw IllegalArgumentException("'destDir' is required") })
        if (!zipFile.exists()) throw IllegalStateException("Zip file not found: ${zipFile.absolutePath}")
        destDir.mkdirs()
        val destCanonical = destDir.canonicalPath + File.separator

        var extracted = 0
        ZipInputStream(BufferedInputStream(FileInputStream(zipFile))).use { zis ->
            var entry = zis.nextEntry
            while (entry != null) {
                val target = File(destDir, entry.name)
                if (!target.canonicalPath.startsWith(destCanonical)) {
                    throw SecurityException("Blocked zip path traversal: ${entry.name}")
                }
                if (entry.isDirectory) {
                    target.mkdirs()
                } else {
                    target.parentFile?.mkdirs()
                    BufferedOutputStream(FileOutputStream(target)).use { zis.copyTo(it) }
                    extracted++
                }
                zis.closeEntry()
                entry = zis.nextEntry
            }
        }
        return ToolOutcome.Text(
            JSONObject().put("destDir", destDir.absolutePath).put("extractedFiles", extracted).toString(2),
        )
    }

    fun findDuplicates(args: JSONObject): ToolOutcome {
        val rootPath = args.optString("root").ifBlank { "/storage/emulated/0" }
        val minSize = args.optLong("minSizeBytes", 102_400L).coerceAtLeast(1L)
        val maxResults = args.optInt("maxResults", 25).coerceIn(1, 100)
        val root = File(rootPath)
        if (!root.exists()) throw IllegalStateException("Root does not exist: $rootPath")

        val bySize = mutableMapOf<Long, MutableList<File>>()
        val stack = ArrayDeque<File>()
        stack.add(root)
        var scanned = 0
        while (stack.isNotEmpty() && scanned < 10_000) {
            val cur = stack.removeFirst()
            val children = cur.listFiles() ?: continue
            for (c in children) {
                scanned++
                if (c.isDirectory) {
                    if (c.name != "Android" && !c.name.startsWith(".")) stack.add(c)
                } else if (c.isFile && c.length() >= minSize) {
                    bySize.getOrPut(c.length()) { mutableListOf() }.add(c)
                }
            }
        }

        val groups = JSONArray()
        var wastedBytes = 0L
        bySize.entries
            .filter { it.value.size > 1 }
            .sortedByDescending { it.key * (it.value.size - 1) }
            .forEach { (size, files) ->
                if (groups.length() >= maxResults) return@forEach
                val byHash = mutableMapOf<String, MutableList<File>>()
                for (f in files) {
                    val h = runCatching { quickHash(f) }.getOrNull() ?: continue
                    byHash.getOrPut(h) { mutableListOf() }.add(f)
                }
                for ((_, dups) in byHash) {
                    if (dups.size > 1 && groups.length() < maxResults) {
                        wastedBytes += size * (dups.size - 1)
                        groups.put(
                            JSONObject()
                                .put("sizeBytes", size)
                                .put("count", dups.size)
                                .put("paths", JSONArray(dups.map { it.absolutePath })),
                        )
                    }
                }
            }

        return ToolOutcome.Text(
            JSONObject()
                .put("scannedFiles", scanned)
                .put("duplicateGroups", groups.length())
                .put("wastedMb", Math.round((wastedBytes / 1048576.0) * 100.0) / 100.0)
                .put("groups", groups)
                .toString(2),
        )
    }

    suspend fun mediaScan(context: Context, args: JSONObject): ToolOutcome {
        val pathsArr = args.optJSONArray("paths") ?: throw IllegalArgumentException("'paths' array is required")
        val paths = (0 until pathsArr.length()).mapNotNull { pathsArr.optString(it).takeIf { s -> s.isNotBlank() } }.toTypedArray()
        if (paths.isEmpty()) throw IllegalArgumentException("'paths' array is empty")

        val done = CompletableDeferred<Int>()
        var count = 0
        MediaScannerConnection.scanFile(context, paths, null) { _, _ ->
            count++
            if (count >= paths.size) done.complete(count)
        }
        val scanned = withTimeoutOrNull(10_000L) { done.await() } ?: count
        return ToolOutcome.Text(JSONObject().put("scanned", scanned).put("requested", paths.size).toString(2))
    }

    private fun sha256(f: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        FileInputStream(f).use { fis ->
            val buf = ByteArray(16_384)
            var read = fis.read(buf)
            while (read > 0) {
                md.update(buf, 0, read)
                read = fis.read(buf)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    // Fast duplicate pre-hash: first 64KB + last 64KB + size
    private fun quickHash(f: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        md.update(f.length().toString().toByteArray())
        java.io.RandomAccessFile(f, "r").use { raf ->
            val head = ByteArray(minOf(65_536L, f.length()).toInt())
            raf.readFully(head)
            md.update(head)
            if (f.length() > 131_072L) {
                raf.seek(f.length() - 65_536L)
                val tail = ByteArray(65_536)
                raf.readFully(tail)
                md.update(tail)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }
}
