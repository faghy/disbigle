import { describe, expect, it } from 'vitest';
import { Client, newUser, useTestApp } from './helpers.ts';

const app = useTestApp();

async function signedIn() {
  const client = new Client(app);
  const response = await client.post('/api/v1/auth/register', newUser());
  if (response.statusCode !== 201)
    throw new Error(`register failed: ${response.statusCode} ${response.body}`);
  return { client, id: response.json().user.account.id as string };
}

type Person = Awaited<ReturnType<typeof signedIn>>;

const post = async (who: Person, content: string) =>
  (await who.client.post('/api/v1/statuses', { content })).json().id as string;

const timeline = async (who: Person, path: string) =>
  ((await who.client.get(`/api/v1/${path}`)).json() as { id: string }[]).map((s) => s.id);

describe('hiding the reshares of someone you follow (issue #39)', () => {
  it('keeps their reshares out of the home, not their posts or their profile', async () => {
    const me = await signedIn();
    const bob = await signedIn();
    const dan = await signedIn();
    const photos = await signedIn();
    const follow = (who: Person, body?: object) =>
      me.client.post(`/api/v1/accounts/${who.id}/follow`, body);
    expect((await follow(bob)).json()).toMatchObject({ following: true, showingReblogs: true });
    await follow(dan);

    const photo = await post(photos, 'A photo');
    const own = await post(bob, 'My own words');
    await bob.client.post(`/api/v1/statuses/${photo}/reblog`);
    const [bobs] = await timeline(bob, 'timelines/home');
    expect(await timeline(me, 'timelines/home')).toEqual([bobs, own]);

    expect((await follow(bob, { reblogs: false })).json()).toMatchObject({
      following: true,
      showingReblogs: false,
    });
    expect(await timeline(me, 'timelines/home')).toEqual([own]);
    expect(await timeline(me, `accounts/${bob.id}/statuses`)).toContain(bobs);

    // The same post reshared by someone else still shows, and following again changes nothing.
    await dan.client.post(`/api/v1/statuses/${photo}/reblog`);
    expect((await follow(bob)).json()).toMatchObject({ showingReblogs: false });
    expect(await timeline(me, 'timelines/home')).toHaveLength(2);

    await follow(bob, { reblogs: true });
    expect(await timeline(me, 'timelines/home')).toContain(bobs);
  });

  it('keeps the choice made while a follow request waits', async () => {
    const me = await signedIn();
    const bob = await signedIn();
    await bob.client.patch('/api/v1/me/profile', { locked: true });
    const path = `/api/v1/accounts/${bob.id}/follow`;
    expect((await me.client.post(path)).json()).toMatchObject({
      requested: true,
      showingReblogs: true,
    });
    expect((await me.client.post(path, { reblogs: false })).json()).toMatchObject({
      requested: true,
      showingReblogs: false,
    });
    await bob.client.post(`/api/v1/follow_requests/${me.id}/authorize`);
    const [rel] = (await me.client.get(`/api/v1/accounts/relationships?id=${bob.id}`)).json();
    expect(rel).toMatchObject({ following: true, showingReblogs: false });
  });
});
