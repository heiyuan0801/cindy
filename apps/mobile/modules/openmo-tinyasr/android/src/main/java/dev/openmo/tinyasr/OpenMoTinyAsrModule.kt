package dev.openmo.tinyasr

import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class OpenMoTinyAsrModule : Module() {
  private val engine = LocalSpeechEngine { requireNotNull(appContext.reactContext).cacheDir }

  override fun definition() = ModuleDefinition {
    Name("OpenMoTinyAsr")
    AsyncFunction("verify") { digest: String -> engine.verifyDownload(digest) }
    AsyncFunction("start") { key: String, model: String, vad: String, language: String ->
      engine.start(key, model, vad, language)
    }
    AsyncFunction("push") { key: String, pcm: String ->
      require(pcm.length < 180000)
      engine.push(key, Base64.decode(pcm, Base64.NO_WRAP))
    }
    AsyncFunction("stop") { key: String -> engine.release(key) }
    OnDestroy { engine.release() }
  }
}
