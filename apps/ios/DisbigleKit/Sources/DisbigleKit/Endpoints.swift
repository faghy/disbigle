import Foundation

public enum Timeline: Hashable, Sendable {
  case home
  /** Public posts of this server. */
  case local
  /** Public posts of every server this one knows. */
  case federated
  case tag(String)
  /** An aspect (a list in the API). */
  case aspect(String)

  var path: String {
    switch self {
    case .home: "api/v1/timelines/home"
    case .local, .federated: "api/v1/timelines/public"
    case .tag(let name): "api/v1/timelines/tag/\(name)"
    case .aspect(let id): "api/v1/timelines/list/\(id)"
    }
  }

  var query: [URLQueryItem] {
    self == .local ? [URLQueryItem(name: "local", value: "true")] : []
  }
}

/** What a new post (or an edit) contains. */
public struct PostDraft: Sendable {
  public var text: String
  public var visibility: Visibility
  public var spoilerText: String
  public var sensitive: Bool
  public var inReplyToId: String?
  public var mediaIds: [String]
  public var poll: PollDraft?
  /** Aspects to share with (Disbigle extension; the visibility is then `private`). */
  public var aspectIds: [String]
  /** "Internet": a public post search engines may index (Disbigle extension). */
  public var indexable: Bool
  /** A post in a group, which decides who reads it (Disbigle extension). */
  public var groupId: String?
  /** Editing: opens the post to more people, public or unlisted (Disbigle extension). Nil leaves its audience alone. */
  public var openTo: Visibility?

  public init(
    text: String = "", visibility: Visibility = .public, spoilerText: String = "",
    sensitive: Bool = false, inReplyToId: String? = nil, mediaIds: [String] = [],
    poll: PollDraft? = nil, aspectIds: [String] = [], indexable: Bool = false,
    groupId: String? = nil
  ) {
    self.groupId = groupId
    self.text = text
    self.visibility = visibility
    self.spoilerText = spoilerText
    self.sensitive = sensitive
    self.inReplyToId = inReplyToId
    self.mediaIds = mediaIds
    self.poll = poll
    self.aspectIds = aspectIds
    self.indexable = indexable
  }

  public struct PollDraft: Sendable, Equatable {
    public var options: [String]
    public var expiresIn: Int
    public var multiple: Bool

    public init(options: [String], expiresIn: Int, multiple: Bool) {
      self.options = options
      self.expiresIn = expiresIn
      self.multiple = multiple
    }
  }

  var json: [String: JSONValue] {
    var body: [String: JSONValue] = [
      "status": .string(text),
      "spoiler_text": .string(spoilerText),
      "sensitive": .bool(sensitive),
      "media_ids": .array(mediaIds.map(JSONValue.string)),
    ]
    if aspectIds.isEmpty {
      body["visibility"] = .string(visibility.rawValue)
    } else {
      body["visibility"] = "limited"
      body["aspect_ids"] = .array(aspectIds.map(JSONValue.string))
    }
    if let groupId {
      // The group decides who reads it: no audience of its own.
      body["group_id"] = .string(groupId)
      body["visibility"] = "public"
      body.removeValue(forKey: "aspect_ids")
    } else if indexable && aspectIds.isEmpty && visibility == .public {
      body["indexable"] = .bool(true)
    }
    if let inReplyToId { body["in_reply_to_id"] = .string(inReplyToId) }
    if let poll {
      body["poll"] = .object([
        "options": .array(poll.options.map(JSONValue.string)),
        "expires_in": .int(poll.expiresIn),
        "multiple": .bool(poll.multiple),
      ])
    }
    return body
  }

  /** The body of an edit: who reads the post stays as it is, unless `openTo` widens it. */
  var editJSON: [String: JSONValue] {
    var body = json
    for key in ["visibility", "in_reply_to_id", "aspect_ids", "group_id", "indexable"] {
      body.removeValue(forKey: key)
    }
    if let openTo {
      body["disbigle_visibility"] = .string(openTo.rawValue)
      body["indexable"] = .bool(indexable && openTo == .public)
    }
    return body
  }
}

extension Client {
  // MARK: Timelines and posts

  public func timeline(_ timeline: Timeline, query: [URLQueryItem] = []) async throws -> Page<Status> {
    try await page(timeline.path, query: timeline.query + query)
  }

