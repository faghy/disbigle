import { z } from 'zod';
import { supportedLocales } from './auth.ts';

export const profileFieldSchema = z.object({
  name: z.string().trim().max(255),
  value: z.string().trim().max(2047),
});

export const updateProfileRequestSchema = z.object({
  displayName: z.string().trim().max(100).optional(),
  note: z.string().trim().max(5000).optional(),
  fields: z.array(profileFieldSchema).max(4).optional(),
  locked: z.boolean().optional(),
  discoverable: z.boolean().optional(),
  bot: z.boolean().optional(),
});
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;

/** What people in your private conversations see: nothing, whether you are around, or "busy". */
export const presenceSettings = ['hidden', 'auto', 'busy'] as const;
export type PresenceSetting = (typeof presenceSettings)[number];
/** Shown next to someone who shares it: online, away (idle or another tab), or busy. */
export type PresenceState = 'online' | 'away' | 'busy';

/** Replies on the home timeline: all of them, only those to people you follow, or none. */
export const homeRepliesSettings = ['all', 'following', 'none'] as const;
export type HomeRepliesSetting = (typeof homeRepliesSettings)[number];

export const updateSettingsRequestSchema = z.object({
  locale: z.enum(supportedLocales).optional(),
  presence: z.enum(presenceSettings).optional(),
  homeReplies: z.enum(homeRepliesSettings).optional(),
  /** The email about mentions, requests and invitations left unread for a day. */
  emailDigest: z.boolean().optional(),
});
export type UpdateSettingsRequest = z.infer<typeof updateSettingsRequestSchema>;

/** Public representation of an account (local or remote). */
export interface Account {
  id: string;
  username: string;
  /** `username` for local accounts, `username@domain` for remote ones. */
  acct: string;
  displayName: string;
  /** Profile bio: plain text for local accounts, sanitised HTML for remote ones. */
  note: string;
  avatarUrl: string | null;
  headerUrl: string | null;
  fields: { name: string; value: string }[];
  locked: boolean;
  bot: boolean;
  discoverable: boolean;
  local: boolean;
  url: string | null;
  createdAt: string;
  /** The account this one moved to, if any. */
  movedToId?: string | null;
  /** True for groups (ours, or remote ones such as Lemmy communities). */
  group?: boolean;
  /** Present on single-account endpoints (profile pages). */
  followersCount?: number;
  followingCount?: number;
  statusesCount?: number;
}

/** The signed-in user: their account plus private settings. */
export interface CurrentUser {
  account: Account;
  email: string;
  role: 'user' | 'moderator' | 'admin';
  locale: string;
  totpEnabled: boolean;
  passkeyCount: number;
  presence: PresenceSetting;
  homeReplies: HomeRepliesSetting;
  /** Whether notifications left unread for a day come by email. */
  emailDigest: boolean;
  /** The account given at sign-up as the one this person moves from. */
  moveFrom: string | null;
  /** Former accounts linked to this one (`alsoKnownAs`), as addresses. */
  aliases: string[];
}

export interface InstanceInfo {
  domain: string;
  title: string;
  description: string;
  /** Instance rules shown at registration. */
  rules: string[];
  contactEmail: string;
  /** Pages where people can donate to the server: a "Donate" button for each. */
  donationLinks: string[];
  /** Effective mode: a brand-new instance reports `open` so its first user can sign up as admin. */
  registrationMode: 'open' | 'approval' | 'invite' | 'closed';
  version: string;
  /** Matomo of this server, when it uses one: the web client sends anonymous page views. */
  analytics?: { matomoUrl: string; siteId: number };
  /** Whether posts can be translated ("Translate" under posts in another language). */
  translation?: boolean;
  /** What the translation service handles: source language → languages it translates to. */
  translationLanguages?: Record<string, string[]>;
  limits: {
    maxPostLength: number;
    maxMediaAttachments: number;
    maxImageBytes: number;
    maxVideoBytes: number;
    acceptedMediaTypes: string[];
  };
}

/** Lists that can be brought from another server (Mastodon's CSV exports). */
export const accountImportKinds = ['following', 'blocks', 'mutes'] as const;
export type AccountImportKind = (typeof accountImportKinds)[number];

/** An imported list being worked through: people to follow, block or mute. */
export interface AccountImport {
  id: string;
  kind: AccountImportKind;
  total: number;
  done: number;
  failedCount: number;
  /** The first addresses that could not be found or applied. */
  failed: string[];
  createdAt: string;
  finishedAt: string | null;
}
