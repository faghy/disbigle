import { describe, expect, it } from 'vitest';
import { form, mastodonUser, useMastodonApp } from './helpers.ts';

const { app } = useMastodonApp();

type MGroup = {
  id: string;
  handle: string;
  name: string;
  members_count: number;
  membership: { role: string; state: string } | null;
};

describe('groups in the apps', () => {
  it('lets app users find, join, read and post in groups, and moderators answer requests', async () => {
    const owner = await mastodonUser(app);
    const handle = `apps_${Math.random().toString(36).slice(2, 8)}`;
    const created = await owner.api.post(
      '/api/v1/groups',
      form({ name: 'App club', handle, description: 'From the app', privacy: 'public' }),
    );
    expect(created.statusCode).toBe(200);
    const group = created.json() as MGroup;
    expect(group).toMatchObject({ handle, members_count: 1, membership: { role: 'admin' } });

    // Someone else finds it and joins.
    const reader = await mastodonUser(app);
    const found = (await reader.api.get(`/api/v1/groups?scope=discover&q=${handle}`)).json();
    expect((found as MGroup[]).map((g) => g.id)).toContain(group.id);
    const joined = (await reader.api.post(`/api/v1/groups/${group.id}/join`)).json() as MGroup;
    expect(joined.membership).toMatchObject({ state: 'member', role: 'member' });
    const mine = (await reader.api.get('/api/v1/groups?scope=mine')).json() as MGroup[];
    expect(mine.map((g) => g.id)).toEqual([group.id]);

    // A post in the group carries it, and shows in the group's timeline.
    const posted = await reader.api.post(
      '/api/v1/statuses',
      form({ status: 'Hello club', group_id: group.id }),
    );
    expect(posted.statusCode).toBe(200);
    expect(posted.json().group).toMatchObject({ id: group.id, handle });
    const timeline = (await owner.api.get(`/api/v1/groups/${group.id}/timeline`)).json();
    expect((timeline as { id: string }[]).map((s) => s.id)).toContain(posted.json().id);

    const members = (await owner.api.get(`/api/v1/groups/${handle}/members`)).json();
    expect(members as { role: string }[]).toHaveLength(2);

    // A private group: requests wait for a moderator, who approves them from the app.
    const privateHandle = `${handle}_p`;
    const closed = (
      await owner.api.post(
        '/api/v1/groups',
        form({ name: 'Closed', handle: privateHandle, privacy: 'private' }),
      )
    ).json() as MGroup;
    const asked = (await reader.api.post(`/api/v1/groups/${closed.id}/join`)).json() as MGroup;
    expect(asked.membership).toMatchObject({ state: 'requested' });
    const waiting = (
      await owner.api.get(`/api/v1/groups/${closed.id}/members?state=requested`)
    ).json() as { account: { id: string } }[];
    expect(waiting.map((m) => m.account.id)).toEqual([reader.account.id]);
    const approved = await owner.api.post(
      `/api/v1/groups/${closed.id}/members/${reader.account.id}/approve`,
    );
    expect(approved.statusCode).toBe(200);
    const now = (await reader.api.get(`/api/v1/groups/${closed.id}`)).json() as MGroup;
    expect(now.membership).toMatchObject({ state: 'member' });

    // Leaving.
    await reader.api.post(`/api/v1/groups/${group.id}/leave`);
    const after = (await reader.api.get('/api/v1/groups?scope=mine')).json() as MGroup[];
    expect(after.map((g) => g.id)).toEqual([closed.id]);
  });
});