  public func status(_ id: String) async throws -> Status {
    try await get("api/v1/statuses/\(id)")
  }

  public func context(of id: String) async throws -> StatusContext {
    try await get("api/v1/statuses/\(id)/context")
  }

  public enum Action: String, Sendable {
    case favourite, hug, unfavourite, reblog, unreblog, bookmark, unbookmark, pin, unpin
  }

  /**
   * Likes, hugs, reshares, bookmarks or pins a post (or undoes it); returns the updated post.
   * A hug and a heart replace each other, and `unfavourite` takes back either.
   */
  public func act(_ action: Action, on id: String) async throws -> Status {
    try await call("POST", "api/v1/statuses/\(id)/\(action.rawValue)", query: action == .favourite ? [Self.heartsOnly] : [])
  }

  /** Disbigle extension: a heart also in place of a hug, or only the hearts of a list. */
  private static let heartsOnly = URLQueryItem(name: "hug", value: "false")

  /** Who liked (with a heart), hugged or reshared a post. */
  public enum Reaction: String, CaseIterable, Hashable, Identifiable, Sendable {
    case likes = "favourited_by"
    case hugs = "hugged_by"
    case reshares = "reblogged_by"

    public var id: String { rawValue }
  }

  /** One page of the people who liked, hugged or reshared a post, latest first. */
  public func accounts(
    _ reaction: Reaction, on statusId: String, query: [URLQueryItem] = []
  ) async throws -> Page<Account> {
    let only = reaction == .likes ? query.filter { $0.name != "hug" } + [Self.heartsOnly] : query
    return try await page("api/v1/statuses/\(statusId)/\(reaction.rawValue)", query: only)
  }

  public func publish(_ draft: PostDraft, idempotencyKey: String = UUID().uuidString) async throws -> Status {
    var request = try request("POST", "api/v1/statuses", body: .json(draft.json))
    request.setValue(idempotencyKey, forHTTPHeaderField: "Idempotency-Key")
    let (data, _) = try await send(request)
    return try Self.decoder.decode(Status.self, from: data)
  }

  /**
   * Edits a post. As on Mastodon the draft describes the whole post: attachments and a poll
   * left out are removed.
   */
  public func edit(_ id: String, _ draft: PostDraft) async throws -> Status {
    try await call("PUT", "api/v1/statuses/\(id)", body: .json(draft.editJSON))
  }

  /** The markdown source of one of your posts, to edit it. */
  public func source(of id: String) async throws -> String {
    struct Source: Decodable { let text: String }
    let source: Source = try await get("api/v1/statuses/\(id)/source")
    return source.text
  }

  public func delete(_ id: String) async throws {
    try await perform("DELETE", "api/v1/statuses/\(id)")
  }

  public func vote(in pollId: String, choices: [Int]) async throws -> Poll {
    try await call(
      "POST", "api/v1/polls/\(pollId)/votes",
      body: .json(["choices": .array(choices.map(JSONValue.int))]))
  }

  public func upload(
    _ data: Data, filename: String, mimeType: String, description: String = ""
  ) async throws -> MediaAttachment {
    var form = Multipart()
    if !description.isEmpty { form.add(name: "description", value: description) }
    form.add(name: "file", filename: filename, mimeType: mimeType, content: data)
    return try await call("POST", "api/v2/media", body: .multipart(form.finished()))
  }

  // MARK: Hiding (Disbigle extension)

  /** Hides someone else's post from your timelines, without unfollowing them. */
  public func hide(_ id: String) async throws {
    try await perform("POST", "api/v1/statuses/\(id)/hide")
  }

  public func unhide(_ id: String) async throws {
    try await perform("POST", "api/v1/statuses/\(id)/unhide")
  }

  public func tag(_ name: String) async throws -> Tag {
    try await get("api/v1/tags/\(name)")
  }

  public func hiddenTags() async throws -> [HiddenTag] {
    try await get("api/v1/hidden_tags")
  }

  /** Hides a hashtag from your timelines: everyone's posts with it, or only those of `accountId`. */
  public func hideTag(_ name: String, from accountId: String? = nil) async throws -> HiddenTag {
    var form = [URLQueryItem(name: "name", value: name)]
    if let accountId { form.append(URLQueryItem(name: "account_id", value: accountId)) }
    return try await call("POST", "api/v1/hidden_tags", body: .form(form))
  }

