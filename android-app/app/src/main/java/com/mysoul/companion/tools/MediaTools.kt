package com.mysoul.companion.tools

import android.annotation.SuppressLint
import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.media.ImageReader
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.provider.MediaStore
import android.speech.tts.TextToSpeech
import android.util.Base64
import com.mysoul.companion.bridge.ToolOutcome
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Locale

object MediaTools {
    @Volatile
    private var tts: TextToSpeech? = null

    @SuppressLint("MissingPermission")
    suspend fun cameraCapture(context: Context, args: JSONObject): ToolOutcome {
        val lensPref = args.optString("lens", "back").lowercase()
        val maxWidth = args.optInt("maxWidth", 960).coerceIn(320, 1920)
        val quality = args.optInt("quality", 75).coerceIn(30, 95)
        val cm = context.getSystemService(CameraManager::class.java)
            ?: throw IllegalStateException("CameraManager unavailable")
        val targetFacing = if (lensPref == "front") {
            CameraCharacteristics.LENS_FACING_FRONT
        } else {
            CameraCharacteristics.LENS_FACING_BACK
        }
        val camId = cm.cameraIdList.firstOrNull { id ->
            cm.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) == targetFacing
        } ?: cm.cameraIdList.firstOrNull()
            ?: throw IllegalStateException("No camera found")

        val ht = HandlerThread("mysoul-cam").apply { start() }
        val handler = Handler(ht.looper)
        var camera: CameraDevice? = null
        var reader: ImageReader? = null
        try {
            reader = ImageReader.newInstance(1280, 720, ImageFormat.JPEG, 2)
            val imageDeferred = CompletableDeferred<ByteArray>()
            reader.setOnImageAvailableListener({ ir ->
                val img = ir.acquireLatestImage() ?: return@setOnImageAvailableListener
                try {
                    val buffer = img.planes[0].buffer
                    val bytes = ByteArray(buffer.remaining())
                    buffer.get(bytes)
                    imageDeferred.complete(bytes)
                } finally {
                    img.close()
                }
            }, handler)

            val openDeferred = CompletableDeferred<CameraDevice>()
            cm.openCamera(
                camId,
                object : CameraDevice.StateCallback() {
                    override fun onOpened(dev: CameraDevice) { openDeferred.complete(dev) }
                    override fun onDisconnected(dev: CameraDevice) {
                        dev.close()
                        openDeferred.completeExceptionally(IllegalStateException("Camera disconnected"))
                    }
                    override fun onError(dev: CameraDevice, error: Int) {
                        dev.close()
                        openDeferred.completeExceptionally(IllegalStateException("Camera error $error"))
                    }
                },
                handler,
            )
            camera = withTimeoutOrNull(8_000L) { openDeferred.await() }
                ?: throw IllegalStateException("Timed out opening camera")

            val surface = reader.surface
            val sessionDeferred = CompletableDeferred<CameraCaptureSession>()
            @Suppress("DEPRECATION")
            camera.createCaptureSession(
                listOf(surface),
                object : CameraCaptureSession.StateCallback() {
                    override fun onConfigured(session: CameraCaptureSession) { sessionDeferred.complete(session) }
                    override fun onConfigureFailed(session: CameraCaptureSession) {
                        sessionDeferred.completeExceptionally(IllegalStateException("Camera session config failed"))
                    }
                },
                handler,
            )
            val session = withTimeoutOrNull(8_000L) { sessionDeferred.await() }
                ?: throw IllegalStateException("Timed out configuring camera session")

            val req = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                addTarget(surface)
            }.build()
            session.capture(req, null, handler)

