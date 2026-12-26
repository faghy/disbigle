package com.disbigle.kit

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

sealed interface Timeline {
  data object Home : Timeline
  /** Public posts of this server. */
  data object Local : Timeline
  /** Public posts of every server this one knows. */
  data object Federated : Timeline
  data class Hashtag(val name: String) : Timeline
  /** An aspect (a list in the API). */
  data class Aspect(val id: String) : Timeline

  val path: String
    get() = when (this) {
      Home -> "api/v1/timelines/home"
      Local, Federated -> "api/v1/timelines/public"
      is Hashtag -> "api/v1/timelines/tag/$name"
      is Aspect -> "api/v1/timelines/list/$id"
    }

  val query: Query get() = if (this == Local) listOf("local" to "true") else emptyList()
}

/** What a new post (or an edit) contains. */
data class PostDraft(
  val text: String = "",
  val visibility: Visibility = Visibility.PUBLIC,
  val spoilerText: String = "",
  val sensitive: Boolean = false,
  val inReplyToId: String? = null,
  val mediaIds: List<String> = emptyList(),
  val poll: PollDraft? = null,
  /** Aspects to share with (Disbigle extension; the visibility is then `limited`). */
  val aspectIds: List<String> = emptyList(),
  /** "Internet": a public post search engines may index (Disbigle extension). */
  val indexable: Boolean = false,
  /** Posts in a group, which decides who reads it (Disbigle extension; `visibility` is then ignored). */
  val groupId: String? = null,
  /** Editing: opens the post to more people, public or unlisted (Disbigle extension). Null leaves its audience alone. */
  val openTo: Visibility? = null,
) {
  data class PollDraft(val options: List<String>, val expiresIn: Int, val multiple: Boolean)

  fun json(forEdit: Boolean = false): JsonObject = buildJsonObject {
    put("status", text)
    put("spoiler_text", spoilerText)
    put("sensitive", sensitive)
    put("media_ids", JsonArray(mediaIds.map(::JsonPrimitive)))
    if (!forEdit) {
      if (groupId != null) {
        put("group_id", groupId)
        put("visibility", Visibility.PUBLIC.raw)
      } else if (aspectIds.isEmpty()) {
        put("visibility", visibility.raw)
      } else {
        put("visibility", "limited")
        put("aspect_ids", JsonArray(aspectIds.map(::JsonPrimitive)))
      }
      if (indexable && groupId == null && aspectIds.isEmpty() && visibility == Visibility.PUBLIC) put("indexable", true)
      inReplyToId?.let { put("in_reply_to_id", it) }
    } else if (openTo != null) {
      put("disbigle_visibility", openTo.raw)
      put("indexable", indexable && openTo == Visibility.PUBLIC)
    }
    poll?.let {
      put("poll", buildJsonObject {
        put("options", JsonArray(it.options.map(::JsonPrimitive)))
        put("expires_in", it.expiresIn)
        put("multiple", it.multiple)
      })
    }
  }
}

enum class StatusAction { FAVOURITE, HUG, UNFAVOURITE, REBLOG, UNREBLOG, BOOKMARK, UNBOOKMARK, PIN, UNPIN }

enum class AccountAction { BLOCK, UNBLOCK, MUTE, UNMUTE }

enum class AccountList(val path: String) { BLOCKS("blocks"), MUTES("mutes"), FOLLOW_REQUESTS("follow_requests") }

private fun json(vararg pairs: Pair<String, JsonElement>) = Client.Body.Json(JsonObject(mapOf(*pairs)))

// Timelines and posts

suspend fun Client.timeline(timeline: Timeline, query: Query = emptyList()): Page<Status> =
  page(timeline.path, timeline.query + query)

suspend fun Client.status(id: String): Status = get("api/v1/statuses/$id")

suspend fun Client.context(id: String): StatusContext = get("api/v1/statuses/$id/context")

/**
 * Likes, hugs, reshares, bookmarks or pins a post (or undoes it); returns the updated post.
 * A hug and a heart replace each other, and `UNFAVOURITE` takes back either.
 */
suspend fun Client.act(action: StatusAction, id: String): Status =
  call("POST", "api/v1/statuses/$id/${action.name.lowercase()}", if (action == StatusAction.FAVOURITE) heartsOnly else emptyList())

