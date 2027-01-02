import Foundation
import MetricKit

final class OpenMoMetrics: NSObject, MXMetricManagerSubscriber {
  private let lock = NSLock()
  private var listening = false
  private var records: [[String: Any]] = []
  var onUpdate: (() -> Void)?

  func setEnabled(_ enabled: Bool) {
    lock.lock()
    let changed = listening != enabled
    listening = enabled
    if !enabled { records.removeAll() }
    lock.unlock()
    guard changed else { return }
    let manager = MXMetricManager.shared
    if enabled {
      append(manager.pastDiagnosticPayloads)
      manager.add(self)
    } else {
      manager.remove(self)
    }
  }

  func read() -> [[String: Any]] {
    lock.lock()
    defer { lock.unlock() }
    return records
  }

  func didReceive(_ payloads: [MXDiagnosticPayload]) {
    append(payloads)
    onUpdate?()
  }

  private func append(_ payloads: [MXDiagnosticPayload]) {
    lock.lock()
    defer { lock.unlock() }
    guard listening else { return }
    for payload in payloads {
      let start = Int64(payload.timeStampBegin.timeIntervalSince1970 * 1000)
      for (index, crash) in (payload.crashDiagnostics ?? []).prefix(24).enumerated() {
        records.append([
          "time": start,
          "index": index,
          "version": crash.applicationVersion,
          "signal": crash.signal?.intValue ?? 0
        ])
      }
    }
    records = Array(records.suffix(48))
  }
}
