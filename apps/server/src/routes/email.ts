import { type CoreContext, setEmailDigest, userFromDigestToken } from '@disbigle/core';
import { schema } from '@disbigle/db';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';

const texts = {
  en: {
    title: 'Notification emails',
    ask: 'Stop the emails about notifications left unread?',
    button: 'Stop these emails',
    done: 'Done: no more emails about unread notifications. You can turn them back on in Settings → Notifications.',
    invalid: 'This link is not valid.',
  },
  it: {
    title: 'Email delle notifiche',
    ask: 'Vuoi smettere di ricevere le email sulle notifiche non lette?',
    button: 'Non mandarmele più',
    done: 'Fatto: niente più email sulle notifiche non lette. Puoi riattivarle da Impostazioni → Notifiche.',
    invalid: 'Questo link non è valido.',
  },
  es: {
    title: 'Correos de notificaciones',
    ask: '¿Dejar de recibir correos sobre notificaciones sin leer?',
    button: 'No enviarlos más',
    done: 'Hecho: no más correos sobre notificaciones sin leer. Puedes volver a activarlos en Ajustes → Notificaciones.',
    invalid: 'Este enlace no es válido.',
  },
  fr: {
    title: 'E-mails de notifications',
    ask: 'Ne plus recevoir les e-mails sur les notifications non lues ?',
    button: 'Ne plus les envoyer',
    done: 'C’est fait : plus d’e-mails sur les notifications non lues. Tu peux les réactiver dans Réglages → Notifications.',
    invalid: 'Ce lien n’est pas valide.',
  },
  de: {
    title: 'Benachrichtigungs-E-Mails',
    ask: 'Keine E-Mails mehr zu ungelesenen Benachrichtigungen?',
    button: 'Nicht mehr schicken',
    done: 'Erledigt: keine E-Mails mehr zu ungelesenen Benachrichtigungen. Du kannst sie unter Einstellungen → Benachrichtigungen wieder einschalten.',
    invalid: 'Dieser Link ist ungültig.',
  },
  zh: {
    title: '通知邮件',
    ask: '不再接收未读通知的邮件？',
    button: '不再发送',
    done: '完成：不会再发送未读通知的邮件。可以在 设置 → 通知 中重新开启。',
    invalid: '此链接无效。',
  },
} as const;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function page(reply: FastifyReply, lang: string, title: string, body: string, status = 200) {
  return reply
    .code(status)
    .header('content-type', 'text/html; charset=utf-8')
    .header('cache-control', 'no-store')
    .header('x-robots-tag', 'noindex')
    .send(
      `<!doctype html><html lang="${escapeHtml(lang)}"><head><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>` +
        '<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem}' +
        'button{font:inherit;padding:.5rem 1rem;border-radius:.5rem;border:1px solid #888;cursor:pointer}</style>' +
        `</head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`,
    );
}

/**
 * The unsubscribe link of the notification emails. GET only asks (mail scanners open links),
 * POST turns the emails off: from the button, or from the mail app's one-click unsubscribe
 * (RFC 8058, `List-Unsubscribe-Post`).
 */
export async function emailRoutes(app: FastifyInstance, options: { ctx: CoreContext }) {
  const { ctx } = options;
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_request, body, done) => done(null, body),
  );

  async function personFor(token: unknown) {
    const userId =
      typeof token === 'string' ? userFromDigestToken(ctx.config.SESSION_SECRET, token) : null;
    if (!userId) return null;
    const [user] = await ctx.db
      .select({ id: schema.users.id, locale: schema.users.locale })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    return user ?? null;
  }

  const textsFor = (locale?: string) => texts[locale as keyof typeof texts] ?? texts.en;

  app.get('/unsubscribe', async (request, reply) => {
    const { token } = request.query as { token?: string };
    const user = await personFor(token);
    const t = textsFor(user?.locale);
    if (!user) return page(reply, 'en', t.title, `<p>${escapeHtml(t.invalid)}</p>`, 400);
    const action = `?token=${encodeURIComponent(token ?? '')}`;
    return page(
      reply,
      user.locale,
      t.title,
      `<p>${escapeHtml(t.ask)}</p><form method="post" action="${escapeHtml(action)}">` +
        `<button type="submit">${escapeHtml(t.button)}</button></form>`,
    );
  });

  app.post('/unsubscribe', async (request, reply) => {
    const { token } = request.query as { token?: string };
    const user = await personFor(token);
    const t = textsFor(user?.locale);
    if (!user) return page(reply, 'en', t.title, `<p>${escapeHtml(t.invalid)}</p>`, 400);
    await setEmailDigest(ctx, user.id, false);
    return page(reply, user.locale, t.title, `<p>${escapeHtml(t.done)}</p>`);
  });
}
