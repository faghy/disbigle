import {
  type CoreContext,
  countUnreadNotifications,
  type DomainEvent,
  type EventBus,
  getStatus,
  serializeAccount,
  serializeNotifications,
  streamableTo,
} from '@disbigle/core';
import { schema } from '@disbigle/db';
import { isHashtagName, type StreamEvent } from '@disbigle/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { Redis } from 'ioredis';

/** Minimal view of a WebSocket, so the hub can be tested without a network. */
export interface StreamSocket {
  send(data: string): void;
  readonly readyState: number;
}

interface Connection {
  socket: StreamSocket;
  actorId: string | null;
  streams: Set<string>;
}

export const STREAMS = ['user', 'public', 'public:local'] as const;

export function isValidStream(stream: string, signedIn: boolean): boolean {
  if (stream === 'user') return signedIn;
  return (
    stream === 'public' ||
    stream === 'public:local' ||
    (stream.startsWith('hashtag:') && isHashtagName(stream.slice('hashtag:'.length)))
  );
}

/**
 * Short-lived events for some people only (typing, read receipts): not domain events, so they
 * never reach federation queues. `recipients` are actor ids.
 */
export type LiveEvent =
  | { type: 'conversation.typing'; conversationId: string; actorId: string; recipients: string[] }
  | {
      type: 'conversation.read';
      conversationId: string;
      actorId: string;
      lastReadId: string;
      recipients: string[];
    };

/** Routes domain events to connected clients, checking visibility per viewer. */
export class StreamingHub {
  private readonly connections = new Set<Connection>();
  /** How live events reach every server process; by default only this one. */
  publishLive: (event: LiveEvent) => Promise<void> = (event) => this.deliverLive(event);

  constructor(private readonly ctx: CoreContext) {}

  /** Sends a live event to the recipients connected to this process. */
  async deliverLive(event: LiveEvent): Promise<void> {
    const recipients = new Set(event.recipients);
    const listeners = [...this.connections].filter(
      (c) => c.actorId && recipients.has(c.actorId) && c.streams.has('user'),
    );
    if (listeners.length === 0) return;
    if (event.type === 'conversation.read') {
      const payload = {
        conversationId: event.conversationId,
        accountId: event.actorId,
        lastReadId: event.lastReadId,
      };
      for (const c of listeners)
        this.send(c, { event: 'conversation.read', stream: 'user', payload });
      return;
    }
    const [actor] = await this.ctx.db
      .select()
      .from(schema.actors)
      .where(eq(schema.actors.id, event.actorId));
    if (!actor) return;
    const payload = { conversationId: event.conversationId, account: serializeAccount(actor) };
    for (const c of listeners)
      this.send(c, { event: 'conversation.typing', stream: 'user', payload });
  }

  add(socket: StreamSocket, actorId: string | null): Connection {
    const connection: Connection = { socket, actorId, streams: new Set() };
    this.connections.add(connection);
    return connection;
  }

  remove(connection: Connection): void {
    this.connections.delete(connection);
  }

  get size(): number {
    return this.connections.size;
  }

  private send(connection: Connection, message: StreamEvent): void {
    if (connection.socket.readyState === 1) connection.socket.send(JSON.stringify(message));
  }

  async handle(event: DomainEvent): Promise<void> {
    if (this.connections.size === 0) return;
    try {
      if (event.type === 'post.created' || event.type === 'post.approved')
        await this.onPostCreated(event.postId, 'update');
      else if (
        event.type === 'post.updated' ||
        event.type === 'poll.voted' ||
        event.type === 'post.card'
      )
        await this.onPostCreated(event.postId, 'status.update');
      else if (event.type === 'post.deleted') {
        await this.onPostDeleted(event);
      } else if (event.type === 'notification.created') {
        await this.onNotification(event.notificationId, event.recipientActorId);
      } else if (event.type === 'notifications.read') {
        await this.onNotificationsRead(event.recipientActorId);
      }
    } catch (error) {
      console.error('streaming: failed to handle event', event.type, error);
    }
  }

