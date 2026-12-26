import { z } from 'zod';
import type { Account } from './accounts.ts';

export const MAX_POST_LENGTH = 5000;
export const MAX_POLL_OPTIONS = 6;
export const visibilities = ['public', 'unlisted', 'followers', 'limited', 'direct'] as const;
export type Visibility = (typeof visibilities)[number];

const pollRequestSchema = z.object({
  options: z.array(z.string().trim().min(1).max(100)).min(2).max(MAX_POLL_OPTIONS),
  /** Seconds until the poll closes: 5 minutes to 30 days. */
  expiresIn: z
    .number()
    .int()
    .min(300)
    .max(30 * 24 * 3600),
  multiple: z.boolean().default(false),
});

export const createPostRequestSchema = z
  .object({
    content: z.string().max(MAX_POST_LENGTH).default(''),
    visibility: z.enum(visibilities).default('public'),
    /** Required when visibility is `limited`. */
    aspectIds: z.array(z.uuid()).max(50).default([]),
    inReplyToId: z.uuid().optional(),
    summary: z.string().trim().max(500).default(''),
    sensitive: z.boolean().default(false),
    language: z
      .string()
      .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/)
      .optional(),
    mediaIds: z.array(z.uuid()).max(4).default([]),
    poll: pollRequestSchema.optional(),
    /** Posts in a group; the group decides who reads it, so `visibility` is ignored. */
    groupId: z.uuid().optional(),
    /**
     * "Internet": a public post that also gets a web page search engines may index. Only for
     * public posts outside groups; for the fediverse it stays an ordinary public post.
     */
    indexable: z.boolean().default(false),
  })
  .refine((p) => p.content.trim().length > 0 || p.mediaIds.length > 0 || p.poll !== undefined, {
    message: 'A post needs text, media or a poll',
    path: ['content'],
  });
export type CreatePostRequest = z.input<typeof createPostRequestSchema>;

/** Scheduled posts (issue #28): at least 5 minutes ahead, at most 90 days. */
export const SCHEDULE_MIN_LEAD_SECONDS = 5 * 60;
export const SCHEDULE_MAX_DAYS = 90;
/** Posts one person can have waiting, and how many of them can fall on the same day (UTC). */
export const MAX_SCHEDULED_POSTS = 300;
export const MAX_SCHEDULED_POSTS_PER_DAY = 25;

export const scheduleRequestSchema = z.object({
  /** When to publish: an ISO 8601 time with its offset (sent in UTC by the web). */
  scheduledAt: z.iso.datetime({ offset: true }),
});

/** A post waiting to be published; only its author sees it. */
export interface ScheduledPost {
  id: string;
  scheduledAt: string;
  /** What the post will be created from, as it was sent. */
  params: z.output<typeof createPostRequestSchema>;
  media: MediaAttachment[];
  /** Publishing failed: `error` says why, and the author decides (new time or delete). */
  failed: boolean;
  error: string;
  createdAt: string;
}

export const editPostRequestSchema = z.object({
  content: z.string().max(MAX_POST_LENGTH),
  summary: z.string().trim().max(500).default(''),
  sensitive: z.boolean().default(false),
  /** The attachments, in order, replacing the current ones. Left out, they stay as they are. */
  mediaIds: z.array(z.uuid()).max(4).optional(),
  /**
   * The poll: left out it stays as it is, `null` removes it. Changing the options or the choice
   * mode starts it over without votes; with the same options only the closing time changes.
   */
  poll: pollRequestSchema.nullable().optional(),
  /**
   * Opens the post to more people (followers or aspects → unlisted or public, unlisted → public).
   * Never the other way round: copies already sent out could not be taken back. Not for replies,
   * private messages and posts in groups. Left out, the audience stays as it is.
   */
  visibility: z.enum(['public', 'unlisted']).optional(),
  /** "Internet" on or off, for a public post. Left out, it stays as it is. */
  indexable: z.boolean().optional(),
});
export type EditPostRequest = z.input<typeof editPostRequestSchema>;

export const paginationQuerySchema = z.object({
  maxId: z.uuid().optional(),
  minId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(40).default(20),
});
export type PaginationQuery = z.input<typeof paginationQuerySchema>;

export const aspectRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

export const followRequestSchema = z.object({
  /** Whether their reshares show in your home; left out, an existing choice stays. */
  reblogs: z.boolean().optional(),
});

export const aspectMembershipsRequestSchema = z.object({
  /** Full set of aspects the account should belong to (replaces the current set). */
  aspectIds: z.array(z.uuid()).max(100),
});

export interface Mention {
  id: string;
  username: string;
  acct: string;
  url: string | null;
}

