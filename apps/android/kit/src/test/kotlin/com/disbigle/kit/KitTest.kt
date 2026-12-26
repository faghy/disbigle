package com.disbigle.kit

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class SignInTest {
  @Test fun pkceChallengeFollowsRfc7636() {
    assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", SignIn.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"))
    val token = SignIn.randomToken()
    assertEquals(43, token.length)
    assertFalse(token.contains("="))
    assertNotEquals(token, SignIn.randomToken())
  }

  @Test fun serverAddressesAreNormalised() {
    assertEquals("https://app.disbigle.com", SignIn.serverUrl("app.disbigle.com"))
    assertEquals("https://app.disbigle.com", SignIn.serverUrl(" HTTP://App.Disbigle.com/@faghy?x=1 "))
    assertEquals("https://disbigle.com", SignIn.serverUrl("@faghy@disbigle.com"))
    assertNull(SignIn.serverUrl("localhost"))
    assertNull(SignIn.serverUrl(""))
  }

  @Test fun callbackNeedsTheSameState() {
    val signIn = SignIn("https://app.disbigle.com", RegisteredApp("id", "secret"), "v", "s1")
    assertEquals("abc", signIn.code("disbigle://oauth?code=abc&state=s1"))
    assertThrows<SignIn.Failure.BadCallback> { signIn.code("disbigle://oauth?code=abc&state=other") }
    assertThrows<SignIn.Failure.BadCallback> { signIn.code("evil://oauth?code=abc&state=s1") }
    assertThrows<SignIn.Failure.Denied> { signIn.code("disbigle://oauth?error=access_denied&state=s1") }

    val url = okhttp3.HttpUrl.Builder().scheme("https").host("x").build().resolve(signIn.authorizeUrl)!!
    assertEquals("/oauth/authorize", url.encodedPath)
    assertEquals("id", url.queryParameter("client_id"))
    assertEquals("disbigle://oauth", url.queryParameter("redirect_uri"))
    assertEquals("S256", url.queryParameter("code_challenge_method"))
    assertEquals(SignIn.challenge("v"), url.queryParameter("code_challenge"))
    assertNull(url.queryParameter("signup"))
    assertEquals("1", url.resolve(signIn.authorizeUrl(signUp = true))!!.queryParameter("signup"))
  }
}

class ClientTest {
  @Test fun linkHeaderGivesTheNextCursor() {
    val header = "<https://app.disbigle.com/api/v1/timelines/home?max_id=0199>; rel=\"next\", " +
      "<https://app.disbigle.com/api/v1/timelines/home?min_id=01a0>; rel=\"prev\""
    assertEquals(listOf("max_id" to "0199"), LinkHeader.next(header))
    assertNull(LinkHeader.next("<https://x.test/?min_id=1>; rel=\"prev\""))
    assertNull(LinkHeader.next(null))
  }

  @Test fun datesWithAndWithoutFractions() {
    assertNotNull(parseDate("2026-10-22T08:15:30.123Z"))
    assertNotNull(parseDate("2026-10-22T08:15:30Z"))
    assertNotNull(parseDate("2026-10-22T08:15:30+02:00"))
    assertNull(parseDate("yesterday"))
  }

  @Test fun decodesAStatusAsTheServerSendsIt() {
    val status = Client.json.decodeFromString(Status.serializer(), Fixtures.status)
    assertEquals("faghy", status.account.acct)
    assertEquals(Visibility.PUBLIC, status.visibility)
    assertEquals("image", status.mediaAttachments.first().type)
    assertEquals(2f, status.mediaAttachments.first().aspectRatio)
    assertEquals(listOf("Tè", "Caffè"), status.poll?.options?.map { it.title })
    assertEquals(0.75f, status.poll!!.share(status.poll!!.options[0]))
    assertEquals(true, status.favourited)
    assertNotNull(status.edited)
    assertNull(status.account.headerUrl)
    assertEquals("https://app.disbigle.com/media/a.webp", status.account.avatarUrl)
    assertEquals("F", status.account.initials)

    val reblog = Client.json.decodeFromString(Status.serializer(), Fixtures.reblog(Fixtures.status))
    assertEquals(status.id, reblog.shown.id)
  }

