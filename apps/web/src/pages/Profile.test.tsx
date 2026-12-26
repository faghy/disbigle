import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { aliceUser, makeAccount, relationship } from '../test/fixtures.ts';
import { instance, mockApi, renderApp, signedOut } from '../test/utils.tsx';

describe('public profile', () => {
  it('renders the account with its full handle, bio and fields', async () => {
    mockApi({
      'GET /me': signedOut,
      'GET /instance': instance(),
      'GET /accounts/lookup/bob': {
        body: {
          id: '2',
          username: 'bob',
          acct: 'bob',
          displayName: 'Bob',
          note: 'First line\nSecond line',
          avatarUrl: null,
          headerUrl: null,
          fields: [{ name: 'Website', value: 'https://bob.example' }],
          locked: false,
          bot: true,
          discoverable: true,
          local: true,
          url: null,
          createdAt: '2026-10-11T00:00:00.000Z',
        },
      },
    });
    renderApp('/@bob');
    expect(await screen.findByRole('heading', { name: 'Bob' })).toBeInTheDocument();
    expect(await screen.findByText('@bob@disbigle.test')).toBeInTheDocument();
    expect(screen.getByText(/First line/)).toHaveTextContent('First line Second line');
    expect(screen.getByText('Website')).toBeInTheDocument();
    expect(screen.getByText('Bot')).toBeInTheDocument();
  });

  it('renders the HTML bio and fields of remote accounts', async () => {
    mockApi({
      'GET /me': signedOut,
      'GET /instance': instance(),
      'GET /accounts/lookup/carol@remote.example': {
        body: {
          id: '3',
          username: 'carol',
          acct: 'carol@remote.example',
          displayName: 'Carol',
          note: '<p>Hello <strong>world</strong></p>',
          avatarUrl: null,
          headerUrl: null,
          fields: [{ name: 'Site', value: '<a href="https://carol.example">carol.example</a>' }],
          locked: false,
          bot: false,
          discoverable: true,
          local: false,
          url: 'https://remote.example/@carol',
          createdAt: '2026-10-11T00:00:00.000Z',
        },
      },
    });
    renderApp('/@carol@remote.example');
    expect(await screen.findByRole('heading', { name: 'Carol' })).toBeInTheDocument();
    expect(screen.getByText('world').tagName).toBe('STRONG');
    expect(screen.queryByText(/<p>/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'carol.example' })).toHaveAttribute(
      'href',
      'https://carol.example',
    );
  });

  it('shows a not-found state for unknown accounts', async () => {
    mockApi({ 'GET /me': signedOut, 'GET /instance': instance() });
    renderApp('/@nobody');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByText('There is no account called @nobody here.')).toBeInTheDocument();
  });

  it('sends signed-out visitors from settings to the login page', async () => {
    mockApi({ 'GET /me': signedOut, 'GET /instance': instance() });
    const { router } = renderApp('/settings/profile');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('explains on a remote profile why followers-only posts are missing', async () => {
    const dora = makeAccount({
      id: 'dora-1',
      username: 'dora',
      acct: 'dora@remote.example',
      displayName: 'Dora',
      local: false,
    });
    const routes = (following: boolean) => ({
      'GET /me': { body: aliceUser },
      'GET /instance': instance(),
      'GET /accounts/lookup/dora@remote.example': { body: dora },
      'GET /accounts/relationships': { body: [relationship(dora.id, { following })] },
      [`GET /accounts/${dora.id}/statuses`]: { body: [] },
    });
    mockApi(routes(false));
    const first = renderApp('/@dora@remote.example');
    expect(await screen.findByText(/You only see Dora's public posts here/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Send Dora a private message' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/messages\?to=dora(%40|@)remote\.example$/),
    );
    first.unmount();

    mockApi(routes(true));
    renderApp('/@dora@remote.example');
    expect(await screen.findByRole('heading', { name: 'Dora' })).toBeInTheDocument();
    await screen.findByRole('button', { name: /Unfollow/ });
    expect(screen.queryByText(/You only see Dora's public posts here/)).not.toBeInTheDocument();
  });

  it('hides and shows the reshares of someone you follow (issue #39)', async () => {
    const dora = makeAccount({ id: 'dora-1', username: 'dora', acct: 'dora', displayName: 'Dora' });
    const sent: unknown[] = [];
    mockApi({
      'GET /me': { body: aliceUser },
      'GET /instance': instance(),
      'GET /accounts/lookup/dora': { body: dora },
      'GET /accounts/relationships': {
        body: [relationship(dora.id, { following: true, showingReblogs: true })],
      },
      [`GET /accounts/${dora.id}/statuses`]: { body: [] },
      [`POST /accounts/${dora.id}/follow`]: (body: unknown) => {
        sent.push(body);
        const { reblogs } = body as { reblogs: boolean };
        return { body: relationship(dora.id, { following: true, showingReblogs: reblogs }) };
      },
    });
    const user = userEvent.setup();
    renderApp('/@dora');
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(screen.getByRole('button', { name: 'Hide reshares by Dora' }));
    expect(await screen.findByText('Reshares hidden')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(screen.getByRole('button', { name: 'Show reshares by Dora' }));
    await waitFor(() => expect(screen.queryByText('Reshares hidden')).not.toBeInTheDocument());
    expect(sent).toEqual([{ reblogs: false }, { reblogs: true }]);
  });
});
