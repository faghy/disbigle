import { describe, expect, it } from 'vitest';
import { Client, newUser, useTestApp } from './helpers.ts';

const app = useTestApp();

async function signedIn() {
  const client = new Client(app);
  const user = newUser();
  const response = await client.post('/api/v1/auth/register', user);
  if (response.statusCode !== 201) throw new Error(`register failed: ${response.body}`);
  return { client, account: response.json().user.account as { id: string; username: string } };
}

const page = (url: string) =>
  app().inject({ method: 'GET', url, headers: { accept: 'text/html' } });

describe('web pages of "Internet" posts', () => {
  it('gives an "Internet" post a page with its text, and keeps the others out of search engines', async () => {
    const { client, account } = await signedIn();
    const internet = (
      await client.post('/api/v1/statuses', {
        content: 'Oggi al lago di Como, una giornata limpidissima <script>alert(1)</script>',
        visibility: 'public',
        indexable: true,
      })
    ).json();
    expect(internet.indexable).toBe(true);
    const fediverse = (
      await client.post('/api/v1/statuses', {
        content: 'Solo per il fediverso',
        visibility: 'public',
      })
    ).json();
    expect(fediverse.indexable).toBe(false);
    // Only public posts can be "Internet" posts.
    const followers = (
      await client.post('/api/v1/statuses', {
        content: 'Per chi mi segue',
        visibility: 'followers',
        indexable: true,
      })
    ).json();
    expect(followers.indexable).toBe(false);

    const shown = await page(`/@${account.username}/${internet.id}`);
    expect(shown.statusCode).toBe(200);
    expect(shown.headers['content-type']).toContain('text/html');
    expect(shown.body).toContain('Oggi al lago di Como');
    expect(shown.body).toContain('<meta property="og:title"');
    expect(shown.body).toContain(`<link rel="canonical" href="${internet.url}"`);
    expect(shown.body).not.toContain('noindex');
    expect(shown.body).not.toContain('<script>alert(1)</script>');

    for (const id of [fediverse.id, followers.id]) {
      const hidden = await page(`/@${account.username}/${id}`);
      expect(hidden.statusCode).toBe(200);
      expect(hidden.body).toContain('<meta name="robots" content="noindex" />');
      expect(hidden.body).not.toContain('Solo per il fediverso');
      expect(hidden.body).not.toContain('Per chi mi segue');
    }

    // The profile lists the "Internet" posts only.
    const profile = await page(`/@${account.username}`);
    expect(profile.body).toContain('Oggi al lago di Como');
    expect(profile.body).not.toContain('Solo per il fediverso');
    expect(profile.body).toContain('<meta property="og:type" content="profile" />');
  });

  it('keeps out of search engines profiles without "Internet" posts and people of other servers', async () => {
    const { client, account } = await signedIn();
    await client.post('/api/v1/statuses', { content: 'Ciao fediverso', visibility: 'public' });
    for (const url of [`/@${account.username}`, '/@someone@example.org', '/@nobody-here']) {
      const response = await page(url);
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('<meta name="robots" content="noindex" />');
    }
    const activityPub = await app().inject({
      method: 'GET',
      url: `/@${account.username}`,
      headers: { accept: 'application/activity+json' },
    });
    expect(activityPub.statusCode).toBe(404);
  });
});