  @Test fun unknownValuesDoNotBreakDecoding() {
    val json = Fixtures.notification.replace("\"mention\"", "\"admin.sign_up\"")
    assertEquals(Notification.Kind.UNKNOWN, Client.json.decodeFromString(Notification.serializer(), json).type)
    val limited = Fixtures.status.replace("\"visibility\":\"public\"", "\"visibility\":\"limited\"")
    assertEquals(Visibility.PRIVATE, Client.json.decodeFromString(Status.serializer(), limited).visibility)
  }

  @Test fun draftBodies() {
    val plain = PostDraft(text = "Ciao", visibility = Visibility.UNLISTED, inReplyToId = "42").json()
    assertEquals("unlisted", plain["visibility"]!!.jsonPrimitive.content)
    assertEquals("42", plain["in_reply_to_id"]!!.jsonPrimitive.content)
    val aspects = PostDraft(text = "Solo amici", aspectIds = listOf("a1")).json()
    assertEquals("limited", aspects["visibility"]!!.jsonPrimitive.content)
    assertEquals("a1", (aspects["aspect_ids"] as JsonArray)[0].jsonPrimitive.content)
    val edit = PostDraft(text = "Nuovo", inReplyToId = "42", aspectIds = listOf("a1")).json(forEdit = true)
    assertFalse(edit.containsKey("visibility") || edit.containsKey("in_reply_to_id") || edit.containsKey("aspect_ids"))
    assertFalse(edit.containsKey("disbigle_visibility") || edit.containsKey("indexable"))
    val opened = PostDraft(text = "Nuovo", indexable = true, openTo = Visibility.PUBLIC).json(forEdit = true)
    assertEquals("public", opened["disbigle_visibility"]!!.jsonPrimitive.content)
    assertEquals("true", opened["indexable"]!!.jsonPrimitive.content)
    val unlisted = PostDraft(text = "Nuovo", indexable = true, openTo = Visibility.UNLISTED).json(forEdit = true)
    assertEquals("false", unlisted["indexable"]!!.jsonPrimitive.content)
    // "Internet": public posts only.
    val internet = PostDraft(text = "Per tutti", indexable = true).json()
    assertEquals("true", internet["indexable"]!!.jsonPrimitive.content)
    assertFalse(PostDraft(text = "x", visibility = Visibility.PRIVATE, indexable = true).json().containsKey("indexable"))
    assertFalse(aspects.containsKey("indexable"))
  }

  @Test fun requestsCarryTheTokenAndDecodeErrors() = runTest {
    val server = MockWebServer()
    server.dispatcher = object : Dispatcher() {
      override fun dispatch(request: RecordedRequest): MockResponse {
        assertEquals("Bearer t0k", request.getHeader("Authorization"))
        return when (request.path) {
          "/api/v1/statuses/1/favourite?hug=false" -> {
            assertEquals("POST", request.method)
            MockResponse().setBody(Fixtures.status)
          }
          "/api/v1/timelines/home" -> MockResponse().setBody("[${Fixtures.status}]")
            .setHeader("Link", "<https://x.test/api/v1/timelines/home?max_id=0001>; rel=\"next\"")
          "/api/v1/statuses/404" -> MockResponse().setResponseCode(404).setBody("{\"error\":\"Record not found\"}")
          else -> MockResponse().setResponseCode(401).setBody("{\"error\":\"The access token is invalid\"}")
        }
      }
    }
    server.start()
    try {
      val client = Client(server.url("/").toString(), "t0k")
      assertEquals(true, client.act(StatusAction.FAVOURITE, "1").favourited)
      val page = client.timeline(Timeline.Home)
      assertEquals(1, page.items.size)
      assertEquals(listOf("max_id" to "0001"), page.next)
      try {
        client.status("404")
        fail("expected an error")
      } catch (e: ApiException.Server) {
        assertEquals(404, e.status)
        assertEquals("Record not found", e.message)
      }
      try {
        client.me()
        fail("expected an error")
      } catch (_: ApiException.Unauthorized) {
      }
    } finally {
      server.shutdown()
    }
  }
}

