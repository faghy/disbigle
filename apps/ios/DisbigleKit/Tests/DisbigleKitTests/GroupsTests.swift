import Foundation
import XCTest

@testable import DisbigleKit

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

final class GroupsTests: XCTestCase {
  static let group = """
    {"id":"g1","handle":"club","name":"Book club","privacy":"private","avatar_url":null,
    "description":"Books","header_url":null,"url":"https://app.disbigle.com/groups/club",
    "members_count":3,"created_at":"2026-12-01T10:00:00.000Z",
    "membership":{"role":"moderator","state":"member"},"requests_count":2,
    "join_approval":false,"post_approval":true,"pending_posts_count":1}
    """

  func testDecodesGroupsAndPostsInThem() throws {
    let group = try Client.decoder.decode(SocialGroup.self, from: Data(Self.group.utf8))
    XCTAssertEqual(group.handle, "club")
    XCTAssertEqual(group.privacy, .private)
    XCTAssertTrue(group.isMember)
    XCTAssertTrue(group.canModerate)
    XCTAssertTrue(group.joinNeedsApproval)
    XCTAssertEqual(group.requestsCount, 2)

    let outsider = Self.group
      .replacingOccurrences(of: "{\"role\":\"moderator\",\"state\":\"member\"}", with: "null")
      .replacingOccurrences(of: "\"requests_count\":2", with: "\"requests_count\":null")
    let seen = try Client.decoder.decode(SocialGroup.self, from: Data(outsider.utf8))
    XCTAssertFalse(seen.isMember)
    XCTAssertFalse(seen.canModerate)
    XCTAssertNil(seen.requestsCount)

    let inGroup = String(Fixtures.status.dropLast()) + """
      ,"group":{"id":"g1","handle":"club","name":"Book club","privacy":"private","avatar_url":null},
      "pending_approval":true}
      """
    let status = try Client.decoder.decode(Status.self, from: Data(inGroup.utf8))
    XCTAssertEqual(status.group?.name, "Book club")
    XCTAssertEqual(status.pendingApproval, true)
    let plain = try Client.decoder.decode(Status.self, from: Data(Fixtures.status.utf8))
    XCTAssertNil(plain.group)

    let member = """
      [{"account":\(Fixtures.account),"role":"member","state":"requested","created_at":"2026-12-02T10:00:00Z"}]
      """
    let members = try Client.decoder.decode([GroupMember].self, from: Data(member.utf8))
    XCTAssertEqual(members.first?.state, .requested)
    XCTAssertEqual(members.first?.id, members.first?.account.id)
  }

  func testDrafts() {
    XCTAssertEqual(GroupDraft.handle(from: "Caffè & Libri!"), "caffe_libri")
    XCTAssertTrue(GroupDraft(name: "Club", handle: "club_1").isValid)
    XCTAssertFalse(GroupDraft(name: " ", handle: "club").isValid)
    XCTAssertFalse(GroupDraft(name: "Club", handle: "no spaces").isValid)
    XCTAssertFalse(GroupDraft(name: "Club", handle: String(repeating: "a", count: 31)).isValid)

    let post = PostDraft(text: "Ciao", visibility: .private, aspectIds: ["a1"], indexable: true, groupId: "g1")
    XCTAssertEqual(post.json["group_id"].map(string), "g1")
    XCTAssertEqual(post.json["visibility"].map(string), "public")
    XCTAssertNil(post.json["aspect_ids"])
    XCTAssertNil(post.json["indexable"])
    XCTAssertNil(PostDraft(text: "Ciao").json["group_id"])
  }

