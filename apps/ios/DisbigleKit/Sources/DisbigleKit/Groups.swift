import Foundation

// Groups, a Disbigle extension of the Mastodon API (`/api/v1/groups`): Facebook-style groups
// with public, private and secret ones, admins, moderators and members.

public enum GroupPrivacy: String, Codable, CaseIterable, Hashable, Sendable {
  /** Anyone reads it; anyone joins (or asks, if the group approves new members). */
  case `public`
  /** Anyone finds it; only members read it, and joining waits for a moderator. */
  case `private`
  /** Only members and the people invited know it exists. */
  case secret
}

/** The group a post was written in, as posts carry it. */
public struct GroupSummary: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  /** `name` for a group here, `name@domain` for one elsewhere in the fediverse. */
  public let handle: String
  public let name: String
  public let privacy: GroupPrivacy
  public let avatarUrl: String?
}

/** Your place in a group. */
public struct GroupMembership: Codable, Hashable, Sendable {
  public enum Role: String, Codable, Sendable {
    case admin, moderator, member
  }

  public enum State: String, Codable, Sendable {
    case member
    /** Asked to join, waiting for a moderator. */
    case requested
    /** Invited, waiting for an answer. */
    case invited
  }

  public let role: Role
  public let state: State
}

public struct SocialGroup: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let handle: String
  public let name: String
  public let privacy: GroupPrivacy
  public let avatarUrl: String?
  public let description: String
  public let headerUrl: String?
  public let url: String
  public let membersCount: Int
  public let createdAt: Date
  public let membership: GroupMembership?
  /** Join requests waiting (for moderators and admins). */
  public let requestsCount: Int?
  /** New members of a public group wait for a moderator (private groups always do). */
  public let joinApproval: Bool
  /** Members' posts wait for a moderator. */
  public let postApproval: Bool
  /** Posts waiting for approval (for moderators and admins). */
  public let pendingPostsCount: Int?

  public var isMember: Bool { membership?.state == .member }
  public var isInvited: Bool { membership?.state == .invited }
  public var hasRequested: Bool { membership?.state == .requested }
  /** Admins and moderators answer join requests. */
  public var canModerate: Bool {
    guard let membership, membership.state == .member else { return false }
    return membership.role == .admin || membership.role == .moderator
  }
  /** Joining waits for a moderator. */
  public var joinNeedsApproval: Bool { privacy != .public || joinApproval }
}

public struct GroupMember: Codable, Hashable, Identifiable, Sendable {
  public let account: Account
  public let role: GroupMembership.Role
  public let state: GroupMembership.State
  public let createdAt: Date

  public var id: String { account.id }
}

/** A new group. */
public struct GroupDraft: Sendable, Equatable {
  public var name: String
  public var handle: String
  public var description: String
  public var privacy: GroupPrivacy

  public init(name: String = "", handle: String = "", description: String = "", privacy: GroupPrivacy = .public) {
    self.name = name
    self.handle = handle
    self.description = description
    self.privacy = privacy
  }

  /** Letters, digits and underscores, up to 30: the group's address on the server. */
  public static func isValidHandle(_ handle: String) -> Bool {
    handle.range(of: "^[A-Za-z0-9_]{1,30}$", options: .regularExpression) != nil
  }

  /** A handle suggested from the name: lowercase, spaces and symbols as underscores. */
  public static func handle(from name: String) -> String {
    let folded = name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).lowercased()
    var result = ""
    for scalar in folded.unicodeScalars {
      if scalar.isASCII, CharacterSet.alphanumerics.contains(scalar) {
        result.unicodeScalars.append(scalar)
      } else if !result.isEmpty, !result.hasSuffix("_") {
        result += "_"
      }
    }
    while result.hasSuffix("_") { result.removeLast() }
    return String(result.prefix(30))
  }

  public var isValid: Bool {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return !trimmed.isEmpty && trimmed.count <= 100 && Self.isValidHandle(handle)
      && description.count <= 2000
  }

  var json: [String: JSONValue] {
    [
      "name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines)),
      "handle": .string(handle),
      "description": .string(description.trimmingCharacters(in: .whitespacesAndNewlines)),
      "privacy": .string(privacy.rawValue),
    ]
  }
}

extension Client {
  public enum GroupScope: String, Sendable {
    /** Groups you are a member of. */
    case mine
    /** Groups that invited you. */
    case invited
    /** Groups you asked to join. */
    case requested
    /** Groups to find (public and private ones), optionally matching a search. */
    case discover
  }

  public func groups(_ scope: GroupScope, matching search: String? = nil) async throws -> [SocialGroup] {
    var query = [URLQueryItem(name: "scope", value: scope.rawValue)]
    if let search, !search.isEmpty { query.append(URLQueryItem(name: "q", value: search)) }
    return try await get("api/v1/groups", query: query)
  }

  /** A group by id or by handle. */
  public func group(_ idOrHandle: String) async throws -> SocialGroup {
    try await get("api/v1/groups/\(idOrHandle)")
  }

  public func createGroup(_ draft: GroupDraft) async throws -> SocialGroup {
    try await call("POST", "api/v1/groups", body: .json(draft.json))
  }

  public func groupTimeline(_ id: String, query: [URLQueryItem] = []) async throws -> Page<Status> {
    try await page("api/v1/groups/\(id)/timeline", query: query)
  }

  /** Joins (or asks to join, or accepts the invitation of) a group. */
  public func joinGroup(_ id: String) async throws -> SocialGroup {
    try await call("POST", "api/v1/groups/\(id)/join")
  }

  /**
   * Leaves a group (or withdraws a request, or declines an invitation). Returns the group as
   * you now see it, or nil when it can no longer be seen (a secret group).
   */
  public func leaveGroup(_ id: String) async throws -> SocialGroup? {
    let (data, _) = try await send(try request("POST", "api/v1/groups/\(id)/leave"))
    return try? Self.decoder.decode(SocialGroup.self, from: data)
  }

  public func groupMembers(
    _ id: String, state: GroupMembership.State = .member
  ) async throws -> [GroupMember] {
    try await get("api/v1/groups/\(id)/members", query: [URLQueryItem(name: "state", value: state.rawValue)])
  }

  /** Approves or rejects someone's request to join (moderators and admins). */
  public func answerJoinRequest(in groupId: String, from accountId: String, approve: Bool) async throws {
    try await perform("POST", "api/v1/groups/\(groupId)/members/\(accountId)/\(approve ? "approve" : "reject")")
  }
}