class InteractionsTest {
  @Test fun whoLikedAndResharedPageByPage() = runTest {
    val server = MockWebServer()
    val paths = mutableListOf<String>()
    server.dispatcher = object : Dispatcher() {
      override fun dispatch(request: RecordedRequest): MockResponse {
        assertEquals("GET", request.method)
        paths += request.path!!
        return when (request.path) {
          "/api/v1/statuses/s1/favourited_by?hug=false" -> MockResponse().setBody("[${Fixtures.account}]")
            .setHeader("Link", "<https://x.test/api/v1/statuses/s1/favourited_by?hug=false&max_id=c1>; rel=\"next\"")
          "/api/v1/statuses/s1/favourited_by?max_id=c1&hug=false" -> MockResponse().setBody("[]")
          "/api/v1/statuses/s1/hugged_by" -> MockResponse().setBody("[${Fixtures.account}]")
          "/api/v1/statuses/s1/reblogged_by" -> MockResponse().setBody("[${Fixtures.account}]")
          else -> MockResponse().setResponseCode(404).setBody("{\"error\":\"Record not found\"}")
        }
      }
    }
    server.start()
    try {
      val client = Client(server.url("/").toString(), "t0k")
      val likes = client.favouritedBy("s1")
      assertEquals("faghy", likes.items.single().acct)
      assertEquals(listOf("hug" to "false", "max_id" to "c1"), likes.next)
      val more = client.favouritedBy("s1", likes.next!!)
      assertTrue(more.items.isEmpty())
      assertNull(more.next)

      assertEquals("faghy", client.huggedBy("s1").items.single().acct)
      val reshares = client.rebloggedBy("s1")
      assertEquals("Faghy", reshares.items.single().name)
      assertNull(reshares.next)
      assertEquals(
        listOf(
          "/api/v1/statuses/s1/favourited_by?hug=false", "/api/v1/statuses/s1/favourited_by?max_id=c1&hug=false",
          "/api/v1/statuses/s1/hugged_by", "/api/v1/statuses/s1/reblogged_by",
        ),
        paths,
      )
    } finally {
      server.shutdown()
    }
  }

  @Test fun hidingPostsAndHashtags() = runTest {
    val server = MockWebServer()
    val calls = mutableListOf<String>()
    server.dispatcher = object : Dispatcher() {
      override fun dispatch(request: RecordedRequest): MockResponse {
        calls += "${request.method} ${request.path} ${request.body.readUtf8()}".trim()
        return when (request.path) {
          "/api/v1/hidden_tags" -> if (request.method == "GET") {
            MockResponse().setBody("""[{"id":"h1","name":"calcio","account":null},{"id":"h2","name":"meteo","account":${Fixtures.account}}]""")
          } else {
            MockResponse().setBody("""{"id":"h3","name":"calcio","account":${Fixtures.account}}""")
          }
          "/api/v1/tags/calcio" -> MockResponse().setBody("""{"name":"calcio","url":"https://x.test/tags/calcio","history":[],"following":false,"hidden":true}""")
          else -> MockResponse().setBody("{}")
        }
      }
    }
    server.start()
    try {
      val client = Client(server.url("/").toString(), "t0k")
      client.hide("s1")
      client.unhide("s1")
      assertEquals(true, client.tag("calcio").hidden)
      val hidden = client.hiddenTags()
      assertNull(hidden[0].account)
      assertEquals("faghy", hidden[1].account?.acct)
      assertEquals("h3", client.hideTag("calcio", "a1").id)
      client.unhideTag("h3")
      assertEquals(
        listOf(
          "POST /api/v1/statuses/s1/hide", "POST /api/v1/statuses/s1/unhide", "GET /api/v1/tags/calcio",
          "GET /api/v1/hidden_tags", "POST /api/v1/hidden_tags name=calcio&account_id=a1", "DELETE /api/v1/hidden_tags/h3",
        ),
        calls,
      )
    } finally {
      server.shutdown()
    }
  }

