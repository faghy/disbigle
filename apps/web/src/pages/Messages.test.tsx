import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { aliceUser, bob, makeAccount, makeStatus } from '../test/fixtures.ts';
import { instance, mockApi, renderApp } from '../test/utils.tsx';

const carol = makeAccount({
  username: 'carol',
  acct: 'carol@diaspo.example',
  displayName: 'Carol',
  local: false,
});

describe('messages', () => {
  it('lists conversations with participants and the last message', async () => {
    const last = makeStatus({
      account: aliceUser.account,
      visibility: 'direct',
      content: '<p>See you tomorrow</p>',
    });
    mockApi({
      'GET /me': { body: aliceUser },
      'GET /instance': instance(),
      'GET /timelines/conversations': {
        body: [{ id: last.id, accounts: [bob, carol], lastStatus: last, unread: false }],
      },
    });
    renderApp('/messages');
    const list = await screen.findByRole('list', { name: 'Messages' });
    const row = within(list).getByRole('link');
    expect(row).toHaveTextContent('Bob, Carol');
    expect(row).toHaveTextContent('You: See you tomorrow');
    expect(row).toHaveAttribute('href', `/messages/${last.id}`);
    expect(screen.getAllByRole('link', { name: 'Messages' })[0]).toHaveAttribute(
      'href',
      '/messages',
    );
  });

  it('writes a direct message to people picked from search', async () => {
    let sent: Record<string, unknown> | undefined;
    mockApi({
      'GET /me': { body: aliceUser },
      'GET /instance': instance(),
      'GET /timelines/conversations': { body: [] },
      'GET /search/accounts': (_body, url) => ({
        body: (url.searchParams.get('q') ?? '').startsWith('car') ? [carol] : [bob],
      }),
      'POST /statuses': (body) => {
        sent = body as Record<string, unknown>;
        return {
          status: 201,
          body: makeStatus({ ...(body as object), account: aliceUser.account }),
        };
      },
    });
    const { router } = renderApp('/messages');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'New message' }));
    expect(screen.getByRole('button', { name: /Share with/ })).toHaveTextContent('Direct');

    await user.type(screen.getByRole('searchbox', { name: 'To' }), 'car');
    await user.click(await screen.findByRole('button', { name: /Carol/ }));
    expect(screen.getByRole('textbox', { name: 'New post' })).toHaveValue('@carol@diaspo.example ');

    await user.type(screen.getByRole('searchbox', { name: 'To' }), 'bo');
    await user.click(await screen.findByRole('button', { name: /Bob/ }));
    await user.type(screen.getByRole('textbox', { name: 'New post' }), 'Dinner on Friday?');
    expect(screen.getByRole('textbox', { name: 'New post' })).toHaveValue(
      '@carol@diaspo.example @bob Dinner on Friday?',
    );

    // Removing a recipient also removes the mention.
    await user.click(screen.getByRole('button', { name: 'Remove @bob' }));
    expect(screen.getByRole('textbox', { name: 'New post' })).toHaveValue(
      '@carol@diaspo.example Dinner on Friday?',
    );

    await user.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(sent).toBeDefined());
    expect(sent).toMatchObject({
      visibility: 'direct',
      content: '@carol@diaspo.example Dinner on Friday?',
    });
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/messages\/.+/));
  });

  it('starts a message to the person whose profile asked for it', async () => {
    mockApi({
      'GET /me': { body: aliceUser },
      'GET /instance': instance(),
      'GET /timelines/conversations': { body: [] },
      'GET /accounts/lookup/carol@diaspo.example': { body: carol },
    });
    renderApp('/messages?to=carol@diaspo.example');
    // Carol is already a recipient, and mentioned at the start of the message.
    expect(
      await screen.findByRole('button', { name: 'Remove @carol@diaspo.example' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'New post' })).toHaveValue('@carol@diaspo.example ');
    expect(screen.getByRole('button', { name: /Share with/ })).toHaveTextContent('Direct');
  });

  it('keeps the draft of a message for that person only', async () => {
    const dave = { ...carol, id: '01900000-0000-7000-8000-0000000000da', username: 'dave' };
    dave.acct = 'dave@diaspo.example';
    mockApi({
      'GET /me': { body: aliceUser },
      'GET /instance': instance(),
      'GET /timelines/conversations': { body: [] },
      'GET /timelines/home': { body: [] },
      'GET /accounts/lookup/carol@diaspo.example': { body: carol },
      'GET /accounts/lookup/dave@diaspo.example': { body: dave },
    });
    // A new public post left half-written stays out of private messages.
    localStorage.setItem(
      `disbigle:draft:${aliceUser.account.id}:new`,
      JSON.stringify({ content: '@bob a public draft', summary: '', savedAt: Date.now() }),
    );
    const user = userEvent.setup();
    const open = async (person: string) => {
      const page = renderApp(`/messages?to=${person}@diaspo.example`);
      await screen.findByRole('button', { name: `Remove @${person}@diaspo.example` });
      return { ...page, textbox: screen.getByRole('textbox', { name: 'New post' }) };
    };

    const first = await open('carol');
    expect(first.textbox).toHaveValue('@carol@diaspo.example ');
    await user.type(first.textbox, 'secret');
    first.unmount();

    const other = await open('dave');
    expect(other.textbox).toHaveValue('@dave@diaspo.example ');
    other.unmount();

    const again = await open('carol');
    expect(again.textbox).toHaveValue('@carol@diaspo.example secret');
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(again.textbox).toHaveValue('@carol@diaspo.example ');
    again.unmount();

    renderApp('/');
    expect(await screen.findByRole('textbox', { name: 'New post' })).toHaveValue(
      '@bob a public draft',
    );
  });

  it('lets you choose whether others see your status', async () => {
    let patched: unknown;
    mockApi({
      'GET /me': { body: aliceUser },
      'GET /instance': instance(),
      'GET /timelines/conversations': { body: [] },
      'PATCH /me/settings': (body) => {
        patched = body;
        return { body: { ...aliceUser, presence: 'busy' } };
      },
      'POST /me/presence': { body: { status: 'ok' } },
    });
    renderApp('/messages');
    const user = userEvent.setup();
    const choice = await screen.findByRole('combobox', { name: 'Your status' });
    expect(choice).toHaveValue('hidden');
    expect(screen.getByText('Nobody sees whether you are online.')).toBeInTheDocument();
    await user.selectOptions(choice, 'busy');
    await waitFor(() => expect(patched).toEqual({ presence: 'busy' }));
    expect(
      await screen.findByText('People you write with see that you are busy.'),
    ).toBeInTheDocument();
  });
});
