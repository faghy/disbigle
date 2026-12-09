import { describe, expect, it } from 'vitest';
import { mastodonUser, signUp, useMastodonApp } from './helpers.ts';

const { app } = useMastodonApp();

type Suggestion = { source: string; account: { username: string } };
const names = (list: Suggestion[]) => list.map((s) => `${s.source}:${s.account.username}`);

describe('who to follow', () => {
  it("suggests the admins' choices for the reader's language, then active local accounts", async () => {
    const admin = await mastodonUser(app); // first account: the admin
    const bob = await signUp(app);
    const carol = await signUp(app);
    const dave = await signUp(app);
    await carol.client.post('/api/v1/statuses', { content: 'Ciao a tutti', visibility: 'public' });
    // A private post doesn't make an account "active".
    await dave.client.post('/api/v1/statuses', { content: 'Solo amici', visibility: 'followers' });

    const saved = await admin.client.put('/api/v1/admin/settings', {
      suggestedAccounts: [
        { acct: bob.username, languages: ['it'] },
        { acct: `@${dave.username}`, languages: [] },
        { acct: 'nobody@unknown.invalid', languages: [] },
      ],
    });
    expect(saved.statusCode).toBe(200);
    const invalid = await admin.client.put('/api/v1/admin/settings', {
      suggestedAccounts: [{ acct: 'not an address', languages: [] }],
    });
    expect(invalid.statusCode).toBe(422);

    // A newcomer reading in English: Dave (for everyone), then Carol (posts publicly).
    const newbie = await mastodonUser(app);
    const first = (await newbie.client.get('/api/v1/suggestions')).json() as Suggestion[];
    expect(names(first)).toEqual([`staff:${dave.username}`, `active:${carol.username}`]);

    // Someone already followed is not suggested again.
    await newbie.client.post(`/api/v1/accounts/${dave.account.id}/follow`);
    const after = (await newbie.client.get('/api/v1/suggestions')).json() as Suggestion[];
    expect(names(after)).toEqual([`active:${carol.username}`]);

    // Mastodon apps get the same list.
    const v2 = (await newbie.api.get('/api/v2/suggestions')).json();
    expect(v2).toEqual([
      expect.objectContaining({
        source: 'global',
        sources: ['most_interactions'],
        account: expect.objectContaining({ username: carol.username }),
      }),
    ]);
    const v1 = (await newbie.api.get('/api/v1/suggestions')).json();
    expect(v1.map((a: { username: string }) => a.username)).toEqual([carol.username]);
    expect((await newbie.api.delete(`/api/v1/suggestions/${carol.account.id}`)).statusCode).toBe(
      200,
    );
  });
});