  @Test fun chatPagesPresenceAndCards() = runTest {
    val server = MockWebServer()
    val calls = mutableListOf<String>()
    server.dispatcher = object : Dispatcher() {
      override fun dispatch(request: RecordedRequest): MockResponse {
        calls += "${request.method} ${request.path} ${request.body.readUtf8()}".trim()
        return when (request.path) {
          "/api/v1/conversations/c1/messages", "/api/v1/conversations/c1/messages?max_id=m1" -> MockResponse().setBody(
            """{"id":"c1","accounts":[${Fixtures.account}],"messages":[${Fixtures.status}],
              "seen":[{"account_id":"1","last_read_id":"m9"}],"presence":{"1":"online"}}""",
          )
          else -> MockResponse().setBody("{}")
        }
      }
    }
    server.start()
    try {
      val client = Client(server.url("/").toString(), "t0k")
      val page = client.chat("c1")
      assertEquals("faghy", page.accounts.single().acct)
      assertEquals(1, page.messages.size)
      assertEquals(ChatPage.Seen("1", "m9"), page.seen.single())
      assertEquals(mapOf("1" to "online"), page.presence)
      client.chat("c1", "m1")
      client.presence(true)
      assertEquals(
        listOf(
          "GET /api/v1/conversations/c1/messages", "GET /api/v1/conversations/c1/messages?max_id=m1",
          "POST /api/v1/disbigle/presence active=true",
        ),
        calls,
      )
    } finally {
      server.shutdown()
    }
  }

  @Test fun hidesResharesAndDeletesConversations() = runTest {
    val server = MockWebServer()
    server.enqueue(MockResponse().setBody("""{"id":"7","following":true,"showing_reblogs":false}"""))
    server.enqueue(MockResponse().setBody("{}"))
    server.start()
    try {
      val client = Client(server.url("/").toString(), "t0k")
      assertEquals(false, client.showReshares("7", false).showingReblogs)
      val follow = server.takeRequest()
      assertEquals("POST /api/v1/accounts/7/follow reblogs=false", "${follow.method} ${follow.path} ${follow.body.readUtf8()}")
      client.deleteConversation("c1")
      val delete = server.takeRequest()
      assertEquals("DELETE /api/v1/conversations/c1", "${delete.method} ${delete.path}")
    } finally {
      server.shutdown()
    }
  }

  @Test fun chatBubblesDropTheAddressingMentions() {
    val mention = """<span class="h-card" translate="no"><a href="https://x.test/@bob" class="u-url mention">@<span>bob</span></a></span>"""
    assertEquals("<p>Ciao Bob</p>", withoutLeadingMentions("<p>$mention Ciao Bob</p>"))
    assertEquals("<p>ciao $mention</p>", withoutLeadingMentions("<p>ciao $mention</p>"))
    val card = Client.json.decodeFromString(
      Card.serializer(),
      """{"url":"https://disbigle.com/x","title":"T","description":"D","type":"link","provider_name":"Disbigle","image":"https://x.test/c.webp","width":640,"height":336,"html":"","blurhash":null}""",
    )
    assertEquals("Disbigle", card.providerName)
    assertEquals(640, card.width)
  }
}

