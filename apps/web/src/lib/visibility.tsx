import type { Visibility } from '@disbigle/shared';
import type { ComponentType, SVGProps } from 'react';
import {
  AspectsIcon,
  AtIcon,
  FediverseIcon,
  GlobeIcon,
  LockIcon,
  UnlistedIcon,
} from '../components/icons.tsx';

type IconComponent = ComponentType<SVGProps<SVGSVGElement> & { size?: number }>;

/**
 * Who a post is for, as the composer offers it: the visibilities, with "public" split in two.
 * `internet` is a public post search engines may index; `public` reaches the fediverse only.
 */
export type Audience = Visibility | 'internet';

export const visibilityIcons: Record<Visibility, IconComponent> = {
  public: FediverseIcon,
  unlisted: UnlistedIcon,
  followers: LockIcon,
  limited: AspectsIcon,
  direct: AtIcon,
};

export const audienceIcons: Record<Audience, IconComponent> = {
  ...visibilityIcons,
  internet: GlobeIcon,
};

/** A post's audience: "Internet" for indexable public posts. */
export const audienceOf = (post: { visibility: Visibility; indexable?: boolean }): Audience =>
  post.visibility === 'public' && post.indexable ? 'internet' : post.visibility;

/** Order shown in the audience picker: widest audience first. */
export const visibilityOrder: Audience[] = [
  'internet',
  'public',
  'unlisted',
  'followers',
  'limited',
  'direct',
];

/** Reshares are only possible for posts anyone may see. */
export const canReshare = (visibility: Visibility) =>
  visibility === 'public' || visibility === 'unlisted';

/** Replies to these posts stay inside the original audience (enforced by the server). */
export const isPrivateConversation = (visibility: Visibility) =>
  visibility === 'limited' || visibility === 'direct';
