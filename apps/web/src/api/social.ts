import type {
  Account,
  ActivityKind,
  ActivityPage,
  Album,
  AlbumRequest,
  AlbumWithMedia,
  Aspect,
  Conversation,
  ConversationDetail,
  CreatePostRequest,
  EditPostRequest,
  FollowSuggestion,
  HiddenTag,
  MediaAttachment,
  Notification,
  PresenceState,
  PreviewCard,
  ProfileMedia,
  Relationship,
  ScheduledPost,
  Status,
  StatusContext,
  Translation,
} from '@disbigle/shared';
import { api, queryString } from './client.ts';

type Ok = { status: 'ok' };

/** Cursor parameters: `maxId` pages to older items, `minId` to newer ones. */
export interface PageParams {
  maxId?: string | undefined;
  minId?: string | undefined;
  limit?: number | undefined;
}

export const PAGE_SIZE = 20;

/** Offset paging for follower and following lists. */
export interface OffsetPage {
  limit?: number;
  offset?: number;
}

export type { Conversation };

export interface TagInfo {
  name: string;
  following: boolean;
  /** Hidden from your timelines (from everyone). */
  hidden: boolean;
  postsCount: number;
}

export const reportCategories = ['spam', 'illegal', 'harassment', 'violation', 'other'] as const;
export type ReportCategory = (typeof reportCategories)[number];

export interface ReportRequest {
  accountId: string;
  statusIds: string[];
  category: ReportCategory;
  comment: string;
}

const id = (value: string) => encodeURIComponent(value);

export type StatusAction =
  | 'like'
  | 'hug'
  | 'unlike'
  | 'reblog'
  | 'unreblog'
  | 'bookmark'
  | 'unbookmark'
  | 'pin'
  | 'unpin';
export type AccountAction = 'follow' | 'unfollow' | 'block' | 'unblock' | 'mute' | 'unmute';

