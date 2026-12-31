import CryptoKit
import ExpoModulesCore
import Foundation

private enum LocalSpeechError: Error {
  case invalidAsset, unavailable, expired
}

private final class LocalSpeechEngine {
  private let lock = NSLock()
  private var current: String?
  private var handle: UnsafeMutableRawPointer?

  func verified(_ digest: String, staging: Bool) throws -> String {
    guard digest.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil,
          let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
    else { throw LocalSpeechError.invalidAsset }
    let path = root.appendingPathComponent("openmo-tinyasr").appendingPathComponent(digest + (staging ? ".part" : ".gz"))
    let data = try Data(contentsOf: path, options: .mappedIfSafe)
    guard data.count <= 42000000, SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == digest
    else { throw LocalSpeechError.invalidAsset }
    return path.path
  }

  func open(_ key: String, _ model: String, _ vad: String, _ lang: String) throws {
    lock.lock()
    defer { lock.unlock() }
    let modelPath = try verified(model, staging: false)
    let vadPath = try verified(vad, staging: false)
    om_asr_close(handle)
    current = nil
    handle = om_asr_open(modelPath, vadPath, lang)
    guard handle != nil else { throw LocalSpeechError.unavailable }
    current = key
  }

  func feed(_ key: String, _ pcm: String) throws -> String {
    lock.lock()
    defer { lock.unlock() }
    guard current == key, let active = handle else { throw LocalSpeechError.expired }
    if pcm.isEmpty {
      guard let event = om_asr_finish(active) else { throw LocalSpeechError.unavailable }
      return String(cString: event)
    }
    guard pcm.utf8.count < 180000, let bytes = Data(base64Encoded: pcm) else { throw LocalSpeechError.unavailable }
    return try bytes.withUnsafeBytes { raw in
      guard let event = om_asr_feed(active, raw.bindMemory(to: UInt8.self).baseAddress, raw.count)
      else { throw LocalSpeechError.unavailable }
      return String(cString: event)
    }
  }

  func close(_ key: String) {
    lock.lock()
    defer { lock.unlock() }
    guard current == key else { return }
    om_asr_close(handle)
    handle = nil
    current = nil
  }

  deinit { om_asr_close(handle) }
}

public final class OpenMoTinyAsrModule: Module {
  private let engine = LocalSpeechEngine()

  public func definition() -> ModuleDefinition {
    Name("OpenMoTinyAsr")
    AsyncFunction("verify") { [engine] (digest: String) in
      _ = try engine.verified(digest, staging: true)
    }
    AsyncFunction("start") { [engine] (key: String, model: String, vad: String, lang: String) in
      try engine.open(key, model, vad, lang)
    }
    AsyncFunction("push") { [engine] (key: String, pcm: String) -> String in
      try engine.feed(key, pcm)
    }
    AsyncFunction("stop") { [engine] (key: String) in engine.close(key) }
  }
}