  private async onNotificationsRead(actorId: string): Promise<void> {
    const listeners = [...this.connections].filter(
      (c) => c.actorId === actorId && c.streams.has('user'),
    );
    if (listeners.length === 0) return;
    const payload = { unread: await countUnreadNotifications(this.ctx, actorId) };
    for (const c of listeners)
      this.send(c, { event: 'notifications.read', stream: 'user', payload });
  }

  private async onPostCreated(postId: string, kind: 'update' | 'status.update'): Promise<void> {
    const { db } = this.ctx;
    const { posts, follows, postAudiences, mutes, postTags, tags } = schema;
    const [post] = await db.select().from(posts).where(eq(posts.id, postId));
    if (!post) return;

    const connected = [
      ...new Set([...this.connections].map((c) => c.actorId).filter((id): id is string => !!id)),
    ];
    const homeAudience = new Set<string>([post.actorId]);
    if (connected.length > 0) {
      const [followers, audience, muted] = await Promise.all([
        db
          .select({ id: follows.actorId })
          .from(follows)
          .where(and(eq(follows.targetActorId, post.actorId), inArray(follows.actorId, connected))),
        db
          .select({ id: postAudiences.actorId })
          .from(postAudiences)
          .where(and(eq(postAudiences.postId, post.id), inArray(postAudiences.actorId, connected))),
        db
          .select({ id: mutes.actorId })
          .from(mutes)
          .where(and(eq(mutes.targetActorId, post.actorId), inArray(mutes.actorId, connected))),
      ]);
      if (post.groupId) {
        // Group posts go to the group's members, as in Home; replies stay in their threads.
        if (!post.inReplyToId) {
          const members = await db
            .select({ id: schema.groupMembers.actorId })
            .from(schema.groupMembers)
            .where(
              and(
                eq(schema.groupMembers.groupId, post.groupId),
                eq(schema.groupMembers.state, 'member'),
                inArray(schema.groupMembers.actorId, connected),
              ),
            );
          for (const r of members) homeAudience.add(r.id);
        }
      } else {
        for (const r of [...followers, ...audience]) homeAudience.add(r.id);
      }
      for (const r of muted) homeAudience.delete(r.id);
    }
    const isPublicTopLevel =
      !post.groupId &&
      post.visibility === 'public' &&
      !post.reblogOfId &&
      (post.inReplyToActorId === null || post.inReplyToActorId === post.actorId);
    const tagNames = isPublicTopLevel
      ? (
          await db
            .select({ name: tags.name })
            .from(postTags)
            .innerJoin(tags, eq(tags.id, postTags.tagId))
            .where(eq(postTags.postId, post.id))
        ).map((t) => t.name)
      : [];

    const cache = new Map<string | null, Awaited<ReturnType<typeof getStatus>> | null>();
    const statusFor = async (viewer: string | null) => {
      if (!cache.has(viewer)) {
        cache.set(viewer, await getStatus(this.ctx, viewer, post.id).catch(() => null));
      }
      return cache.get(viewer) ?? null;
    };

    // Mutes, blocks, keyword filters and the like apply to live updates as to timelines.
    const allowed = new Map<string, Promise<boolean>>();
    const allowedFor = (viewer: string | null, context: 'home' | 'public') => {
      const key = `${viewer ?? ''}:${context}`;
      let result = allowed.get(key);
      if (!result) {
        result = streamableTo(this.ctx, viewer, post.id, context).catch(() => false);
        allowed.set(key, result);
      }
      return result;
    };

    for (const c of this.connections) {
      const targets: string[] = [];
      if (
        c.streams.has('user') &&
        c.actorId &&
        homeAudience.has(c.actorId) &&
        (await allowedFor(c.actorId, 'home'))
      )
        targets.push('user');
      if (isPublicTopLevel) {
        const publicTargets: string[] = [];
        if (c.streams.has('public')) publicTargets.push('public');
        if (post.local && c.streams.has('public:local')) publicTargets.push('public:local');
        for (const tag of tagNames)
          if (c.streams.has(`hashtag:${tag}`)) publicTargets.push(`hashtag:${tag}`);
        if (publicTargets.length > 0 && (await allowedFor(c.actorId, 'public')))
          targets.push(...publicTargets);
      }
      if (targets.length === 0) continue;
      const status = await statusFor(c.actorId);
      if (!status) continue;
      for (const stream of targets) this.send(c, { event: kind, stream, payload: status });
    }
  }

