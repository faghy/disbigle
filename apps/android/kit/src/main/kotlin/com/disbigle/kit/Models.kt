package com.disbigle.kit

import java.time.Instant
import java.time.OffsetDateTime
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Entities of the Mastodon-compatible API (https://docs.joinmastodon.org/entities/), as
// Disbigle produces them. Keys are snake_case (the JSON naming strategy maps them); fields that
// other servers or older versions may leave out have defaults. Enum-like fields stay strings
// with a typed accessor, so a value added by a newer server never breaks decoding.

/** ISO 8601 with or without fractional seconds or an offset. */
fun parseDate(text: String?): Instant? =
  text?.let { runCatching { Instant.parse(it) }.getOrNull() ?: runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

@Serializable
data class Account(
  val id: String,
  val username: String,
  val acct: String,
  val displayName: String = "",
  val locked: Boolean = false,
  val bot: Boolean = false,
  val createdAt: String? = null,
  val note: String = "",
  val url: String = "",
  val avatar: String = "",
  val header: String = "",
  val followersCount: Int = 0,
  val followingCount: Int = 0,
  val statusesCount: Int = 0,
  val fields: List<Field> = emptyList(),
) {
  @Serializable
  data class Field(val name: String, val value: String)

  /** The display name, or the username when there is none. */
  val name: String get() = displayName.ifEmpty { username }

  /** A header that is a real image (the API sends a placeholder when there is none). */
  val headerUrl: String? get() = header.takeUnless(::isPlaceholder)

  /** An avatar the person chose (null for the server's default picture). */
  val avatarUrl: String? get() = avatar.takeUnless(::isPlaceholder)

  /** Initials for a picture-less avatar. */
  val initials: String
    get() = name.split(' ', '_', '.').filter { it.isNotEmpty() }.take(2)
      .joinToString("") { it.first().uppercase() }

  companion object {
    /** Default pictures of Disbigle (`/assets/user/default.png`, `missing-header.png`) and Mastodon (`missing.png`). */
    fun isPlaceholder(url: String): Boolean =
      url.isEmpty() || url.endsWith("/missing.png") || url.endsWith("/missing-header.png") ||
        url.endsWith("/assets/user/default.png")
  }
}

enum class Visibility(val raw: String) {
  PUBLIC("public"), UNLISTED("unlisted"), PRIVATE("private"), DIRECT("direct");

  companion object {
    /** Disbigle's `limited` (aspects) reads as private here, as on Mastodon apps. */
    fun of(raw: String): Visibility = entries.firstOrNull { it.raw == raw } ?: PRIVATE
  }
}

@Serializable
data class MediaAttachment(
  val id: String,
  val type: String = "unknown",
  val url: String = "",
  val previewUrl: String? = null,
  val description: String? = null,
  val blurhash: String? = null,
  val meta: Meta? = null,
) {
  @Serializable
  data class Meta(val original: Size? = null)

  @Serializable
  data class Size(val width: Int? = null, val height: Int? = null)

  val isVideo: Boolean get() = type == "video" || type == "gifv"

  /** A photo or a video (not audio or an unknown file), for galleries. */
  val isVisual: Boolean get() = type == "image" || isVideo

  /** The small picture, or the original when there is none. */
  val thumbnailUrl: String get() = previewUrl?.takeIf { it.isNotEmpty() } ?: url

  /** Width / height of the original, when known. */
  val aspectRatio: Float?
    get() {
      val w = meta?.original?.width ?: return null
      val h = meta.original.height ?: return null
      return if (w > 0 && h > 0) w.toFloat() / h else null
    }
}

@Serializable
data class Mention(val id: String, val username: String, val acct: String, val url: String)

@Serializable
data class Tag(
  val name: String,
  val url: String = "",
  /** Whether you follow it (only when the hashtag itself was asked for). */
  val following: Boolean? = null,
  /** Whether you hid it from everyone (Disbigle extension, as `following`). */
  val hidden: Boolean? = null,
)

/** A hashtag hidden from your timelines: from everyone (`account` null) or from one account (Disbigle extension). */
@Serializable
data class HiddenTag(val id: String, val name: String, val account: Account? = null)

@Serializable
data class Poll(
  val id: String,
  val expiresAt: String? = null,
  val expired: Boolean = false,
  val multiple: Boolean = false,
  val votesCount: Int = 0,
  val votersCount: Int? = null,
  val options: List<Option> = emptyList(),
  val voted: Boolean? = null,
  val ownVotes: List<Int>? = null,
) {
  @Serializable
  data class Option(val title: String, val votesCount: Int? = null)

  val expires: Instant? get() = parseDate(expiresAt)

  /** Share of the votes for an option, 0..1. */
  fun share(option: Option): Float {
    val total = if (multiple) votersCount ?: votesCount else votesCount
    val votes = option.votesCount ?: return 0f
    return if (total > 0) votes.toFloat() / total else 0f
  }
}

@Serializable
data class Status(
  val id: String,
  val uri: String = "",
  val url: String? = null,
  val createdAt: String,
  val editedAt: String? = null,
  val account: Account,
  val content: String = "",
  @SerialName("visibility") val visibilityRaw: String = "public",
  val sensitive: Boolean = false,
  val spoilerText: String = "",
  val mediaAttachments: List<MediaAttachment> = emptyList(),
  val mentions: List<Mention> = emptyList(),
  val tags: List<Tag> = emptyList(),
  val reblogsCount: Int = 0,
  /** Hearts and hugs together. */
  val favouritesCount: Int = 0,
  /** How many of the likes are hugs (Disbigle extension; null on servers without hugs). */
  val hugsCount: Int? = null,
  val repliesCount: Int = 0,
  val inReplyToId: String? = null,
  val inReplyToAccountId: String? = null,
  val reblog: Status? = null,
  val poll: Poll? = null,
  /** Preview of the first link (title, description, image stored on the server). */
  val card: Card? = null,
  val language: String? = null,
  /** An "Internet" post: public, and search engines may index it (Disbigle extension). */
  val indexable: Boolean? = null,
  /** The group the post was written in (Disbigle extension). */
  val group: GroupRef? = null,
  /** In a group with post approval: waiting for a moderator (Disbigle extension). */
  val pendingApproval: Boolean? = null,
  val favourited: Boolean? = null,
  /** Your like is a hug: `favourited` is true too (Disbigle extension). */
  val hugged: Boolean? = null,
  val reblogged: Boolean? = null,
  val bookmarked: Boolean? = null,
  val pinned: Boolean? = null,
) {
  val visibility: Visibility get() = Visibility.of(visibilityRaw)
  val created: Instant get() = parseDate(createdAt) ?: Instant.EPOCH
  val edited: Instant? get() = parseDate(editedAt)

  /** The post to show: the original of a reblog, or this one. */
  val shown: Status get() = reblog ?: this

  /** Your like is a heart, not a hug. */
  val hearted: Boolean get() = favourited == true && hugged != true

  /** The likes that are hearts. */
  val heartsCount: Int get() = maxOf(favouritesCount - (hugsCount ?: 0), 0)

  /** The base language code ("it" for "it-IT"), when the post has one. */
  val baseLanguage: String? get() = language?.substringBefore('-')?.substringBefore('_')?.lowercase()?.takeIf { it.isNotEmpty() }
}

/** A post translated by the server (`POST /api/v1/statuses/:id/translate`). */
@Serializable
data class Translation(
  val content: String = "",
  val spoilerText: String = "",
  val detectedSourceLanguage: String = "",
  val provider: String = "",
)

/** A photo or video of a post, as galleries and albums show it. */
@Serializable
data class GalleryItem(
  val mediaAttachment: MediaAttachment,
  val statusId: String,
  val sensitive: Boolean = false,
  val createdAt: String? = null,
)

/** Pictures of a person's own posts gathered under a name (Disbigle extension). */
@Serializable
data class Album(
  val id: String,
  val accountId: String,
  val name: String,
  val description: String = "",
  val mediaCount: Int = 0,
  val cover: MediaAttachment? = null,
  val updatedAt: String? = null,
  /** Asked with a `media_id`: whether that picture is in the album. */
  val includes: Boolean? = null,
  /** Only when the album is opened on its own: the owner and the pictures, latest addition first. */
  val account: Account? = null,
  val items: List<GalleryItem> = emptyList(),
) {
  companion object {
    const val MAX_NAME = 100
    const val MAX_DESCRIPTION = 500
  }
}

@Serializable
data class StatusContext(val ancestors: List<Status> = emptyList(), val descendants: List<Status> = emptyList())

@Serializable
data class Notification(
  val id: String,
  @SerialName("type") val typeRaw: String,
  val createdAt: String,
  val account: Account,
  val status: Status? = null,
  /** The group of a group notification (Disbigle extension). */
  val group: GroupRef? = null,
  /** Already read, on the web or in an app (Disbigle extension). */
  val read: Boolean? = null,
) {
  /** Still to read; `marker` is the read position, for servers that don't say it one by one. */
  fun unread(marker: String?): Boolean = read?.not() ?: (marker == null || id > marker)

  enum class Kind(val raw: String) {
    MENTION("mention"), STATUS("status"), REBLOG("reblog"), FOLLOW("follow"),
    FOLLOW_REQUEST("follow_request"), FAVOURITE("favourite"), POLL("poll"), UPDATE("update"),
    // A hug, for apps that ask (`include_types[]`): a favourite for the others.
    HUG("hug"),
    // Disbigle groups: the server sends them only to apps that ask (`include_types[]`).
    GROUP_INVITE("group_invite"), GROUP_REQUEST("group_request"), GROUP_ACCEPTED("group_accepted"),
    GROUP_POST_PENDING("group_post_pending"), GROUP_POST_APPROVED("group_post_approved"),
    GROUP_POST_REJECTED("group_post_rejected"),
    UNKNOWN("unknown");

    /** The switch in the settings that covers this kind (approved and rejected posts go with pending ones, hugs with likes). */
    val setting: Kind get() = when (this) {
      GROUP_POST_APPROVED, GROUP_POST_REJECTED -> GROUP_POST_PENDING
      HUG -> FAVOURITE
      else -> this
    }

    val isGroup: Boolean get() = this in groupKinds

    companion object {
      fun of(raw: String): Kind = entries.firstOrNull { it.raw == raw } ?: UNKNOWN

      val groupKinds = setOf(GROUP_INVITE, GROUP_REQUEST, GROUP_ACCEPTED, GROUP_POST_PENDING, GROUP_POST_APPROVED, GROUP_POST_REJECTED)

      /** What to add to a notifications request to get the Disbigle ones too: groups and hugs. */
      val extraTypesQuery: Query = (groupKinds + HUG).map { "include_types[]" to it.raw }
    }
  }

  val type: Kind get() = Kind.of(typeRaw)
  val created: Instant get() = parseDate(createdAt) ?: Instant.EPOCH
}

/** A link preview, as Mastodon's PreviewCard. */
@Serializable
data class Card(
  val url: String,
  val title: String = "",
  val description: String = "",
  val providerName: String = "",
  val image: String? = null,
  val width: Int = 0,
  val height: Int = 0,
)

/** One conversation as a chat (Disbigle extension): messages newest first, who saw what, who is around. */
@Serializable
data class ChatPage(
  val id: String,
  val accounts: List<Account> = emptyList(),
  val messages: List<Status> = emptyList(),
  val seen: List<Seen> = emptyList(),
  /** Account id → `online`, `away` or `busy`, for those who share it. */
  val presence: Map<String, String> = emptyMap(),
) {
  @Serializable
  data class Seen(val accountId: String, val lastReadId: String)
}

@Serializable
data class Conversation(
  val id: String,
  val unread: Boolean = false,
  val accounts: List<Account> = emptyList(),
  val lastStatus: Status? = null,
)

@Serializable
data class Relationship(
  val id: String,
  val following: Boolean = false,
  val followedBy: Boolean = false,
  val requested: Boolean = false,
  val blocking: Boolean = false,
  val muting: Boolean = false,
  /** Whether their reshares show in the home (null: the server does not say). */
  val showingReblogs: Boolean? = null,
)

/** An aspect, presented by the API as a list. */
@Serializable
data class AspectList(val id: String, val title: String)

@Serializable
data class SearchResults(
  val accounts: List<Account> = emptyList(),
  val statuses: List<Status> = emptyList(),
  val hashtags: List<Tag> = emptyList(),
)

@Serializable
data class Instance(
  val domain: String = "",
  val title: String = "",
  val description: String = "",
  val configuration: Configuration? = null,
) {
  @Serializable
  data class Configuration(val statuses: Statuses? = null, val translation: TranslationSettings? = null)

  @Serializable
  data class TranslationSettings(val enabled: Boolean = false)

  @Serializable
  data class Statuses(val maxCharacters: Int? = null, val maxMediaAttachments: Int? = null)

  val maxCharacters: Int get() = configuration?.statuses?.maxCharacters ?: 5000
  val maxMediaAttachments: Int get() = configuration?.statuses?.maxMediaAttachments ?: 4
  val translationEnabled: Boolean get() = configuration?.translation?.enabled == true
}

/** An app registered with a server (`POST /api/v1/apps`). */
@Serializable
data class RegisteredApp(val clientId: String, val clientSecret: String)

@Serializable
data class Token(val accessToken: String, val scope: String? = null)