class AlbumsAndTranslationTest {
  @Test fun albumsMediaPagesAndTranslations() = runTest {
    val server = MockWebServer()
    val bodies = mutableMapOf<String, String>()
    val media = """{"id":"m1","type":"image","url":"https://x.test/m1.webp","preview_url":"https://x.test/m1-small.webp"}"""
    server.dispatcher = object : Dispatcher() {
      override fun dispatch(request: RecordedRequest): MockResponse {
        bodies["${request.method} ${request.path}"] = request.body.readUtf8()
        return when (request.path) {
          "/api/v1/accounts/1/statuses?only_media=true&limit=40" -> MockResponse().setBody("[${Fixtures.status}]")
          "/api/v1/accounts/1/albums?media_id=m1" -> MockResponse().setBody(
            """[{"id":"a1","account_id":"1","name":"Gatti","description":"","media_count":2,"cover":$media,"updated_at":"2026-10-30T10:00:00Z","includes":true}]""",
          )
          "/api/v1/albums/a1" -> MockResponse().setBody(
            """{"id":"a1","account_id":"1","name":"Gatti","media_count":1,"cover":null,"account":${Fixtures.account},
            "items":[{"media_attachment":$media,"status_id":"s1","sensitive":true,"created_at":"2026-10-30T10:00:00Z"}]}""",
          )
          "/api/v1/albums/a1/media/m1" -> MockResponse().setBody("{}")
          "/api/v1/statuses/s1/translate" -> MockResponse().setBody(
            """{"content":"<p>Tea or coffee?</p>","spoiler_text":"","detected_source_language":"it","provider":"Bergamot"}""",
          )
          "/api/v1/albums/missing" -> MockResponse().setResponseCode(404).setBody("{\"error\":\"Album not found\"}")
          else -> MockResponse().setResponseCode(500)
        }
      }
    }
    server.start()
    try {
      val client = Client(server.url("/").toString(), "t0k")
      val page = client.mediaStatuses("1")
      assertEquals(listOf("max_id" to page.items.last().id), page.next)

      val albums = client.albums("1", mediaId = "m1")
      assertEquals(true, albums.single().includes)
      assertEquals("https://x.test/m1-small.webp", albums.single().cover?.thumbnailUrl)
      val album = client.album("a1")
      assertEquals("faghy", album.account?.acct)
      assertEquals("s1", album.items.single().statusId)
      assertTrue(album.items.single().sensitive)

      client.addToAlbum("a1", "m1")
      assertTrue(bodies.containsKey("PUT /api/v1/albums/a1/media/m1"))
      client.removeFromAlbum("a1", "m1")
      assertTrue(bodies.containsKey("DELETE /api/v1/albums/a1/media/m1"))

      val translation = client.translate("s1", "en")
      assertEquals("it", translation.detectedSourceLanguage)
      assertEquals("lang=en", bodies["POST /api/v1/statuses/s1/translate"])

      try {
        client.album("missing")
        fail("expected an error")
      } catch (e: ApiException.Server) {
        assertEquals("Album not found", e.message)
      }
    } finally {
      server.shutdown()
    }
  }

  @Test fun translationSettingsAndLanguages() {
    val instance = Client.json.decodeFromString(Instance.serializer(), """{"domain":"x","configuration":{"translation":{"enabled":true}}}""")
    assertTrue(instance.translationEnabled)
    assertFalse(Instance().translationEnabled)
    val status = Client.json.decodeFromString(Status.serializer(), Fixtures.status).copy(language = "pt-BR")
    assertEquals("pt", status.baseLanguage)
    assertNull(status.copy(language = "").baseLanguage)
  }
}

class RichTextTest {
  @Test fun paragraphsLinksAndMentions() {
    val html = "<p>Ciao <span class=\"h-card\"><a href=\"https://app.disbigle.com/@alice\" class=\"u-url mention\">@<span>alice</span></a></span> &amp; tutti!</p>" +
      "<p>Guarda <a href=\"https://example.com/very/long/path\" rel=\"nofollow\"><span class=\"invisible\">https://</span><span class=\"ellipsis\">example.com/very/lo</span><span class=\"invisible\">ng/path</span></a><br>a capo</p>"
    val text = RichText.parse(html)
    assertEquals("Ciao @alice & tutti!\n\nGuarda example.com/very/lo…\na capo", text.text)
    val links = text.spans.mapNotNull { it.url }.distinct()
    assertEquals(listOf("https://app.disbigle.com/@alice", "https://example.com/very/long/path"), links)
    val mention = text.spans.first { it.url == "https://app.disbigle.com/@alice" }
    assertEquals("@", text.text.substring(mention.start, mention.end))
  }