  func testGroupRequests() async throws {
    let log = RequestLog()
    let session = StubProtocol.session { request in
      let path = request.url?.path ?? ""
      log.add("\(request.httpMethod ?? "") \(path)\(request.url?.query.map { "?\($0)" } ?? "")")
      switch (request.httpMethod, path) {
      case ("GET", "/api/v1/groups"): return (200, "[\(GroupsTests.group)]", [:])
      case ("GET", "/api/v1/groups/g1/timeline"): return (200, "[\(Fixtures.status)]", [:])
      case ("GET", "/api/v1/groups/g1/members"): return (200, "[]", [:])
      case ("POST", "/api/v1/groups/secret/leave"): return (200, "{}", [:])
      case (_, "/api/v1/groups/g1/members/a1/approve"), (_, "/api/v1/groups/g1/members/a1/reject"):
        return (200, "{}", [:])
      default: return (200, GroupsTests.group, [:])
      }
    }
    let client = Client(server: URL(string: "https://x.test")!, token: "t", session: session)
    let mine = try await client.groups(.mine)
    XCTAssertEqual(mine.map(\.id), ["g1"])
    _ = try await client.groups(.discover, matching: "book")
    _ = try await client.group("club")
    _ = try await client.createGroup(GroupDraft(name: "Club", handle: "club"))
    let timeline = try await client.groupTimeline("g1")
    XCTAssertEqual(timeline.items.count, 1)
    _ = try await client.joinGroup("g1")
    let stillSeen = try await client.leaveGroup("g1")
    XCTAssertEqual(stillSeen?.id, "g1")
    let gone = try await client.leaveGroup("secret")
    XCTAssertNil(gone)
    _ = try await client.groupMembers("g1", state: .requested)
    try await client.answerJoinRequest(in: "g1", from: "a1", approve: true)
    try await client.answerJoinRequest(in: "g1", from: "a1", approve: false)
    XCTAssertEqual(log.lines, [
      "GET /api/v1/groups?scope=mine",
      "GET /api/v1/groups?scope=discover&q=book",
      "GET /api/v1/groups/club",
      "POST /api/v1/groups",
      "GET /api/v1/groups/g1/timeline",
      "POST /api/v1/groups/g1/join",
      "POST /api/v1/groups/g1/leave",
      "POST /api/v1/groups/secret/leave",
      "GET /api/v1/groups/g1/members?state=requested",
      "POST /api/v1/groups/g1/members/a1/approve",
      "POST /api/v1/groups/g1/members/a1/reject",
    ])
  }

  private func string(_ value: JSONValue) -> String? {
    if case .string(let s) = value { return s }
    return nil
  }
}

final class DiscoveryTests: XCTestCase {
  static let filter = """
    {"id":"f1","title":"spoiler","context":["home","account","notifications"],"expires_at":null,
    "filter_action":"hide","keywords":[{"id":"f1","keyword":"spoiler","whole_word":true}],"statuses":[]}
    """

  static let scheduled = """
    {"id":"s1","scheduled_at":"2026-12-24T09:00:00.000Z","params":{"text":"Auguri!","poll":null,
    "media_ids":null,"sensitive":false,"spoiler_text":null,"visibility":"public","in_reply_to_id":null,
    "language":null,"scheduled_at":null,"application_id":null,"idempotency":null,"with_rate_limit":false},
    "media_attachments":[]}
    """

  func testDecodes() throws {
    let word = try Client.decoder.decode(MutedWord.self, from: Data(Self.filter.utf8))
    XCTAssertEqual(word.phrase, "spoiler")
    XCTAssertTrue(word.wholeWord)
    XCTAssertEqual(word.places, [.home, .notifications])
    XCTAssertNil(word.expiresAt)

    let post = try Client.decoder.decode(ScheduledStatus.self, from: Data(Self.scheduled.utf8))
    XCTAssertEqual(post.params.text, "Auguri!")
    XCTAssertEqual(post.params.visibility, .public)
    XCTAssertNil(post.params.spoilerText)

    let suggestions = try Client.decoder.decode(
      [FollowSuggestion].self,
      from: Data("[{\"source\":\"staff\",\"sources\":[\"featured\"],\"account\":\(Fixtures.account)}]".utf8))
    XCTAssertEqual(suggestions.first?.isStaffPick, true)
    XCTAssertEqual(suggestions.first?.account.acct, "faghy")
  }

