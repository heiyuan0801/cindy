package dev.openmo.tinyasr

import java.io.File
import java.security.MessageDigest

internal class LocalSpeechEngine(private val cacheRoot: () -> File) {
  private var key: String? = null
  private var handle = 0L

  private external fun createEngine(model: String, vad: String, language: String): Long
  private external fun feedEngine(handle: Long, samples: ByteArray): ByteArray?
  private external fun freeEngine(handle: Long)

  private fun verified(digest: String, staging: Boolean): String {
    require(digest.matches(Regex("[0-9a-f]{64}")))
    val file = File(File(cacheRoot(), "openmo-tinyasr"), digest + if (staging) ".part" else ".gz")
    require(file.length() in 1L..42000000L)
    val sha = MessageDigest.getInstance("SHA-256")
    file.inputStream().buffered().use { stream ->
      val buffer = ByteArray(65536)
      while (true) {
        val count = stream.read(buffer)
        if (count < 0) break
        sha.update(buffer, 0, count)
      }
    }
    require(sha.digest().joinToString("") { "%02x".format(it) } == digest)
    return file.absolutePath
  }

  fun verifyDownload(digest: String) {
    verified(digest, true)
  }

  @Synchronized
  fun start(id: String, model: String, vad: String, language: String) {
    System.loadLibrary("openmo_tinyasr")
    val modelPath = verified(model, false)
    val vadPath = verified(vad, false)
    release()
    handle = createEngine(modelPath, vadPath, language)
    check(handle != 0L)
    key = id
  }

  @Synchronized
  fun push(id: String, pcm: ByteArray): String {
    check(id == key && handle != 0L && pcm.size <= 128000)
    return requireNotNull(feedEngine(handle, pcm)).toString(Charsets.UTF_8)
  }

  @Synchronized
  fun release(id: String? = null) {
    if (id != null && id != key) return
    if (handle != 0L) freeEngine(handle)
    handle = 0L
    key = null
  }
}
