import { schema } from '@disbigle/db';
import type { FollowSuggestion, Locale, SuggestedAccountSetting } from '@disbigle/shared';
import { and, desc, eq, gt, isNull, notInArray, or, sql } from 'drizzle-orm';
import { serializeAccount } from '../accounts/serialize.ts';
import type { CoreContext } from '../context.ts';
import { getInstanceSettings } from '../settings.ts';

const { actors, blocks, follows, followRequests, mutes, posts, users } = schema;

/** How far back a local account must have posted publicly to count as active. */
const ACTIVE_DAYS = 30;

/** `alice`, `@alice`, `alice@mastodon.social` or `@alice@mastodon.social` → username and domain. */
export function parseAcct(acct: string): { username: string; domain: string | null } | null {
  const match = /^@?([A-Za-z0-9_.-]+)(?:@([A-Za-z0-9.-]+\.[A-Za-z]{2,}))?$/.exec(acct.trim());
  if (!match?.[1]) return null;
  return { username: match[1], domain: match[2]?.toLowerCase() ?? null };
}

/** The admins' suggestions shown to someone who reads in `locale` (no languages: everyone). */
export function staffSuggestionsFor(list: SuggestedAccountSetting[], locale: Locale) {
  return list.filter((s) => s.languages.length === 0 || s.languages.includes(locale));
}

/** Actors the viewer should not be offered: themselves, people they follow, asked, blocked or muted. */
async function excludedActorIds(ctx: CoreContext, viewerActorId: string): Promise<string[]> {
  const [followed, asked, blockedOut, blockedIn, muted] = await Promise.all([
    ctx.db
      .select({ id: follows.targetActorId })
      .from(follows)
      .where(eq(follows.actorId, viewerActorId)),
    ctx.db
      .select({ id: followRequests.targetActorId })
      .from(followRequests)
      .where(eq(followRequests.actorId, viewerActorId)),
    ctx.db
      .select({ id: blocks.targetActorId })
      .from(blocks)
      .where(eq(blocks.actorId, viewerActorId)),
    ctx.db
      .select({ id: blocks.actorId })
      .from(blocks)
      .where(eq(blocks.targetActorId, viewerActorId)),
    ctx.db.select({ id: mutes.targetActorId }).from(mutes).where(eq(mutes.actorId, viewerActorId)),
  ]);
  return [
    viewerActorId,
    ...[...followed, ...asked, ...blockedOut, ...blockedIn, ...muted].map((r) => r.id),
  ];
}

/** Finds the actors of the admins' suggestions that this server already knows, in list order. */
async function knownActors(ctx: CoreContext, list: SuggestedAccountSetting[]) {
  const wanted = list.map((s) => parseAcct(s.acct)).filter((a) => a !== null);
  if (wanted.length === 0) return [];
  const rows = await ctx.db
    .select()
    .from(actors)
    .where(
      or(
        ...wanted.map((a) =>
          and(
            sql`lower(${actors.username}) = ${a.username.toLowerCase()}`,
            a.domain === null ? isNull(actors.domain) : eq(actors.domain, a.domain),
          ),
        ),
      ),
    );
  const key = (username: string, domain: string | null) =>
    `${username.toLowerCase()}@${domain ?? ''}`;
  const byKey = new Map(rows.map((row) => [key(row.username, row.domain), row]));
  return wanted.map((a) => byKey.get(key(a.username, a.domain))).filter((row) => row !== undefined);
}

/**
 * Accounts to follow for someone new: first those the admins chose for the viewer's language
 * (from any network the server reaches), then local accounts that posted publicly in the last
 * 30 days, people writing in the viewer's language first. Never someone already followed,
 * asked, blocked or muted, nor suspended, hidden from discovery or groups.
 */
export async function followSuggestions(
  ctx: CoreContext,
  viewerActorId: string,
  limit = 20,
): Promise<FollowSuggestion[]> {
  const [settings, excluded, [viewer]] = await Promise.all([
    getInstanceSettings(ctx),
    excludedActorIds(ctx, viewerActorId),
    ctx.db.select({ locale: users.locale }).from(users).where(eq(users.actorId, viewerActorId)),
  ]);
  const locale = (viewer?.locale ?? 'en') as Locale;
  const skip = new Set(excluded);
  const usable = (row: typeof actors.$inferSelect) =>
    !skip.has(row.id) && !row.suspendedAt && !row.isGroup && !row.movedToActorId;

  const result: FollowSuggestion[] = [];
  for (const row of await knownActors(
    ctx,
    staffSuggestionsFor(settings.suggestedAccounts, locale),
  )) {
    if (result.length >= limit) break;
    if (!usable(row)) continue;
    skip.add(row.id);
    result.push({ account: serializeAccount(row), source: 'staff' });
  }
  if (result.length >= limit) return result;

  const since = new Date(Date.now() - ACTIVE_DAYS * 24 * 60 * 60 * 1000);
  const recentPosts = sql<number>`count(${posts.id})::int`;
  const active = await ctx.db
    .select({ actor: actors, posts: recentPosts })
    .from(actors)
    .innerJoin(users, eq(users.actorId, actors.id))
    .innerJoin(
      posts,
      and(
        eq(posts.actorId, actors.id),
        eq(posts.visibility, 'public'),
        isNull(posts.reblogOfId),
        isNull(posts.groupId),
        gt(posts.createdAt, since),
      ),
    )
    .where(
      and(
        isNull(actors.domain),
        eq(actors.discoverable, true),
        eq(actors.isGroup, false),
        isNull(actors.suspendedAt),
        eq(users.approved, true),
        isNull(users.disabledAt),
        isNull(users.deletionRequestedAt),
        skip.size > 0 ? notInArray(actors.id, [...skip]) : undefined,
      ),
    )
    .groupBy(actors.id, users.locale)
    .orderBy(desc(sql`${users.locale} = ${locale}`), desc(recentPosts), desc(actors.createdAt))
    .limit(limit - result.length);
  for (const row of active) result.push({ account: serializeAccount(row.actor), source: 'active' });
  return result;
}

/**
 * Looks up, over the network, the admins' suggestions from other servers that this server does
 * not know yet, so they can be shown. Best effort: unreachable accounts are skipped.
 */
export async function resolveSuggestedAccounts(ctx: CoreContext): Promise<void> {
  if (!ctx.resolveAccount) return;
  const settings = await getInstanceSettings(ctx);
  const known = await knownActors(ctx, settings.suggestedAccounts);
  const knownKeys = new Set(
    known.map((row) => `${row.username.toLowerCase()}@${row.domain ?? ''}`),
  );
  for (const suggestion of settings.suggestedAccounts) {
    const acct = parseAcct(suggestion.acct);
    if (!acct?.domain || knownKeys.has(`${acct.username.toLowerCase()}@${acct.domain}`)) continue;
    try {
      await ctx.resolveAccount(acct.username, acct.domain);
    } catch {
      // Unreachable or unknown: it simply isn't suggested.
    }
  }
}
