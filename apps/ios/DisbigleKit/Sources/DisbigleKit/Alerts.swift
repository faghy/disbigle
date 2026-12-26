import Foundation

/** A notification of the server, as a system notification on the device. */
public struct LocalAlert: Equatable, Sendable {
  /** The server notification id (also the system notification id: no duplicates). */
  public let id: String
  public let title: String
  public let body: String
  /** Groups alerts of the same thread (or person) in Notification Center. */
  public let threadId: String
  public let statusId: String?
  public let accountId: String
  /** For group notifications: the group to open. */
  public var groupId: String? = nil
}

/** Which notifications become system notifications, and how they read. */
public enum Alerts {
  /**
   * Kinds people can turn on or off, in the order the settings show them. `.groupInvite` stands
   * for every group notification (invitations, requests, members' posts to approve), `.favourite`
   * for hugs too.
   */
  public static let kinds: [Notification.Kind] = [
    .mention, .reblog, .favourite, .follow, .followRequest, .groupInvite, .poll, .update, .status,
  ]

  /** Kinds on by default: what someone usually wants to hear about. */
  public static let defaultKinds: Set<Notification.Kind> = [
    .mention, .reblog, .favourite, .follow, .followRequest, .groupInvite, .poll,
  ]

  /** Whether a notification of `kind` is announced with the chosen `kinds`. */
  public static func isOn(_ kind: Notification.Kind, in kinds: Set<Notification.Kind>) -> Bool {
    kinds.contains(kind.isGroup ? .groupInvite : kind == .hug ? .favourite : kind)
  }

  /**
   * Alerts for the notifications newer than `lastAlertedId`, oldest first, only of the chosen
   * kinds and not read elsewhere already. With no `lastAlertedId` (first run) nothing is announced: old notifications are not news.
   */
  public static func newAlerts(
    in notifications: [Notification], after lastAlertedId: String?, kinds: Set<Notification.Kind>
  ) -> [LocalAlert] {
    guard let lastAlertedId else { return [] }
    let cutoff = notifications.first { $0.id == lastAlertedId }?.createdAt
    return
      notifications
      .filter { notification in
        guard notification.id != lastAlertedId, notification.read != true, isOn(notification.type, in: kinds) else { return false }
        // Ids are time-ordered on Disbigle (UUIDv7); dates cover other servers.
        if let cutoff { return notification.createdAt > cutoff }
        return notification.id > lastAlertedId
      }
      .sorted { $0.createdAt < $1.createdAt }
      .map(alert(for:))
  }

  public static func alert(for notification: Notification) -> LocalAlert {
    let name = notification.account.name
    let text = notification.status.map { RichText.plain($0.shown.content) } ?? ""
    let body: String
    switch notification.type {
    case .follow, .followRequest:
      body = "@\(notification.account.acct)"
    case .groupRequest, .groupInvite, .groupAccepted:
      body = notification.group?.name ?? ""
    default:
      body = text.count > 240 ? String(text.prefix(239)) + "…" : text
    }
    let thread =
      notification.status?.shown.id
      ?? notification.group.map { "group-\($0.id)" } ?? "account-\(notification.account.id)"
    return LocalAlert(
      id: notification.id,
      title: title(for: notification),
      body: body,
      threadId: thread,
      statusId: notification.status?.shown.id,
      accountId: notification.account.id,
      groupId: notification.group?.id)
  }

  /** The title of a notification: who did what (and in which group). */
  public static func title(for notification: Notification) -> String {
    let name = notification.account.name
    guard notification.type.isGroup else { return title(for: notification.type, name: name) }
    let group = notification.group?.name ?? ""
    switch notification.type {
    case .groupRequest: return String(format: localized("alert.group_request"), name, group)
    case .groupInvite: return String(format: localized("alert.group_invite"), name, group)
    case .groupAccepted: return String(format: localized("alert.group_accepted"), group)
    case .groupPostPending: return String(format: localized("alert.group_post_pending"), group)
    case .groupPostApproved: return String(format: localized("alert.group_post_approved"), group)
    default: return String(format: localized("alert.group_post_rejected"), group)
    }
  }

  public static func title(for kind: Notification.Kind, name: String) -> String {
    let key =
      switch kind {
      case .mention: "alert.mention"
      case .status: "alert.status"
      case .reblog: "alert.reblog"
      case .favourite: "alert.favourite"
      case .hug: "alert.hug"
      case .follow: "alert.follow"
      case .followRequest: "alert.follow_request"
      case .poll: "alert.poll"
      case .update: "alert.update"
      case .unknown, .groupRequest, .groupInvite, .groupAccepted, .groupPostPending,
        .groupPostApproved, .groupPostRejected:
        "alert.other"
      }
    return String(format: localized(key), name)
  }

  /** The label of a kind in the settings. */
  public static func label(for kind: Notification.Kind) -> String {
    localized(kind.isGroup ? "kind.groups" : "kind.\(kind.rawValue)")
  }
}
