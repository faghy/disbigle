import type { Account, CurrentUser } from './accounts.ts';
import type { Locale } from './auth.ts';
import type { Status } from './social.ts';

/** An account the admins suggest following to newcomers, from this server or any other. */
export interface SuggestedAccountSetting {
  /** `alice` (local) or `alice@mastodon.social`. */
  acct: string;
  /** Interface languages it is suggested to; empty: everyone. */
  languages: Locale[];
}

/** Settings an administrator can change at run time. */
export interface InstanceSettings {
  title: string;
  description: string;
  registrationMode: 'open' | 'approval' | 'invite' | 'closed';
  rules: string[];
  contactEmail: string;
  /** Pages where people can donate to the server (Liberapay, PayPal…), shown as buttons. */
  donationLinks: string[];
  /** Accounts suggested in "Who to follow", before the active local ones. */
  suggestedAccounts: SuggestedAccountSetting[];
  /** Local username that welcomes new accounts ('' = nobody). */
  welcomeAccount: string;
  /** Aspect of the welcome account where newcomers are put ('' = none). */
  welcomeAspect: string;
  /** Private message sent to newcomers by the welcome account ('' = none). */
  welcomeMessage: string;
  /**
   * Whether the welcome account follows newcomers back and puts them in its aspect. Off: the
   * newcomer only follows it (an official account that announces news).
   */
  welcomeFollowBack: boolean;
  /** The welcome message in the newcomer's language; `welcomeMessage` when missing. */
  welcomeMessages: Partial<Record<Locale, string>>;
}

/** A server known to this instance (admin federation view). */
export interface KnownInstance {
  domain: string;
  accounts: number;
  protocols: ('activitypub' | 'diaspora')[];
  followersOfLocalAccounts: number;
  lastSeenAt: string;
  block: 'silence' | 'suspend' | null;
}

export interface DomainBlock {
  id: string;
  domain: string;
  severity: 'silence' | 'suspend';
  publicComment: string;
  privateComment: string;
  /** Shared list it comes from (`iftas-dni`), updated every day; null: blocked by hand. */
  source: string | null;
  obfuscate: boolean;
  createdAt: string;
}

/** A blocked server as everyone sees it (About page). */
export interface PublicDomainBlock {
  /** Partly hidden (`ni*****ew.digital`) when the list asks. */
  domain: string;
  severity: 'silence' | 'suspend';
  comment: string;
  source: string | null;
}

export interface PendingUser {
  userId: string;
  email: string;
  /** The person opened the confirmation link (always true where it is not required). */
  emailVerified: boolean;
  /** The account they said they move from, if any. */
  moveFrom: string | null;
  reason: string;
  createdAt: string;
  account: Account;
}

export interface AdminAccount {
  account: Account;
  domain: string | null;
  suspended: boolean;
  user: {
    id: string;
    email: string;
    role: CurrentUser['role'];
    approved: boolean;
    lastSignInAt: string | null;
    /** What they wrote when signing up, on registrations with approval (empty otherwise). */
    reason: string;
  } | null;
}

export interface Report {
  id: string;
  category: 'spam' | 'illegal' | 'harassment' | 'violation' | 'other';
  comment: string;
  statusIds: string[];
  statuses: Status[];
  createdAt: string;
  resolvedAt: string | null;
  /** `user` (Report button), `public` (form for anyone) or `remote` (another server). */
  source: 'user' | 'public' | 'remote';
  notifierName: string | null;
  notifierEmail: string | null;
  contentUrl: string | null;
  decision: 'removed' | 'suspended' | 'no_violation' | null;
  decisionReason: string;
  reporter: Account | null;
  target: Account | null;
}