/** Disbigle extension: a heart also in place of a hug, or only the hearts of a list. */
private val heartsOnly: Query = listOf("hug" to "false")

/** Who liked a post with a heart, latest first, page by page. */
suspend fun Client.favouritedBy(id: String, query: Query = emptyList()): Page<Account> =
  page("api/v1/statuses/$id/favourited_by", query.filter { it.first != "hug" } + heartsOnly)

/** Who sent a hug for a post, latest first, page by page. */
suspend fun Client.huggedBy(id: String, query: Query = emptyList()): Page<Account> =
  page("api/v1/statuses/$id/hugged_by", query)

/** Who reshared a post, latest first, page by page. */
suspend fun Client.rebloggedBy(id: String, query: Query = emptyList()): Page<Account> =
  page("api/v1/statuses/$id/reblogged_by", query)

suspend fun Client.publish(draft: PostDraft, idempotencyKey: String): Status {
  val (text, _) = send(request("POST", "api/v1/statuses", body = Client.Body.Json(draft.json()), headers = mapOf("Idempotency-Key" to idempotencyKey)))
  return Client.json.decodeFromString(Status.serializer(), text)
}

/** Edits a post. As on Mastodon the draft describes the whole post: attachments and a poll left out are removed. */
suspend fun Client.edit(id: String, draft: PostDraft): Status =
  call("PUT", "api/v1/statuses/$id", body = Client.Body.Json(draft.json(forEdit = true)))

@Serializable
private data class Source(val text: String)

/** The markdown source of one of your posts, to edit it. */
suspend fun Client.source(id: String): String = get<Source>("api/v1/statuses/$id/source").text

suspend fun Client.delete(id: String) = perform("DELETE", "api/v1/statuses/$id")

/** The post translated into `lang` (the person's language when null). */
suspend fun Client.translate(id: String, lang: String? = null): Translation =
  call("POST", "api/v1/statuses/$id/translate", body = Client.Body.Form(listOfNotNull(lang?.let { "lang" to it })))

/** For each source language, the languages the server can translate it into. */
suspend fun Client.translationLanguages(): Map<String, List<String>> = get("api/v1/instance/translation_languages")

suspend fun Client.vote(pollId: String, choices: List<Int>): Poll =
  call("POST", "api/v1/polls/$pollId/votes", body = json("choices" to JsonArray(choices.map(::JsonPrimitive))))

suspend fun Client.upload(data: ByteArray, filename: String, mimeType: String, description: String = ""): MediaAttachment {
  val parts = buildList {
    if (description.isNotEmpty()) add(Client.Part("description", description))
    add(Client.Part("file", filename = filename, mimeType = mimeType, content = data))
  }
  return call("POST", "api/v2/media", body = Client.Body.Multipart(parts))
}

suspend fun Client.describeMedia(id: String, description: String) =
  perform("PUT", "api/v1/media/$id", body = json("description" to JsonPrimitive(description)))

// Hiding (Disbigle extension)

/** Why a post or account is reported (Mastodon's categories). */
enum class ReportCategory(val raw: String) { SPAM("spam"), LEGAL("legal"), VIOLATION("violation"), OTHER("other") }

/** Reports an account (and some of its posts) to the moderators. */
suspend fun Client.report(accountId: String, statusIds: List<String>, category: ReportCategory, comment: String) =
  perform(
    "POST", "api/v1/reports",
    body = Client.Body.Form(
      listOf("account_id" to accountId, "category" to category.raw, "comment" to comment) +
        statusIds.map { "status_ids[]" to it },
    ),
  )

/** Hides someone else's post from your timelines, without unfollowing them. */
suspend fun Client.hide(id: String) = perform("POST", "api/v1/statuses/$id/hide")

suspend fun Client.unhide(id: String) = perform("POST", "api/v1/statuses/$id/unhide")

suspend fun Client.tag(name: String): Tag = get("api/v1/tags/$name")

suspend fun Client.hiddenTags(): List<HiddenTag> = get("api/v1/hidden_tags")

/** Hides a hashtag from your timelines: everyone's posts with it, or only those of `accountId`. */
suspend fun Client.hideTag(name: String, accountId: String? = null): HiddenTag =
  call("POST", "api/v1/hidden_tags", body = Client.Body.Form(listOfNotNull("name" to name, accountId?.let { "account_id" to it })))