export interface MediaAttachment {
  id: string;
  type: 'image' | 'video' | 'audio' | 'unknown';
  url: string;
  previewUrl: string | null;
  description: string;
  width: number | null;
  height: number | null;
  blurhash: string | null;
}

/** A photo or video of an account, with the post it belongs to. */
export interface ProfileMedia {
  media: MediaAttachment;
  statusId: string;
  /** The post is marked sensitive: the preview is hidden until clicked. */
  sensitive: boolean;
  createdAt: string;
}

export const MAX_ALBUMS = 100;
export const MAX_ALBUM_ITEMS = 1000;

export const albumRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(''),
});
export type AlbumRequest = z.input<typeof albumRequestSchema>;

/** A photo album. Counts and cover only take into account what the viewer may see. */
export interface Album {
  id: string;
  accountId: string;
  name: string;
  description: string;
  mediaCount: number;
  cover: MediaAttachment | null;
  updatedAt: string;
  /** Only when asked about one attachment: whether the album holds it. */
  includes?: boolean;
}

export interface AlbumWithMedia extends Album {
  account: Account;
  items: ProfileMedia[];
}

export interface Poll {
  id: string;
  expiresAt: string | null;
  expired: boolean;
  multiple: boolean;
  /** Total votes (with multiple choice, one voter can cast several). */
  votesCount: number;
  votersCount: number;
  options: { title: string; votesCount: number }[];
  /** Whether the viewer voted, and for which options. */
  voted: boolean;
  ownVotes: number[];
}

export const pollVoteRequestSchema = z.object({
  choices: z
    .array(
      z
        .number()
        .int()
        .min(0)
        .max(MAX_POLL_OPTIONS - 1),
    )
    .min(1)
    .max(MAX_POLL_OPTIONS),
});

/** A post's text in another language, from the server's translation service. */
export interface Translation {
  content: string;
  /** The translated content warning. */
  summary: string;
  /** The language the post was translated from (ISO 639-1). */
  sourceLanguage: string;
  /** The language it was translated to. */
  language: string;
  provider: string;
}

/** Preview of the page a post links to: title, description and image (stored on this server). */
export interface PreviewCard {
  url: string;
  title: string;
  description: string;
  /** The site's name, or its domain. */
  siteName: string;
  image: string | null;
  width: number | null;
  height: number | null;
}

export interface Status {
  id: string;
  uri: string | null;
  url: string | null;
  createdAt: string;
  editedAt: string | null;
  account: Account;
  content: string;
  summary: string;
  sensitive: boolean;
  visibility: Visibility;
  /** "Internet": public, and search engines may index it (its web page carries the text). */
  indexable: boolean;
  language: string | null;
  inReplyToId: string | null;
  inReplyToAccountId: string | null;
  /** Handle of the replied-to author (`user` or `user@domain`), for "Replying to @…". */
  inReplyToAccountAcct: string | null;
  reblog: Status | null;
  repliesCount: number;
  reblogsCount: number;
  /** Hearts and hugs together: servers without hugs see a like. */
  likesCount: number;
  /** How many of the likes are hugs. */
  hugsCount: number;
  mentions: Mention[];
  tags: { name: string }[];
  media: MediaAttachment[];
  poll: Poll | null;
  /** Preview of the first link, when its page has one (missing on older servers' data). */
  card?: PreviewCard | null;
  /** Viewer-specific flags; false when signed out. */
  liked: boolean;
  /** The viewer's like is a hug (then `liked` is true too). */
  hugged: boolean;
  reblogged: boolean;
  bookmarked: boolean;
  /** Aspects a limited post was shared with; only present for the author. */
  aspectIds?: string[];
  /** True in the list of an account's pinned posts. */
  pinned?: boolean;
  /** Markdown source of a local post; only present for the author (for editing). */
  source?: string;
  /** The group the post was written in. */
  group?: GroupSummary | null;
  /** In a group with post approval: waiting for a moderator (seen by its author and moderators). */
  pendingApproval?: boolean;
}

export interface StatusContext {
  ancestors: Status[];
  descendants: Status[];
}

export interface Relationship {
  id: string;
  following: boolean;
  /** Whether their reshares show in your home (you follow them, or asked to). */
  showingReblogs: boolean;
  requested: boolean;
  followedBy: boolean;
  blocking: boolean;
  blockedBy: boolean;
  muting: boolean;
  /** Your aspects this account belongs to. */
  aspectIds: string[];
}

export interface Aspect {
  id: string;
  name: string;
  memberCount: number;
}

export type NotificationType =
  | 'follow'
  | 'follow_request'
  | 'mention'
  | 'reply'
  | 'reblog'
  | 'like'
  | 'hug'
  | 'poll'
  | 'group_request'
  | 'group_invite'
  | 'group_accepted'
  | 'group_post_pending'
  | 'group_post_approved'
  | 'group_post_rejected';