  public func unhideTag(_ id: String) async throws {
    try await perform("DELETE", "api/v1/hidden_tags/\(id)")
  }

  // MARK: Notifications and messages

  /** Notifications, newest first, groups and hugs included (see `Notification.extraTypesQuery`). */
  public func notifications(query: [URLQueryItem] = []) async throws -> Page<Notification> {
    let asked = Set(query.filter { $0.name == "include_types[]" }.compactMap(\.value))
    let extra = Notification.extraTypesQuery.filter { !asked.contains($0.value ?? "") }
    return try await page("api/v1/notifications", query: query + extra)
  }

  public func conversations(query: [URLQueryItem] = []) async throws -> Page<Conversation> {
    try await page("api/v1/conversations", query: query)
  }

  /** A page of a conversation's messages, newest first (`maxId` for older ones). */
  public func chat(_ id: String, maxId: String? = nil) async throws -> ChatPage {
    try await get(
      "api/v1/conversations/\(id)/messages",
      query: maxId.map { [URLQueryItem(name: "max_id", value: $0)] } ?? [])
  }

  /** The HTML a post's Markdown will have once published (rendered by the server). */
  public func previewPost(_ content: String) async throws -> String {
    struct Preview: Decodable { let html: String }
    let preview: Preview = try await call(
      "POST", "api/v1/disbigle/preview",
      body: .form([URLQueryItem(name: "content", value: content)]))
    return preview.html
  }

  /** Says the app is open; shown in chats only if you share your status. */
  public func presence(active: Bool) async throws {
    try await perform(
      "POST", "api/v1/disbigle/presence",
      body: .form([URLQueryItem(name: "active", value: active ? "true" : "false")]))
  }

  /** Why a post or account is reported (Mastodon's categories). */
  public enum ReportCategory: String, CaseIterable, Identifiable, Sendable {
    case spam, legal, violation, other
    public var id: String { rawValue }
  }

  /** Reports an account (and some of its posts) to the moderators of its server and of ours. */
  public func report(
    account accountId: String, statusIds: [String] = [], category: ReportCategory, comment: String
  ) async throws {
    var form = [
      URLQueryItem(name: "account_id", value: accountId),
      URLQueryItem(name: "category", value: category.rawValue),
      URLQueryItem(name: "comment", value: comment),
    ]
    form += statusIds.map { URLQueryItem(name: "status_ids[]", value: $0) }
    try await perform("POST", "api/v1/reports", body: .form(form))
  }

  /** Deletes a conversation for you only: the other people keep their copy. */
  public func delete(conversation id: String) async throws {
    try await perform("DELETE", "api/v1/conversations/\(id)")
  }

  public func markRead(conversation id: String) async throws {
    try await perform("POST", "api/v1/conversations/\(id)/read")
  }

  // MARK: Accounts

  public func me() async throws -> Account {
    try await get("api/v1/accounts/verify_credentials")
  }

  public func account(_ id: String) async throws -> Account {
    try await get("api/v1/accounts/\(id)")
  }

  public func statuses(of accountId: String, query: [URLQueryItem] = []) async throws -> Page<Status> {
    try await page("api/v1/accounts/\(accountId)/statuses", query: query)
  }

  public func relationship(with accountId: String) async throws -> Relationship? {
    let list: [Relationship] = try await get(
      "api/v1/accounts/relationships", query: [URLQueryItem(name: "id[]", value: accountId)])
    return list.first
  }

  public func follow(_ accountId: String) async throws -> Relationship {
    try await call("POST", "api/v1/accounts/\(accountId)/follow")
  }

  /** Shows or hides, in the home, what someone you follow reshares. */
  public func showReshares(_ show: Bool, of accountId: String) async throws -> Relationship {
    try await call("POST", "api/v1/accounts/\(accountId)/follow", body: .json(["reblogs": .bool(show)]))
  }

  public func unfollow(_ accountId: String) async throws -> Relationship {
    try await call("POST", "api/v1/accounts/\(accountId)/unfollow")
  }

  public func aspects() async throws -> [AspectList] {
    try await get("api/v1/lists")
  }

  public func search(_ query: String) async throws -> SearchResults {
    try await get(
      "api/v2/search",
      query: [URLQueryItem(name: "q", value: query), URLQueryItem(name: "resolve", value: "true")])
  }

  public func instance() async throws -> Instance {
    try await get("api/v2/instance")
  }
}
