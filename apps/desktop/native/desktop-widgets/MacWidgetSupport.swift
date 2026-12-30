import Foundation
import SwiftUI
import WidgetKit

@main
struct CindyDesktopWidgetsBundle: WidgetBundle {
  var body: some Widget {
    QuotaWidget()
    DailyUsageWidget()
  }
}

extension WidgetStore {
  static var fileURL: URL? {
    guard let relative = Bundle.main.object(forInfoDictionaryKey: "CindyWidgetDataPath") as? String,
          let home = realHomeDirectory()
    else { return nil }
    return home.appendingPathComponent(relative).appendingPathComponent("usage-widget-snapshot.json")
  }

  private static func realHomeDirectory() -> URL? {
    guard let entry = getpwuid(getuid()), let dir = entry.pointee.pw_dir else { return nil }
    return URL(fileURLWithPath: String(cString: dir), isDirectory: true)
  }
}

enum MacWidgetText {
  private static let table: [String: [String: String]] = [
    "zh-Hans": [
      "emptyBody": "打开 OpenMo 查看可用的订阅信息。",
      "emptyUsageBody": "打开 OpenMo 查看用量。",
    ],
    "zh-Hant": [
      "emptyBody": "開啟 OpenMo 查看可用的訂閱資訊。",
      "emptyUsageBody": "開啟 OpenMo 查看用量。",
    ],
    "ja": [
      "emptyBody": "OpenMo でサブスクリプションの情報を確認できます。",
      "emptyUsageBody": "OpenMo で使用量を確認できます。",
    ],
    "ko": [
      "emptyBody": "OpenMo에서 구독 정보를 확인하세요.",
      "emptyUsageBody": "OpenMo에서 사용량을 확인하세요.",
    ],
    "de": [
      "emptyBody": "Öffne OpenMo, um deine Abos zu sehen.",
      "emptyUsageBody": "Öffne OpenMo, um deine Nutzung zu sehen.",
    ],
    "es": [
      "emptyBody": "Abre OpenMo para ver tus suscripciones.",
      "emptyUsageBody": "Abre OpenMo para ver tu uso.",
    ],
    "fr": [
      "emptyBody": "Ouvrez OpenMo pour consulter vos abonnements.",
      "emptyUsageBody": "Ouvrez OpenMo pour consulter votre utilisation.",
    ],
    "pt-BR": [
      "emptyBody": "Abra o OpenMo para ver suas assinaturas.",
      "emptyUsageBody": "Abra o OpenMo para ver seu uso.",
    ],
    "pt-PT": [
      "emptyBody": "Abra o OpenMo para ver as suas subscrições.",
      "emptyUsageBody": "Abra o OpenMo para ver a sua utilização.",
    ],
    "en": [
      "emptyBody": "Open OpenMo to view subscription details.",
      "emptyUsageBody": "Open OpenMo to view usage.",
    ],
  ]

  static func text(_ key: String, language: String) -> String? {
    table[language]?[key] ?? (table["en"]?[key])
  }
}
