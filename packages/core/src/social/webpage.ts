import { schema } from '@disbigle/db';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { CoreContext } from '../context.ts';
import { mediaUrl } from './statuses.ts';

/**
 * What the web pages of "Internet" posts show to search engines and link previews: the posts
 * people chose to publish for everyone on the web, and the profiles that have some. Everything
 * else (the fediverse's public posts included) stays out of search engines.
 */

const { actors, posts, mediaAttachments } = schema;

/** Posts listed on a profile's page. */
const PROFILE_POSTS = 20;

export interface WebAuthor {
  username: string;
  displayName: string;
  summaryHtml: string;
  avatarUrl: string | null;
  url: string;
}

export interface WebPost {
  id: string;
  url: string;
  contentHtml: string;
  summary: string;
  sensitive: boolean;
  language: string | null;
  createdAt: Date;
  images: { url: string; description: string }[];
}

export type WebPage =
  | { kind: 'post'; author: WebAuthor; post: WebPost }
  | { kind: 'profile'; author: WebAuthor; posts: WebPost[] };

const indexablePost = and(
  eq(posts.indexable, true),
  eq(posts.visibility, 'public'),
  eq(posts.pendingApproval, false),
  isNull(posts.reblogOfId),
  isNull(posts.groupId),
);

async function findAuthor(ctx: CoreContext, username: string) {
  const [actor] = await ctx.db
    .select()
    .from(actors)
    .where(and(eq(actors.username, username), isNull(actors.domain), isNull(actors.suspendedAt)));
  if (!actor || actor.isGroup) return null;
  const author: WebAuthor = {
    username: actor.username,
    displayName: actor.displayName || actor.username,
    summaryHtml: actor.summary,
    avatarUrl: actor.avatarUrl,
    url: `${ctx.config.PUBLIC_URL}/@${actor.username}`,
  };
  return { actor, author };
}

async function toWebPosts(ctx: CoreContext, rows: (typeof posts.$inferSelect)[]) {
  const media =
    rows.length > 0
      ? await ctx.db
          .select()
          .from(mediaAttachments)
          .where(
            and(
              inArray(
                mediaAttachments.postId,
                rows.map((row) => row.id),
              ),
              eq(mediaAttachments.type, 'image'),
            ),
          )
          .orderBy(asc(mediaAttachments.createdAt))
      : [];
  return rows.map(
    (row): WebPost => ({
      id: row.id,
      url: row.apUrl ?? `${ctx.config.PUBLIC_URL}/statuses/${row.id}`,
      contentHtml: row.contentHtml,
      summary: row.summary,
      sensitive: row.sensitive,
      language: row.language,
      createdAt: row.createdAt,
      images: media
        .filter((m) => m.postId === row.id)
        .map((m) => ({
          url: m.filePath ? mediaUrl(ctx, m.filePath) : (m.remoteUrl ?? ''),
          description: m.description,
        }))
        .filter((m) => m.url),
    }),
  );
}

/** The page of `@username/statusId`, when that post is an "Internet" post of this server. */
export async function webPostPage(
  ctx: CoreContext,
  username: string,
  postId: string,
): Promise<WebPage | null> {
  if (!/^[0-9a-f-]{36}$/i.test(postId)) return null;
  const found = await findAuthor(ctx, username);
  if (!found) return null;
  const [row] = await ctx.db
    .select()
    .from(posts)
    .where(and(eq(posts.id, postId), eq(posts.actorId, found.actor.id), indexablePost));
  if (!row) return null;
  const [post] = await toWebPosts(ctx, [row]);
  return post ? { kind: 'post', author: found.author, post } : null;
}

/** The page of `@username`, when they published at least one "Internet" post. */
export async function webProfilePage(ctx: CoreContext, username: string): Promise<WebPage | null> {
  const found = await findAuthor(ctx, username);
  if (!found) return null;
  const rows = await ctx.db
    .select()
    .from(posts)
    .where(and(eq(posts.actorId, found.actor.id), indexablePost))
    .orderBy(desc(posts.id))
    .limit(PROFILE_POSTS);
  if (rows.length === 0) return null;
  return { kind: 'profile', author: found.author, posts: await toWebPosts(ctx, rows) };
}
