import { schema } from '@disbigle/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { Client, newUser, useTestApp } from './helpers.ts';

const app = useTestApp();

async function signedIn() {
  const client = new Client(app);
  const user = newUser();
  const response = await client.post('/api/v1/auth/register', user);
  if (response.statusCode !== 201)
    throw new Error(`register failed: ${response.statusCode} ${response.body}`);
  return { client, account: response.json().user.account as { id: string; username: string } };
}

describe('statuses and timelines', () => {
  it('creates, reads, likes and deletes a post', async () => {
    const { client } = await signedIn();
    const created = await client.post('/api/v1/statuses', { content: 'Hello **Disbigle** #first' });
    expect(created.statusCode).toBe(201);
    const status = created.json();
    expect(status.content).toContain('<strong>Disbigle</strong>');
    expect(status.tags).toEqual([{ name: 'first' }]);

    const anonymous = await new Client(app).get(`/api/v1/statuses/${status.id}`);
    expect(anonymous.json()).toMatchObject({ id: status.id, liked: false });

    expect((await client.post(`/api/v1/statuses/${status.id}/like`)).json()).toMatchObject({
      liked: true,
      likesCount: 1,
    });
    expect((await client.get('/api/v1/timelines/home')).json()[0].id).toBe(status.id);
    expect(
      (await new Client(app).get('/api/v1/timelines/public?local=true'))
        .json()
        .map((s: { id: string }) => s.id),
    ).toContain(status.id);
    expect((await new Client(app).get('/api/v1/timelines/tag/FIRST')).json()[0].id).toBe(status.id);

    expect((await client.delete(`/api/v1/statuses/${status.id}`)).statusCode).toBe(200);
    expect((await client.get(`/api/v1/statuses/${status.id}`)).statusCode).toBe(404);
  });

  it('lets only the author edit a post', async () => {
    const author = await signedIn();
    const other = await signedIn();
    const post = (await author.client.post('/api/v1/statuses', { content: 'first #draft' })).json();
    expect(
      (await other.client.request('PUT', `/api/v1/statuses/${post.id}`, { content: 'hacked' }))
        .statusCode,
    ).toBe(404);
    const edited = (
      await author.client.request('PUT', `/api/v1/statuses/${post.id}`, {
        content: 'second **version** #final',
      })
    ).json();
    expect(edited.content).toContain('<strong>version</strong>');
    expect(edited.editedAt).not.toBeNull();
    expect(edited.tags).toEqual([{ name: 'final' }]);
  });

  it('edits the poll of a post: same options keep the votes, new ones start over', async () => {
    const author = await signedIn();
    const voter = await signedIn();
    const post = (
      await author.client.post('/api/v1/statuses', {
        content: 'Lunch?',
        poll: { options: ['Pizza', 'Pasta'], expiresIn: 3600 },
      })
    ).json();
    const pollId = post.poll.id;
    await voter.client.post(`/api/v1/polls/${pollId}/votes`, { choices: [0] });
    const edit = (body: object) =>
      author.client.request('PUT', `/api/v1/statuses/${post.id}`, { content: 'Lunch?', ...body });

    // Only the closing time moves.
    const longer = (
      await edit({ poll: { options: ['Pizza', 'Pasta'], expiresIn: 86_400 } })
    ).json();
    expect(longer.poll).toMatchObject({ id: pollId, votersCount: 1 });
    expect(Date.parse(longer.poll.expiresAt) - Date.now()).toBeGreaterThan(23 * 3600_000);

    // Leaving the poll out keeps it.
    expect((await edit({})).json().poll).toMatchObject({ id: pollId, votersCount: 1 });

    // Other options: a new poll, without votes.
    const changed = (
      await edit({ poll: { options: ['Pizza', 'Salad', 'Soup'], expiresIn: 3600 } })
    ).json();
    expect(changed.poll.id).not.toBe(pollId);
    expect(changed.poll).toMatchObject({ votersCount: 0, votesCount: 0 });
    expect(changed.poll.options.map((o: { title: string }) => o.title)).toEqual([
      'Pizza',
      'Salad',
      'Soup',
    ]);

    // null removes it; a poll can also be added to a post that had none.
    expect((await edit({ poll: null })).json().poll).toBeNull();
    const added = (await edit({ poll: { options: ['Yes', 'No'], expiresIn: 300 } })).json();
    expect(added.poll.options).toHaveLength(2);
  });

  it('follows hashtags into the home timeline', async () => {
    const reader = await signedIn();
    const writer = await signedIn();
    const tag = `t${Date.now().toString(36)}`;
    expect(
      (await reader.client.post(`/api/v1/tags/${tag.toUpperCase()}/follow`)).json(),
    ).toMatchObject({ name: tag, following: true });
    expect((await reader.client.get('/api/v1/tags/followed')).json()).toEqual([tag]);
    const post = (await writer.client.post('/api/v1/statuses', { content: `news #${tag}` })).json();
    await writer.client.post('/api/v1/statuses', {
      content: `quiet #${tag}`,
      visibility: 'unlisted',
    });
    expect(
      (await reader.client.get('/api/v1/timelines/home')).json().map((s: { id: string }) => s.id),
    ).toEqual([post.id]);
    // Only public posts count (the unlisted one doesn't).
    expect((await reader.client.get(`/api/v1/tags/${tag}`)).json().postsCount).toBe(1);
    expect((await reader.client.post(`/api/v1/tags/${tag}/unfollow`)).json().following).toBe(false);
    expect((await reader.client.post('/api/v1/tags/1234/follow')).statusCode).toBe(422);
  });

  it('rejects empty posts and anonymous posting', async () => {
    const { client } = await signedIn();
    expect((await client.post('/api/v1/statuses', { content: '   ' })).statusCode).toBe(422);
    expect((await new Client(app).post('/api/v1/statuses', { content: 'hi' })).statusCode).toBe(
      401,
    );
  });

  it('shares limited posts with aspect members only', async () => {
    const author = await signedIn();
    const friend = await signedIn();
    const stranger = await signedIn();
    const aspects = (await author.client.get('/api/v1/aspects')).json();
    expect(aspects).toHaveLength(4);
    const friends = aspects[1];
    const rel = await author.client.put(`/api/v1/accounts/${friend.account.id}/aspects`, {
      aspectIds: [friends.id],
    });
    expect(rel.json().aspectIds).toEqual([friends.id]);

    const post = (
      await author.client.post('/api/v1/statuses', {
        content: 'friends only',
        visibility: 'limited',
        aspectIds: [friends.id],
      })
    ).json();
    expect(post.aspectIds).toEqual([friends.id]);
    expect((await friend.client.get(`/api/v1/statuses/${post.id}`)).statusCode).toBe(200);
    expect((await stranger.client.get(`/api/v1/statuses/${post.id}`)).statusCode).toBe(404);
    expect((await friend.client.get('/api/v1/timelines/home')).json()[0].id).toBe(post.id);
    expect((await author.client.get(`/api/v1/timelines/aspect/${friends.id}`)).statusCode).toBe(
      200,
    );
  });
});