  @Test fun listsQuotesAndEntities() {
    assertEquals("• uno\n• due\n\n😀 <3", RichText.parse("<ul><li>uno</li><li>due</li></ul><p>&#x1F600; &lt;3</p>").text)
    assertEquals("a\nb", RichText.plain("<p>a</p><p>b</p>"))
    val bold = RichText.parse("<p>a <strong>b</strong></p>")
    assertEquals(listOf(RichText.Span(2, 3, RichText.Style.BOLD)), bold.spans)
  }

  @Test fun paragraphsAreOneEmptyLineApart() {
    // Newlines between paragraphs, as markdown renderers write them.
    assertEquals("uno\n\ndue\n\ntre", RichText.parse("<p>uno</p>\n<p>due</p>\n\n<p>tre</p>\n").text)
    // Empty paragraphs and repeated line breaks collapse; none at the start or end.
    assertEquals("uno\n\ndue", RichText.parse("\n<p><br></p><p>uno</p><p></p><p> </p><br><br><p>due<br><br></p>\n").text)
    assertEquals("a\n\nb\nc", RichText.parse("<p>a<br><br><br><br>b<br>\n  c</p>").text)
    assertEquals("a b", RichText.parse("<p>  a \n   b  </p>").text)
    assertEquals("• uno\n• due\n\nfine", RichText.parse("<ul>\n<li>uno</li>\n<li>due</li>\n</ul>\n<p>fine</p>").text)
    assertEquals("x  y\n  z", RichText.parse("<pre><code>x  y\n  z\n</code></pre>").text)
    val bold = RichText.parse("<p><strong>a </strong></p>\n<p>b</p>")
    assertEquals("a\n\nb", bold.text)
    assertEquals(listOf(RichText.Span(0, 1, RichText.Style.BOLD)), bold.spans)
  }

  @Test fun onlyWebLinksAreKept() {
    assertTrue(RichText.parse("<a href=\"javascript:alert(1)\">x</a>").spans.none { it.url != null })
  }
}

class AlertsTest {
  private fun notification(id: String, type: String, minutes: Int): Notification {
    val json = Fixtures.notification
      .replace("\"id\":\"n1\"", "\"id\":\"$id\"")
      .replace("\"type\":\"mention\"", "\"type\":\"$type\"")
      // Only the notification's own date (the one followed by the account), not the post's.
      .replace(Regex("\"created_at\":\"2026-10-21T10:00:00.000Z\",(\\s*)\"account\""), "\"created_at\":\"2026-10-21T10:%02d:00.000Z\",$1\"account\"".format(minutes))
    return Client.json.decodeFromString(Notification.serializer(), json)
  }

  @Test fun onlyNewerNotificationsOfChosenKindsOldestFirst() {
    // Newest first, as the API lists them.
    val list = listOf(
      notification("n5", "favourite", 5),
      notification("n4", "follow", 4),
      notification("n3", "mention", 3),
      notification("n2", "reblog", 2),
    )
    val alerts = Alerts.newAlerts(list, "n2", setOf(Notification.Kind.MENTION, Notification.Kind.FAVOURITE))
    assertEquals(listOf("n3", "n5"), alerts.map { it.id })
    assertEquals(list[2].status?.id, alerts.first().statusId)
    // First run: old notifications are not announced.
    assertTrue(Alerts.newAlerts(list, null, Alerts.kinds.toSet()).isEmpty())
  }

  @Test fun notificationsReadElsewhereAreNotNews() {
    val new = notification("n3", "mention", 3)
    // Servers without the flag: the read position decides.
    assertTrue(new.unread(null))
    assertTrue(new.unread("n2"))
    assertFalse(new.unread("n3"))
    val read = new.copy(read = true)
    assertFalse(read.unread(null))
    assertTrue(new.copy(read = false).unread("n3"))
    val kinds = Alerts.kinds.toSet()
    assertEquals(1, Alerts.newAlerts(listOf(new), "n1", kinds).size)
    assertTrue(Alerts.newAlerts(listOf(read), "n1", kinds).isEmpty())
  }