export const social = {
  // Statuses
  createStatus: (body: CreatePostRequest) => api.post<Status>('/statuses', body),

  // Scheduled posts (issue #28)
  scheduledPosts: () => api.get<ScheduledPost[]>('/scheduled_statuses'),
  schedulePost: (body: CreatePostRequest & { scheduledAt: string }) =>
    api.post<ScheduledPost>('/scheduled_statuses', body),
  reschedulePost: (postId: string, scheduledAt: string) =>
    api.patch<ScheduledPost>(`/scheduled_statuses/${id(postId)}`, { scheduledAt }),
  deleteScheduledPost: (postId: string) => api.delete<Ok>(`/scheduled_statuses/${id(postId)}`),
  status: (statusId: string) => api.get<Status>(`/statuses/${id(statusId)}`),
  context: (statusId: string) => api.get<StatusContext>(`/statuses/${id(statusId)}/context`),
  heartedBy: (statusId: string, page: OffsetPage = {}) =>
    api.get<Account[]>(`/statuses/${id(statusId)}/hearted_by${queryString({ ...page })}`),
  huggedBy: (statusId: string, page: OffsetPage = {}) =>
    api.get<Account[]>(`/statuses/${id(statusId)}/hugged_by${queryString({ ...page })}`),
  resharedBy: (statusId: string, page: OffsetPage = {}) =>
    api.get<Account[]>(`/statuses/${id(statusId)}/reshared_by${queryString({ ...page })}`),
  editStatus: (statusId: string, body: EditPostRequest) =>
    api.put<Status>(`/statuses/${id(statusId)}`, body),
  deleteStatus: (statusId: string) => api.delete<Ok>(`/statuses/${id(statusId)}`),
  statusAction: (statusId: string, action: StatusAction) =>
    api.post<Status>(`/statuses/${id(statusId)}/${action}`),
  translateStatus: (statusId: string, lang: string) =>
    api.post<Translation>(`/statuses/${id(statusId)}/translate`, { lang }),

  // Timelines
  homeTimeline: (page: PageParams) =>
    api.get<Status[]>(`/timelines/home${queryString({ ...page })}`),
  publicTimeline: (page: PageParams & { local?: boolean }) =>
    api.get<Status[]>(
      `/timelines/public${queryString({ ...page, local: page.local ? 'true' : undefined })}`,
    ),
  tagTimeline: (tag: string, page: PageParams) =>
    api.get<Status[]>(`/timelines/tag/${id(tag)}${queryString({ ...page })}`),
  aspectTimeline: (aspectId: string, page: PageParams) =>
    api.get<Status[]>(`/timelines/aspect/${id(aspectId)}${queryString({ ...page })}`),
  activity: (page: PageParams & { type?: ActivityKind | undefined }) =>
    api.get<ActivityPage>(`/timelines/activity${queryString({ ...page })}`),
  bookmarks: (page: PageParams) =>
    api.get<Status[]>(`/timelines/bookmarks${queryString({ ...page })}`),
  accountStatuses: (accountId: string, page: PageParams & { excludeReplies?: boolean }) =>
    api.get<Status[]>(
      `/accounts/${id(accountId)}/statuses${queryString({
        ...page,
        excludeReplies: page.excludeReplies ? 'true' : undefined,
      })}`,
    ),

  /** An account's pinned posts (up to 5), each with `pinned: true`. */
  pinnedStatuses: (accountId: string) =>
    api.get<Status[]>(`/accounts/${id(accountId)}/statuses?pinned=true`),

  // Photos and albums
  /** Photos and videos of an account's posts, newest first. */
  accountMedia: (accountId: string, page: PageParams) =>
    api.get<ProfileMedia[]>(`/accounts/${id(accountId)}/media${queryString({ ...page })}`),
  /** With `mediaId` (own albums only), each album says whether it holds that attachment. */
  accountAlbums: (accountId: string, mediaId?: string) =>
    api.get<Album[]>(`/accounts/${id(accountId)}/albums${queryString({ mediaId })}`),
  album: (albumId: string) => api.get<AlbumWithMedia>(`/albums/${id(albumId)}`),
  createAlbum: (body: AlbumRequest) => api.post<Album>('/albums', body),
  updateAlbum: (albumId: string, body: AlbumRequest) =>
    api.patch<Album>(`/albums/${id(albumId)}`, body),
  deleteAlbum: (albumId: string) => api.delete<Ok>(`/albums/${id(albumId)}`),
  setInAlbum: (albumId: string, mediaId: string, included: boolean) =>
    included
      ? api.put<Ok>(`/albums/${id(albumId)}/media/${id(mediaId)}`, {})
      : api.delete<Ok>(`/albums/${id(albumId)}/media/${id(mediaId)}`),

  // Accounts
  /** "Who to follow" for the signed-in user. */
  followSuggestions: (limit = 20) =>
    api.get<FollowSuggestion[]>(`/suggestions${queryString({ limit })}`),
  relationships: (ids: string[]) =>
    api.get<Relationship[]>(`/accounts/relationships${queryString({ 'id[]': ids })}`),
  accountAction: (accountId: string, action: AccountAction) =>
    api.post<Relationship>(`/accounts/${id(accountId)}/${action}`),
  /** Shows or hides in Home the reshares of an account you follow (issue #39). */
  showReblogs: (accountId: string, reblogs: boolean) =>
    api.post<Relationship>(`/accounts/${id(accountId)}/follow`, { reblogs }),
  setAspectMemberships: (accountId: string, aspectIds: string[]) =>
    api.put<Relationship>(`/accounts/${id(accountId)}/aspects`, { aspectIds }),
  followers: (accountId: string, page: OffsetPage = {}) =>
    api.get<Account[]>(`/accounts/${id(accountId)}/followers${queryString({ ...page })}`),
  following: (accountId: string, page: OffsetPage = {}) =>
    api.get<Account[]>(`/accounts/${id(accountId)}/following${queryString({ ...page })}`),
  authorizeFollowRequest: (accountId: string) =>
    api.post<Relationship>(`/follow_requests/${id(accountId)}/authorize`),
  rejectFollowRequest: (accountId: string) =>
    api.post<Relationship>(`/follow_requests/${id(accountId)}/reject`),

  // Aspects
  aspects: () => api.get<Aspect[]>('/aspects'),
  createAspect: (name: string) => api.post<Aspect>('/aspects', { name }),
  renameAspect: (aspectId: string, name: string) =>
    api.patch<Aspect>(`/aspects/${id(aspectId)}`, { name }),
  deleteAspect: (aspectId: string) => api.delete<Ok>(`/aspects/${id(aspectId)}`),
  aspectMembers: (aspectId: string) => api.get<Account[]>(`/aspects/${id(aspectId)}/members`),
  contacts: (filter: { aspectId?: string; only?: 'followers' }, page: OffsetPage = {}) =>
    api.get<{ account: Account; relationship: Relationship }[]>(
      `/me/contacts${queryString({ ...filter, ...page })}`,
    ),

  // Notifications
  notifications: (page: PageParams) =>
    api.get<Notification[]>(`/notifications${queryString({ ...page })}`),
  unreadCount: () => api.get<{ count: number }>('/notifications/unread_count'),
  markNotificationsRead: () => api.post<Ok>('/notifications/read'),

  // Private conversations (direct and limited threads)
  conversations: (page: PageParams) =>
    api.get<Conversation[]>(`/timelines/conversations${queryString({ ...page })}`),
  conversation: (conversationId: string, page: PageParams = {}) =>
    api.get<ConversationDetail>(
      `/timelines/conversations/${id(conversationId)}${queryString({ ...page })}`,
    ),
  readConversation: (conversationId: string) =>
    api.post<{ lastReadId: string | null }>(`/timelines/conversations/${id(conversationId)}/read`),
  /** Deletes it for you only; the others keep their copy. */
  deleteConversation: (conversationId: string) =>
    api.delete<Ok>(`/timelines/conversations/${id(conversationId)}`),
  typing: (conversationId: string) =>
    api.post<Ok>(`/timelines/conversations/${id(conversationId)}/typing`),
  conversationPresence: (conversationId: string) =>
    api.get<Record<string, PresenceState>>(
      `/timelines/conversations/${id(conversationId)}/presence`,
    ),
  previewPost: (content: string) => api.post<{ html: string }>('/statuses/preview', { content }),
  linkPreview: (url: string) =>
    api.get<{ card: PreviewCard | null }>(`/link_preview${queryString({ url })}`),
  presence: (active: boolean) => api.post<Ok>('/me/presence', { active }),
  unreadConversations: () => api.get<{ count: number }>('/timelines/conversations/unread_count'),

  // Polls
  vote: (pollId: string, choices: number[]) =>
    api.post<Status>(`/polls/${id(pollId)}/votes`, { choices }),

  // Hashtags
  tag: (name: string) => api.get<TagInfo>(`/tags/${id(name)}`),
  followTag: (name: string, follow: boolean) =>
    api.post<TagInfo>(`/tags/${id(name)}/${follow ? 'follow' : 'unfollow'}`),
  followedTags: () => api.get<string[]>('/tags/followed'),
  hiddenTags: () => api.get<HiddenTag[]>('/hidden_tags'),
  /** Hides a hashtag from your timelines: from everyone, or only from `accountId`. */
  hideTag: (name: string, accountId: string | null = null) =>
    api.post<HiddenTag>('/hidden_tags', { name, accountId }),
  unhideTag: (hiddenId: string) => api.delete<{ status: string }>(`/hidden_tags/${id(hiddenId)}`),
  hidePost: (statusId: string, hide: boolean) =>
    api.post<{ status: string }>(`/statuses/${id(statusId)}/${hide ? 'hide' : 'unhide'}`),

  // Search and reports
  /** Full-text search in posts the viewer may see, newest first. */
  searchStatuses: (q: string, page: PageParams) =>
    api.get<Status[]>(`/search/statuses${queryString({ q, ...page })}`),
  /** Hashtags starting with `q` (a leading `#` is ignored), most used first. */
  searchTags: (q: string, limit = 20) =>
    api.get<TagInfo[]>(`/search/tags${queryString({ q, limit })}`),
  searchAccounts: (q: string) => api.get<Account[]>(`/search/accounts${queryString({ q })}`),
  /** Fetches a remote account by handle or URL; `null` when nothing was found. */
  resolveAccount: (q: string) => api.post<Account | null>('/search/resolve', { q }),
  /** A bare nickname tried as `nick@server` on the servers this one already knows. */
  searchNetwork: (q: string) =>
    api.post<{ accounts: Account[]; servers: number }>('/search/network', { q }),
  /** Imports a public remote post by its URL; `null` when nothing was found. */
  resolveStatus: (q: string) => api.post<Status | null>('/search/resolve_status', { q }),
  report: (body: ReportRequest) => api.post<{ id: string }>('/reports', body),

  // Media
  uploadMedia: (file: File, description = '') => {
    const form = new FormData();
    // The server reads fields that come before the file, so the description goes first.
    form.append('description', description);
    form.append('file', file);
    return api.upload<MediaAttachment>('/media', form);
  },
  updateMedia: (mediaId: string, description: string) =>
    api.put<MediaAttachment>(`/media/${id(mediaId)}`, { description }),
};