  /** Tells only the clients that could have seen the post that it is gone. */
  private async onPostDeleted(
    event: Extract<DomainEvent, { type: 'post.deleted' }>,
  ): Promise<void> {
    const isPublic = event.visibility === 'public' || event.visibility === 'unlisted';
    const allowed = new Set<string>([event.actorId, ...event.audienceActorIds]);
    if (event.visibility === 'followers') {
      const connected = [...this.connections]
        .map((c) => c.actorId)
        .filter((id): id is string => !!id);
      if (connected.length > 0) {
        const rows = await this.ctx.db
          .select({ id: schema.follows.actorId })
          .from(schema.follows)
          .where(
            and(
              eq(schema.follows.targetActorId, event.actorId),
              inArray(schema.follows.actorId, connected),
            ),
          );
        for (const row of rows) allowed.add(row.id);
      }
    }
    for (const c of this.connections) {
      if (c.streams.size === 0) continue;
      if (!isPublic && !(c.actorId && allowed.has(c.actorId))) continue;
      const stream = c.streams.has('user') ? 'user' : ([...c.streams][0] ?? 'user');
      this.send(c, { event: 'delete', stream, payload: event.postId });
    }
  }

  private async onNotification(notificationId: string, recipientActorId: string): Promise<void> {
    const listeners = [...this.connections].filter(
      (c) => c.actorId === recipientActorId && c.streams.has('user'),
    );
    if (listeners.length === 0) return;
    const rows = await this.ctx.db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.id, notificationId));
    const [notification] = await serializeNotifications(this.ctx, recipientActorId, rows);
    if (!notification) return;
    for (const c of listeners)
      this.send(c, { event: 'notification', stream: 'user', payload: notification });
  }
}

const CHANNEL = 'disbigle:events';

/** Publishes domain events to Redis so every server process (and its hub) receives them. */
export class RedisEventBus implements EventBus {
  constructor(private readonly redis: Redis) {}
  async publish(event: DomainEvent): Promise<void> {
    await this.redis.publish(CHANNEL, JSON.stringify(event));
  }
}

export async function subscribeHubToRedis(subscriber: Redis, hub: StreamingHub): Promise<void> {
  await subscriber.subscribe(CHANNEL);
  subscriber.on('message', (channel, message) => {
    if (channel === CHANNEL) void hub.handle(JSON.parse(message) as DomainEvent);
  });
}

const LIVE_CHANNEL = 'disbigle:live';

/** Live events through Redis, so every server process delivers them to its own clients. */
export async function connectLiveEvents(
  publisher: Redis,
  subscriber: Redis,
  hub: StreamingHub,
): Promise<void> {
  hub.publishLive = async (event) => {
    await publisher.publish(LIVE_CHANNEL, JSON.stringify(event));
  };
  await subscriber.subscribe(LIVE_CHANNEL);
  subscriber.on('message', (channel, message) => {
    if (channel === LIVE_CHANNEL) void hub.deliverLive(JSON.parse(message) as LiveEvent);
  });
}

/** In-process bus for tests and single-process setups. */
export class LocalEventBus implements EventBus {
  constructor(private readonly hub: StreamingHub) {}
  async publish(event: DomainEvent): Promise<void> {
    await this.hub.handle(event);
  }
}
