import { sendNotificationDigests } from '@disbigle/core';
import { schema } from '@disbigle/db';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { Client, newUser, testMailer, useTestApp } from './helpers.ts';

const app = useTestApp();

async function signUp() {
  const client = new Client(app);
  const user = newUser();
  expect((await client.post('/api/v1/auth/register', user)).statusCode).toBe(201);
  await app
    .ctx()
    .db.update(schema.users)
    .set({ emailVerifiedAt: new Date() })
    .where(eq(schema.users.email, user.email));
  return { client, user };
}

const HOUR = 60 * 60 * 1000;

/** Makes the recipient's notifications look a day and an hour old. */
async function ageNotifications(username: string) {
  const db = app.ctx().db;
  const [actor] = await db
    .select({ id: schema.actors.id })
    .from(schema.actors)
    .where(eq(schema.actors.username, username));
  await db
    .update(schema.notifications)
    .set({ createdAt: new Date(Date.now() - 25 * HOUR) })
    .where(eq(schema.notifications.actorId, actor?.id ?? ''));
}

const digests = () => sendNotificationDigests({ ...app.ctx(), mailer: testMailer });

describe('notification emails', () => {
  it('emails mentions left unread for a day, once, with a working unsubscribe link', async () => {
    const reader = await signUp();
    const writer = await signUp();
    await writer.client.post('/api/v1/statuses', {
      content: `Hello @${reader.user.username}, are you there?`,
    });

    // Not a day old yet: nothing.
    let sent = testMailer.sent.length;
    await digests();
    expect(testMailer.sent.slice(sent).map((m) => m.to)).not.toContain(reader.user.email);

    await ageNotifications(reader.user.username);
    sent = testMailer.sent.length;
    await digests();
    const mails = testMailer.sent.slice(sent).filter((m) => m.to === reader.user.email);
    expect(mails).toHaveLength(1);
    const mail = mails[0];
    expect(mail?.subject).toBe('You have 1 unread notification');
    expect(mail?.text).toContain(`@${writer.user.username} mentioned you: «Hello`);
    expect(mail?.text).toContain('/notifications');
    expect(mail?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');

    // Never twice for the same notification.
    sent = testMailer.sent.length;
    await digests();
    expect(testMailer.sent.slice(sent).map((m) => m.to)).not.toContain(reader.user.email);

    // The link only asks; posting to it turns the emails off.
    const link = /<(http[^>]+)>/.exec(mail?.headers?.['List-Unsubscribe'] ?? '')?.[1] ?? '';
    const path = link.slice(link.indexOf('/api/'));
    const asked = await app().inject({ method: 'GET', url: path });
    expect(asked.statusCode).toBe(200);
    expect(asked.body).toContain('<form method="post"');
    expect((await reader.client.get('/api/v1/me')).json().emailDigest).toBe(true);
    const done = await app().inject({
      method: 'POST',
      url: path,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    });
    expect(done.statusCode).toBe(200);
    expect((await reader.client.get('/api/v1/me')).json().emailDigest).toBe(false);
    const forged = await app().inject({ method: 'POST', url: `${path.slice(0, -3)}xyz` });
    expect(forged.statusCode).toBe(400);
  });

  it('leaves out what was read, and people who turned the emails off', async () => {
    const reader = await signUp();
    const quiet = await signUp();
    const writer = await signUp();
    await writer.client.post('/api/v1/statuses', {
      content: `@${reader.user.username} @${quiet.user.username} hi both`,
    });
    // One reads the notifications (as the web or an app does); the other turned emails off.
    await reader.client.post('/api/v1/notifications/read');
    expect(
      (await quiet.client.patch('/api/v1/me/settings', { emailDigest: false })).json().emailDigest,
    ).toBe(false);
    await ageNotifications(reader.user.username);
    await ageNotifications(quiet.user.username);
    const sent = testMailer.sent.length;
    await digests();
    const to = testMailer.sent.slice(sent).map((m) => m.to);
    expect(to).not.toContain(reader.user.email);
    expect(to).not.toContain(quiet.user.email);
    // Read ones are never marked as emailed.
    const [left] = await app
      .ctx()
      .db.select({ n: sql<number>`count(*)::int` })
      .from(schema.notifications)
      .where(
        sql`${schema.notifications.emailedAt} is not null and ${schema.notifications.readAt} is not null`,
      );
    expect(left?.n).toBe(0);
  });
});
