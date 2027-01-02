package app.cindy.notifications

import java.net.URLEncoder

internal object OpenMoTaskStream {
  private val key = Regex("omps_[A-Za-z0-9_-]{43}")
  private val digest = Regex("[a-f0-9]{64}")
  private val id = Regex("[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}")
  private val cursor = Regex("[0-9]{1,16}-[0-9]{1,10}")
  private val categories = setOf("session-done", "session-error", "session-needs-reply")

  fun enabled(config: ChatConnection) = config.owner.startsWith("openmo:")

  fun authorization(config: ChatConnection): String {
    if (!enabled(config)) {
      require(!config.token.startsWith("omps_"))
      return "Bearer " + config.token
    }
    require(config.owner == "openmo:" + config.taskUser && digest.matches(config.taskUser))
    require(config.base.isEmpty() && config.actor.isEmpty() && config.taskBase.startsWith("https://") && key.matches(config.token))
    return "CindyPush " + config.token
  }

  fun park(config: ChatConnection, code: Int) = enabled(config) && code in setOf(401, 403, 404, 405)

  fun restoredCursor(owner: String?, current: String, value: String): String =
    value.takeIf { owner == current && cursor.matches(it) } ?: ""

  fun notification(config: ChatConnection, event: String, eventId: String, field: (String) -> String?): Map<String, String>? {
    if (!enabled(config) || event != "notification" || !cursor.matches(eventId) || field("openmoScope") != config.taskUser) return null
    val category = field("category")?.takeIf { it in categories } ?: return null
    val session = field("sessionId")?.takeIf(id::matches) ?: return null
    val device = field("deviceId")?.takeIf(id::matches) ?: return null
    val tag = field("collapseId")?.takeIf(digest::matches) ?: return null
    val zh = config.language.startsWith("zh", ignoreCase = true)
    val text = when (category) {
      "session-needs-reply" -> if (zh) "任务需要你确认" else "A task needs your attention"
      "session-error" -> if (zh) "任务未能完成" else "Task could not finish"
      else -> if (zh) "任务已完成" else "Task completed"
    }
    return mapOf("openmoScope" to config.taskUser, "category" to category, "sessionId" to session,
      "deviceId" to device, "collapseId" to tag, "title" to "OpenMo", "body" to text,
      "deepLink" to "/sessions/" + URLEncoder.encode(session, "UTF-8") + "?deviceId=" + URLEncoder.encode(device, "UTF-8"))
  }
}