  func testYouTubeAndLinks() {
    XCTAssertEqual(YouTubeLink.videoId(of: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1"), "dQw4w9WgXcQ")
    XCTAssertEqual(YouTubeLink.videoId(of: "https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ")
    XCTAssertEqual(YouTubeLink.videoId(of: "https://m.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ")
    XCTAssertNil(YouTubeLink.videoId(of: "https://example.com/watch?v=dQw4w9WgXcQ"))
    XCTAssertNil(YouTubeLink.videoId(of: "https://youtube.com/watch?v=short"))
    XCTAssertEqual(
      firstYouTubeLink(in: "<p><a href=\"https://x.test\">x</a> <a href=\"https://youtube.com/watch?v=dQw4w9WgXcQ&amp;t=2\">v</a></p>")?.videoId,
      "dQw4w9WgXcQ")
    XCTAssertNil(firstYouTubeLink(in: "<p>nothing</p>"))
    XCTAssertEqual(firstURL(in: "Look: https://disbigle.com/news). Nice"), "https://disbigle.com/news")
    XCTAssertNil(firstURL(in: "no links"))
  }

  func testRequests() async throws {
    let log = RequestLog()
    let session = StubProtocol.session { request in
      let path = request.url?.path ?? ""
      log.add("\(request.httpMethod ?? "") \(path)\(request.url?.query.map { "?\($0)" } ?? "")")
      switch (request.httpMethod, path) {
      case ("GET", "/api/v2/suggestions"): return (200, "[]", [:])
      case ("GET", "/api/v2/filters"): return (200, "[\(DiscoveryTests.filter)]", [:])
      case ("POST", "/api/v2/filters"): return (200, DiscoveryTests.filter, [:])
      case ("GET", "/api/v1/scheduled_statuses"): return (200, "[\(DiscoveryTests.scheduled)]", [:])
      case ("POST", "/api/v1/statuses"): return (200, DiscoveryTests.scheduled, [:])
      case ("GET", "/api/v1/link_preview"):
        return (200, "{\"card\":{\"url\":\"https://x.test/a\",\"title\":\"A\",\"description\":\"\",\"type\":\"link\",\"provider_name\":\"X\",\"image\":null,\"width\":0,\"height\":0}}", [:])
      default: return (200, "{}", [:])
      }
    }
    let client = Client(server: URL(string: "https://x.test")!, token: "t", session: session)
    _ = try await client.suggestions(limit: 20)
    let words = try await client.mutedWords()
    XCTAssertEqual(words.map(\.id), ["f1"])
    _ = try await client.muteWord(" spoiler ", wholeWord: true, places: [.home, .notifications])
    try await client.unmuteWord("f1")
    let scheduled = try await client.schedule(PostDraft(text: "Auguri!"), at: Date(timeIntervalSince1970: 1_798_102_800))
    XCTAssertEqual(scheduled.id, "s1")
    _ = try await client.scheduledStatuses()
    try await client.cancelScheduled("s1")
    let card = try await client.linkPreview("https://x.test/a")
    XCTAssertEqual(card?.title, "A")
    XCTAssertEqual(client.youtubeThumbnail("dQw4w9WgXcQ").absoluteString, "https://x.test/api/v1/youtube/dQw4w9WgXcQ/thumbnail")
    XCTAssertEqual(log.lines, [
      "GET /api/v2/suggestions?limit=20",
      "GET /api/v2/filters",
      "POST /api/v2/filters",
      "DELETE /api/v2/filters/f1",
      "POST /api/v1/statuses",
      "GET /api/v1/scheduled_statuses",
      "DELETE /api/v1/scheduled_statuses/s1",
      "GET /api/v1/link_preview?url=https://x.test/a",
    ])
  }
}

final class GroupNotificationsTests: XCTestCase {
  private static func groupNotification(_ type: String, id: String = "gn1") -> String {
    """
    {"id":"\(id)","type":"\(type)","group_key":"\(id)","created_at":"2026-12-20T10:00:00.000Z",
    "account":\(Fixtures.account),"status":null,
    "group":{"id":"g1","handle":"cleitext","name":"Cleitext","privacy":"public","avatar_url":null}}
    """
  }

  func testGroupNotificationsDecodeWithTheirGroup() throws {
    let invite = try Client.decoder.decode(
      DisbigleKit.Notification.self, from: Data(Self.groupNotification("group_invite").utf8))
    XCTAssertEqual(invite.type, .groupInvite)
    XCTAssertTrue(invite.type.isGroup)
    XCTAssertEqual(invite.group?.id, "g1")
    XCTAssertEqual(invite.group?.name, "Cleitext")
    let plain = try Client.decoder.decode(
      DisbigleKit.Notification.self, from: Data(Fixtures.notification.utf8))
    XCTAssertNil(plain.group)
    XCTAssertFalse(plain.type.isGroup)
  }

  func testGroupAlertsTextsAndSwitch() throws {
    func decode(_ type: String, _ id: String) throws -> DisbigleKit.Notification {
      try Client.decoder.decode(
        DisbigleKit.Notification.self, from: Data(Self.groupNotification(type, id: id).utf8))
    }
    let invite = Alerts.alert(for: try decode("group_invite", "gn1"))
    XCTAssertEqual(invite.title, "Faghy invited you to Cleitext")
    XCTAssertEqual(invite.body, "Cleitext")
    XCTAssertEqual(invite.groupId, "g1")
    XCTAssertEqual(invite.threadId, "group-g1")
    XCTAssertEqual(Alerts.alert(for: try decode("group_request", "gn2")).title, "Faghy asked to join Cleitext")
    XCTAssertEqual(Alerts.alert(for: try decode("group_accepted", "gn3")).title, "You joined Cleitext")
    XCTAssertEqual(
      Alerts.alert(for: try decode("group_post_rejected", "gn4")).title,
      "Your post in Cleitext was not approved")
    // One switch for every group notification.
    XCTAssertTrue(Alerts.isOn(.groupPostPending, in: [.groupInvite]))
    XCTAssertFalse(Alerts.isOn(.groupRequest, in: [.mention]))
    XCTAssertEqual(Alerts.label(for: .groupInvite), "Groups: invitations, requests and posts to approve")
    let list = [try decode("group_request", "gn9"), try decode("group_invite", "gn8")]
    XCTAssertEqual(Alerts.newAlerts(in: list, after: "gn0", kinds: [.groupInvite]).count, 2)
    XCTAssertTrue(Alerts.newAlerts(in: list, after: "gn0", kinds: [.mention]).isEmpty)
  }

  func testNotificationsAskForGroupTypesOnce() async throws {
    let log = RequestLog()
    let session = StubProtocol.session { request in
      log.add(request.url?.query ?? "")
      return (200, "[\(Self.groupNotification("group_invite"))]", [:])
    }
    let client = Client(server: URL(string: "https://x.test")!, token: "t", session: session)
    let page = try await client.notifications(query: [URLQueryItem(name: "limit", value: "30")])
    XCTAssertEqual(page.items.first?.type, .groupInvite)
    _ = try await client.notifications(query: DisbigleKit.Notification.groupTypesQuery)
    let first = log.lines[0]
    XCTAssertTrue(first.hasPrefix("limit=30&"))
    for kind in DisbigleKit.Notification.Kind.groupKinds {
      XCTAssertTrue(first.contains("include_types%5B%5D=\(kind.rawValue)") || first.contains("include_types[]=\(kind.rawValue)"))
    }
    // Asked already: not repeated.
    XCTAssertEqual(log.lines[1].components(separatedBy: "group_invite").count, 2)
  }

  func testWebLinksLeaveOutMentionsAndHashtags() {
    let html = """
      <p><span class="h-card"><a href="https://x.test/@ana" class="u-url mention">@<span>ana</span></a></span> \
      guarda <a href="https://example.com/a?x=1&amp;y=2" rel="nofollow"><span class="invisible">https://</span>example.com/a</a> \
      e <a href="https://x.test/tags/k-pop" class="mention hashtag" rel="tag">#<span>k-pop</span></a> \
      e ancora <a href="https://example.com/a?x=1&amp;y=2">qui</a> <a href="mailto:a@b.c">mail</a></p>
      """
    XCTAssertEqual(RichText.webLinks(html).map(\.absoluteString), ["https://example.com/a?x=1&y=2"])
  }
}
