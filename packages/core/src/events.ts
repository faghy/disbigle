/** Something that happened in the domain, for streaming, federation and background work. */
export type DomainEvent =
  | { type: 'post.created'; postId: string; actorId: string }
  | {
      type: 'post.deleted';
      postId: string;
      actorId: string;
      apUri: string | null;
      diasporaGuid: string | null;
      /** Explicit recipients at deletion time (followers are resolved by the receiver). */
      audienceActorIds: string[];
      visibility: 'public' | 'unlisted' | 'followers' | 'limited' | 'direct';
      reblogOfId: string | null;
      /** First post of the thread (diaspora sends comments to the thread root). */
      threadRootId: string | null;
      /** Author of the post this one answered, who received it and must hear of its deletion. */
      inReplyToActorId?: string | null;
      /** The group the post was in. */
      groupId?: string | null;
      /** Set when the author of the thread removed someone else's reply from it. */
      removedBy?: string | null;
    }
  | { type: 'notification.created'; notificationId: string; recipientActorId: string }
  /** Someone read some of their notifications, on the web or in an app. */
  | { type: 'notifications.read'; recipientActorId: string }
  | {
      type: 'follow.created';
      followId: string;
      actorId: string;
      targetActorId: string;
      apUri: string | null;
    }
  | { type: 'follow.requested'; actorId: string; targetActorId: string; apUri: string | null }
  | { type: 'follow.removed'; actorId: string; targetActorId: string; apUri: string | null }
  | { type: 'follow.rejected'; actorId: string; targetActorId: string; apUri: string | null }
  | {
      type: 'like.created';
      likeId: string;
      actorId: string;
      postId: string;
      apUri: string | null;
      /** A hug instead of a heart. */
      hug: boolean;
    }
  | {
      type: 'like.removed';
      actorId: string;
      postId: string;
      apUri: string | null;
      diasporaGuid: string | null;
    }
  | { type: 'profile.updated'; actorId: string }
  | { type: 'block.created'; actorId: string; targetActorId: string }
  | { type: 'account.deleted'; actorId: string }
  | {
      type: 'post.updated';
      postId: string;
      actorId: string;
      /** It was private until now: servers that never got it need the whole post. */
      widened?: boolean;
    }
  | { type: 'account.moved'; actorId: string; targetActorId: string }
  | { type: 'poll.voted'; pollId: string; postId: string; actorId: string; voteIds: string[] }
  /** A public group stops federating (deleted, or made private); `actorId` is the group's actor. */
  | { type: 'group.closed'; groupId: string; actorId: string }
  /** A member from another server was removed from a group. */
  | { type: 'group.member_removed'; groupId: string; actorId: string; apUri: string }
  /** A member from another server who asked to join was let in. */
  | { type: 'group.member_accepted'; groupId: string; actorId: string; apUri: string | null }
  /** A post (or comment) waiting in a group was approved: it goes out now. */
  | { type: 'post.approved'; postId: string; actorId: string }
  /** A post got its link preview (made in the background): readers' screens update it. */
  | { type: 'post.card'; postId: string };

export interface EventBus {
  publish(event: DomainEvent): Promise<void>;
}

/** Collects events in memory; the default when no bus is configured, and handy in tests. */
export class MemoryEventBus implements EventBus {
  readonly events: DomainEvent[] = [];
  async publish(event: DomainEvent): Promise<void> {
    this.events.push(event);
  }
}
