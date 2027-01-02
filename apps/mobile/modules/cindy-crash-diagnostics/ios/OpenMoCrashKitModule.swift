import ExpoModulesCore

public final class OpenMoCrashKitModule: Module {
  private let metrics = OpenMoMetrics()

  public func definition() -> ModuleDefinition {
    Name("OpenMoCrashKit")
    Events("updated")
    OnCreate { [weak self] in
      self?.metrics.onUpdate = { [weak self] in self?.sendEvent("updated", [:]) }
    }
    Function("setEnabled") { [metrics] (enabled: Bool) in
      metrics.setEnabled(enabled)
    }
    Function("readCrashes") { [metrics] in metrics.read() }
    OnDestroy { [metrics] in metrics.setEnabled(false) }
  }
}