suspend fun Client.unhideTag(id: String) = perform("DELETE", "api/v1/hidden_tags/$id")

// Notifications and messages

/** Notifications, group ones and hugs included (Disbigle sends those only when asked by name). */
suspend fun Client.notifications(query: Query = emptyList()): Page<Notification> =
  page("api/v1/notifications", query + Notification.Kind.extraTypesQuery)

suspend fun Client.conversations(query: Query = emptyList()): Page<Conversation> = page("api/v1/conversations", query)

suspend fun Client.markConversationRead(id: String) = perform("POST", "api/v1/conversations/$id/read")

/** Deletes a conversation for you only: the other people keep their copy. */
suspend fun Client.deleteConversation(id: String) = perform("DELETE", "api/v1/conversations/$id")

/** A page of a conversation's messages, newest first (`maxId` for older ones), with who saw them and who is around. */
suspend fun Client.chat(id: String, maxId: String? = null): ChatPage =
  get("api/v1/conversations/$id/messages", listOfNotNull(maxId?.let { "max_id" to it }))

@kotlinx.serialization.Serializable
private data class Preview(val html: String)

/** The HTML a post's Markdown will have once published (rendered by the server). */
suspend fun Client.previewPost(content: String): String =
  call<Preview>("POST", "api/v1/disbigle/preview", body = Client.Body.Form(listOf("content" to content))).html

/** Says the app is open (`active`) or in the background; shown only if you share your status. */
suspend fun Client.presence(active: Boolean) =
  perform("POST", "api/v1/disbigle/presence", body = Client.Body.Form(listOf("active" to active.toString())))

/** The @mentions at the start of a message only address it: the chat leaves them out. */
fun withoutLeadingMentions(html: String): String {
  val leading = Regex(
    "^(\\s*<p>)((?:\\s*(?:<span class=\"h-card\"[^>]*>\\s*)?<a [^>]*class=\"[^\"]*\\bmention\\b(?![^\"]*hashtag)[^\"]*\"[^>]*>.*?</a>(?:\\s*</span>)?)+)\\s*",
    RegexOption.DOT_MATCHES_ALL,
  )
  return leading.replace(html) { it.groupValues[1] }
}

// Accounts

suspend fun Client.me(): Account = get("api/v1/accounts/verify_credentials")

suspend fun Client.account(id: String): Account = get("api/v1/accounts/$id")

suspend fun Client.statuses(accountId: String, query: Query = emptyList()): Page<Status> =
  page("api/v1/accounts/$accountId/statuses", query)

/** Posts with photos or videos, 40 at a time; the next page starts before the last post. */
suspend fun Client.mediaStatuses(accountId: String, query: Query = emptyList()): Page<Status> {
  val page = page<Status>("api/v1/accounts/$accountId/statuses", listOf("only_media" to "true", "limit" to "40") + query)
  return Page(page.items, page.items.lastOrNull()?.let { listOf("max_id" to it.id) })
}

suspend fun Client.relationship(accountId: String): Relationship? =
  get<List<Relationship>>("api/v1/accounts/relationships", listOf("id[]" to accountId)).firstOrNull()

suspend fun Client.follow(accountId: String): Relationship = call("POST", "api/v1/accounts/$accountId/follow")

/** Shows or hides, in the home, what someone you follow reshares. */
suspend fun Client.showReshares(accountId: String, show: Boolean): Relationship =
  call("POST", "api/v1/accounts/$accountId/follow", body = Client.Body.Form(listOf("reblogs" to show.toString())))

suspend fun Client.unfollow(accountId: String): Relationship = call("POST", "api/v1/accounts/$accountId/unfollow")

suspend fun Client.act(action: AccountAction, accountId: String): Relationship =
  call("POST", "api/v1/accounts/$accountId/${action.name.lowercase()}")

suspend fun Client.accounts(list: AccountList, query: Query = emptyList()): Page<Account> = page("api/v1/${list.path}", query)

suspend fun Client.answerFollowRequest(accountId: String, accept: Boolean) =
  perform("POST", "api/v1/follow_requests/$accountId/${if (accept) "authorize" else "reject"}")

