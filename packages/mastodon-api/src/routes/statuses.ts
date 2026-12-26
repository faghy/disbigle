import {
  aspectTimeline,
  bookmark,
  bookmarksTimeline,
  createPost,
  createReport,
  DomainError,
  deleteConversation,
  deletePost,
  editPost,
  getConversation,
  getStatus,
  getStatusContext,
  getVisiblePost,
  homeTimeline,
  hydrateStatuses,
  like,
  listConversations,
  markConversationRead,
  namedLikesFor,
  pinPost,
  presenceOf,
  previewPostContent,
  publicTimeline,
  publishArticle,
  publishArticleSchema,
  reblog,
  recordPresence,
  schedulePost,
  serializeAccount,
  tagTimeline,
  translatePost,
  unbookmark,
  unlike,
  unpinPost,
  unreblog,
  updateMediaDescription,
  visibleTo,
  votePoll,
} from '@disbigle/core';
import { schema } from '@disbigle/db';
import { type CreatePostRequest, MAX_POLL_OPTIONS, type Status } from '@disbigle/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireUser, viewerId } from '../auth.ts';
import { mapAccount, mapPoll, parseVisibility } from '../entities/mappers.ts';
import { Presenter } from '../entities/presenter.ts';
import {
  body,
  bool,
  type FormObject,
  idParam,
  int,
  isUuid,
  list,
  MastodonError,
  obj,
  type PageParams,
  pageParams,
  parseQuery,
  setLinkHeader,
  str,
  strings,
} from '../http.ts';
import { readInput } from '../multipart.ts';
import type { Deps } from '../options.ts';
import { corePage, cursorOrder, cursorsOf, cursorWhere, newestFirst } from '../paging.ts';
import { idList, sendAccountPage } from './accounts.ts';
import { mapScheduledStatus } from './scheduled.ts';

const { posts, likes, actors } = schema;

const MIN_POLL_SECONDS = 300;
const MAX_POLL_SECONDS = 30 * 24 * 3600;
const IDEMPOTENCY_TTL_SECONDS = 3600;

function uuids(values: string[], what: string): string[] {
  if (!values.every(isUuid)) throw new MastodonError(422, `Validation failed: unknown ${what}`);
  return values.map((v) => v.toLowerCase());
}

/** Mastodon `POST /api/v1/statuses` parameters as our create request. */
/** The `poll` parameters of a status form, if it has options. */
function pollOf(fields: FormObject): CreatePostRequest['poll'] {
  const poll = obj(fields.poll);
  const options = strings(poll.options);
  if (options.length === 0) return undefined;
  if (options.length > MAX_POLL_OPTIONS) {
    throw new MastodonError(
      422,
      `Validation failed: a poll can have at most ${MAX_POLL_OPTIONS} options`,
    );
  }
  const expiresIn = int(poll.expires_in) ?? 24 * 3600;
  return {
    options,
    expiresIn: Math.min(Math.max(expiresIn, MIN_POLL_SECONDS), MAX_POLL_SECONDS),
    multiple: bool(poll.multiple) ?? false,
  };
}

export function toCreateRequest(fields: FormObject): CreatePostRequest {
  const request: CreatePostRequest = {
    content: str(fields.status) ?? '',
    summary: str(fields.spoiler_text) ?? '',
    sensitive: bool(fields.sensitive) ?? false,
    mediaIds: uuids(strings(fields.media_ids), 'media'),
  };
  const visibility = parseVisibility(str(fields.visibility));
  if (str(fields.visibility) && !visibility) {
    throw new MastodonError(422, 'Validation failed: visibility is invalid');
  }
  if (visibility) request.visibility = visibility;
  // Disbigle extension: `visibility=limited` with `aspect_ids[]` shares with aspects (lists).
  const aspectIds = strings(fields.aspect_ids);
  if (aspectIds.length > 0) request.aspectIds = uuids(aspectIds, 'list');
  // Disbigle extension: `indexable=true` with a public post is the "Internet" audience.
  if (bool(fields.indexable)) request.indexable = true;
  // Disbigle extension: `group_id` posts in a group, which decides who reads it.
  const groupId = str(fields.group_id);
  if (groupId) {
    if (!isUuid(groupId)) throw new MastodonError(404, 'Record not found');
    request.groupId = groupId.toLowerCase();
  }
  const replyTo = str(fields.in_reply_to_id);
  if (replyTo) {
    if (!isUuid(replyTo)) throw new MastodonError(404, 'Record not found');
    request.inReplyToId = replyTo.toLowerCase();
  }
  const language = str(fields.language)?.trim();
  if (language && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(language)) request.language = language;
  const poll = pollOf(fields);
  if (poll) request.poll = poll;
  return request;
}

