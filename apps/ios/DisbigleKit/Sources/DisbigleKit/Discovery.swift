import Foundation

// Who to follow, muted words, scheduled posts and link previews.

/** Someone suggested to follow (`/api/v2/suggestions`). */
public struct FollowSuggestion: Codable, Hashable, Identifiable, Sendable {
  /** `staff`: chosen by the server's admins; `global`: active on the server. */
  public let source: String
  public let account: Account

  public var id: String { account.id }
  public var isStaffPick: Bool { source == "staff" }
}

/** A word or phrase whose posts are kept out of your timelines (a Mastodon filter, one keyword each). */
public struct MutedWord: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let title: String
  /** Where it applies: `home`, `account`, `public`, `notifications`, `thread`. */
  public let context: [String]
  public let expiresAt: Date?
  public let keywords: [Keyword]

  public struct Keyword: Codable, Hashable, Sendable {
    public let id: String
    public let keyword: String
    public let wholeWord: Bool
  }

  public var phrase: String { keywords.first?.keyword ?? title }
  public var wholeWord: Bool { keywords.first?.wholeWord ?? true }

  /** The places a word can be muted in, as offered on the web. */
  public enum Place: String, CaseIterable, Hashable, Identifiable, Sendable {
    /** Home, aspects and profiles. */
    case home
    /** This server's and the fediverse timelines. */
    case `public`
    case notifications
    /** Replies in threads. */
    case thread

    public var id: String { rawValue }
  }

  public var places: [Place] {
    Place.allCases.filter { context.contains($0.rawValue) }
  }
}

/** A post waiting to be published. */
public struct ScheduledStatus: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let scheduledAt: Date
  public let params: Params
  public let mediaAttachments: [MediaAttachment]

  public struct Params: Codable, Hashable, Sendable {
    public let text: String
    public let spoilerText: String?
    public let visibility: Visibility?
    public let inReplyToId: String?
  }
}

/** A YouTube video linked in a post or in the text being written. */
public struct YouTubeLink: Hashable, Sendable {
  public let url: String
  public let videoId: String

  /** The video id of a YouTube address (watch, youtu.be, shorts, embed, live), or nil. */
  public static func videoId(of address: String) -> String? {
    guard let components = URLComponents(string: address.replacingOccurrences(of: "&amp;", with: "&")),
      let host = components.host?.lowercased()
    else { return nil }
    let path = components.path
    let parts = path.split(separator: "/").map(String.init)
    let id: String?
    if host == "youtu.be" {
      id = parts.first
    } else if ["youtube.com", "youtube-nocookie.com"].contains(
      host.replacingOccurrences(of: "^(www|m|music)\\.", with: "", options: .regularExpression))
    {
      if path == "/watch" {
        id = components.queryItems?.first { $0.name == "v" }?.value
      } else if ["shorts", "embed", "live"].contains(parts.first ?? "") {
        id = parts.count > 1 ? parts[1] : nil
      } else {
        id = nil
      }
    } else {
      id = nil
    }
    guard let id, id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else {
      return nil
    }
    return id
  }

  public init?(url: String) {
    guard let id = Self.videoId(of: url) else { return nil }
    self.url = url
    self.videoId = id
  }
}

/** The first YouTube video linked in a post's HTML (they get no server card). */
public func firstYouTubeLink(in html: String) -> YouTubeLink? {
  guard let regex = try? NSRegularExpression(pattern: "href=\"([^\"]+)\"") else { return nil }
  let range = NSRange(html.startIndex..., in: html)
  for match in regex.matches(in: html, range: range) {
    guard let hrefRange = Range(match.range(at: 1), in: html) else { continue }
    let href = String(html[hrefRange]).replacingOccurrences(of: "&amp;", with: "&")
    if let link = YouTubeLink(url: href) { return link }
  }
  return nil
}

/** The first web address in text being written, for its preview. */
public func firstURL(in text: String) -> String? {
  guard let range = text.range(of: "https?://[^\\s<>\"]+", options: .regularExpression) else {
    return nil
  }
  var url = String(text[range])
  while let last = url.last, ".,)!?:;".contains(last) { url.removeLast() }
  return url
}

extension Client {
  // MARK: Who to follow

  public func suggestions(limit: Int = 40) async throws -> [FollowSuggestion] {
    try await get("api/v2/suggestions", query: [URLQueryItem(name: "limit", value: String(limit))])
  }

  // MARK: Muted words

  public func mutedWords() async throws -> [MutedWord] {
    try await get("api/v2/filters")
  }

  /** Mutes a word or phrase; `expiresIn` in seconds, nil for ever. */
  public func muteWord(
    _ phrase: String, wholeWord: Bool, places: [MutedWord.Place], expiresIn: Int? = nil
  ) async throws -> MutedWord {
    let trimmed = phrase.trimmingCharacters(in: .whitespacesAndNewlines)
    var body: [String: JSONValue] = [
      "title": .string(trimmed),
      "context": .array(places.map { .string($0.rawValue) }),
      "filter_action": "hide",
      "keywords_attributes": .array([
        .object(["keyword": .string(trimmed), "whole_word": .bool(wholeWord)])
      ]),
    ]
    if let expiresIn { body["expires_in"] = .int(expiresIn) }
    return try await call("POST", "api/v2/filters", body: .json(body))
  }

  public func unmuteWord(_ id: String) async throws {
    try await perform("DELETE", "api/v2/filters/\(id)")
  }

  // MARK: Scheduled posts

  /** Keeps a post to publish at `date` (from 5 minutes to 90 days from now). */
  public func schedule(
    _ draft: PostDraft, at date: Date, idempotencyKey: String = UUID().uuidString
  ) async throws -> ScheduledStatus {
    var body = draft.json
    body["scheduled_at"] = .string(date.formatted(.iso8601))
    var request = try request("POST", "api/v1/statuses", body: .json(body))
    request.setValue(idempotencyKey, forHTTPHeaderField: "Idempotency-Key")
    let (data, _) = try await send(request)
    return try Self.decoder.decode(ScheduledStatus.self, from: data)
  }

  public func scheduledStatuses() async throws -> [ScheduledStatus] {
    try await get("api/v1/scheduled_statuses")
  }

  public func cancelScheduled(_ id: String) async throws {
    try await perform("DELETE", "api/v1/scheduled_statuses/\(id)")
  }

  // MARK: Link previews

  /** The preview of a link while writing a post: the server reads the page, never the phone. */
  public func linkPreview(_ url: String) async throws -> Card? {
    struct Answer: Decodable { let card: Card? }
    let answer: Answer = try await get("api/v1/link_preview", query: [URLQueryItem(name: "url", value: url)])
    return answer.card
  }

  /** The thumbnail of a YouTube video, through the server (YouTube never sees who looks at it). */
  public func youtubeThumbnail(_ videoId: String) -> URL {
    server.appending(path: "api/v1/youtube/\(videoId)/thumbnail")
  }
}
