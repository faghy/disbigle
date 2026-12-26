import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import {
  ActivityPubPublisher,
  CompositeEventBus,
  createDisbigleFederation,
} from '@disbigle/activitypub';
import type { Config } from '@disbigle/config';
import { type CoreContext, MemoryKeyValueStore } from '@disbigle/core';
import { schema, uuidv7 } from '@disbigle/db';
import { createTestDatabase } from '@disbigle/db/testing';
import { MemoryKvStore } from '@fedify/fedify';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { LocalEventBus, StreamingHub } from '../src/streaming.ts';
import { Client, newUser, testConfig } from './helpers.ts';

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });
}

interface Instance {
  app: FastifyInstance;
  ctx: CoreContext;
  domain: string;
  url: string;
  drop: () => Promise<void>;
}

async function startInstance(): Promise<Instance> {
  const port = await freePort();
  const domain = `127.0.0.1:${port}`;
  const url = `http://${domain}`;
  const testDb = await createTestDatabase();
  const config: Config = { ...testConfig, PUBLIC_URL: url, LOCAL_DOMAIN: domain };
  const ctx: CoreContext = {
    db: testDb.db,
    config,
    kv: new MemoryKeyValueStore(),
    rsaKeyBits: 1024,
  };
  const federation = createDisbigleFederation({
    kv: new MemoryKvStore(),
    allowPrivateAddress: true,
  });
  const hub = new StreamingHub(ctx);
  ctx.events = new CompositeEventBus([
    new LocalEventBus(hub),
    new ActivityPubPublisher(federation, ctx),
  ]);
  const app = await buildApp({
    ctx,
    hub,
    federation,
    disableRateLimit: true,
    disableRegistrationGuard: true,
  });
  await app.listen({ host: '127.0.0.1', port });
  return { app, ctx, domain, url, drop: testDb.drop };
}

