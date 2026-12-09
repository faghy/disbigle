import { schema } from '@disbigle/db';
import { eq } from 'drizzle-orm';
import type { CoreContext } from '../context.ts';
import type { Mailer } from '../mail.ts';

const texts = {
  en: {
    subject: 'Your account has been approved',
    body: (login: string, domain: string, username: string) =>
      `Good news: your account @${username} on ${domain} has been approved, you can sign in now.\n\nOn the web: ${login}\n\nWith the Disbigle app for iPhone or Android, open it and tap "Sign in".\n\nSee you there!`,
  },
  it: {
    subject: 'Il tuo account è stato approvato',
    body: (login: string, domain: string, username: string) =>
      `Buone notizie: il tuo account @${username} su ${domain} è stato approvato, ora puoi entrare.\n\nDal web: ${login}\n\nCon l'app Disbigle per iPhone o Android: aprila e tocca «Accedi».\n\nCi vediamo lì!`,
  },
  es: {
    subject: 'Tu cuenta ha sido aprobada',
    body: (login: string, domain: string, username: string) =>
      `Buenas noticias: tu cuenta @${username} en ${domain} ha sido aprobada, ya puedes entrar.\n\nDesde la web: ${login}\n\nCon la app Disbigle para iPhone o Android: ábrela y toca «Iniciar sesión».\n\n¡Nos vemos allí!`,
  },
  fr: {
    subject: 'Ton compte a été approuvé',
    body: (login: string, domain: string, username: string) =>
      `Bonne nouvelle : ton compte @${username} sur ${domain} a été approuvé, tu peux te connecter dès maintenant.\n\nSur le web : ${login}\n\nAvec l'app Disbigle pour iPhone ou Android : ouvre-la et touche « Se connecter ».\n\nÀ bientôt !`,
  },
  de: {
    subject: 'Dein Konto wurde freigeschaltet',
    body: (login: string, domain: string, username: string) =>
      `Gute Nachricht: Dein Konto @${username} auf ${domain} wurde freigeschaltet, du kannst dich jetzt anmelden.\n\nIm Web: ${login}\n\nMit der Disbigle-App für iPhone oder Android: Öffne sie und tippe auf „Anmelden“.\n\nBis gleich!`,
  },
  zh: {
    subject: '你的账号已通过审核',
    body: (login: string, domain: string, username: string) =>
      `好消息：你在 ${domain} 的账号 @${username} 已通过审核，现在就可以登录。\n\n网页版：${login}\n\n使用 iPhone 或 Android 版 Disbigle 应用：打开应用并点击「登录」。\n\n回头见！`,
  },
} as const;

/**
 * Tells someone their account was approved, so they don't have to keep trying to sign in.
 * Only once the address is confirmed: until then they can't sign in anyway, and the
 * confirmation page tells them what comes next.
 */
export async function sendApprovalEmail(
  ctx: CoreContext & { mailer: Mailer },
  userId: string,
): Promise<void> {
  const [row] = await ctx.db
    .select({ user: schema.users, username: schema.actors.username })
    .from(schema.users)
    .innerJoin(schema.actors, eq(schema.actors.id, schema.users.actorId))
    .where(eq(schema.users.id, userId));
  if (!row?.user.emailVerifiedAt) return;
  const t = texts[row.user.locale as keyof typeof texts] ?? texts.en;
  await ctx.mailer.send({
    to: row.user.email,
    subject: t.subject,
    text: t.body(`${ctx.config.PUBLIC_URL}/login`, ctx.config.LOCAL_DOMAIN, row.username),
  });
}