describe('accounts and notifications', () => {
  it('follows an account and reports relationships and notifications', async () => {
    const a = await signedIn();
    const b = await signedIn();
    expect((await a.client.post(`/api/v1/accounts/${b.account.id}/follow`)).json()).toMatchObject({
      following: true,
    });
    const rels = (await a.client.get(`/api/v1/accounts/relationships?id[]=${b.account.id}`)).json();
    expect(rels).toEqual([expect.objectContaining({ id: b.account.id, following: true })]);
    expect((await b.client.get(`/api/v1/accounts/${b.account.id}/followers`)).json()[0].id).toBe(
      a.account.id,
    );
    expect((await b.client.get('/api/v1/notifications/unread_count')).json()).toEqual({ count: 1 });
    expect((await b.client.get('/api/v1/notifications')).json()[0]).toMatchObject({
      type: 'follow',
    });
    await b.client.post('/api/v1/notifications/read');
    expect((await b.client.get('/api/v1/notifications/unread_count')).json()).toEqual({ count: 0 });
  });

  it('redirects old diaspora* URLs to the new pages', async () => {
    const { account, client } = await signedIn();
    const profile = await new Client(app).get(`/u/${account.username}`);
    expect(profile.statusCode).toBe(301);
    expect(profile.headers.location).toBe(`/@${account.username}`);
    const guidOf = async (id: string) =>
      (await app.ctx().db.select().from(schema.posts).where(eq(schema.posts.id, id)))[0]
        ?.diasporaGuid;
    const open = (await client.post('/api/v1/statuses', { content: 'old link' })).json();
    const closed = (
      await client.post('/api/v1/statuses', { content: 'friends only', visibility: 'followers' })
    ).json();
    const redirect = await new Client(app).get(`/posts/${await guidOf(open.id)}`);
    expect(redirect.headers.location).toBe(`/@${account.username}/${open.id}`);
    // A private post's guid doesn't reveal the post (or its author) to others.
    expect((await new Client(app).get(`/posts/${await guidOf(closed.id)}`)).statusCode).toBe(404);
    expect((await client.get(`/posts/${await guidOf(closed.id)}`)).statusCode).toBe(301);
    expect((await new Client(app).get('/posts/0123456789abcdef0123456789abcdef')).statusCode).toBe(
      404,
    );
  });

  it('groups direct messages into conversations', async () => {
    const a = await signedIn();
    const b = await signedIn();
    const c = await signedIn();
    const first = (
      await a.client.post('/api/v1/statuses', {
        content: `ciao @${b.account.username}`,
        visibility: 'direct',
      })
    ).json();
    const reply = (
      await b.client.post('/api/v1/statuses', {
        content: `ciao a te @${a.account.username}`,
        inReplyToId: first.id,
      })
    ).json();
    await a.client.post('/api/v1/statuses', {
      content: `altro @${c.account.username}`,
      visibility: 'direct',
    });
    const forB = (await b.client.get('/api/v1/timelines/conversations')).json();
    expect(forB).toHaveLength(1);
    expect(forB[0]).toMatchObject({ id: first.id, lastStatus: { id: reply.id } });
    expect(forB[0].accounts.map((x: { id: string }) => x.id)).toEqual([a.account.id]);
    expect((await a.client.get('/api/v1/timelines/conversations')).json()).toHaveLength(2);
  });

  it('pins public posts to the profile', async () => {
    const { client, account } = await signedIn();
    const post = (await client.post('/api/v1/statuses', { content: 'importante' })).json();
    const secret = (
      await client.post('/api/v1/statuses', { content: 'privato', visibility: 'followers' })
    ).json();
    expect((await client.post(`/api/v1/statuses/${secret.id}/pin`)).statusCode).toBe(400);
    expect((await client.post(`/api/v1/statuses/${post.id}/pin`)).json().pinned).toBe(true);
    expect(
      (await client.get('/api/v1/timelines/home'))
        .json()
        .find((x: { id: string }) => x.id === post.id),
    ).toMatchObject({ pinned: true });
    const pinned = (
      await new Client(app).get(`/api/v1/accounts/${account.id}/statuses?pinned=true`)
    ).json();
    expect(pinned).toEqual([expect.objectContaining({ id: post.id, pinned: true })]);
    const featured = await app().inject({
      method: 'GET',
      url: `/users/${account.username}/featured`,
      headers: { accept: 'application/activity+json' },
    });
    expect(featured.json().orderedItems ?? featured.json().items).toHaveLength(1);
    await client.post(`/api/v1/statuses/${post.id}/unpin`);
    expect(
      (await new Client(app).get(`/api/v1/accounts/${account.id}/statuses?pinned=true`)).json(),
    ).toEqual([]);
  });

  it('serves the following collection in pages', async () => {
    const reader = await signedIn();
    const followed = await signedIn();
    await reader.client.post(`/api/v1/accounts/${followed.account.id}/follow`);
    const fetchAp = async (url: string) =>
      (
        await app().inject({
          method: 'GET',
          url,
          headers: { accept: 'application/activity+json' },
        })
      ).json();
    const collection = await fetchAp(`/users/${reader.account.username}/following`);
    expect(collection.totalItems).toBe(1);
    expect(collection.first).toBeTruthy();
    const first = await fetchAp(
      new URL(collection.first).pathname + new URL(collection.first).search,
    );
    expect(first.orderedItems ?? first.items).toEqual([
      expect.stringContaining(`/users/${followed.account.username}`),
    ]);
  });

  it('manages personal invitation links', async () => {
    const { client } = await signedIn();
    const created = await client.post('/api/v1/invites', { maxUses: 1 });
    expect(created.statusCode).toBe(201);
    const invite = created.json();
    expect(invite.url).toContain(`/register?invite=${invite.code}`);
    expect((await client.get('/api/v1/invites')).json().map((i: { id: string }) => i.id)).toEqual([
      invite.id,
    ]);
    expect((await client.delete(`/api/v1/invites/${invite.id}`)).statusCode).toBe(200);
    expect((await client.get('/api/v1/invites')).json()).toEqual([]);
  });

  it('searches posts the viewer can see', async () => {
    const author = await signedIn();
    const reader = await signedIn();
    const word = `zucchine${Date.now().toString(36)}`;
    const visible = (
      await author.client.post('/api/v1/statuses', { content: `Ricetta delle ${word} ripiene` })
    ).json();
    await author.client.post('/api/v1/statuses', {
      content: `${word} segrete`,
      visibility: 'followers',
    });
    const found = (
      await reader.client.get(`/api/v1/search/statuses?q=${word.slice(0, -2)} ripien`)
    ).json();
    expect(found.map((s: { id: string }) => s.id)).toEqual([visible.id]);
    expect((await author.client.get(`/api/v1/search/statuses?q=${word}`)).json()).toHaveLength(2);
  });

  it('searches hashtags by prefix', async () => {
    const { client } = await signedIn();
    const stem = `pasta${Date.now().toString(36)}`;
    await client.post('/api/v1/statuses', {
      content: `#${stem}fresca #${stem}fresca #${stem}secca`,
    });
    await client.post('/api/v1/statuses', { content: `#${stem}fresca` });
    // Tags of non-public posts are neither listed nor counted.
    await client.post('/api/v1/statuses', {
      content: `#${stem}fresca #${stem}segreta`,
      visibility: 'followers',
    });
    const found = (await new Client(app).get(`/api/v1/search/tags?q=%23${stem}`)).json();
    expect(found).toEqual([
      { name: `${stem}fresca`, postsCount: 2, following: false, hidden: false },
      { name: `${stem}secca`, postsCount: 1, following: false, hidden: false },
    ]);
    expect((await client.get(`/api/v1/tags/${stem}segreta`)).json().postsCount).toBe(0);
  });

  it('keeps hyphenated hashtags whole, like #k-pop on diaspora* (#35)', async () => {
    const { client } = await signedIn();
    const stem = `k${Date.now().toString(36)}`;
    await client.post('/api/v1/statuses', { content: `Ascolto #${stem}-pop` });
    const tag = (await client.get(`/api/v1/tags/${stem}-pop`)).json();
    expect(tag).toMatchObject({ name: `${stem}-pop`, postsCount: 1 });
    expect((await client.get(`/api/v1/tags/${stem}`)).json().postsCount).toBe(0);
    const found = (await new Client(app).get(`/api/v1/search/tags?q=%23${stem}-`)).json();
    expect(found.map((t: { name: string }) => t.name)).toEqual([`${stem}-pop`]);
  });

  it('finds diaspora*-only people when ActivityPub has no answer', async () => {
    const { upsertRemoteActor } = await import('@disbigle/core');
    const { client } = await signedIn();
    const dora = await upsertRemoteActor(app.ctx(), {
      username: 'dora',
      domain: 'pod.invalid',
      publicKeyPem: 'k',
      diasporaGuid: 'd0d0d0d0d0d0d0d0',
      diasporaReceiveUrl: 'https://pod.invalid/receive/users/d0d0d0d0d0d0d0d0',
      protocol: 'diaspora',
    });
    const asked: string[] = [];
    app.ctx().resolveAccount = async (username, domain) => {
      asked.push(`${username}@${domain}`);
      return dora.id;
    };
    try {
      const found = await client.post('/api/v1/search/resolve', { q: 'dora@pod.invalid' });
      expect(found.json()).toMatchObject({ id: dora.id, acct: 'dora@pod.invalid' });
      expect(asked).toEqual(['dora@pod.invalid']);
    } finally {
      delete app.ctx().resolveAccount;
    }
  });

  it('searches accounts by name only', async () => {
    const { account } = await signedIn();
    const results = (
      await new Client(app).get(`/api/v1/search/accounts?q=${account.username}`)
    ).json();
    expect(results.map((r: { id: string }) => r.id)).toContain(account.id);
    expect((await new Client(app).get('/api/v1/search/accounts?q=zzzznobody')).json()).toEqual([]);

    // Opting out of discovery: found by exact username only.
    const hidden = await signedIn();
    await hidden.client.patch('/api/v1/me/profile', { discoverable: false });
    const ids = async (q: string) =>
      (await new Client(app).get(`/api/v1/search/accounts?q=${q}`))
        .json()
        .map((r: { id: string }) => r.id);
    expect(await ids(hidden.account.username.slice(0, -2))).not.toContain(hidden.account.id);
    expect(await ids(hidden.account.username)).toContain(hidden.account.id);
  });

  it('lists the people you follow first', async () => {
    const viewer = await signedIn();
    const name = `Mentionable ${Date.now()}`;
    const others = [await signedIn(), await signedIn()];
    for (const other of others)
      await other.client.patch('/api/v1/me/profile', { displayName: name });
    const ids = async () =>
      (await viewer.client.get(`/api/v1/search/accounts?q=${encodeURIComponent(name)}`))
        .json()
        .map((r: { id: string }) => r.id);
    for (const other of others) {
      await viewer.client.post(`/api/v1/accounts/${other.account.id}/follow`);
      expect((await ids())[0]).toBe(other.account.id);
      await viewer.client.post(`/api/v1/accounts/${other.account.id}/unfollow`);
    }
  });

  it('manages aspects', async () => {
    const { client } = await signedIn();
    const created = await client.post('/api/v1/aspects', { name: 'Pod admins' });
    expect(created.statusCode).toBe(201);
    const id = created.json().id;
    expect((await client.patch(`/api/v1/aspects/${id}`, { name: 'Admins' })).json().name).toBe(
      'Admins',
    );
    expect((await client.post('/api/v1/aspects', { name: 'admins' })).statusCode).toBe(409);
    expect((await client.delete(`/api/v1/aspects/${id}`)).statusCode).toBe(200);
  });

  it('lists an account statuses', async () => {
    const { client, account } = await signedIn();
    await client.post('/api/v1/statuses', { content: 'one' });
    await client.post('/api/v1/statuses', { content: 'two', visibility: 'followers' });
    expect(
      (await new Client(app).get(`/api/v1/accounts/${account.id}/statuses`)).json(),
    ).toHaveLength(1);
    expect((await client.get(`/api/v1/accounts/${account.id}/statuses`)).json()).toHaveLength(2);
  });
});

