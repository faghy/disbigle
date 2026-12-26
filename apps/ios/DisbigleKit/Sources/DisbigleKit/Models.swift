import Foundation

// Entities of the Mastodon-compatible API (https://docs.joinmastodon.org/entities/), as
// Disbigle produces them. Decoded with `convertFromSnakeCase`; fields that other servers or
// older versions may leave out are optional.

public struct Account: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let username: String
  public let acct: String
  public let displayName: String
  public let locked: Bool
  public let bot: Bool
  public let createdAt: Date
  public let note: String
  public let url: String
  public let avatar: String
  public let header: String
  public let followersCount: Int
  public let followingCount: Int
  public let statusesCount: Int
  public let fields: [Field]

  public struct Field: Codable, Hashable, Sendable {
    public var name: String
    public var value: String

    public init(name: String, value: String) {
      self.name = name
      self.value = value
    }
  }

  /** The display name, or the username when there is none. */
  public var name: String { displayName.isEmpty ? username : displayName }

  /** A header that is a real image (the API sends a placeholder when there is none). */
  public var headerURL: URL? {
    Self.isPlaceholder(header) ? nil : URL(string: header)
  }

  /** An avatar the person chose (nil for the server's default picture). */
  public var avatarURL: URL? {
    Self.isPlaceholder(avatar) ? nil : URL(string: avatar)
  }

  /** An account of the server the app is signed in to (`acct` has no domain). */
  public var isLocal: Bool { !acct.contains("@") }

  /** Initials for a picture-less avatar. */
  public var initials: String {
    let words = name.split(whereSeparator: { $0 == " " || $0 == "_" || $0 == "." }).prefix(2)
    return words.compactMap(\.first).map { String($0).uppercased() }.joined()
  }

  /** Default pictures of Disbigle (`/assets/user/default.png`, `missing-header.png`) and Mastodon (`missing.png`). */
  static func isPlaceholder(_ url: String) -> Bool {
    url.isEmpty || url.hasSuffix("/missing.png") || url.hasSuffix("/missing-header.png")
      || url.hasSuffix("/assets/user/default.png")
  }
}

public enum Visibility: String, Codable, CaseIterable, Sendable {
  case `public`, unlisted, `private`, direct
}

public struct MediaAttachment: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let type: Kind
  public let url: String
  public let previewUrl: String?
  public let description: String?
  public let blurhash: String?
  public let meta: Meta?

  public enum Kind: String, Codable, Sendable {
    case image, gifv, video, audio, unknown

    public init(from decoder: Decoder) throws {
      let raw = try decoder.singleValueContainer().decode(String.self)
      self = Kind(rawValue: raw) ?? .unknown
    }
  }

  public struct Meta: Codable, Hashable, Sendable {
    public let original: Size?
  }

  public struct Size: Codable, Hashable, Sendable {
    public let width: Int?
    public let height: Int?
  }

  /** Width / height of the original, when known. */
  public var aspectRatio: Double? {
    guard let w = meta?.original?.width, let h = meta?.original?.height, w > 0, h > 0 else {
      return nil
    }
    return Double(w) / Double(h)
  }
}

public struct Mention: Codable, Hashable, Sendable {
  public let id: String
  public let username: String
  public let acct: String
  public let url: String
}

public struct Tag: Codable, Hashable, Sendable {
  public let name: String
  public let url: String
  /** Whether you follow it (only when the hashtag itself was asked for). */
  public var following: Bool? = nil
  /** Whether you hid it from everyone (Disbigle extension, as `following`). */
  public var hidden: Bool? = nil
}

/** A hashtag hidden from your timelines: from everyone (`account` nil) or from one account (Disbigle extension). */
public struct HiddenTag: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let account: Account?
}

public struct Poll: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let expiresAt: Date?
  public let expired: Bool
  public let multiple: Bool
  public let votesCount: Int
  public let votersCount: Int?
  public let options: [Option]
  public let voted: Bool?
  public let ownVotes: [Int]?

  public struct Option: Codable, Hashable, Sendable {
    public let title: String
    public let votesCount: Int?
  }

  /** Share of the votes for an option, 0...1. */
  public func share(of option: Option) -> Double {
    let total = multiple ? (votersCount ?? votesCount) : votesCount
    guard total > 0, let votes = option.votesCount else { return 0 }
    return Double(votes) / Double(total)
  }
}

public final class Status: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let uri: String
  public let url: String?
  public let createdAt: Date
  public let editedAt: Date?
  public let account: Account
  public let content: String
  public let visibility: Visibility
  public let sensitive: Bool
  public let spoilerText: String
  public let mediaAttachments: [MediaAttachment]
  public let mentions: [Mention]
  public let tags: [Tag]
  public let reblogsCount: Int
  /** Hearts and hugs together. */
  public let favouritesCount: Int
  /** How many of the likes are hugs (Disbigle extension; nil on servers without hugs). */
  public let hugsCount: Int?
  public let repliesCount: Int
  public let inReplyToId: String?
  public let inReplyToAccountId: String?
  public let reblog: Status?
  public let poll: Poll?
  /** Preview of the first link (title, description, image stored on the server). */
  public let card: Card?
  public let language: String?
  /** An "Internet" post: public, and search engines may index it (Disbigle extension). */
  public let indexable: Bool?
  /** The group the post was written in (Disbigle extension). */
  public let group: GroupSummary?
  /** In a group that approves posts: waiting for a moderator (Disbigle extension). */
  public let pendingApproval: Bool?
  public let favourited: Bool?
  /** Your like is a hug: `favourited` is true too (Disbigle extension). */
  public let hugged: Bool?
  public let reblogged: Bool?
  public let bookmarked: Bool?
  public let pinned: Bool?

  public static func == (lhs: Status, rhs: Status) -> Bool {
    lhs.id == rhs.id && lhs.editedAt == rhs.editedAt && lhs.favourited == rhs.favourited
      && lhs.reblogged == rhs.reblogged && lhs.bookmarked == rhs.bookmarked
      && lhs.hugged == rhs.hugged && lhs.hugsCount == rhs.hugsCount
      && lhs.favouritesCount == rhs.favouritesCount && lhs.reblogsCount == rhs.reblogsCount
      && lhs.repliesCount == rhs.repliesCount && lhs.poll == rhs.poll
      && lhs.reblog == rhs.reblog
  }

  public func hash(into hasher: inout Hasher) { hasher.combine(id) }

  /** The post to show: the original of a reblog, or this one. */
  public var shown: Status { reblog ?? self }

  /** Your like is a heart, not a hug. */
  public var hearted: Bool { favourited == true && hugged != true }

  /** The likes that are hearts. */
  public var heartsCount: Int { max(favouritesCount - (hugsCount ?? 0), 0) }
}

