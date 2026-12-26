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

const write = async (from: User, body: Record<string, unknown>) => {
  const response = await from.client.post('/api/v1/statuses', body);
  if (response.statusCode >= 300) throw new Error(response.body);
  return response.json() as { id: string };
};
const edit = (from: User, id: string, body: Record<string, unknown>) =>
  from.client.request('PUT', `/api/v1/statuses/${id}`, { content: 'testo', ...body });
const status = async (viewer: User, id: string) =>
  (await viewer.client.get(`/api/v1/statuses/${id}`)).statusCode;

describe('opening a post to more people while editing it', () => {
  it('shows a followers post to everyone, keeping earlier replies and likes private', async () => {
    const [alice, bruno, carla] = [await signedIn(), await signedIn(), await signedIn()];
    await bruno.client.post(`/api/v1/accounts/${alice.account.id}/follow`);
    const post = await write(alice, { content: 'testo', visibility: 'followers' });
    const reply = await write(bruno, {
      content: 'tra noi',
      visibility: 'followers',
      inReplyToId: post.id,
    });
    await bruno.client.post(`/api/v1/statuses/${post.id}/like`);
    expect(await status(carla, post.id)).toBe(404);

    const edited = await edit(alice, post.id, { visibility: 'public', indexable: true });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({ visibility: 'public', indexable: true, likesCount: 1 });
    expect(await status(carla, post.id)).toBe(200);
    expect(await status(carla, reply.id)).toBe(404);

    await carla.client.post(`/api/v1/statuses/${post.id}/like`);
    const names = async (viewer: User) =>
      (await viewer.client.get(`/api/v1/statuses/${post.id}/liked_by`))
        .json()
        .map((a: { id: string }) => a.id);
    expect(await names(carla)).toEqual([carla.account.id]);
    expect(await names(alice)).toEqual([carla.account.id, bruno.account.id]);
  });

  it('forgets the aspects of a post opened to everyone', async () => {
    const [alice, bruno, carla] = [await signedIn(), await signedIn(), await signedIn()];
    const [aspect] = (await alice.client.get('/api/v1/aspects')).json();
    await alice.client.put(`/api/v1/accounts/${bruno.account.id}/aspects`, {
      aspectIds: [aspect.id],
    });
    const post = await write(alice, {
      content: 'testo',
      visibility: 'limited',
      aspectIds: [aspect.id],
    });
    expect(await status(bruno, post.id)).toBe(200);
    expect(await status(carla, post.id)).toBe(404);
    const edited = (await edit(alice, post.id, { visibility: 'unlisted' })).json();
    expect(edited).toMatchObject({ visibility: 'unlisted' });
    expect(edited.aspectIds ?? []).toEqual([]);
    expect(await status(carla, post.id)).toBe(200);
  });

  it('refuses to narrow a post, and to open messages and replies', async () => {
    const [alice, bruno] = [await signedIn(), await signedIn()];
    const open = await write(alice, { content: 'testo' });
    expect((await edit(alice, open.id, { visibility: 'unlisted' })).statusCode).toBe(422);
    expect((await edit(alice, open.id, { visibility: 'followers' })).statusCode).toBeGreaterThan(
      399,
    );
    const message = await write(alice, {
      content: `ciao @${bruno.account.username}`,
      visibility: 'direct',
    });
    expect((await edit(alice, message.id, { visibility: 'public' })).statusCode).toBe(422);
    const reply = await write(alice, {
      content: 'testo',
      visibility: 'followers',
      inReplyToId: open.id,
    });
    expect((await edit(alice, reply.id, { visibility: 'public' })).statusCode).toBe(422);
    // An edit that says nothing about the audience leaves it, and "Internet", alone.
    await edit(alice, open.id, { visibility: 'public', indexable: true });
    expect((await edit(alice, open.id, {})).json()).toMatchObject({
      visibility: 'public',
      indexable: true,
    });
    expect((await edit(alice, open.id, { indexable: false })).json().indexable).toBeFalsy();
  });

  it('takes disbigle_visibility from the apps and ignores the usual visibility', async () => {
    const { api } = await mastodonUser(mastodon.app);
    const call = async (method: 'POST' | 'PUT', url: string, fields: Record<string, string>) => {
      const response = await api.request(method, url, form(fields));
      expect(response.statusCode, response.body).toBe(200);
      return response.json();
    };
    const post = await call('POST', '/api/v1/statuses', { status: 'uno', visibility: 'private' });
    const url = `/api/v1/statuses/${post.id}`;
    expect((await call('PUT', url, { status: 'due', visibility: 'public' })).visibility).toBe(
      'private',
    );
    expect(
      await call('PUT', url, {
        status: 'tre',
        disbigle_visibility: 'public',
        indexable: 'true',
      }),
    ).toMatchObject({ visibility: 'public', indexable: true });
  });
});
