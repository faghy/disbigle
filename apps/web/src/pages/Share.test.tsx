import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { aliceUser } from '../test/fixtures.ts';
import { instance, mockApi, renderApp, signedOut } from '../test/utils.tsx';

const link = 'Una notizia https://disbigle.com/2026/x';

describe('sharing from other sites', () => {
  it('opens the composer with the shared text', async () => {
    mockApi({ 'GET /me': { body: aliceUser }, 'GET /instance': instance() });
    renderApp(`/share?text=${encodeURIComponent(link)}`);
    expect(await screen.findByRole('heading', { name: 'Share on Disbigle' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'New post' })).toHaveValue(`${link} `);
  });

  it('leaves the text behind when nothing is posted, and your own draft alone', async () => {
    mockApi({ 'GET /me': { body: aliceUser }, 'GET /instance': instance() });
    const own = `disbigle:draft:${aliceUser.account.id}:new`;
    const draft = JSON.stringify({ content: 'Mine', summary: '', savedAt: Date.now() });
    localStorage.setItem(own, draft);
    renderApp(`/share?text=${encodeURIComponent('@bob Hello from example.org:')}`);
    const textbox = await screen.findByRole('textbox', { name: 'New post' });
    await userEvent.type(textbox, 'more');
    expect(textbox).toHaveValue('@bob Hello from example.org: more');
    expect(Object.keys(localStorage).filter((k) => k.startsWith('disbigle:draft:'))).toEqual([own]);
    expect(localStorage.getItem(own)).toBe(draft);
  });

  it('asks to sign in first, then comes back', async () => {
    mockApi({ 'GET /me': signedOut, 'GET /instance': instance() });
    const { router } = renderApp(`/share?text=${encodeURIComponent(link)}`);
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toEqual({
      redirect: `/share?text=${encodeURIComponent(link)}`,
    });
  });
});