export interface Notification {
  id: string;
  type: NotificationType;
  createdAt: string;
  read: boolean;
  account: Account;
  status: Status | null;
  /** For group requests, invitations and approvals. */
  group?: GroupSummary | null;
}

export const groupPrivacies = ['public', 'private', 'secret'] as const;
/**
 * public: anyone can read and join; private: listed, members only, joining needs approval;
 * secret: members only and unlisted, by invitation.
 */
export type GroupPrivacy = (typeof groupPrivacies)[number];
export const groupRoles = ['admin', 'moderator', 'member'] as const;
export type GroupRole = (typeof groupRoles)[number];
export type GroupMemberState = 'member' | 'requested' | 'invited';

export interface GroupSummary {
  id: string;
  /** Handle: `name` here, `name@domain` for the fediverse. */
  handle: string;
  name: string;
  privacy: GroupPrivacy;
  avatarUrl: string | null;
}

export interface Group extends GroupSummary {
  description: string;
  headerUrl: string | null;
  url: string;
  membersCount: number;
  createdAt: string;
  /** The viewer's place in the group, if any. */
  membership: { role: GroupRole; state: GroupMemberState } | null;
  /** Join requests waiting, for moderators and admins. */
  requestsCount?: number;
  /** A public group whose new members wait for a moderator (private groups always do). */
  joinApproval: boolean;
  /** Posts and comments of members wait for a moderator. */
  postApproval: boolean;
  /** Posts waiting for approval, for moderators and admins. */
  pendingPostsCount?: number;
}

export interface GroupMember {
  account: Account;
  role: GroupRole;
  state: GroupMemberState;
  createdAt: string;
}

export const createGroupRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  handle: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_]{1,30}$/, 'Use 1-30 letters, digits or underscores'),
  description: z.string().trim().max(2000).default(''),
  privacy: z.enum(groupPrivacies).default('public'),
});
export type CreateGroupRequest = z.input<typeof createGroupRequestSchema>;

export const updateGroupRequestSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(2000).optional(),
  privacy: z.enum(groupPrivacies).optional(),
  joinApproval: z.boolean().optional(),
  postApproval: z.boolean().optional(),
});
export type UpdateGroupRequest = z.input<typeof updateGroupRequestSchema>;

/** Messages pushed over the streaming WebSocket. */
export type StreamEvent =
  | { event: 'update'; stream: string; payload: Status }
  | { event: 'status.update'; stream: string; payload: Status }
  | { event: 'delete'; stream: string; payload: string }
  | { event: 'notification'; stream: string; payload: Notification }
  /** You read notifications, here or elsewhere; `unread` as in the bell. */
  | { event: 'notifications.read'; stream: string; payload: { unread: number } }
  /** Someone in a private conversation is writing (sent every few seconds while they type). */
  | {
      event: 'conversation.typing';
      stream: string;
      payload: { conversationId: string; account: Account };
    }
  /** Someone read a private conversation up to `lastReadId`. */
  | {
      event: 'conversation.read';
      stream: string;
      payload: { conversationId: string; accountId: string; lastReadId: string };
    };

/** A private conversation: a thread of direct posts. */
export interface Conversation {
  /** Id of the first post of the thread. */
  id: string;
  accounts: Account[];
  lastStatus: Status;
  /** Someone else wrote after the last message you saw. */
  unread: boolean;
}

/** Up to which message another participant has read the conversation. */
export interface ConversationSeen {
  accountId: string;
  lastReadId: string;
}

/** One private conversation with a page of its messages, newest first. */
export interface ConversationDetail {
  id: string;
  /** The other participants. */
  accounts: Account[];
  messages: Status[];
  /** How far the other participants of this server have read (remote servers don't say). */
  seen: ConversationSeen[];
}

/** A hashtag the user chose not to see: from everyone, or only from `account`. */
export interface HiddenTag {
  id: string;
  name: string;
  account: Account | null;
}

/** What you did to a post, in "My activity". */
export const activityKinds = ['like', 'reply', 'reblog', 'bookmark'] as const;
export type ActivityKind = (typeof activityKinds)[number];

/** One thing you did: liked, replied (the reply itself), reshared or saved a post. */
export interface ActivityItem {
  /** Cursor of this item, for `maxId`. */
  id: string;
  type: ActivityKind;
  createdAt: string;
  status: Status;
}

export interface ActivityPage {
  items: ActivityItem[];
  /** Cursor of the next (older) page, null at the end. */
  next: string | null;
}

/** An account suggested in "Who to follow". */
export interface FollowSuggestion {
  account: Account;
  /** `staff`: chosen by the admins; `active`: a local account that posts often. */
  source: 'staff' | 'active';
}