suspend fun Client.search(text: String): SearchResults = get("api/v2/search", listOf("q" to text, "resolve" to "true"))

suspend fun Client.instance(): Instance = get("api/v2/instance")

// Saved posts

suspend fun Client.bookmarks(query: Query = emptyList()): Page<Status> = page("api/v1/bookmarks", query)

suspend fun Client.favourites(query: Query = emptyList()): Page<Status> = page("api/v1/favourites", query)

// Aspects (lists)

suspend fun Client.aspects(): List<AspectList> = get("api/v1/lists")

suspend fun Client.createAspect(title: String): AspectList = call("POST", "api/v1/lists", body = json("title" to JsonPrimitive(title)))

suspend fun Client.renameAspect(id: String, title: String): AspectList =
  call("PUT", "api/v1/lists/$id", body = json("title" to JsonPrimitive(title)))

suspend fun Client.deleteAspect(id: String) = perform("DELETE", "api/v1/lists/$id")

suspend fun Client.members(aspectId: String): List<Account> = get("api/v1/lists/$aspectId/accounts", listOf("limit" to "0"))

/** The aspects of yours this account is in. */
suspend fun Client.aspectsContaining(accountId: String): List<AspectList> = get("api/v1/accounts/$accountId/lists")

suspend fun Client.addMember(accountId: String, aspectId: String) =
  perform("POST", "api/v1/lists/$aspectId/accounts", body = json("account_ids" to JsonArray(listOf(JsonPrimitive(accountId)))))

suspend fun Client.removeMember(accountId: String, aspectId: String) =
  perform("DELETE", "api/v1/lists/$aspectId/accounts", body = json("account_ids" to JsonArray(listOf(JsonPrimitive(accountId)))))

// Albums (Disbigle extension)

/** An account's albums; with `mediaId` (your own account) each says whether it holds that picture. */
suspend fun Client.albums(accountId: String, mediaId: String? = null): List<Album> =
  get("api/v1/accounts/$accountId/albums", listOfNotNull(mediaId?.let { "media_id" to it }))

/** An album with its owner and pictures. */
suspend fun Client.album(id: String): Album = get("api/v1/albums/$id")

suspend fun Client.createAlbum(name: String, description: String): Album =
  call("POST", "api/v1/albums", body = json("name" to JsonPrimitive(name), "description" to JsonPrimitive(description)))

suspend fun Client.updateAlbum(id: String, name: String, description: String): Album =
  call("PUT", "api/v1/albums/$id", body = json("name" to JsonPrimitive(name), "description" to JsonPrimitive(description)))

suspend fun Client.deleteAlbum(id: String) = perform("DELETE", "api/v1/albums/$id")

/** Adds a picture of one of your posts to an album. */
suspend fun Client.addToAlbum(albumId: String, mediaId: String) = perform("PUT", "api/v1/albums/$albumId/media/$mediaId")

suspend fun Client.removeFromAlbum(albumId: String, mediaId: String) = perform("DELETE", "api/v1/albums/$albumId/media/$mediaId")

// Read markers

/** One notification read, the others stay as they are (Disbigle extension). */
suspend fun Client.markNotificationRead(id: String) = perform("POST", "api/v1/notifications/$id/read")

@Serializable
private data class Marker(val lastReadId: String)

/** The last notification read (on any device), or null. */
suspend fun Client.notificationsReadMarker(): String? =
  get<Map<String, Marker>>("api/v1/markers", listOf("timeline[]" to "notifications"))["notifications"]?.lastReadId

suspend fun Client.markNotificationsRead(upTo: String) =
  perform("POST", "api/v1/markers", body = json("notifications" to JsonObject(mapOf("last_read_id" to JsonPrimitive(upTo)))))

// Link previews (Disbigle extension)

@Serializable
internal data class LinkPreview(val card: Card? = null)

/** The preview of a link while writing a post: the server reads the page, never the phone. */
suspend fun Client.linkPreview(url: String): Card? =
  get<LinkPreview>("api/v1/link_preview", listOf("url" to url)).card

/** The thumbnail of a YouTube video, through the server (YouTube never sees who looks at it). */
fun Client.youtubeThumbnail(videoId: String): String = url("api/v1/youtube/$videoId/thumbnail").toString()