  @Test fun hugsAreAKindOfLike() {
    val heart = Client.json.decodeFromString(Status.serializer(), Fixtures.status)
    assertTrue(heart.hearted)
    assertNull(heart.hugsCount)
    assertEquals(2, heart.heartsCount)
    val hug = Client.json.decodeFromString(
      Status.serializer(), Fixtures.status.replace("\"favourited\":true", "\"favourited\":true,\"hugged\":true,\"hugs_count\":1"),
    )
    assertFalse(hug.hearted)
    assertEquals(1, hug.heartsCount)
    // Hugs follow the switch of likes.
    assertEquals(Notification.Kind.HUG, Notification.Kind.of("hug"))
    val alerts = Alerts.newAlerts(listOf(notification("n2", "hug", 2), notification("n1", "follow", 1)), "n1", setOf(Notification.Kind.FAVOURITE))
    assertEquals(Notification.Kind.HUG, alerts.single().kind)
  }

  @Test fun alertTexts() {
    val mention = Alerts.alert(notification("n1", "mention", 1))
    assertEquals("Faghy", mention.name)
    assertEquals("Tè o caffè?", mention.body)
    assertEquals("@faghy", Alerts.alert(notification("n2", "follow", 1)).body)
  }

  @Test fun groupNotifications() {
    val json = Fixtures.notification
      .replace("\"type\":\"mention\"", "\"type\":\"group_invite\"")
      .replaceFirst("\"account\"", "\"group\":{\"id\":\"g1\",\"handle\":\"club\",\"name\":\"Club\",\"privacy\":\"private\",\"avatar_url\":null},\"account\"")
    val invite = Client.json.decodeFromString(Notification.serializer(), json).copy(status = null)
    assertEquals(Notification.Kind.GROUP_INVITE, invite.type)
    assertTrue(invite.type.isGroup)
    val alert = Alerts.alert(invite)
    assertEquals("Club", alert.body)
    assertEquals("g1", alert.groupId)
    assertEquals("group-g1", alert.threadId)
    // Approved and rejected posts follow the switch of pending ones.
    assertEquals(Notification.Kind.GROUP_POST_PENDING, Notification.Kind.of("group_post_rejected").setting)
    assertTrue(Notification.Kind.GROUP_POST_PENDING in Alerts.defaultKinds)
    assertEquals(7, Notification.Kind.extraTypesQuery.size)
    assertTrue(Notification.Kind.extraTypesQuery.all { it.first == "include_types[]" })
  }

  @Test fun webLinksLeaveOutMentionsAndHashtags() {
    val content = "<p><a href=\\\"https://app.disbigle.com/tags/caffe\\\">#caffe</a> <a href=\\\"https://example.com/a\\\">example.com/a</a> <a href=\\\"https://example.com/a\\\">again</a> <a href=\\\"https://w.org\\\">w</a></p>"
    val status = Client.json.decodeFromString(Status.serializer(), Fixtures.status.replace("<p>Tè o caffè?</p>", content))
    assertEquals(listOf("https://example.com/a", "https://w.org"), status.webLinks())
  }

  @Test fun profileFormSendsEveryFieldSlot() {
    val account = Client.json.decodeFromString(
      CredentialAccount.serializer(),
      """{"id":"1","display_name":"Faghy","note":"<p>Ciao</p>","locked":true,"bot":false,"discoverable":true,"source":{"note":"Ciao","fields":[{"name":"Sito","value":"faghy.it"}],"language":"it","follow_requests_count":2}}""",
    )
    val draft = ProfileDraft(account)
    assertEquals("Ciao", draft.note)
    assertEquals(listOf(Account.Field("Sito", "faghy.it")), draft.fields)
    assertEquals(2, account.source?.followRequestsCount)
    val parts = draft.copy(fields = emptyList()).parts.associate { it.name to it.value }
    assertEquals("", parts["fields_attributes[0][name]"])
    assertTrue(parts.containsKey("fields_attributes[3][value]"))
    assertEquals("true", parts["locked"])
    assertEquals("it", parts["source[language]"])
    assertFalse(parts.containsKey("avatar"))
  }
}

