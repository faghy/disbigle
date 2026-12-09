package com.disbigle.kit

import java.time.Instant
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GroupsTest {
  private val group = """
    {"id":"g1","handle":"club","name":"Club","privacy":"private","avatar_url":null,
    "description":"About things","header_url":null,"url":"https://app.disbigle.com/groups/club",
    "members_count":3,"created_at":"2026-12-01T10:00:00.000Z",
    "membership":{"role":"moderator","state":"member"},"requests_count":2,
    "join_approval":false,"post_approval":true,"pending_posts_count":1}
  """.trimIndent()

  @Test fun decodesGroupsAndPostsInThem() {
    val decoded = Client.json.decodeFromString(Group.serializer(), group)
    assertEquals("club", decoded.handle)
    assertEquals(3, decoded.membersCount)
    assertTrue(decoded.isMember && decoded.canModerate)
    assertTrue(decoded.joinNeedsApproval)
    assertEquals(2, decoded.requestsCount)
    assertEquals("https://app.disbigle.com/groups/club", decoded.webUrl("https://app.disbigle.com/"))

    val outsider = Client.json.decodeFromString(Group.serializer(), """{"id":"g2","handle":"open","name":"Open","membership":null}""")
    assertFalse(outsider.isMember || outsider.canModerate || outsider.joinNeedsApproval)

    val status = Fixtures.status.replaceFirst("{", """{"group":{"id":"g1","handle":"club","name":"Club","privacy":"private","avatar_url":null},"pending_approval":true,""")
    val decodedStatus = Client.json.decodeFromString(Status.serializer(), status)
    assertEquals("Club", decodedStatus.group?.name)
    assertEquals(true, decodedStatus.pendingApproval)
    assertNull(Client.json.decodeFromString(Status.serializer(), Fixtures.status).group)
  }

  @Test fun draftsInAGroup() {
    val body = PostDraft(text = "Ciao club", visibility = Visibility.PRIVATE, groupId = "g1", indexable = true, aspectIds = listOf("a1")).json()
    assertEquals("g1", body["group_id"]!!.jsonPrimitive.content)
    assertFalse(body.containsKey("aspect_ids") || body.containsKey("indexable"))
    assertFalse(PostDraft(text = "x").json().containsKey("group_id"))
  }

  @Test fun decodesSuggestionsFiltersAndScheduledPosts() {
    val suggestion = Client.json.decodeFromString(Suggestion.serializer(), """{"source":"staff","sources":["featured"],"account":${Fixtures.account}}""")
    assertTrue(suggestion.chosenByStaff)
    assertEquals("faghy", suggestion.account.acct)

    val filter = Client.json.decodeFromString(KeywordFilter.serializer(), """{"id":"f1","phrase":"spoiler","context":["home","account"],"whole_word":false,"expires_at":"2026-12-31T00:00:00.000Z","irreversible":true}""")
    assertEquals("spoiler", filter.phrase)
    assertFalse(filter.wholeWord)
    assertEquals(Instant.parse("2026-12-31T00:00:00Z"), filter.expires)

    val scheduled = Client.json.decodeFromString(
      ScheduledStatus.serializer(),
      """{"id":"s1","scheduled_at":"2026-12-24T08:00:00.000Z","params":{"text":"Buon Natale","poll":null,"media_ids":null,"visibility":"public","spoiler_text":null},"media_attachments":[]}""",
    )
    assertEquals("Buon Natale", scheduled.params.text)
    assertEquals(Instant.parse("2026-12-24T08:00:00Z"), scheduled.scheduled)
  }

  @Test fun groupEndpoints() = runTest {
    val seen = mutableListOf<String>()
    val server = MockWebServer()
    server.dispatcher = object : Dispatcher() {
      override fun dispatch(request: RecordedRequest): MockResponse {
        val body = request.body.readUtf8()
        seen += "${request.method} ${request.path}${if (body.isEmpty()) "" else " $body"}"
        return when (request.path?.substringBefore('?')) {
          "/api/v1/groups" -> MockResponse().setBody(if (request.method == "GET") "[$group]" else group)
          "/api/v1/groups/g1/join" -> MockResponse().setBody(group)
          "/api/v1/groups/g1/leave" -> MockResponse().setBody("{}")
          "/api/v1/groups/g1/members" -> MockResponse().setBody("""[{"account":${Fixtures.account},"role":"member","state":"requested","created_at":null}]""")
          "/api/v1/groups/g1/timeline" -> MockResponse().setBody("[${Fixtures.status}]")
          "/api/v2/suggestions" -> MockResponse().setBody("""[{"source":"global","sources":["most_interactions"],"account":${Fixtures.account}}]""")
          "/api/v1/filters" -> MockResponse().setBody(if (request.method == "GET") "[]" else """{"id":"f1","phrase":"x"}""")
          "/api/v1/statuses" -> MockResponse().setBody("""{"id":"s1","scheduled_at":"2026-12-24T08:00:00.000Z","params":{"text":"Later"}}""")
          else -> MockResponse().setBody("{}")
        }
      }
    }
    server.start()
    try {
      val client = Client(server.url("/").toString(), "t0k")
      assertEquals("club", client.groups(GroupScope.DISCOVER, " club ").single().handle)
      client.createGroup("Club", "club", "", GroupPrivacy.PRIVATE)
      assertTrue(client.joinGroup("g1").isMember)
      assertNull(client.leaveGroup("g1"))
      assertEquals("requested", client.groupMembers("g1", "requested").single().state)
      client.answerGroupRequest("g1", "a1", approve = true)
      assertEquals(1, client.groupTimeline("g1").items.size)
      assertEquals(1, client.suggestions(5).size)
      client.createFilter("spoiler", wholeWord = true, expiresIn = 86_400)
      client.deleteFilter("f1")
      assertEquals("Later", client.schedule(PostDraft(text = "Later"), Instant.parse("2026-12-24T08:00:00Z"), "k").params.text)
      client.cancelScheduled("s1")

      assertTrue(seen.contains("GET /api/v1/groups?scope=discover&q=club"))
      assertTrue(seen.contains("POST /api/v1/groups name=Club&handle=club&description=&privacy=private"))
      assertTrue(seen.contains("POST /api/v1/groups/g1/members/a1/approve"))
      assertTrue(seen.contains("GET /api/v2/suggestions?limit=5"))
      assertTrue(seen.any { it.startsWith("POST /api/v1/filters phrase=spoiler&whole_word=true&context%5B%5D=home") && it.endsWith("expires_in=86400") })
      assertTrue(seen.contains("DELETE /api/v1/filters/f1"))
      assertTrue(seen.any { it.startsWith("POST /api/v1/statuses ") && "\"scheduled_at\":\"2026-12-24T08:00:00Z\"" in it })
      assertTrue(seen.contains("DELETE /api/v1/scheduled_statuses/s1"))
    } finally {
      server.shutdown()
    }
  }
}