describe('streaming', () => {
  it('pushes new posts and notifications to connected followers', async () => {
    const author = await signedIn();
    const reader = await signedIn();
    await reader.client.post(`/api/v1/accounts/${author.account.id}/follow`);

    const messages: { event: string; stream: string; payload: { id?: string; type?: string } }[] =
      [];
    const ws = await app().injectWS('/api/v1/streaming?stream=user', {
      headers: { cookie: reader.client.cookieHeader ?? '' },
    });
    ws.on('message', (data: Buffer) => messages.push(JSON.parse(data.toString())));

    const post = (await author.client.post('/api/v1/statuses', { content: 'live!' })).json();
    await author.client.post(`/api/v1/statuses/${post.id}/like`); // self-like: no notification
    const mention = (
      await author.client.post('/api/v1/statuses', { content: `hey @${reader.account.username}` })
    ).json();

    await new Promise((resolve) => setTimeout(resolve, 200));
    ws.terminate();

    const updates = messages.filter((m) => m.event === 'update').map((m) => m.payload.id);
    expect(updates).toEqual([post.id, mention.id]);
    const notifications = messages
      .filter((m) => m.event === 'notification')
      .map((m) => m.payload.type);
    expect(notifications).toEqual(['mention']);
  });

  it('streams public posts to anonymous clients but refuses the user stream', async () => {
    const author = await signedIn();
    const messages: { event: string; stream: string; error?: string }[] = [];
    const ws = await app().injectWS('/api/v1/streaming?stream=public:local', {
      headers: { 'x-disbigle-api': 'native' },
    });
    ws.on('message', (data: Buffer) => messages.push(JSON.parse(data.toString())));
    ws.send(JSON.stringify({ type: 'subscribe', stream: 'user' }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await author.client.post('/api/v1/statuses', { content: 'for everyone' });
    await author.client.post('/api/v1/statuses', {
      content: 'not for everyone',
      visibility: 'followers',
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    ws.terminate();
    expect(messages.filter((m) => m.error === 'invalid_stream')).toHaveLength(1);
    expect(messages.filter((m) => m.event === 'update')).toHaveLength(1);
  });

  it('keeps muted accounts out of public streams', async () => {
    const reader = await signedIn();
    const loud = await signedIn();
    const quiet = await signedIn();
    await reader.client.post(`/api/v1/accounts/${loud.account.id}/mute`);
    const messages: { event: string; payload?: { content: string } }[] = [];
    const ws = await app().injectWS('/api/v1/streaming?stream=public:local', {
      headers: { 'x-disbigle-api': 'native', cookie: reader.client.cookieHeader ?? '' },
    });
    ws.on('message', (data: Buffer) => messages.push(JSON.parse(data.toString())));
    await loud.client.post('/api/v1/statuses', { content: 'LOUD' });
    await quiet.client.post('/api/v1/statuses', { content: 'quiet' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    ws.terminate();
    const contents = messages.filter((m) => m.event === 'update').map((m) => m.payload?.content);
    expect(contents).toEqual(['<p>quiet</p>']);
  });

  it('only tells clients that could see a private post about its deletion', async () => {
    const author = await signedIn();
    const friend = await signedIn();
    const stranger = await signedIn();
    const aspects = (await author.client.get('/api/v1/aspects')).json();
    await author.client.put(`/api/v1/accounts/${friend.account.id}/aspects`, {
      aspectIds: [aspects[0].id],
    });
    const post = (
      await author.client.post('/api/v1/statuses', {
        content: 'secret',
        visibility: 'limited',
        aspectIds: [aspects[0].id],
      })
    ).json();

    const listen = async (cookie: string | undefined) => {
      const received: string[] = [];
      const ws = await app().injectWS('/api/v1/streaming?stream=user', {
        headers: { cookie: cookie ?? '' },
      });
      ws.on('message', (data: Buffer) => {
        const message = JSON.parse(data.toString());
        if (message.event === 'delete') received.push(message.payload);
      });
      return { ws, received };
    };
    const friendSocket = await listen(friend.client.cookieHeader);
    const strangerSocket = await listen(stranger.client.cookieHeader);
    await author.client.delete(`/api/v1/statuses/${post.id}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    friendSocket.ws.terminate();
    strangerSocket.ws.terminate();
    expect(friendSocket.received).toEqual([post.id]);
    expect(strangerSocket.received).toEqual([]);
  });
});

describe('contacts', () => {
  it('lists followed, following and aspect members, narrowed by aspect or to followers only', async () => {
    const me = await signedIn();
    const friend = await signedIn();
    const fan = await signedIn();
    const other = await signedIn();
    await me.client.post(`/api/v1/accounts/${friend.account.id}/follow`);
    await friend.client.post(`/api/v1/accounts/${me.account.id}/follow`);
    await fan.client.post(`/api/v1/accounts/${me.account.id}/follow`);
    const aspect = (await me.client.post('/api/v1/aspects', { name: 'Friends of friends' })).json();
    await me.client.put(`/api/v1/accounts/${friend.account.id}/aspects`, {
      aspectIds: [aspect.id],
    });

    const names = async (query = '') =>
      (
        (await me.client.get(`/api/v1/me/contacts${query}`)).json() as {
          account: { username: string };
        }[]
      )
        .map((c) => c.account.username)
        .sort();
    expect(await names()).toEqual([friend.account.username, fan.account.username].sort());
    expect(await names(`?aspectId=${aspect.id}`)).toEqual([friend.account.username]);
    expect(await names('?only=followers')).toEqual([fan.account.username]);
    const [contact] = (await me.client.get(`/api/v1/me/contacts?aspectId=${aspect.id}`)).json();
    expect(contact.relationship).toMatchObject({
      following: true,
      followedBy: true,
      aspectIds: [aspect.id],
    });
    expect((await other.client.get(`/api/v1/me/contacts?aspectId=${aspect.id}`)).statusCode).toBe(
      404,
    );
  });
});