inline fun <reified E : Throwable> assertThrows(block: () -> Unit) {
  try {
    block()
  } catch (e: Throwable) {
    if (e is E) return
    throw AssertionError("expected ${E::class.simpleName}, got $e")
  }
  throw AssertionError("expected ${E::class.simpleName}")
}

object Fixtures {
  val account = """
    {"id":"0192a000-0000-7000-8000-000000000001","username":"faghy","acct":"faghy",
    "display_name":"Faghy","locked":false,"bot":false,"discoverable":true,"indexable":true,
    "group":false,"noindex":false,"hide_collections":false,"created_at":"2026-10-11T20:40:00.000Z",
    "note":"<p>Sistemista</p>","url":"https://app.disbigle.com/@faghy","uri":"https://app.disbigle.com/users/faghy",
    "avatar":"https://app.disbigle.com/media/a.webp","avatar_static":"https://app.disbigle.com/media/a.webp",
    "header":"https://app.disbigle.com/headers/original/missing.png","header_static":"https://app.disbigle.com/headers/original/missing.png",
    "followers_count":3,"following_count":5,"statuses_count":10,"last_status_at":"2026-10-21",
    "emojis":[],"roles":[],"fields":[{"name":"Sito","value":"<a href=\"https://faghy.it\">faghy.it</a>","verified_at":null}]}
  """.trimIndent()

  val status = """
    {"id":"0192a000-0000-7000-8000-0000000000aa","uri":"https://app.disbigle.com/users/faghy/statuses/aa",
    "url":"https://app.disbigle.com/@faghy/aa","created_at":"2026-10-21T10:00:00.000Z",
    "edited_at":"2026-10-21T10:05:00.000Z","account":$account,"content":"<p>Tè o caffè?</p>",
    "visibility":"public","sensitive":false,"spoiler_text":"",
    "media_attachments":[{"id":"m1","type":"image","url":"https://app.disbigle.com/media/x.webp",
    "preview_url":"https://app.disbigle.com/media/x-small.webp","remote_url":null,"preview_remote_url":null,
    "text_url":null,"meta":{"original":{"width":800,"height":400,"size":"800x400","aspect":2}},
    "description":"Una tazza","blurhash":null}],
    "application":null,"mentions":[],"tags":[{"name":"caffe","url":"https://app.disbigle.com/tags/caffe","history":[]}],
    "emojis":[],"reblogs_count":1,"favourites_count":2,"replies_count":0,"in_reply_to_id":null,
    "in_reply_to_account_id":null,"reblog":null,
    "poll":{"id":"p1","expires_at":"2026-10-22T10:00:00.000Z","expired":false,"multiple":false,
    "votes_count":4,"voters_count":4,"options":[{"title":"Tè","votes_count":3},{"title":"Caffè","votes_count":1}],
    "emojis":[],"voted":true,"own_votes":[0]},
    "card":null,"language":"it","favourited":true,"reblogged":false,"muted":false,"bookmarked":false,"pinned":false}
  """.trimIndent()

  fun reblog(original: String) = """
    {"id":"0192a000-0000-7000-8000-0000000000bb","uri":"u","url":null,"created_at":"2026-10-21T11:00:00Z",
    "edited_at":null,"account":$account,"content":"","visibility":"public","sensitive":false,
    "spoiler_text":"","media_attachments":[],"application":null,"mentions":[],"tags":[],"emojis":[],
    "reblogs_count":0,"favourites_count":0,"replies_count":0,"in_reply_to_id":null,
    "in_reply_to_account_id":null,"reblog":$original,"poll":null,"card":null,"language":null}
  """.trimIndent()

  val notification = """
    {"id":"n1","type":"mention","group_key":"n1","created_at":"2026-10-21T10:00:00.000Z",
    "account":$account,"status":$status}
  """.trimIndent()
}
