import {
  answerGroupRequest,
  createGroup,
  discoverGroups,
  getGroup,
  groupTimeline,
  joinGroup,
  leaveGroup,
  listGroupMembers,
  listMyGroups,
  requireReadableGroup,
} from '@disbigle/core';
import {
  createGroupRequestSchema,
  type Group,
  type GroupMember,
  type GroupSummary,
  groupPrivacies,
} from '@disbigle/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { optionalUser, requireUser, viewerId } from '../auth.ts';
import { Presenter } from '../entities/presenter.ts';
import {
  body,
  isUuid,
  MastodonError,
  pageParams,
  parseQuery,
  setLinkHeader,
  str,
} from '../http.ts';
import type { Deps } from '../options.ts';
import { corePage, cursorsOf } from '../paging.ts';

/** A group as the native apps read it (snake_case, like the rest of this API). */
export function mapGroupSummary(group: GroupSummary) {
  return {
    id: group.id,
    handle: group.handle,
    name: group.name,
    privacy: group.privacy,
    avatar_url: group.avatarUrl,
  };
}

export function mapGroup(group: Group) {
  return {
    ...mapGroupSummary(group),
    description: group.description,
    header_url: group.headerUrl,
    url: group.url,
    members_count: group.membersCount,
    created_at: group.createdAt,
    membership: group.membership,
    requests_count: group.requestsCount ?? null,
    join_approval: group.joinApproval,
    post_approval: group.postApproval,
    pending_posts_count: group.pendingPostsCount ?? null,
  };
}

const SCOPES = ['mine', 'invited', 'requested', 'discover'] as const;
const MEMBER_STATES = ['member', 'requested', 'invited'] as const;

/**
 * Groups, a Disbigle extension of the Mastodon API for the native apps: the same paths and
 * meaning as the web client's `/api/v1/groups`, with OAuth tokens. Moderating a group
 * (settings, roles, posts waiting) stays on the web.
 */
export async function groupRoutes(app: FastifyInstance, deps: Deps) {
  const { ctx, baseUrl } = deps;
  const viewer = (request: FastifyRequest) => optionalUser(request, 'read')?.actorId ?? null;
  const groupId = (request: FastifyRequest) => {
    const id = String((request.params as { id?: string }).id ?? '');
    if (!id || id.length > 100) throw new MastodonError(404, 'Record not found');
    return id;
  };

  app.get('/api/v1/groups', async (request) => {
    const query = parseQuery(request);
    const scope = str(query.scope) ?? 'discover';
    if (!(SCOPES as readonly string[]).includes(scope))
      throw new MastodonError(422, 'Validation failed: unknown scope');
    if (scope === 'discover') {
      const q = str(query.q)?.trim().slice(0, 100);
      return (await discoverGroups(ctx, viewer(request), q ? { q } : {})).map(mapGroup);
    }
    const user = requireUser(request, 'read');
    const state = scope === 'mine' ? 'member' : (scope as 'invited' | 'requested');
    return (await listMyGroups(ctx, user.actorId, state)).map(mapGroup);
  });

  app.post(
    '/api/v1/groups',
    { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (request) => {
      const user = requireUser(request, 'write');
      const form = body(request);
      const privacy = str(form.privacy) ?? 'public';
      const parsed = createGroupRequestSchema.safeParse({
        name: str(form.name) ?? '',
        handle: str(form.handle) ?? '',
        description: str(form.description) ?? '',
        privacy: (groupPrivacies as readonly string[]).includes(privacy) ? privacy : 'invalid',
      });
      if (!parsed.success)
        throw new MastodonError(422, `Validation failed: ${parsed.error.issues[0]?.message}`);
      return mapGroup(await createGroup(ctx, user.actorId, parsed.data));
    },
  );

  app.get('/api/v1/groups/:id', async (request) =>
    mapGroup(await getGroup(ctx, viewer(request), groupId(request))),
  );

  app.get('/api/v1/groups/:id/timeline', async (request, reply: FastifyReply) => {
    const who = viewerId(request, 'read:statuses');
    const { group } = await requireReadableGroup(ctx, who, groupId(request));
    const page = pageParams(parseQuery(request), 20, 40);
    const statuses = await corePage((q) => groupTimeline(ctx, who, group.id, q), page);
    setLinkHeader(request, reply, baseUrl, cursorsOf(statuses.map((s) => s.id)), {
      hasNext: true,
    });
    return new Presenter(ctx, who).statuses(statuses);
  });

  app.post('/api/v1/groups/:id/join', async (request) => {
    const user = requireUser(request, 'write');
    return mapGroup(await joinGroup(ctx, user.actorId, groupId(request)));
  });

  app.post('/api/v1/groups/:id/leave', async (request) => {
    const user = requireUser(request, 'write');
    const id = groupId(request);
    await leaveGroup(ctx, user.actorId, id);
    // A secret group is gone from view once left.
    return getGroup(ctx, user.actorId, id).then(mapGroup, () => ({}));
  });

  app.get('/api/v1/groups/:id/members', async (request) => {
    const who = viewer(request);
    const state = str(parseQuery(request).state) ?? 'member';
    if (!(MEMBER_STATES as readonly string[]).includes(state))
      throw new MastodonError(422, 'Validation failed: unknown state');
    const members = await listGroupMembers(
      ctx,
      who,
      groupId(request),
      state as (typeof MEMBER_STATES)[number],
    );
    const presenter = new Presenter(ctx, who);
    const accounts = await presenter.accounts(members.map((m: GroupMember) => m.account));
    return members.map((m: GroupMember, i) => ({
      account: accounts[i],
      role: m.role,
      state: m.state,
      created_at: m.createdAt,
    }));
  });

  for (const answer of ['approve', 'reject'] as const) {
    app.post(`/api/v1/groups/:id/members/:account_id/${answer}`, async (request) => {
      const user = requireUser(request, 'write');
      const accountId = String((request.params as { account_id?: string }).account_id ?? '');
      if (!isUuid(accountId)) throw new MastodonError(404, 'Record not found');
      await answerGroupRequest(
        ctx,
        user.actorId,
        groupId(request),
        accountId,
        answer === 'approve',
      );
      return {};
    });
  }
}