async function eventually<T>(
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 10_000,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error('Condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

let a: Instance;
let b: Instance;

beforeAll(async () => {
  [a, b] = await Promise.all([startInstance(), startInstance()]);
}, 60_000);

afterAll(async () => {
  await Promise.all([a?.app.close(), b?.app.close()]);
  await Promise.all([a?.drop(), b?.drop()]);
});

async function signUp(instance: Instance) {
  const client = new Client(() => instance.app);
  const user = newUser();
  const response = await client.post('/api/v1/auth/register', user);
  expect(response.statusCode).toBe(201);
  return { client, account: response.json().user.account as { id: string; username: string } };
}

describe('discovery', () => {
  it('lets servers check the instance actor through WebFinger, as Mastodon does', async () => {
    const actor = (await (
      await fetch(`${a.url}/users/~actor`, { headers: { accept: 'application/activity+json' } })
    ).json()) as { id: string; preferredUsername: string };
    const finger = await fetch(
      `${a.url}/.well-known/webfinger?resource=acct:${actor.preferredUsername}@${a.domain}`,
    );
    expect(finger.status).toBe(200);
    const jrd = (await finger.json()) as { links: { rel: string; href?: string }[] };
    expect(jrd.links.find((l) => l.rel === 'self')?.href).toBe(actor.id);
  });

  it('serves WebFinger with ActivityPub and diaspora links, and NodeInfo with both protocols', async () => {
    const { account } = await signUp(a);
    const finger = await fetch(
      `${a.url}/.well-known/webfinger?resource=acct:${account.username}@${a.domain}`,
    );
    expect(finger.status).toBe(200);
    const jrd = (await finger.json()) as { links: { rel: string }[] };
    const rels = jrd.links.map((l: { rel: string }) => l.rel);
    expect(rels).toEqual(
      expect.arrayContaining([
        'self',
        'http://microformats.org/profile/hcard',
        'http://joindiaspora.com/seed_location',
      ]),
    );

    const actor = await fetch(`${a.url}/users/${account.username}`, {
      headers: { accept: 'application/activity+json' },
    });
    const person = (await actor.json()) as { publicKey: { publicKeyPem: string } };
    expect(person).toMatchObject({
      type: 'Person',
      preferredUsername: account.username,
      inbox: expect.any(String),
    });
    expect(person.publicKey.publicKeyPem).toContain('BEGIN PUBLIC KEY');

    const browser = await fetch(`${a.url}/users/${account.username}`, {
      headers: { accept: 'text/html' },
      redirect: 'manual',
    });
    expect(browser.status).toBe(302);
    expect(browser.headers.get('location')).toBe(`/@${account.username}`);

    const links = (await (await fetch(`${a.url}/.well-known/nodeinfo`)).json()) as {
      links: { href: string }[];
    };
    const nodeinfo = (await (await fetch(links.links[0]?.href ?? '')).json()) as {
      software: { name: string };
      protocols: string[];
    };
    expect(nodeinfo.software.name).toBe('disbigle');
    expect(nodeinfo.protocols).toEqual(['activitypub', 'diaspora']);
    // Both NodeInfo 2.0 (as Mastodon, for crawlers that only know it) and 2.1.
    expect(links.links.map((l) => l.href.replace(a.url, ''))).toEqual([
      '/nodeinfo/2.0',
      '/nodeinfo/2.1',
    ]);
    expect((nodeinfo as unknown as { version: string }).version).toBe('2.0');
  });
});

describe('federation between two instances', () => {
  it('follows, delivers posts, likes, replies and deletions both ways', async () => {
    const alice = await signUp(a);
    const bob = await signUp(b);

    // Alice finds Bob on the other server.
    const resolved = await alice.client.post('/api/v1/search/resolve', {
      q: `${b.url}/users/${bob.account.username}`,
    });
    expect(resolved.statusCode).toBe(200);
    const remoteBob = resolved.json();
    expect(remoteBob).toMatchObject({
      username: bob.account.username,
      acct: `${bob.account.username}@${b.domain}`,
      local: false,
    });

    // Follow: request, then accepted by Bob's server.
    await alice.client.post(`/api/v1/accounts/${remoteBob.id}/follow`);
    await eventually(async () => {
      const rel = (
        await alice.client.get(`/api/v1/accounts/relationships?id[]=${remoteBob.id}`)
      ).json();
      return rel[0]?.following;
    });
    const bobFollowers = (
      await bob.client.get(`/api/v1/accounts/${bob.account.id}/followers`)
    ).json();
    expect(bobFollowers.map((f: { acct: string }) => f.acct)).toEqual([
      `${alice.account.username}@${a.domain}`,
    ]);

    // Bob posts; Alice receives it in her home timeline.
    const post = (
      await bob.client.post('/api/v1/statuses', { content: 'Ciao dal **server B** #federation' })
    ).json();
    const received = await eventually(async () => {
      const home = (await alice.client.get('/api/v1/timelines/home')).json();
      return home.find((s: { uri: string }) => s.uri === post.uri);
    });
    expect(received.content).toContain('<strong>server B</strong>');
    expect(received.account.acct).toBe(`${bob.account.username}@${b.domain}`);
    expect(received.tags).toEqual([{ name: 'federation' }]);

    // Bob edits it; Alice's copy follows.
    await bob.client.request('PUT', `/api/v1/statuses/${post.id}`, {
      content: 'Ciao dal **server B** (modificato) #federation',
    });
    await eventually(async () =>
      (await alice.client.get(`/api/v1/statuses/${received.id}`))
        .json()
        .content.includes('modificato'),
    );

    // Alice likes it; Bob's server counts the like and notifies Bob.
    await alice.client.post(`/api/v1/statuses/${received.id}/like`);
    await eventually(
      async () => (await bob.client.get(`/api/v1/statuses/${post.id}`)).json().likesCount === 1,
    );
    const bobNotes = (await bob.client.get('/api/v1/notifications')).json();
    expect(bobNotes.map((n: { type: string }) => n.type)).toEqual(
      expect.arrayContaining(['follow', 'like']),
    );

    // She changes it into a hug, then takes it back: Bob's server follows each time.
    const counts = async () => {
      const s = (await bob.client.get(`/api/v1/statuses/${post.id}`)).json();
      return `${s.likesCount}/${s.hugsCount}`;
    };
    await alice.client.post(`/api/v1/statuses/${received.id}/hug`);
    await eventually(async () => (await counts()) === '1/1');
    const hugNote = (await bob.client.get('/api/v1/notifications')).json();
    expect(hugNote.some((n: { type: string }) => n.type === 'hug')).toBe(true);
    await alice.client.post(`/api/v1/statuses/${received.id}/unlike`);
    await eventually(async () => (await counts()) === '0/0');

    // Alice replies; the reply reaches Bob's thread.
    const reply = (
      await alice.client.post('/api/v1/statuses', {
        content: `@${bob.account.username}@${b.domain} bellissimo!`,
        inReplyToId: received.id,
      })
    ).json();
    expect(reply.mentions[0]?.acct).toBe(`${bob.account.username}@${b.domain}`);
    const context = await eventually(async () => {
      const ctx = (await bob.client.get(`/api/v1/statuses/${post.id}/context`)).json();
      return ctx.descendants.length === 1 ? ctx : null;
    });
    expect(context.descendants[0].account.acct).toBe(`${alice.account.username}@${a.domain}`);

    // Bob deletes the post; it disappears on Alice's server.
    await bob.client.delete(`/api/v1/statuses/${post.id}`);
    await eventually(
      async () => (await alice.client.get(`/api/v1/statuses/${received.id}`)).statusCode === 404,
    );
  });

  it('keeps replies in diaspora*-only threads off ActivityPub followers', async () => {
    const alice = await signUp(a);
    const bob = await signUp(b);
    const remoteAlice = (
      await bob.client.post('/api/v1/search/resolve', {
        q: `${a.url}/users/${alice.account.username}`,
      })
    ).json();
    await bob.client.post(`/api/v1/accounts/${remoteAlice.id}/follow`);
    await eventually(async () => {
      const rel = (
        await bob.client.get(`/api/v1/accounts/relationships?id[]=${remoteAlice.id}`)
      ).json();
      return rel[0]?.following;
    });

    // Someone reachable only through diaspora*, and a post of theirs, as Alice's server knows them.
    const diasporaActorId = uuidv7();
    await a.ctx.db.insert(schema.actors).values({
      id: diasporaActorId,
      username: `dave${Date.now()}`,
      domain: 'pod.example',
      publicKeyPem: 'unused',
      protocols: ['diaspora'],
    });
    const diasporaPostId = uuidv7();
    await a.ctx.db.insert(schema.posts).values({
      id: diasporaPostId,
      actorId: diasporaActorId,
      local: false,
      visibility: 'public',
      contentHtml: '<p>dal pod diaspora</p>',
      threadRootId: diasporaPostId,
      diasporaGuid: randomBytes(16).toString('hex'),
    });

    const reply = await alice.client.post('/api/v1/statuses', {
      content: 'risposta solo per diaspora',
      inReplyToId: diasporaPostId,
    });
    expect(reply.statusCode).toBe(201);
    // A normal post afterwards: once it arrives, the reply would have arrived too.
    await alice.client.post('/api/v1/statuses', { content: 'post normale dopo la risposta' });
    const home = await eventually(async () => {
      const list = (await bob.client.get('/api/v1/timelines/home')).json();
      return list.some((s: { content: string }) => s.content.includes('post normale'))
        ? list
        : null;
    });
    expect(
      home.some((s: { content: string }) => s.content.includes('risposta solo per diaspora')),
    ).toBe(false);
  });

  it('delivers aspect-limited posts only to the chosen remote people', async () => {
    const alice = await signUp(a);
    const carol = await signUp(a);
    const bob = await signUp(b);
    const remoteAlice = (
      await bob.client.post('/api/v1/search/resolve', {
        q: `${a.url}/users/${alice.account.username}`,
      })
    ).json();
    const remoteCarol = (
      await bob.client.post('/api/v1/search/resolve', {
        q: `${a.url}/users/${carol.account.username}`,
      })
    ).json();
    // Carol follows Bob but is not in the aspect.
    await bob.client.post(`/api/v1/accounts/${remoteCarol.id}/follow`); // irrelevant direction; ensures actor known
    const aspects = (await bob.client.get('/api/v1/aspects')).json();
    await bob.client.put(`/api/v1/accounts/${remoteAlice.id}/aspects`, {
      aspectIds: [aspects[0].id],
    });

    const post = (
      await bob.client.post('/api/v1/statuses', {
        content: 'solo per la famiglia',
        visibility: 'limited',
        aspectIds: [aspects[0].id],
      })
    ).json();
    const received = await eventually(async () => {
      const home = (await alice.client.get('/api/v1/timelines/home')).json();
      return home.find((s: { uri: string }) => s.uri === post.uri);
    });
    expect(['limited', 'direct']).toContain(received.visibility);
    const carolHome = (await carol.client.get('/api/v1/timelines/home')).json();
    expect(carolHome.find((s: { uri: string }) => s.uri === post.uri)).toBeUndefined();
    expect((await carol.client.get(`/api/v1/statuses/${received.id}`)).statusCode).toBe(404);
  });

  it('fetches the missing parent of a reply so the thread is complete', async () => {
    const alice = await signUp(a);
    const bob = await signUp(b);
    const dave = await signUp(b);
    const remoteBob = (
      await alice.client.post('/api/v1/search/resolve', {
        q: `${b.url}/users/${bob.account.username}`,
      })
    ).json();
    await alice.client.post(`/api/v1/accounts/${remoteBob.id}/follow`);
    await eventually(
      async () =>
        (await alice.client.get(`/api/v1/accounts/relationships?id[]=${remoteBob.id}`)).json()[0]
          ?.following,
    );
    // Bob answers someone Alice doesn't follow: by default such replies stay off her home.
    await alice.client.patch('/api/v1/me/settings', { homeReplies: 'all' });

    // Alice's server knows nothing about Dave or his post.
    const davePost = (
      await dave.client.post('/api/v1/statuses', { content: 'una domanda' })
    ).json();
    const reply = (
      await bob.client.post('/api/v1/statuses', {
        content: 'una risposta',
        inReplyToId: davePost.id,
      })
    ).json();

    const received = await eventually(async () => {
      const home = (await alice.client.get('/api/v1/timelines/home')).json();
      return home.find((s: { uri: string }) => s.uri === reply.uri);
    });
    expect(received.inReplyToId).not.toBeNull();
    const context = (await alice.client.get(`/api/v1/statuses/${received.id}/context`)).json();
    expect(context.ancestors.map((s: { uri: string }) => s.uri)).toEqual([davePost.uri]);
  });

  it('tells other servers when an account is deleted', async () => {
    const alice = await signUp(a);
    const bob = await signUp(b);
    const remoteBob = (
      await alice.client.post('/api/v1/search/resolve', {
        q: `${b.url}/users/${bob.account.username}`,
      })
    ).json();
    await alice.client.post(`/api/v1/accounts/${remoteBob.id}/follow`);
    await eventually(
      async () =>
        (await alice.client.get(`/api/v1/accounts/relationships?id[]=${remoteBob.id}`)).json()[0]
          ?.following,
    );
    await bob.client.post('/api/v1/statuses', { content: 'addio' });
    await eventually(
      async () => (await alice.client.get('/api/v1/timelines/home')).json().length > 0,
    );

    // Alice deletes her account: Bob's server forgets her.
    const remoteAlice = (
      await bob.client.get(`/api/v1/accounts/${bob.account.id}/followers`)
    ).json()[0];
    expect(remoteAlice.acct).toBe(`${alice.account.username}@${a.domain}`);
    await alice.client.post('/api/v1/me/delete', { password: 'correct horse battery staple' });
    await eventually(
      async () => (await bob.client.get(`/api/v1/accounts/${remoteAlice.id}`)).statusCode === 404,
    );
    const gone = await fetch(`${a.url}/users/${alice.account.username}`, {
      headers: { accept: 'application/activity+json' },
    });
    expect(gone.status).toBe(410);
  });

  it('moves an account to another server, taking its followers along', async () => {
    const carol = await signUp(a); // moving away from server A
    const dan = await signUp(a); // follower on the same server
    const bob = await signUp(b); // follower on the other server
    const carla = await signUp(b); // Carol's new account on server B

    const remoteCarol = (
      await bob.client.post('/api/v1/search/resolve', {
        q: `${a.url}/users/${carol.account.username}`,
      })
    ).json();
    await bob.client.post(`/api/v1/accounts/${remoteCarol.id}/follow`);
    await eventually(
      async () =>
        (await bob.client.get(`/api/v1/accounts/relationships?id[]=${remoteCarol.id}`)).json()[0]
          ?.following,
    );
    await dan.client.post(`/api/v1/accounts/${carol.account.id}/follow`);

    // The new account declares the old one as an alias, then the old one moves.
    const alias = await carla.client.post('/api/v1/me/migration/aliases', {
      accounts: [`${a.url}/users/${carol.account.username}`],
    });
    expect(alias.json().aliases).toEqual([`${a.url}/users/${carol.account.username}`]);
    const remoteCarla = (
      await carol.client.post('/api/v1/search/resolve', {
        q: `${b.url}/users/${carla.account.username}`,
      })
    ).json();
    expect(
      (
        await carol.client.post('/api/v1/me/migration/move', {
          target: `${b.url}/users/${carla.account.username}`,
          password: 'wrong',
        })
      ).statusCode,
    ).toBe(403);
    const moved = await carol.client.post('/api/v1/me/migration/move', {
      target: `${b.url}/users/${carla.account.username}`,
      password: 'correct horse battery staple',
    });
    expect(moved.statusCode).toBe(200);

    // Dan (same server as Carol) now follows Carla; Bob (on Carla's server) too.
    await eventually(
      async () =>
        (await dan.client.get(`/api/v1/accounts/relationships?id[]=${remoteCarla.id}`)).json()[0]
          ?.following,
    );
    await eventually(
      async () =>
        (await bob.client.get(`/api/v1/accounts/relationships?id[]=${carla.account.id}`)).json()[0]
          ?.following,
    );
    expect(
      (await bob.client.get(`/api/v1/accounts/relationships?id[]=${remoteCarol.id}`)).json()[0]
        ?.following,
    ).toBe(false);
    expect((await dan.client.get(`/api/v1/accounts/${carol.account.id}`)).json().movedToId).toBe(
      remoteCarla.id,
    );
  });

  it("shows a remote account's earlier public posts on first visit", async () => {
    const alice = await signUp(a);
    const bob = await signUp(b);
    const older = (await bob.client.post('/api/v1/statuses', { content: 'scritto prima' })).json();
    await bob.client.post('/api/v1/statuses', {
      content: 'solo follower',
      visibility: 'followers',
    });

    const remoteBob = (
      await alice.client.post('/api/v1/search/resolve', {
        q: `${b.url}/users/${bob.account.username}`,
      })
    ).json();
    const statuses = (await alice.client.get(`/api/v1/accounts/${remoteBob.id}/statuses`)).json();
    expect(statuses.map((s: { uri: string }) => s.uri)).toEqual([older.uri]);
  });

  it('opens a followers post to everyone, also where a private copy already is', async () => {
    const alice = await signUp(a);
    const bob = await signUp(b);
    const remoteBob = (
      await alice.client.post('/api/v1/search/resolve', {
        q: `${b.url}/users/${bob.account.username}`,
      })
    ).json();
    await alice.client.post(`/api/v1/accounts/${remoteBob.id}/follow`);
    await eventually(
      async () =>
        (await alice.client.get(`/api/v1/accounts/relationships?id[]=${remoteBob.id}`)).json()[0]
          ?.following,
    );
    const post = (
      await bob.client.post('/api/v1/statuses', { content: 'per pochi', visibility: 'followers' })
    ).json();
    const onA = async () =>
      (await alice.client.get('/api/v1/timelines/home'))
        .json()
        .filter((s: { uri: string }) => s.uri === post.uri);
    await eventually(async () => (await onA())[0]?.visibility === 'followers');
    await bob.client.request('PUT', `/api/v1/statuses/${post.id}`, {
      content: 'per tutti',
      visibility: 'public',
    });
    await eventually(async () => (await onA())[0]?.visibility === 'public');
    const copies = await onA();
    expect(copies).toHaveLength(1);
    expect(copies[0].content).toContain('per tutti');
  });

  it('federates polls and their votes', async () => {
    const alice = await signUp(a);
    const bob = await signUp(b);
    const remoteBob = (
      await alice.client.post('/api/v1/search/resolve', {
        q: `${b.url}/users/${bob.account.username}`,
      })
    ).json();
    await alice.client.post(`/api/v1/accounts/${remoteBob.id}/follow`);
    await eventually(
      async () =>
        (await alice.client.get(`/api/v1/accounts/relationships?id[]=${remoteBob.id}`)).json()[0]
          ?.following,
    );

    const post = (
      await bob.client.post('/api/v1/statuses', {
        content: 'Mare o montagna?',
        poll: { options: ['Mare', 'Montagna'], expiresIn: 3600 },
      })
    ).json();
    const received = await eventually(async () =>
      (await alice.client.get('/api/v1/timelines/home'))
        .json()
        .find((s: { uri: string }) => s.uri === post.uri),
    );
    expect(received.poll).toMatchObject({
      multiple: false,
      options: [{ title: 'Mare' }, { title: 'Montagna' }],
    });

    const voted = await alice.client.post(`/api/v1/polls/${received.poll.id}/votes`, {
      choices: [1],
    });
    expect(voted.json().poll).toMatchObject({ voted: true, ownVotes: [1] });
    // Bob's server counts the vote and sends back the new totals.
    await eventually(
      async () =>
        (await bob.client.get(`/api/v1/statuses/${post.id}`)).json().poll.options[1].votesCount ===
        1,
    );
    await eventually(async () => {
      const poll = (await alice.client.get(`/api/v1/statuses/${received.id}`)).json().poll;
      return poll.votersCount === 1 && poll.options[1].votesCount === 1;
    });

    // Multiple choice: one vote object per choice, all of them counted.
    const multi = (
      await bob.client.post('/api/v1/statuses', {
        content: 'Cosa porti?',
        poll: { options: ['Pane', 'Vino', 'Olio'], expiresIn: 3600, multiple: true },
      })
    ).json();
    const multiReceived = await eventually(async () =>
      (await alice.client.get('/api/v1/timelines/home'))
        .json()
        .find((s: { uri: string }) => s.uri === multi.uri),
    );
    await alice.client.post(`/api/v1/polls/${multiReceived.poll.id}/votes`, { choices: [0, 2] });
    await eventually(async () => {
      const poll = (await bob.client.get(`/api/v1/statuses/${multi.id}`)).json().poll;
      return (
        poll.votersCount === 1 &&
        poll.options[0].votesCount === 1 &&
        poll.options[2].votesCount === 1
      );
    });
  });

  it('imports a remote post by URL', async () => {
    const alice = await signUp(a);
    const bob = await signUp(b);
    const post = (
      await bob.client.post('/api/v1/statuses', { content: 'trovami per link' })
    ).json();
    const resolved = await alice.client.post('/api/v1/search/resolve_status', { q: post.uri });
    expect(resolved.json()).toMatchObject({
      uri: post.uri,
      content: expect.stringContaining('trovami'),
    });
    expect(
      (await alice.client.post(`/api/v1/statuses/${resolved.json().id}/like`)).json().liked,
    ).toBe(true);
    await eventually(
      async () => (await bob.client.get(`/api/v1/statuses/${post.id}`)).json().likesCount === 1,
    );
  });
});

describe('groups across servers', () => {
  it('lets people elsewhere join a public group, get its posts and answer in it', async () => {
    const owner = await signUp(a);
    const bob = await signUp(b);
    const handle = `club_${Math.random().toString(36).slice(2, 7)}`;
    const group = (
      await owner.client.post('/api/v1/groups', { name: 'Club', handle, privacy: 'public' })
    ).json();

    // Bob finds the group from the other server: an account that is a group.
    const resolved = await bob.client.post('/api/v1/search/resolve', {
      q: `${a.url}/users/${handle}`,
    });
    expect(resolved.json()).toMatchObject({ username: handle, group: true, local: false });
    const remoteGroup = resolved.json();

    // Following it is joining it.
    await bob.client.post(`/api/v1/accounts/${remoteGroup.id}/follow`);
    await eventually(async () => {
      const rel = (
        await bob.client.get(`/api/v1/accounts/relationships?id[]=${remoteGroup.id}`)
      ).json();
      return rel[0]?.following;
    });
    const members = (await owner.client.get(`/api/v1/groups/${group.id}/members`)).json();
    expect(members.map((m: { account: { acct: string } }) => m.account.acct)).toContain(
      `${bob.account.username}@${b.domain}`,
    );

    // What members write here, the group shares with Bob.
    const post = (
      await owner.client.post('/api/v1/statuses', {
        content: 'Benvenuti nel **club**',
        groupId: group.id,
      })
    ).json();
    const shared = await eventually(async () => {
      const home = (await bob.client.get('/api/v1/timelines/home')).json();
      return home.find((s: { reblog: { uri: string } | null }) => s.reblog?.uri === post.uri);
    });
    expect(shared.account.acct).toBe(`${handle}@${a.domain}`);
    expect(shared.reblog.content).toContain('<strong>club</strong>');

    // Bob answers from his server: the answer joins the group's thread.
    await bob.client.post('/api/v1/statuses', {
      content: 'Grazie!',
      inReplyToId: shared.reblog.id,
    });
    const answer = await eventually(async () => {
      const context = (await owner.client.get(`/api/v1/statuses/${post.id}/context`)).json();
      return context.descendants?.[0];
    });
    expect(answer).toMatchObject({
      content: expect.stringContaining('Grazie'),
      group: { id: group.id },
    });

    // Leaving the group is unfollowing it.
    await bob.client.post(`/api/v1/accounts/${remoteGroup.id}/unfollow`);
    await eventually(async () => {
      const list = (await owner.client.get(`/api/v1/groups/${group.id}/members`)).json();
      return !list.some((m: { account: { acct: string } }) => m.account.acct.includes('@'));
    });
  });

  it('announces posts shared into a public group to members elsewhere', async () => {
    const owner = await signUp(a);
    const bob = await signUp(b);
    const handle = `share_${Math.random().toString(36).slice(2, 7)}`;
    const group = (
      await owner.client.post('/api/v1/groups', { name: 'Share', handle, privacy: 'public' })
    ).json();
    const remoteGroup = (
      await bob.client.post('/api/v1/search/resolve', { q: `${a.url}/users/${handle}` })
    ).json();
    await bob.client.post(`/api/v1/accounts/${remoteGroup.id}/follow`);
    await eventually(async () => {
      const list = (await owner.client.get(`/api/v1/groups/${group.id}/members`)).json();
      return list.some((m: { account: { acct: string } }) => m.account.acct.includes('@'));
    });

    const post = (
      await owner.client.post('/api/v1/statuses', { content: 'Here comes the sun' })
    ).json();
    await owner.client.post(`/api/v1/statuses/${post.id}/share_to_group`, { groupId: group.id });
    const shared = await eventually(async () => {
      const home = (await bob.client.get('/api/v1/timelines/home')).json();
      return home.find(
        (s: { account: { acct: string }; reblog: { uri: string } | null }) =>
          s.reblog?.uri === post.uri && s.account.acct === `${handle}@${a.domain}`,
      );
    });
    expect(shared.reblog.content).toContain('Here comes the sun');
  });

  it('lets moderators approve members and posts from other servers', async () => {
    const owner = await signUp(a);
    const bob = await signUp(b);
    const handle = `mod_${Math.random().toString(36).slice(2, 7)}`;
    const group = (
      await owner.client.post('/api/v1/groups', { name: 'Mod', handle, privacy: 'public' })
    ).json();
    await owner.client.patch(`/api/v1/groups/${group.id}`, {
      joinApproval: true,
      postApproval: true,
    });
    const remoteGroup = (
      await bob.client.post('/api/v1/search/resolve', { q: `${a.url}/users/${handle}` })
    ).json();
    await bob.client.post(`/api/v1/accounts/${remoteGroup.id}/follow`);
    const request = await eventually(async () => {
      const list = (
        await owner.client.get(`/api/v1/groups/${group.id}/members?state=requested`)
      ).json();
      return list[0];
    });
    // Until a moderator says yes, Bob only asked.
    const before = (
      await bob.client.get(`/api/v1/accounts/relationships?id[]=${remoteGroup.id}`)
    ).json();
    expect(before[0]).toMatchObject({ following: false, requested: true });
    await owner.client.post(`/api/v1/groups/${group.id}/members/${request.account.id}/approve`);
    await eventually(async () => {
      const rel = (
        await bob.client.get(`/api/v1/accounts/relationships?id[]=${remoteGroup.id}`)
      ).json();
      return rel[0]?.following;
    });

    // Bob's answer to a group post waits for a moderator, then joins the thread.
    const post = (
      await owner.client.post('/api/v1/statuses', { content: 'Moderated', groupId: group.id })
    ).json();
    const shared = await eventually(async () => {
      const home = (await bob.client.get('/api/v1/timelines/home')).json();
      return home.find((s: { reblog: { uri: string } | null }) => s.reblog?.uri === post.uri);
    });
    await bob.client.post('/api/v1/statuses', { content: 'Posso?', inReplyToId: shared.reblog.id });
    const waiting = await eventually(async () => {
      const list = (await owner.client.get(`/api/v1/groups/${group.id}/pending`)).json();
      return list[0];
    });
    expect(waiting.content).toContain('Posso?');
    await owner.client.post(`/api/v1/statuses/${waiting.id}/approve`);
    const context = (await owner.client.get(`/api/v1/statuses/${post.id}/context`)).json();
    expect(context.descendants[0]).toMatchObject({ id: waiting.id });
  });

  it('keeps private groups out of reach of other servers', async () => {
    const owner = await signUp(a);
    const bob = await signUp(b);
    const handle = `hidden_${Math.random().toString(36).slice(2, 7)}`;
    await owner.client.post('/api/v1/groups', { name: 'Hidden', handle, privacy: 'private' });
    const resolved = await bob.client.post('/api/v1/search/resolve', {
      q: `${a.url}/users/${handle}`,
    });
    expect(resolved.json()).toBeNull();
  });
});
