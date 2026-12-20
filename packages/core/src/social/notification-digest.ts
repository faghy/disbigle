import { createHmac, timingSafeEqual } from 'node:crypto';
import { schema } from '@disbigle/db';
import type { Notification } from '@disbigle/shared';
import { and, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { CoreContext } from '../context.ts';
import type { Mailer } from '../mail.ts';
import { serializeNotifications } from './notification-list.ts';

const { notifications, users, posts, conversationReads } = schema;

const HOUR = 60 * 60 * 1000;
/** A notification goes into an email once it has stayed unread this long. */
export const DIGEST_DELAY_MS = 24 * HOUR;
/** Older ones are left alone (the person has clearly seen the app since, or never will). */
const DIGEST_WINDOW_MS = 7 * 24 * HOUR;
/** People emailed per run: the job runs often, so a crowd is spread over a few runs. */
const USERS_PER_RUN = 50;
/** Lines listed in one email; the rest are counted. */
const MAX_LINES = 8;

/** The kinds worth an email: someone is waiting for an answer. */
export const digestNotificationTypes = [
  'mention',
  'reply',
  'follow_request',
  'group_invite',
] as const;

type DigestType = (typeof digestNotificationTypes)[number];

const texts = {
  en: {
    subject: (n: number) =>
      n === 1 ? 'You have 1 unread notification' : `You have ${n} unread notifications`,
    intro: (domain: string) => `Here is what is waiting for you on ${domain}:`,
    mention: (who: string) => `${who} mentioned you`,
    reply: (who: string) => `${who} replied to you`,
    follow_request: (who: string) => `${who} asked to follow you`,
    group_invite: (who: string, group: string) => `${who} invited you to the group ${group}`,
    more: (n: number) => `…and ${n} more.`,
    open: 'Open your notifications:',
    why: 'You get this email because these notifications stayed unread for a day. At most one a day.',
    stop: 'To stop these emails:',
  },
  it: {
    subject: (n: number) => (n === 1 ? 'Hai 1 notifica non letta' : `Hai ${n} notifiche non lette`),
    intro: (domain: string) => `Ecco cosa ti aspetta su ${domain}:`,
    mention: (who: string) => `${who} ti ha menzionato`,
    reply: (who: string) => `${who} ti ha risposto`,
    follow_request: (who: string) => `${who} ha chiesto di seguirti`,
    group_invite: (who: string, group: string) => `${who} ti ha invitato nel gruppo ${group}`,
    more: (n: number) => `…e altre ${n}.`,
    open: 'Apri le notifiche:',
    why: 'Ricevi questa email perché queste notifiche sono rimaste non lette per un giorno. Al massimo una al giorno.',
    stop: 'Per non ricevere più queste email:',
  },
  es: {
    subject: (n: number) =>
      n === 1 ? 'Tienes 1 notificación sin leer' : `Tienes ${n} notificaciones sin leer`,
    intro: (domain: string) => `Esto te espera en ${domain}:`,
    mention: (who: string) => `${who} te ha mencionado`,
    reply: (who: string) => `${who} te ha respondido`,
    follow_request: (who: string) => `${who} ha pedido seguirte`,
    group_invite: (who: string, group: string) => `${who} te ha invitado al grupo ${group}`,
    more: (n: number) => `…y ${n} más.`,
    open: 'Abre tus notificaciones:',
    why: 'Recibes este correo porque estas notificaciones llevan un día sin leer. Como mucho uno al día.',
    stop: 'Para no recibir más estos correos:',
  },
  fr: {
    subject: (n: number) =>
      n === 1 ? 'Tu as 1 notification non lue' : `Tu as ${n} notifications non lues`,
    intro: (domain: string) => `Voici ce qui t'attend sur ${domain} :`,
    mention: (who: string) => `${who} t'a mentionné`,
    reply: (who: string) => `${who} t'a répondu`,
    follow_request: (who: string) => `${who} a demandé à te suivre`,
    group_invite: (who: string, group: string) => `${who} t'a invité dans le groupe ${group}`,
    more: (n: number) => `…et ${n} de plus.`,
    open: 'Ouvre tes notifications :',
    why: 'Tu reçois cet e-mail parce que ces notifications sont restées non lues pendant un jour. Au plus un par jour.',
    stop: 'Pour ne plus recevoir ces e-mails :',
  },
  de: {
    subject: (n: number) =>
      n === 1
        ? 'Du hast 1 ungelesene Benachrichtigung'
        : `Du hast ${n} ungelesene Benachrichtigungen`,
    intro: (domain: string) => `Das wartet auf ${domain} auf dich:`,
    mention: (who: string) => `${who} hat dich erwähnt`,
    reply: (who: string) => `${who} hat dir geantwortet`,
    follow_request: (who: string) => `${who} möchte dir folgen`,
    group_invite: (who: string, group: string) =>
      `${who} hat dich in die Gruppe ${group} eingeladen`,
    more: (n: number) => `…und ${n} weitere.`,
    open: 'Zu deinen Benachrichtigungen:',
    why: 'Du bekommst diese E-Mail, weil diese Benachrichtigungen einen Tag lang ungelesen blieben. Höchstens eine am Tag.',
    stop: 'Um diese E-Mails nicht mehr zu bekommen:',
  },
  zh: {
    subject: (n: number) => `你有 ${n} 条未读通知`,
    intro: (domain: string) => `${domain} 上有这些在等你：`,
    mention: (who: string) => `${who} 提到了你`,
    reply: (who: string) => `${who} 回复了你`,
    follow_request: (who: string) => `${who} 请求关注你`,
    group_invite: (who: string, group: string) => `${who} 邀请你加入群组 ${group}`,
    more: (n: number) => `……还有 ${n} 条。`,
    open: '查看通知：',
    why: '你收到这封邮件，是因为这些通知已经一天未读。每天最多一封。',
    stop: '不想再收到这类邮件：',
  },
} as const;

type Texts = (typeof texts)[keyof typeof texts];

/** A token for the unsubscribe link: only this server can make one for a given person. */
export function digestUnsubscribeToken(secret: string, userId: string): string {
  const mac = createHmac('sha256', secret).update(`email-digest:${userId}`).digest('base64url');
  return `${userId}.${mac}`;
}

/** The person a valid unsubscribe token names, or null. */
export function userFromDigestToken(secret: string, token: string): string | null {
  const [userId, mac] = token.split('.');
  if (!userId || !mac) return null;
  const expected = digestUnsubscribeToken(secret, userId).split('.')[1] ?? '';
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? userId : null;
}

/** Turns the email off (from the link in the email or from the settings). */
export async function setEmailDigest(ctx: CoreContext, userId: string, on: boolean) {
  await ctx.db
    .update(users)
    .set({ emailDigest: on, updatedAt: new Date() })
    .where(eq(users.id, userId));
}

function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p>\s*<p>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function snippet(html: string, max = 120): string {
  const text = plainText(html);
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function line(t: Texts, n: Notification): string {
  const who = `@${n.account.acct}`;
  switch (n.type as DigestType) {
    case 'mention':
    case 'reply': {
      const said = n.status ? snippet(n.status.content) : '';
      const head = n.type === 'reply' ? t.reply(who) : t.mention(who);
      return said ? `• ${head}: «${said}»` : `• ${head}`;
    }
    case 'follow_request':
      return `• ${t.follow_request(who)}`;
    case 'group_invite':
      return `• ${t.group_invite(who, n.group?.name ?? '')}`;
    default:
      return `• ${who}`;
  }
}

export function digestEmail(
  ctx: CoreContext,
  user: { id: string; locale: string },
  list: Notification[],
): { subject: string; text: string; headers: Record<string, string> } {
  const t = texts[user.locale as keyof typeof texts] ?? texts.en;
  const base = ctx.config.PUBLIC_URL;
  const unsubscribe = `${base}/api/v1/email/unsubscribe?token=${encodeURIComponent(
    digestUnsubscribeToken(ctx.config.SESSION_SECRET, user.id),
  )}`;
  const lines = list.slice(0, MAX_LINES).map((n) => line(t, n));
  if (list.length > MAX_LINES) lines.push(t.more(list.length - MAX_LINES));
  const text = [
    t.intro(ctx.config.LOCAL_DOMAIN),
    '',
    ...lines,
    '',
    `${t.open} ${base}/notifications`,
    '',
    '--',
    t.why,
    `${t.stop} ${unsubscribe}`,
  ].join('\n');
  return {
    subject: t.subject(list.length),
    text,
    headers: {
      'List-Unsubscribe': `<${unsubscribe}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      'Auto-Submitted': 'auto-generated',
    },
  };
}

/**
 * Emails people about mentions, replies, follow requests and group invitations they left unread
 * for a day, wherever they read (web or apps: both mark notifications read). One email a day at
 * most per person, only to confirmed addresses, never twice for the same notification. A private
 * message counts as read once its conversation was opened.
 */
export async function sendNotificationDigests(
  ctx: CoreContext & { mailer: Mailer },
  now = new Date(),
): Promise<{ emailed: number; failed: number }> {
  const before = new Date(now.getTime() - DIGEST_DELAY_MS);
  const after = new Date(now.getTime() - DIGEST_WINDOW_MS);
  const candidates = await ctx.db
    .select({
      notification: notifications,
      userId: users.id,
      locale: users.locale,
      email: users.email,
    })
    .from(notifications)
    .innerJoin(users, eq(users.actorId, notifications.actorId))
    .leftJoin(posts, eq(posts.id, notifications.postId))
    .where(
      and(
        isNull(notifications.readAt),
        isNull(notifications.emailedAt),
        lte(notifications.createdAt, before),
        gte(notifications.createdAt, after),
        inArray(notifications.type, [...digestNotificationTypes]),
        eq(users.emailDigest, true),
        eq(users.approved, true),
        isNotNull(users.emailVerifiedAt),
        isNull(users.disabledAt),
        isNull(users.deletionRequestedAt),
        or(isNull(users.lastDigestAt), lte(users.lastDigestAt, before)),
        // A private message already seen in its conversation is not news.
        sql`not (${posts.visibility} = 'direct' and exists (
          select 1 from ${conversationReads}
          where ${conversationReads.actorId} = ${notifications.actorId}
          and ${conversationReads.threadRootId} = coalesce(${posts.threadRootId}, ${posts.id})
          and ${conversationReads.lastReadId} >= ${posts.id}
        ))`,
      ),
    )
    .orderBy(notifications.id)
    .limit(USERS_PER_RUN * 20);

  const byUser = new Map<string, typeof candidates>();
  for (const row of candidates) {
    const rows = byUser.get(row.userId) ?? [];
    rows.push(row);
    byUser.set(row.userId, rows);
  }

  let emailed = 0;
  let failed = 0;
  for (const rows of [...byUser.values()].slice(0, USERS_PER_RUN)) {
    const first = rows[0];
    if (!first) continue;
    const actorId = first.notification.actorId;
    const ids = rows.map((r) => r.notification.id);
    // Hidden or deleted posts drop out here, as in the notification list.
    const list = (
      await serializeNotifications(
        ctx,
        actorId,
        rows.map((r) => r.notification),
      )
    ).reverse();
    // Marked first: a failed send is not retried every few minutes.
    await ctx.db
      .update(notifications)
      .set({ emailedAt: now })
      .where(inArray(notifications.id, ids));
    if (list.length === 0) continue;
    await ctx.db.update(users).set({ lastDigestAt: now }).where(eq(users.id, first.userId));
    const mail = digestEmail(ctx, { id: first.userId, locale: first.locale }, list);
    try {
      await ctx.mailer.send({ to: first.email, ...mail });
      emailed++;
    } catch {
      failed++;
    }
  }
  return { emailed, failed };
}
