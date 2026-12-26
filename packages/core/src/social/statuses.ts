import { schema } from '@disbigle/db';
import type { MediaAttachment, Status } from '@disbigle/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { serializeAccount } from '../accounts/serialize.ts';
import type { CoreContext } from '../context.ts';
import { loadCards } from './cards.ts';
import { groupSummaries } from './groups.ts';
import { authorLocales, loadLanguageDetector, postLanguage } from './language.ts';
import { loadPolls } from './polls.ts';
import { visibleTo } from './visibility.ts';

export type PostRow = typeof schema.posts.$inferSelect;
type MediaRow = typeof schema.mediaAttachments.$inferSelect;

const { posts, actors, mentions, tags, postTags, mediaAttachments, likes, bookmarks, postAspects } =
  schema;

export function mediaUrl(ctx: CoreContext, path: string): string {
  return `${ctx.config.PUBLIC_URL}/media/${path}`;
}

export function serializeMedia(ctx: CoreContext, media: MediaRow): MediaAttachment {
  return {
    id: media.id,
    type: media.type,
    url: media.filePath ? mediaUrl(ctx, media.filePath) : (media.remoteUrl ?? ''),
    previewUrl: media.previewPath ? mediaUrl(ctx, media.previewPath) : (media.remoteUrl ?? null),
    description: media.description,
    width: media.width,
    height: media.height,
    blurhash: media.blurhash,
  };
}

