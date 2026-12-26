import { describe, expect, it } from 'vitest';
import { Client, newUser, useTestApp } from './helpers.ts';
import { form, mastodonUser, useMastodonApp } from './mastodon/helpers.ts';

const app = useTestApp();
const mastodon = useMastodonApp();

async function signedIn() {
  const client = new Client(app);
  const response = await client.post('/api/v1/auth/register', newUser());
  if (response.statusCode !== 201) throw new Error(`register failed: ${response.body}`);
  return { client, account: response.json().user.account as { id: string; username: string } };
}
type User = Awaited<ReturnType<typeof signedIn>>;

const write = async (from: User, content: string, inReplyToId?: string) =>
  (
    await from.client.post('/api/v1/statuses', {
      content,
      visibility: 'direct',
      ...(inReplyToId ? { inReplyToId } : {}),
    })
  ).json() as { id: string };

const base = '/api/v1/timelines/conversations';
const list = async (user: User) =>
  (await user.client.get(base)).json().map((c: { id: string }) => c.id) as string[];
const messages = async (user: User, id: string) =>
  (await user.client.get(`${base}/${id}`))
    .json()
    .messages.map((m: { id: string }) => m.id) as string[];

describe('deleting a conversation (issue #40)', () => {
  it('removes it for one person only, without a read receipt', async () => {
    const alice = await signedIn();
    const bruno = await signedIn();
    const carla = await signedIn();
    const first = await write(alice, `truffa @${bruno.account.username}`);
    const other = await write(carla, `ciao @${bruno.account.username}`);
    await bruno.client.post(`/api/v1/accounts/${alice.account.id}/block`);

    expect((await carla.client.delete(`${base}/${first.id}`)).statusCode).toBe(404);
    expect((await bruno.client.delete(`${base}/${first.id}`)).statusCode).toBe(200);

    expect(await list(bruno)).toEqual([other.id]);
    expect((await bruno.client.get(`${base}/unread_count`)).json().count).toBe(1);
    expect((await bruno.client.get(`${base}/${first.id}`)).statusCode).toBe(404);
    expect((await bruno.client.delete(`${base}/${first.id}`)).statusCode).toBe(404);
  });

  it('comes back with the new messages only when someone writes again', async () => {
    const alice = await signedIn();
    const bruno = await signedIn();
    const first = await write(alice, `uno @${bruno.account.username}`);
    const second = await write(bruno, `due @${alice.account.username}`, first.id);
    await bruno.client.delete(`${base}/${first.id}`);

    // Alice keeps everything and is not told that her message was seen.
    expect(await list(alice)).toEqual([first.id]);
    expect(await messages(alice, first.id)).toEqual([second.id, first.id]);
    expect((await alice.client.get(`${base}/${first.id}`)).json().seen).toEqual([]);

    const third = await write(alice, `tre @${bruno.account.username}`, second.id);
    expect(await list(bruno)).toEqual([first.id]);
    expect((await bruno.client.get(`${base}/unread_count`)).json().count).toBe(1);
    expect(await messages(bruno, first.id)).toEqual([third.id]);
    expect(await messages(alice, first.id)).toEqual([third.id, second.id, first.id]);
  });

  it('works from Mastodon apps, and takes the notifications away', async () => {
    const alice = await mastodonUser(mastodon.app);
    const bob = await mastodonUser(mastodon.app);
    const first = (
      await alice.api.post(
        '/api/v1/statuses',
        form({ status: `@${bob.username} ciao`, visibility: 'direct' }),
      )
    ).json();
    const mentions = async () =>
      (await bob.api.get('/api/v1/notifications'))
        .json()
        .filter((n: { status?: { id: string } }) => n.status?.id === first.id).length;
    expect(await mentions()).toBe(1);
    const deleted = await bob.api.delete(`/api/v1/conversations/${first.id}`);
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({});
    expect((await bob.api.get('/api/v1/conversations')).json()).toEqual([]);
    expect(await mentions()).toBe(0);
    expect((await alice.api.get('/api/v1/conversations')).json()).toHaveLength(1);
  });
});