            val rawJpeg = withTimeoutOrNull(10_000L) { imageDeferred.await() }
                ?: throw IllegalStateException("Timed out capturing photo")
            val (meta, b64) = resizeJpeg(rawJpeg, maxWidth, quality)
            meta.put("lens", lensPref)
            return ToolOutcome.Image(meta.toString(), b64, "image/jpeg")
        } finally {
            runCatching { camera?.close() }
            runCatching { reader?.close() }
            ht.quitSafely()
        }
    }

    fun galleryList(context: Context, args: JSONObject): ToolOutcome {
        val limit = args.optInt("limit", 20).coerceIn(1, 100)
        val out = JSONArray()
        context.contentResolver.query(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            arrayOf(
                MediaStore.Images.Media._ID,
                MediaStore.Images.Media.DISPLAY_NAME,
                MediaStore.Images.Media.SIZE,
                MediaStore.Images.Media.DATE_ADDED,
                MediaStore.Images.Media.WIDTH,
                MediaStore.Images.Media.HEIGHT,
            ),
            null,
            null,
            "${MediaStore.Images.Media.DATE_ADDED} DESC",
        )?.use { c ->
            while (c.moveToNext() && out.length() < limit) {
                out.put(
                    JSONObject().apply {
                        put("id", c.getLong(0))
                        put("name", c.getString(1).orEmpty())
                        put("size", c.getLong(2))
                        put("addedSec", c.getLong(3))
                        put("width", c.getInt(4))
                        put("height", c.getInt(5))
                    },
                )
            }
        } ?: throw IllegalStateException("Unable to read gallery (check media permissions)")
        return ToolOutcome.Text(out.toString(2))
    }

    fun galleryRead(context: Context, args: JSONObject): ToolOutcome {
        val id = args.optLong("id", -1L)
        if (id < 0L) throw IllegalArgumentException("'id' is required")
        val maxWidth = args.optInt("maxWidth", 800).coerceIn(240, 1600)
        val quality = args.optInt("quality", 70).coerceIn(30, 95)
        val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
        val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
            ?: throw IllegalStateException("Could not open image ID $id")
        val (meta, b64) = resizeJpeg(bytes, maxWidth, quality)
        meta.put("id", id)
        return ToolOutcome.Image(meta.toString(), b64, "image/jpeg")
    }

    @Suppress("DEPRECATION")
    suspend fun audioRecord(context: Context, args: JSONObject): ToolOutcome {
        val durationSec = args.optInt("durationSec", 5).coerceIn(1, 30)
        val outFile = File(context.cacheDir, "mysoul_rec_${System.currentTimeMillis()}.m4a")
        val recorder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            MediaRecorder(context)
        } else {
            MediaRecorder()
        }
        return try {
            recorder.apply {
                setAudioSource(MediaRecorder.AudioSource.MIC)
                setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                setAudioEncodingBitRate(64_000)
                setAudioSamplingRate(16_000)
                setOutputFile(outFile.absolutePath)
                prepare()
                start()
            }
            delay(durationSec * 1000L)
            runCatching { recorder.stop() }
            val bytes = outFile.readBytes()
            val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
            ToolOutcome.Text(
                JSONObject().apply {
                    put("durationSec", durationSec)
                    put("mimeType", "audio/mp4")
                    put("bytes", bytes.size)
                    put("base64", b64)
                }.toString(),
            )
        } finally {
            runCatching { recorder.release() }
            runCatching { outFile.delete() }
        }
    }

    suspend fun ttsSpeak(context: Context, args: JSONObject): ToolOutcome = withContext(Dispatchers.Main) {
        val text = args.optString("text")
        if (text.isBlank()) throw IllegalArgumentException("'text' is required")
        val rate = args.optDouble("rate", 1.0).toFloat().coerceIn(0.5f, 2.0f)

        val engine = tts ?: run {
            val initDeferred = CompletableDeferred<Boolean>()
            val created = TextToSpeech(context.applicationContext) { status ->
                initDeferred.complete(status == TextToSpeech.SUCCESS)
            }
            val ok = withTimeoutOrNull(6_000L) { initDeferred.await() } == true
            if (!ok) throw IllegalStateException("Text-to-Speech initialization failed")
            created.language = Locale.getDefault()
            tts = created
            created
        }
        engine.setSpeechRate(rate)
        engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "mysoul_${System.currentTimeMillis()}")
        ToolOutcome.Text("Spoke ${text.length} chars")
    }

    private fun resizeJpeg(raw: ByteArray, maxWidth: Int, quality: Int): Pair<JSONObject, String> {
        val bmp = BitmapFactory.decodeByteArray(raw, 0, raw.size)
            ?: throw IllegalStateException("Failed to decode image")
        val scaled = if (bmp.width > maxWidth) {
            val ratio = maxWidth.toFloat() / bmp.width.toFloat()
            val h = (bmp.height * ratio).toInt().coerceAtLeast(1)
            Bitmap.createScaledBitmap(bmp, maxWidth, h, true).also {
                if (it !== bmp) bmp.recycle()
            }
        } else {
            bmp
        }
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, quality, out)
        val meta = JSONObject().apply {
            put("width", scaled.width)
            put("height", scaled.height)
            put("bytes", out.size())
        }
        scaled.recycle()
        return meta to Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }
}