/** Turns post rows into API statuses, loading related data in a fixed number of queries. */
export async function hydrateStatuses(
  ctx: CoreContext,
  viewerActorId: string | null,
  rows: PostRow[],
): Promise<Status[]> {
  if (rows.length === 0) return [];
  const { db } = ctx;
  await loadLanguageDetector();

  const reblogIds = [
    ...new Set(rows.map((r) => r.reblogOfId).filter((id): id is string => id !== null)),
  ];
  // A reshare shows its original only to those who may see the original itself.
  const originals =
    reblogIds.length > 0
      ? await db
          .select()
          .from(posts)
          .where(and(inArray(posts.id, reblogIds), visibleTo(viewerActorId)))
      : [];
  const all = [...rows, ...originals];
  const postIds = [...new Set(all.map((p) => p.id))];
  const actorIds = [
    ...new Set([
      ...all.map((p) => p.actorId),
      ...all.map((p) => p.inReplyToActorId).filter((id): id is string => id !== null),
    ]),
  ];

  const [
    actorRows,
    mentionRows,
    tagRows,
    mediaRows,
    likedRows,
    rebloggedRows,
    bookmarkedRows,
    aspectRows,
  ] = await Promise.all([
    db.select().from(actors).where(inArray(actors.id, actorIds)),
    db
      .select({ postId: mentions.postId, actor: actors })
      .from(mentions)
      .innerJoin(actors, eq(actors.id, mentions.actorId))
      .where(inArray(mentions.postId, postIds)),
    db
      .select({ postId: postTags.postId, name: tags.name })
      .from(postTags)
      .innerJoin(tags, eq(tags.id, postTags.tagId))
      .where(inArray(postTags.postId, postIds)),
    db
      .select()
      .from(mediaAttachments)
      .where(inArray(mediaAttachments.postId, postIds))
      .orderBy(mediaAttachments.position),
    viewerActorId
      ? db
          .select({ postId: likes.postId, hug: likes.hug })
          .from(likes)
          .where(and(eq(likes.actorId, viewerActorId), inArray(likes.postId, postIds)))
      : [],
    viewerActorId
      ? db
          .select({ postId: posts.reblogOfId })
          .from(posts)
          .where(
            and(
              eq(posts.actorId, viewerActorId),
              inArray(posts.reblogOfId, postIds),
              isNull(posts.groupId),
            ),
          )
      : [],
    viewerActorId
      ? db
          .select({ postId: bookmarks.postId })
          .from(bookmarks)
          .where(and(eq(bookmarks.actorId, viewerActorId), inArray(bookmarks.postId, postIds)))
      : [],
    viewerActorId
      ? db
          .select({ postId: postAspects.postId, aspectId: postAspects.aspectId })
          .from(postAspects)
          .innerJoin(posts, eq(posts.id, postAspects.postId))
          .where(and(eq(posts.actorId, viewerActorId), inArray(postAspects.postId, postIds)))
      : [],
  ]);

  const actorsById = new Map(actorRows.map((a) => [a.id, serializeAccount(a)]));
  const locales = await authorLocales(
    ctx,
    actorRows.filter((a) => a.domain === null).map((a) => a.id),
  );
  const [pollsByPost, cards] = await Promise.all([
    loadPolls(ctx, viewerActorId, postIds),
    loadCards(ctx, postIds),
  ]);
  const groupsById = await groupSummaries(
    ctx,
    all.map((p) => p.groupId).filter((id): id is string => id !== null),
  );
  const pinnedIds = viewerActorId
    ? new Set(
        (
          await db
            .select({ postId: schema.pins.postId })
            .from(schema.pins)
            .where(
              and(eq(schema.pins.actorId, viewerActorId), inArray(schema.pins.postId, postIds)),
            )
        ).map((p) => p.postId),
      )
    : new Set<string>();
  const hugRows = await db
    .select({ postId: likes.postId, count: sql<number>`count(*)::int` })
    .from(likes)
    .where(and(inArray(likes.postId, postIds), eq(likes.hug, true)))
    .groupBy(likes.postId);
  const hugs = new Map(hugRows.map((r) => [r.postId, r.count]));
  const liked = new Set(likedRows.map((r) => r.postId));
  const hugged = new Set(likedRows.filter((r) => r.hug).map((r) => r.postId));
  const reblogged = new Set(rebloggedRows.map((r) => r.postId));
  const bookmarked = new Set(bookmarkedRows.map((r) => r.postId));
  const originalsById = new Map(originals.map((p) => [p.id, p]));

  const serialize = (post: PostRow): Status => {
    const account = actorsById.get(post.actorId);
    if (!account) throw new Error(`Missing actor ${post.actorId}`);
    const original = post.reblogOfId ? originalsById.get(post.reblogOfId) : undefined;
    const status: Status = {
      id: post.id,
      uri: post.apUri,
      url: post.apUrl,
      createdAt: post.createdAt.toISOString(),
      editedAt: post.editedAt?.toISOString() ?? null,
      account,
      content: post.contentHtml,
      summary: post.summary,
      sensitive: post.sensitive,
      visibility: post.visibility,
      indexable: post.indexable,
      // Few servers say which language a post is in: guessed from the text when missing.
      language: postLanguage(post, locales.get(post.actorId)),
      inReplyToId: post.inReplyToId,
      inReplyToAccountId: post.inReplyToActorId,
      inReplyToAccountAcct: post.inReplyToActorId
        ? (actorsById.get(post.inReplyToActorId)?.acct ?? null)
        : null,
      reblog: original ? serialize(original) : null,
      repliesCount: post.repliesCount,
      reblogsCount: post.reblogsCount,
      likesCount: post.likesCount,
      hugsCount: hugs.get(post.id) ?? 0,
      mentions: mentionRows
        .filter((m) => m.postId === post.id)
        .map((m) => {
          const a = serializeAccount(m.actor);
          return { id: a.id, username: a.username, acct: a.acct, url: a.url };
        }),
      tags: tagRows.filter((t) => t.postId === post.id).map((t) => ({ name: t.name })),
      media: mediaRows.filter((m) => m.postId === post.id).map((m) => serializeMedia(ctx, m)),
      poll: pollsByPost.get(post.id) ?? null,
      card: cards.get(post.id) ?? null,
      liked: liked.has(post.id),
      hugged: hugged.has(post.id),
      reblogged: reblogged.has(post.id),
      bookmarked: bookmarked.has(post.id),
    };
    if (post.actorId === viewerActorId && post.source !== null) status.source = post.source;
    if (pinnedIds.has(post.id)) status.pinned = true;
    if (post.groupId) status.group = groupsById.get(post.groupId) ?? null;
    if (post.pendingApproval) status.pendingApproval = true;
    if (post.actorId === viewerActorId && post.visibility === 'limited') {
      status.aspectIds = aspectRows.filter((r) => r.postId === post.id).map((r) => r.aspectId);
    }
    return status;
  };

  return rows.filter((row) => !row.reblogOfId || originalsById.has(row.reblogOfId)).map(serialize);
}
