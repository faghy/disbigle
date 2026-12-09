package com.disbigle.kit

import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

// Groups, who to follow, muted words and scheduled posts: Disbigle extensions and the parts of
// the Mastodon API that the web client has and the app gained in 0.4.7.

/** The group a post was written in, as posts carry it (Disbigle extension). */
@Serializable
data class GroupRef(
  val id: String,
  val handle: String,
  val name: String,
  val privacy: String = "public",
  val avatarUrl: String? = null,
)

/** A group: public, private (members read it) or secret (members and people invited see it). */
@Serializable
data class Group(
  val id: String,
  val handle: String,
  val name: String,
  val privacy: String = "public",
  val avatarUrl: String? = null,
  val description: String = "",
  val headerUrl: String? = null,
  val url: String = "",
  val membersCount: Int = 0,
  val createdAt: String? = null,
  /** Your place in the group, when you have one. */
  val membership: Membership? = null,
  /** Join requests waiting (moderators and admins only). */
  val requestsCount: Int? = null,
  val joinApproval: Boolean = false,
  val postApproval: Boolean = false,
  /** Posts waiting for a moderator (moderators and admins only). */
  val pendingPostsCount: Int? = null,
) {
  @Serializable
  data class Membership(val role: String = "member", val state: String = "member")

  val isMember: Boolean get() = membership?.state == "member"
  val isInvited: Boolean get() = membership?.state == "invited"
  val hasRequested: Boolean get() = membership?.state == "requested"
  val canModerate: Boolean get() = isMember && (membership?.role == "admin" || membership?.role == "moderator")

  /** Joining needs a moderator's yes (private groups always, public ones when they ask for it). */
  val joinNeedsApproval: Boolean get() = privacy != "public" || joinApproval

  /** The group's own page on the web, where moderators manage it. */
  fun webUrl(server: String): String = "${server.trimEnd('/')}/groups/$handle"
}

/** Someone in a group, or asking to join, or invited. */
@Serializable
data class GroupMember(
  val account: Account,
  val role: String = "member",
  val state: String = "member",
  val createdAt: String? = null,
)

enum class GroupScope(val raw: String) { MINE("mine"), INVITED("invited"), REQUESTED("requested"), DISCOVER("discover") }

enum class GroupPrivacy(val raw: String) { PUBLIC("public"), PRIVATE("private"), SECRET("secret") }

/** An account suggested to follow: chosen by the server's staff, or active lately. */
@Serializable
data class Suggestion(val source: String = "global", val sources: List<String> = emptyList(), val account: Account) {
  val chosenByStaff: Boolean get() = source == "staff" || "featured" in sources
}

/** A muted word or phrase (Mastodon's v1 filter: one phrase each, as on the web's "Muted words"). */
@Serializable
data class KeywordFilter(
  val id: String,
  val phrase: String,
  val context: List<String> = emptyList(),
  val wholeWord: Boolean = true,
  val expiresAt: String? = null,
) {
  val expires: Instant? get() = parseDate(expiresAt)
}

/** A post waiting to be published at `scheduledAt`. */
@Serializable
data class ScheduledStatus(
  val id: String,
  val scheduledAt: String,
  val params: Params = Params(),
  val mediaAttachments: List<MediaAttachment> = emptyList(),
) {
  @Serializable
  data class Params(val text: String? = null, val visibility: String? = null, val spoilerText: String? = null, val poll: JsonObject? = null)

  val scheduled: Instant get() = parseDate(scheduledAt) ?: Instant.EPOCH
}

// Groups

suspend fun Client.groups(scope: GroupScope, query: String? = null): List<Group> =
  get("api/v1/groups", listOfNotNull("scope" to scope.raw, query?.trim()?.takeIf { it.isNotEmpty() }?.let { "q" to it }))

/** A group by id or handle. */
suspend fun Client.group(idOrHandle: String): Group = get("api/v1/groups/$idOrHandle")

suspend fun Client.groupTimeline(id: String, query: Query = emptyList()): Page<Status> = page("api/v1/groups/$id/timeline", query)

suspend fun Client.createGroup(name: String, handle: String, description: String, privacy: GroupPrivacy): Group =
  call(
    "POST", "api/v1/groups",
    body = Client.Body.Form(listOf("name" to name, "handle" to handle, "description" to description, "privacy" to privacy.raw)),
  )

/** Joins, asks to join, or accepts an invitation; returns the group with your new place in it. */
suspend fun Client.joinGroup(id: String): Group = call("POST", "api/v1/groups/$id/join")

/** Leaves, withdraws a request or declines an invitation; null when the group is no longer visible (secret). */
suspend fun Client.leaveGroup(id: String): Group? {
  val (text, _) = send(request("POST", "api/v1/groups/$id/leave"))
  val value = Client.json.parseToJsonElement(text)
  return if (value is JsonObject && "id" in value) Client.json.decodeFromJsonElement(Group.serializer(), value) else null
}

suspend fun Client.groupMembers(id: String, state: String = "member"): List<GroupMember> =
  get("api/v1/groups/$id/members", listOf("state" to state))

suspend fun Client.answerGroupRequest(groupId: String, accountId: String, approve: Boolean) =
  perform("POST", "api/v1/groups/$groupId/members/$accountId/${if (approve) "approve" else "reject"}")

// Who to follow

suspend fun Client.suggestions(limit: Int = 40): List<Suggestion> = get("api/v2/suggestions", listOf("limit" to limit.toString()))

/** Not suggested again. */
suspend fun Client.dismissSuggestion(accountId: String) = perform("DELETE", "api/v1/suggestions/$accountId")

// Muted words

/** Where a muted word hides posts: every place the web's "Muted words" covers. */
val ALL_FILTER_CONTEXTS = listOf("home", "public", "notifications", "thread")

suspend fun Client.filters(): List<KeywordFilter> = get("api/v1/filters")

/** Mutes a word everywhere; `expiresIn` seconds, or null for ever. */
suspend fun Client.createFilter(phrase: String, wholeWord: Boolean, expiresIn: Int?): KeywordFilter =
  call(
    "POST", "api/v1/filters",
    body = Client.Body.Form(
      listOf("phrase" to phrase, "whole_word" to wholeWord.toString()) +
        ALL_FILTER_CONTEXTS.map { "context[]" to it } +
        listOfNotNull(expiresIn?.let { "expires_in" to it.toString() }),
    ),
  )

suspend fun Client.deleteFilter(id: String) = perform("DELETE", "api/v1/filters/$id")

// Scheduled posts

suspend fun Client.scheduledStatuses(): List<ScheduledStatus> = get("api/v1/scheduled_statuses")

suspend fun Client.cancelScheduled(id: String) = perform("DELETE", "api/v1/scheduled_statuses/$id")

/** Publishes the draft at `at` (at least 5 minutes ahead, at most 90 days). */
suspend fun Client.schedule(draft: PostDraft, at: Instant, idempotencyKey: String): ScheduledStatus {
  val body = JsonObject(draft.json() + ("scheduled_at" to kotlinx.serialization.json.JsonPrimitive(at.toString())))
  val (text, _) = send(request("POST", "api/v1/statuses", body = Client.Body.Json(body), headers = mapOf("Idempotency-Key" to idempotencyKey)))
  return Client.json.decodeFromString(ScheduledStatus.serializer(), text)
}
