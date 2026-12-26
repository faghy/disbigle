import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { aliceUser, makeAccount } from '../test/fixtures.ts';
import { instance, mockApi, renderApp } from '../test/utils.tsx';

const relationship = (id: string, following = false) => ({
  id,
  following,
  showingReblogs: following,
  requested: false,
  followedBy: false,
  blocking: false,
  blockedBy: false,
  muting: false,
  aspectIds: [],
});

const jun = makeAccount({
  id: 'a1',
  username: 'jun',
  acct: 'jun@mastodon.example',
  displayName: 'Jun Park',
});
const ines = makeAccount({ id: 'a2', username: 'ines', acct: 'ines', displayName: 'Inês Costa' });

describe('who to follow', () => {
  beforeEach(() => localStorage.clear());

  it('suggests people on Home, follows with one tap and can be closed', async () => {
    const followed: string[] = [];
    mockApi({
      'GET /me': { body: aliceUser },
      'GET /instance': instance(),
      'GET /suggestions': {
        body: [
          { account: jun, source: 'staff' },
          { account: ines, source: 'active' },
        ],
      },
      'GET /accounts/relationships': (_body, url) => ({
        body: url.searchParams.getAll('id[]').map((id) => relationship(id)),
      }),
      'POST /accounts/a1/follow': () => {
        followed.push('a1');
        return { body: relationship('a1', true) };
      },
    });
    renderApp('/');
    const user = userEvent.setup();

    const card = await screen.findByRole('region', { name: 'Who to follow' });
    const list = within(card).getByRole('list', { name: 'Who to follow' });
    expect(within(list).getByText('Jun Park')).toBeInTheDocument();
    expect(within(list).getByText('Inês Costa')).toBeInTheDocument();

    const junRow = within(list).getAllByRole('listitem')[0] as HTMLElement;
    await user.click(await within(junRow).findByRole('button', { name: /Follow Jun Park/ }));
    expect(followed).toEqual(['a1']);

    await user.click(within(card).getByRole('button', { name: 'Close suggestions' }));
    expect(screen.queryByRole('region', { name: 'Who to follow' })).not.toBeInTheDocument();
    expect(localStorage.getItem('disbigle-who-to-follow-dismissed')).toBe('1');
  });

  it('shows nothing on Home when there is nobody to suggest', async () => {
    mockApi({ 'GET /me': { body: aliceUser }, 'GET /instance': instance() });
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Who to follow' })).not.toBeInTheDocument();
  });
});