function reportCategory(category: string | undefined) {
  if (category === 'spam' || category === 'violation') return category;
  return category === 'legal' ? 'illegal' : 'other';
}

export async function statusRoutes(app: FastifyInstance, deps: Deps) {
  const { ctx, baseUrl } = deps;

  const sendStatuses = async (
    request: FastifyRequest,
    reply: FastifyReply,
    viewer: string | null,
    statuses: Status[],
  ) => {
    setLinkHeader(request, reply, baseUrl, cursorsOf(statuses.map((s) => s.id)), { hasNext: true });
    return new Presenter(ctx, viewer).statuses(statuses);
  };

  // --- Statuses ---

  app.post(
    '/api/v1/statuses',
    { config: { rateLimit: { max: 60, timeWindow: '5 minutes' } } },
    async (request, reply) => {
      const user = requireUser(request, 'write:statuses');
      const presenter = new Presenter(ctx, user.actorId);
      const key = request.headers['idempotency-key'];
      const idempotencyKey =
        typeof key === 'string' && key
          ? `mastodon:idempotency:${user.userId}:${key.slice(0, 200)}`
          : null;
      if (idempotencyKey) {
        const previous = await ctx.kv.get(idempotencyKey);
        if (previous) {
          const existing = await getStatus(ctx, user.actorId, previous).catch(() => null);
          if (existing) return presenter.status(existing);
        }
      }
      const { fields } = await readInput(request);
      // `scheduled_at`: kept and published later, answered with a ScheduledStatus.
      const scheduledAt = str(fields.scheduled_at);
      if (scheduledAt) {
        const when = new Date(scheduledAt);
        if (Number.isNaN(when.getTime()))
          throw new MastodonError(422, 'Validation failed: scheduled_at is invalid');
        const scheduled = await schedulePost(ctx, user.actorId, toCreateRequest(fields), when);
        return reply.status(200).send(mapScheduledStatus(scheduled));
      }
      const status = await createPost(ctx, user.actorId, toCreateRequest(fields));
      if (idempotencyKey) await ctx.kv.set(idempotencyKey, status.id, IDEMPOTENCY_TTL_SECONDS);
      return reply.status(200).send(await presenter.status(status));
    },
  );

  /**
   * Disbigle extension, for websites (the Cleitext "disbigle" plugin): announces an article in
   * all its languages. The public post is in the main language; mentioned people of this server
   * get a reply in their own language when the site has it. JSON body, see `publishArticle`.
   */
  app.post(
    '/api/v1/disbigle/articles',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const user = requireUser(request, 'write:statuses');
      const presenter = new Presenter(ctx, user.actorId);
      const key = request.headers['idempotency-key'];
      const idempotencyKey =
        typeof key === 'string' && key
          ? `disbigle:article:${user.userId}:${key.slice(0, 200)}`
          : null;
      if (idempotencyKey) {
        const previous = await ctx.kv.get(idempotencyKey);
        if (previous) return reply.status(200).send(JSON.parse(previous));
      }
      const parsed = publishArticleSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new MastodonError(
          422,
          `Validation failed: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join(', ')}`,
        );
      }
      const published = await publishArticle(ctx, user.actorId, parsed.data);
      const result = {
        status: await presenter.status(published.status),
        replies: await Promise.all(
          published.replies.map(async (r) => ({
            language: r.language,
            status: await presenter.status(r.status),
          })),
        ),
      };
      if (idempotencyKey)
        await ctx.kv.set(idempotencyKey, JSON.stringify(result), IDEMPOTENCY_TTL_SECONDS);
      return reply.status(200).send(result);
    },
  );

  app.get('/api/v1/statuses', async (request) => {
    const viewer = viewerId(request, 'read:statuses');
    const found: Status[] = [];
    for (const id of idList(parseQuery(request).id)) {
      const status = await getStatus(ctx, viewer, id).catch(() => null);
      if (status) found.push(status);
    }
    return new Presenter(ctx, viewer).statuses(found);
  });

  app.get('/api/v1/statuses/:id', async (request) => {
    const viewer = viewerId(request, 'read:statuses');
    return new Presenter(ctx, viewer).status(await getStatus(ctx, viewer, idParam(request)));
  });

  app.put('/api/v1/statuses/:id', async (request) => {
    const user = requireUser(request, 'write:statuses');
    const id = idParam(request);
    const { fields } = await readInput(request);
    const current = await getStatus(ctx, user.actorId, id);
    if (current.account.id !== user.actorId) throw new MastodonError(404, 'Record not found');
    // As on Mastodon, the form describes the whole post: attachments and a poll left out go.
    const mediaIds = uuids(strings(fields.media_ids), 'media');
    for (const attributes of list(fields.media_attributes)) {
      const mediaId = str(obj(attributes).id)?.toLowerCase();
      const description = str(obj(attributes).description);
      if (mediaId && description !== undefined && mediaIds.includes(mediaId))
        await updateMediaDescription(ctx, user.actorId, mediaId, description);
    }
    const widened = str(fields.disbigle_visibility);
    const edited = await editPost(ctx, user.actorId, id, {
      content: str(fields.status) ?? current.source ?? '',
      summary: str(fields.spoiler_text) ?? '',
      sensitive: bool(fields.sensitive) ?? false,
      mediaIds,
      poll: pollOf(fields) ?? null,
      // Disbigle extension: `disbigle_visibility` (with `indexable`) opens the post to more
      // people. The usual `visibility` stays ignored, as on Mastodon: some apps send their
      // default with every edit.
      ...(widened === 'public' || widened === 'unlisted'
        ? { visibility: widened, indexable: bool(fields.indexable) ?? false }
        : {}),
    });
    return new Presenter(ctx, user.actorId).status(edited);
  });

  app.delete('/api/v1/statuses/:id', async (request) => {
    const user = requireUser(request, 'write:statuses');
    const id = idParam(request);
    const status = await getStatus(ctx, user.actorId, id);
    if (status.account.id !== user.actorId) throw new MastodonError(404, 'Record not found');
    // Delete-and-redraft: the response carries the source text.
    const result = await new Presenter(ctx, user.actorId).status(status, { includeSource: true });
    await deletePost(ctx, user.actorId, id);
    return result;
  });

  app.get('/api/v1/statuses/:id/context', async (request) => {
    const viewer = viewerId(request, 'read:statuses');
    const context = await getStatusContext(ctx, viewer, idParam(request));
    const presenter = new Presenter(ctx, viewer);
    return {
      ancestors: await presenter.statuses(context.ancestors),
      descendants: await presenter.statuses(context.descendants),
    };
  });

  app.get('/api/v1/statuses/:id/source', async (request) => {
    const user = requireUser(request, 'read:statuses');
    const status = await getStatus(ctx, user.actorId, idParam(request));
    if (status.account.id !== user.actorId) throw new MastodonError(404, 'Record not found');
    return { id: status.id, text: status.source ?? '', spoiler_text: status.summary };
  });

  app.get('/api/v1/statuses/:id/history', async (request) => {
    const viewer = viewerId(request, 'read:statuses');
    const status = await getStatus(ctx, viewer, idParam(request));
    const [mapped] = await new Presenter(ctx, viewer).statuses([status]);
    if (!mapped) throw new MastodonError(404, 'Record not found');
    // We keep no edit history: the current version is the only one we can show.
    return [
      {
        content: mapped.content,
        spoiler_text: mapped.spoiler_text,
        sensitive: mapped.sensitive,
        created_at: mapped.edited_at ?? mapped.created_at,
        account: mapped.account,
        poll: mapped.poll
          ? { options: mapped.poll.options.map((o) => ({ title: o.title })) }
          : null,
        media_attachments: mapped.media_attachments,
        emojis: [],
      },
    ];
  });

  const statusAction = (
    path: string,
    scopes: string[],
    run: (actorId: string, id: string, query: FormObject) => Promise<Status>,
  ) => {
    app.post(`/api/v1/statuses/:id/${path}`, async (request) => {
      const user = requireUser(request, ...scopes);
      const status = await run(user.actorId, idParam(request), parseQuery(request));
      return new Presenter(ctx, user.actorId).status(status);
    });
  };
  // `hug=false` (Disbigle extension) asks for a heart, also in place of a hug already given.
  statusAction('favourite', ['write:favourites'], (actor, id, query) =>
    like(ctx, actor, id, bool(query.hug) === false ? { hug: false } : {}),
  );
  // Disbigle extension, for the native apps: a hug, taken back with `unfavourite`.
  statusAction('hug', ['write:favourites'], (actor, id) => like(ctx, actor, id, { hug: true }));
  statusAction('unfavourite', ['write:favourites'], (actor, id) => unlike(ctx, actor, id));
  statusAction('bookmark', ['write:bookmarks'], (actor, id) => bookmark(ctx, actor, id));
  statusAction('unbookmark', ['write:bookmarks'], (actor, id) => unbookmark(ctx, actor, id));
  statusAction('unreblog', ['write:statuses'], async (actor, id) => {
    const target = await getVisiblePost(ctx, actor, id);
    return unreblog(ctx, actor, target.reblogOfId ?? target.id);
  });
  // A reblog returns the new reblog wrapper, as Mastodon does (core returns the original).
  statusAction('reblog', ['write:statuses'], async (actor, id) => {
    const original = await reblog(ctx, actor, id);
    const [wrapper] = await ctx.db
      .select()
      .from(posts)
      .where(and(eq(posts.actorId, actor), eq(posts.reblogOfId, original.id)));
    if (!wrapper) return original;
    const [status] = await hydrateStatuses(ctx, actor, [wrapper]);
    return status ?? original;
  });
  // Pins: core refuses non-public posts and more than five pins with bad_request; Mastodon says 422.
  const pinAction = (run: typeof pinPost) => async (actor: string, id: string) => {
    try {
      return await run(ctx, actor, id);
    } catch (error) {
      if (error instanceof DomainError && error.code === 'bad_request') {
        throw new MastodonError(422, `Validation failed: ${error.message}`);
      }
      throw error;
    }
  };
  // Machine translation, into `lang` or the user's language.
  app.post(
    '/api/v1/statuses/:id/translate',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request) => {
      const user = requireUser(request, 'read:statuses');
      const lang = str(body(request).lang) || user.locale;
      const translation = await translatePost(ctx, user.actorId, idParam(request), lang);
      return {
        content: translation.content,
        spoiler_text: translation.summary,
        poll: null,
        media_attachments: [],
        detected_source_language: translation.sourceLanguage,
        provider: translation.provider,
      };
    },
  );
  statusAction('pin', ['write:accounts'], pinAction(pinPost));
  statusAction('unpin', ['write:accounts'], pinAction(unpinPost));
  for (const path of ['mute', 'unmute']) {
    app.post(`/api/v1/statuses/:id/${path}`, async (request) => {
      requireUser(request, 'write:mutes');
      idParam(request);
      throw new MastodonError(422, `Validation failed: ${path} is not supported on this server`);
    });
  }

  /** Who liked a post; `hug` picks only the hugs or only the hearts. */
  const likedBy = async (request: FastifyRequest, reply: FastifyReply, hug?: boolean) => {
    const viewer = viewerId(request, 'read:accounts');
    const post = await getVisiblePost(ctx, viewer, idParam(request));
    const page = pageParams(parseQuery(request), 40, 80);
    const rows = await ctx.db
      .select({ cursor: likes.id, actor: actors })
      .from(likes)
      .innerJoin(actors, eq(actors.id, likes.actorId))
      .where(
        and(
          eq(likes.postId, post.id),
          hug === undefined ? undefined : eq(likes.hug, hug),
          namedLikesFor(viewer, post),
          cursorWhere(likes.id, page),
        ),
      )
      .orderBy(cursorOrder(likes.id, page))
      .limit(page.limit);
    const ordered = newestFirst(rows, page);
    return sendAccountPage(
      request,
      reply,
      deps,
      { actors: ordered.map((r) => r.actor), cursors: cursorsOf(ordered.map((r) => r.cursor)) },
      page,
    );
  };

  app.get('/api/v1/statuses/:id/favourited_by', (request, reply) =>
    likedBy(request, reply, bool(parseQuery(request).hug)),
  );
  // Disbigle extension, for the native apps.
  app.get('/api/v1/statuses/:id/hugged_by', (request, reply) => likedBy(request, reply, true));

  app.get('/api/v1/statuses/:id/reblogged_by', async (request, reply) => {
    const viewer = viewerId(request, 'read:accounts');
    const post = await getVisiblePost(ctx, viewer, idParam(request));
    const page = pageParams(parseQuery(request), 40, 80);
    const rows = await ctx.db
      .select({ cursor: posts.id, actor: actors })
      .from(posts)
      .innerJoin(actors, eq(actors.id, posts.actorId))
      .where(and(eq(posts.reblogOfId, post.id), cursorWhere(posts.id, page)))
      .orderBy(cursorOrder(posts.id, page))
      .limit(page.limit);
    const ordered = newestFirst(rows, page);
    return sendAccountPage(
      request,
      reply,
      deps,
      { actors: ordered.map((r) => r.actor), cursors: cursorsOf(ordered.map((r) => r.cursor)) },
      page,
    );
  });

  // --- Timelines ---

  app.get('/api/v1/timelines/home', async (request, reply) => {
    const user = requireUser(request, 'read:statuses');
    const page = pageParams(parseQuery(request), 20, 40);
    const statuses = await corePage((q) => homeTimeline(ctx, user.actorId, q), page);
    return sendStatuses(request, reply, user.actorId, statuses);
  });

  const filteredTimeline = async (
    request: FastifyRequest,
    reply: FastifyReply,
    viewer: string | null,
    page: PageParams,
    load: (q: Parameters<typeof homeTimeline>[2]) => Promise<Status[]>,
    keep: (status: Status) => boolean,
  ) => {
    const all = await corePage(load, page);
    // Cursors come from the unfiltered page, so filtering never ends pagination early.
    setLinkHeader(request, reply, baseUrl, cursorsOf(all.map((s) => s.id)), { hasNext: true });
    return new Presenter(ctx, viewer).statuses(all.filter(keep));
  };

  app.get('/api/v1/timelines/public', async (request, reply) => {
    const viewer = viewerId(request, 'read:statuses');
    const query = parseQuery(request);
    const page = pageParams(query, 20, 40);
    const local = bool(query.local) ?? false;
    const remote = bool(query.remote) ?? false;
    const onlyMedia = bool(query.only_media) ?? false;
    return filteredTimeline(
      request,
      reply,
      viewer,
      page,
      (q) => publicTimeline(ctx, viewer, { ...q, local }),
      (s) => (!remote || !s.account.local) && (!onlyMedia || s.media.length > 0),
    );
  });

  app.get<{ Params: { tag: string } }>('/api/v1/timelines/tag/:tag', async (request, reply) => {
    const viewer = viewerId(request, 'read:statuses');
    const query = parseQuery(request);
    const page = pageParams(query, 20, 40);
    const local = bool(query.local) ?? false;
    const onlyMedia = bool(query.only_media) ?? false;
    const tag = request.params.tag.replace(/^#/, '');
    return filteredTimeline(
      request,
      reply,
      viewer,
      page,
      (q) => tagTimeline(ctx, viewer, tag, q),
      (s) => (!local || s.account.local) && (!onlyMedia || s.media.length > 0),
    );
  });

  app.get('/api/v1/timelines/list/:id', async (request, reply) => {
    const user = requireUser(request, 'read:lists');
    const id = idParam(request);
    const page = pageParams(parseQuery(request), 20, 40);
    const statuses = await corePage((q) => aspectTimeline(ctx, user.actorId, id, q), page);
    return sendStatuses(request, reply, user.actorId, statuses);
  });

  // --- Bookmarks and favourites ---

  app.get('/api/v1/bookmarks', async (request, reply) => {
    const user = requireUser(request, 'read:bookmarks');
    const page = pageParams(parseQuery(request), 20, 40);
    const statuses = await corePage((q) => bookmarksTimeline(ctx, user.actorId, q), page);
    return sendStatuses(request, reply, user.actorId, statuses);
  });

  app.get('/api/v1/favourites', async (request, reply) => {
    const user = requireUser(request, 'read:favourites');
    const page = pageParams(parseQuery(request), 20, 40);
    // Paginated by like id, as Mastodon paginates by favourite id.
    const rows = await ctx.db
      .select({ cursor: likes.id, post: posts })
      .from(likes)
      .innerJoin(posts, eq(posts.id, likes.postId))
      .where(
        and(eq(likes.actorId, user.actorId), visibleTo(user.actorId), cursorWhere(likes.id, page)),
      )
      .orderBy(cursorOrder(likes.id, page))
      .limit(page.limit);
    const ordered = newestFirst(rows, page);
    const statuses = await hydrateStatuses(
      ctx,
      user.actorId,
      ordered.map((r) => r.post),
    );
    setLinkHeader(request, reply, baseUrl, cursorsOf(ordered.map((r) => r.cursor)), {
      hasNext: ordered.length === page.limit,
    });
    return new Presenter(ctx, user.actorId).statuses(statuses);
  });

  // --- Conversations (threads of direct posts) ---

  app.get('/api/v1/conversations', async (request, reply) => {
    const user = requireUser(request, 'read:statuses');
    const page = pageParams(parseQuery(request), 20, 40);
    const conversations = await listConversations(ctx, user.actorId, {
      ...(page.maxId ? { maxId: page.maxId } : {}),
      limit: page.limit,
    });
    const presenter = new Presenter(ctx, user.actorId);
    const statuses = await presenter.statuses(conversations.map((c) => c.lastStatus));
    const accounts = await presenter.accounts(conversations.flatMap((c) => c.accounts));
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const last = conversations[conversations.length - 1];
    if (last && conversations.length === page.limit) {
      const [path = ''] = request.url.split('?');
      reply.header(
        'Link',
        `<${baseUrl}${path}?limit=${page.limit}&max_id=${last.lastStatus.id}>; rel="next"`,
      );
    }
    return conversations.map((c, i) => ({
      id: c.id,
      unread: c.unread,
      accounts: c.accounts.map((a) => byId.get(a.id) ?? mapAccount(presenter.map, a)),
      last_status: statuses[i] ?? null,
    }));
  });

  /**
   * One conversation as a chat (Disbigle extension, used by the native apps): a page of its
   * messages (newest first, `max_id` for older ones), how far the others read it, and who of
   * them is around (for those who share it).
   */
  app.get('/api/v1/conversations/:id/messages', async (request) => {
    const user = requireUser(request, 'read:statuses');
    const id = idParam(request);
    const query = parseQuery(request);
    const maxId = str(query.max_id);
    const limit = Math.min(Math.max(Number(str(query.limit) ?? 30) || 30, 1), 60);
    const detail = await getConversation(ctx, user.actorId, id, {
      ...(maxId && isUuid(maxId) ? { maxId } : {}),
      limit,
    });
    const presence = await presenceOf(
      ctx,
      detail.accounts.map((a) => a.id),
    );
    const presenter = new Presenter(ctx, user.actorId);
    return {
      id: detail.id,
      accounts: await presenter.accounts(detail.accounts),
      messages: await presenter.statuses(detail.messages),
      seen: detail.seen.map((s) => ({ account_id: s.accountId, last_read_id: s.lastReadId })),
      presence,
    };
  });

  /**
   * The app is open (`active`) or in the background: shown to people in your conversations if
   * you chose to share your status (Disbigle extension; the native apps send it every 45 s).
   */
  /** The HTML a post's Markdown will have once published (Disbigle extension, for the apps' preview). */
  app.post('/api/v1/disbigle/preview', async (request) => {
    requireUser(request, 'write:statuses');
    const content = str(body(request).content) ?? '';
    if (content.length > 20_000) throw new MastodonError(422, 'Validation failed: text too long');
    return { html: await previewPostContent(ctx, content) };
  });

  app.post('/api/v1/disbigle/presence', async (request) => {
    const user = requireUser(request, 'write:accounts');
    const active = body(request).active;
    await recordPresence(ctx, user.actorId, active === true || active === 'true');
    return {};
  });

  app.post('/api/v1/conversations/:id/read', async (request) => {
    const user = requireUser(request, 'write:conversations');
    const id = idParam(request);
    await markConversationRead(ctx, user.actorId, id);
    const [conversation] = (await listConversations(ctx, user.actorId, { limit: 40 })).filter(
      (c) => c.id === id,
    );
    if (!conversation) throw new MastodonError(404, 'Record not found');
    const presenter = new Presenter(ctx, user.actorId);
    return {
      id: conversation.id,
      unread: false,
      accounts: await presenter.accounts(conversation.accounts),
      last_status: await presenter.status(conversation.lastStatus),
    };
  });

  app.delete('/api/v1/conversations/:id', async (request) => {
    const user = requireUser(request, 'write:conversations');
    await deleteConversation(ctx, user.actorId, idParam(request));
    return {};
  });

  // --- Polls ---

  const pollEntity = async (viewer: string | null, pollId: string) => {
    const [poll] = await ctx.db.select().from(schema.polls).where(eq(schema.polls.id, pollId));
    if (!poll) throw new MastodonError(404, 'Record not found');
    const status = await getStatus(ctx, viewer, poll.postId).catch((error) => {
      if (error instanceof DomainError) throw new MastodonError(404, 'Record not found');
      throw error;
    });
    if (!status.poll) throw new MastodonError(404, 'Record not found');
    return mapPoll(status.poll, viewer !== null);
  };

  app.get('/api/v1/polls/:id', async (request) =>
    pollEntity(viewerId(request, 'read:statuses'), idParam(request)),
  );

  app.post('/api/v1/polls/:id/votes', async (request) => {
    const user = requireUser(request, 'write:statuses');
    const id = idParam(request);
    const { fields } = await readInput(request);
    const choices = strings(fields.choices).map(Number);
    if (choices.length === 0 || choices.some((c) => !Number.isInteger(c))) {
      throw new MastodonError(422, 'Validation failed: choose at least one option');
    }
    try {
      await votePoll(ctx, user.actorId, id, choices);
    } catch (error) {
      if (error instanceof DomainError && error.code === 'conflict') {
        throw new MastodonError(422, 'Validation failed: You have already voted on this poll');
      }
      throw error;
    }
    return pollEntity(user.actorId, id);
  });

  // --- Reports ---

  app.post('/api/v1/reports', async (request) => {
    const user = requireUser(request, 'write:reports');
    const { fields } = await readInput(request);
    const accountId = str(fields.account_id) ?? '';
    if (!isUuid(accountId)) throw new MastodonError(404, 'Record not found');
    const category = str(fields.category);
    const report = await createReport(ctx, user.actorId, {
      accountId,
      statusIds: uuids(strings(fields.status_ids), 'status'),
      category: reportCategory(category),
      comment: str(fields.comment) ?? '',
    });
    const [target] = await ctx.db.select().from(actors).where(eq(actors.id, accountId));
    return {
      id: report.id,
      action_taken: false,
      action_taken_at: null,
      category: category ?? 'other',
      comment: str(fields.comment) ?? '',
      forwarded: false,
      created_at: new Date().toISOString(),
      status_ids: strings(fields.status_ids),
      rule_ids: null,
      target_account: target
        ? await new Presenter(ctx, user.actorId).account(serializeAccount(target))
        : null,
    };
  });
}
