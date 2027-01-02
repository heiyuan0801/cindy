package app.cindy.notifications

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OpenMoTaskStreamTest {
  private val scope = "a".repeat(64)
  private val connection = ChatConnection("openmo:" + scope, "", "", "omps_" + "x".repeat(43), "OpenMo", "Stop", false,
    "zh-CN", "https://relay.example", scope)
  private val source = mapOf("category" to "session-needs-reply", "sessionId" to "s:1", "deviceId" to "computer",
    "openmoScope" to scope, "collapseId" to "d".repeat(64), "body" to "private content", "action" to "private command",
    "title" to "untrusted", "deepLink" to "/other")

  @Test fun acceptsOnlyNotificationCredentialsForOpenMo() {
    assertEquals("CindyPush " + connection.token, OpenMoTaskStream.authorization(connection))
    for (token in listOf("oma_fixture", "omd_fixture", "omps_x", "a".repeat(43))) {
      assertTrue(runCatching { OpenMoTaskStream.authorization(connection.copy(token = token)) }.isFailure)
    }
    assertFalse(connection.toString().contains(connection.token))
    assertTrue(runCatching { OpenMoTaskStream.authorization(connection.copy(base = "https://chat.example")) }.isFailure)
    assertEquals("Bearer legacy", OpenMoTaskStream.authorization(connection.copy(owner = "other", token = "legacy")))
  }

  @Test fun reconstructsOnlyValidatedTaskEvents() {
    val event = OpenMoTaskStream.notification(connection, "notification", "100-1", source::get)!!
    assertEquals("/sessions/s%3A1?deviceId=computer", event["deepLink"])
    assertEquals("OpenMo", event["title"])
    assertEquals("任务需要你确认", event["body"])
    assertFalse(event.toString().contains("private"))
    assertNull(OpenMoTaskStream.notification(connection, "live-activity", "100-1", source::get))
    assertNull(OpenMoTaskStream.notification(connection, "notification", "bad", source::get))
    for (bad in listOf("openmoScope" to "b".repeat(64), "sessionId" to "../session", "category" to "chat-message",
      "deviceId" to "bad?device", "collapseId" to "other")) {
      assertNull(OpenMoTaskStream.notification(connection, "notification", "100-1", (source + bad)::get))
    }
  }

  @Test fun stopsOnAuthenticationFailureWithoutParkingAnotherAccountOrRetrying() {
    val state = ChatConnectionServiceState()
    var stops = 0
    state.configure(connection)
    state.onServiceCreated {}
    state.onStartDelivered { stops++ }
    for (code in listOf(401, 403, 404, 405)) assertTrue(OpenMoTaskStream.park(connection, code))
    for (code in listOf(200, 429, 503)) assertFalse(OpenMoTaskStream.park(connection, code))
    assertFalse(state.parkStream(connection.copy(token = "expired")))
    assertTrue(state.parkStream(connection))
    assertTrue(state.authParked)
    assertNull(state.configuration)
    assertFalse(state.running)
    assertFalse(state.parkStream(connection))
    assertEquals(1, stops)
    state.configure(connection.copy(token = "omps_" + "y".repeat(43)))
    assertFalse(state.authParked)
  }

  @Test fun clearsTheCursorOnOwnerOrRelayChange() {
    val owner = scope + connection.taskBase
    assertEquals("123-5", OpenMoTaskStream.restoredCursor(owner, owner, "123-5"))
    assertEquals("", OpenMoTaskStream.restoredCursor("old", owner, "123-5"))
    assertEquals("", OpenMoTaskStream.restoredCursor(owner, owner, "?invalid"))
  }
}