public struct StatusContext: Codable, Sendable {
  public let ancestors: [Status]
  public let descendants: [Status]
}

public struct Notification: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let type: Kind
  public let createdAt: Date
  public let account: Account
  public let status: Status?
  /** Disbigle: the group of a group notification. */
  public let group: GroupSummary?
  /** Already read, on the web or in an app (Disbigle extension). */
  public let read: Bool?

  /** Still to read; `marker` is the read position, for servers that don't say it one by one. */
  public func isUnread(marker: String?) -> Bool {
    if let read { return !read }
    return marker.map { id > $0 } ?? true
  }

  public enum Kind: String, Codable, Sendable {
    case mention, status, reblog, follow, followRequest = "follow_request", favourite, poll, update
    /** A hug, for apps that ask (`Notification.extraTypesQuery`): a favourite for the others. */
    case hug
    // Disbigle groups: sent only to apps that ask for them (`Notification.extraTypesQuery`).
    case groupRequest = "group_request"
    case groupInvite = "group_invite"
    case groupAccepted = "group_accepted"
    case groupPostPending = "group_post_pending"
    case groupPostApproved = "group_post_approved"
    case groupPostRejected = "group_post_rejected"
    case unknown

    public init(from decoder: Decoder) throws {
      let raw = try decoder.singleValueContainer().decode(String.self)
      self = Kind(rawValue: raw) ?? .unknown
    }

    public static let groupKinds: [Kind] = [
      .groupRequest, .groupInvite, .groupAccepted, .groupPostPending, .groupPostApproved,
      .groupPostRejected,
    ]

    public var isGroup: Bool { Self.groupKinds.contains(self) }
  }

  /**
   * Asks Disbigle for the group notifications and the hugs too: Mastodon has no such types, so
   * the server sends them only to apps that name them.
   */
  public static let extraTypesQuery: [URLQueryItem] = (Kind.groupKinds + [.hug]).map {
    URLQueryItem(name: "include_types[]", value: $0.rawValue)
  }
}

/** A link preview, as Mastodon's PreviewCard. */
public struct Card: Codable, Hashable, Sendable {
  public let url: String
  public let title: String
  public let description: String
  public let providerName: String?
  public let image: String?
  public let width: Int?
  public let height: Int?

  /** The site's name, or its domain. */
  public var site: String {
    if let providerName, !providerName.isEmpty { return providerName }
    let host = URL(string: url)?.host() ?? ""
    return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
  }
}

/** One conversation as a chat (Disbigle extension): messages newest first, who saw what, who is around. */
public struct ChatPage: Codable, Sendable {
  public let id: String
  public let accounts: [Account]
  public let messages: [Status]
  public let seen: [Seen]
  /** Account id → `online`, `away` or `busy`, for those who share it. */
  public let presence: [String: String]

  public struct Seen: Codable, Hashable, Sendable {
    public let accountId: String
    public let lastReadId: String
  }
}

public struct Conversation: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let unread: Bool
  public let accounts: [Account]
  public let lastStatus: Status?
}

public struct Relationship: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let following: Bool
  public let followedBy: Bool
  public let requested: Bool
  public let blocking: Bool
  public let muting: Bool
  /** Whether their reshares show in the home (nil: the server does not say). */
  public let showingReblogs: Bool?
}

/** An aspect, presented by the API as a list. */
public struct AspectList: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let title: String
}

public struct SearchResults: Codable, Sendable {
  public let accounts: [Account]
  public let statuses: [Status]
  public let hashtags: [Tag]
}

public struct Instance: Codable, Sendable {
  public let domain: String
  public let title: String
  public let description: String
  public let configuration: Configuration?

  public struct Configuration: Codable, Sendable {
    public let statuses: Statuses?
    public let translation: Translation?
  }

  public struct Translation: Codable, Sendable {
    public let enabled: Bool
  }

  public struct Statuses: Codable, Sendable {
    public let maxCharacters: Int?
    public let maxMediaAttachments: Int?
  }

  public var maxCharacters: Int { configuration?.statuses?.maxCharacters ?? 5000 }
  public var maxMediaAttachments: Int { configuration?.statuses?.maxMediaAttachments ?? 4 }
  /** The server has a translation service. */
  public var translationEnabled: Bool { configuration?.translation?.enabled ?? false }
}

/** An app registered with a server (`POST /api/v1/apps`). */
public struct RegisteredApp: Codable, Sendable {
  public let clientId: String
  public let clientSecret: String

  public init(clientId: String, clientSecret: String) {
    self.clientId = clientId
    self.clientSecret = clientSecret
  }
}

public struct Token: Codable, Sendable {
  public let accessToken: String
  public let scope: String?
}
