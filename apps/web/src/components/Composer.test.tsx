import { MAX_POST_LENGTH } from '@disbigle/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { aliceUser, makeAccount, makeStatus, nextId } from '../test/fixtures.ts';
import { instance, mockApi, renderApp } from '../test/utils.tsx';

const family = { id: nextId(), name: 'Family', memberCount: 2 };
const friends = { id: nextId(), name: 'Friends', memberCount: 5 };

function signedInApi(extra: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    'GET /me': { body: aliceUser },
    'GET /instance': instance(),
    'GET /aspects': { body: [family, friends] },
    ...extra,
  });
}

const postCalls = (fetchMock: ReturnType<typeof mockApi>) =>
  fetchMock.mock.calls.filter(
    ([url, init]) => String(url) === '/api/v1/statuses' && init?.method === 'POST',
  );

describe('composer', () => {
  it('keeps what was written as a draft and brings it back', async () => {
    const fetchMock = signedInApi({
      'POST /statuses': (body) => ({
        status: 201,
        body: makeStatus({ ...(body as object), content: '<p>Long text</p>' }),
      }),
    });
    const first = renderApp('/');
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: 'New post' }), 'Long text');
    await waitFor(() =>
      expect(
        Object.keys(localStorage).filter((key) => key.startsWith('disbigle:draft:')),
      ).toHaveLength(1),
    );
    first.unmount();

    // The page was closed: the text is back, and can be thrown away.
    const second = renderApp('/');
    const textbox = await screen.findByRole('textbox', { name: 'New post' });
    expect(textbox).toHaveValue('Long text');
    expect(screen.getByText('Draft restored from your last visit.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(textbox).toHaveValue('');
    expect(screen.queryByText('Draft restored from your last visit.')).not.toBeInTheDocument();
    second.unmount();

    // Once posted, the draft is gone.
    renderApp('/');
    const again = await screen.findByRole('textbox', { name: 'New post' });
    expect(again).toHaveValue('');
    await user.type(again, 'Long text');
    await user.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(postCalls(fetchMock)).toHaveLength(1));
    await waitFor(() => expect(again).toHaveValue(''));
    expect(Object.keys(localStorage).some((key) => key.startsWith('disbigle:draft:'))).toBe(false);
  });

  it('suggests people to mention and inserts their handle', async () => {
    const carol = makeAccount({
      username: 'carol',
      acct: 'carol@diaspo.example',
      displayName: 'Carol',
      local: false,
    });
    signedInApi({
      'GET /search/accounts': (_body, url) => ({
        body: url.searchParams.get('q') === 'car' ? [carol] : [],
      }),
    });
    renderApp('/');
    const user = userEvent.setup();
    const textbox = await screen.findByRole('textbox', { name: 'New post' });
    await user.type(textbox, 'Hi @car');
    const list = await screen.findByRole('listbox', { name: 'People to mention' });
    expect(within(list).getByRole('option', { name: /Carol/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await user.keyboard('{Enter}');
    expect(textbox).toHaveValue('Hi @carol@diaspo.example ');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('counts the characters left', async () => {
    signedInApi();
    renderApp('/');
    const user = userEvent.setup();
    const textbox = await screen.findByRole('textbox', { name: 'New post' });
    await user.type(textbox, 'Hello');
    const counter = screen.getByText(`${MAX_POST_LENGTH - 5} characters left`);
    expect(counter.parentElement).toHaveTextContent(String(MAX_POST_LENGTH - 5));
    // The textarea is described by the counter, so screen readers hear what is left.
    expect(textbox).toHaveAccessibleDescription(`${MAX_POST_LENGTH - 5} characters left`);
  });

  it('disables posting past the limit', async () => {
    signedInApi();
    renderApp('/');
    const user = userEvent.setup();
    const textbox = await screen.findByRole('textbox', { name: 'New post' });
    await user.click(textbox);
    await user.paste('x'.repeat(MAX_POST_LENGTH + 3));
    expect(screen.getByText('-3 characters left')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post' })).toBeDisabled();
  });

  it('requires at least one aspect when sharing with aspects', async () => {
    const fetchMock = signedInApi({
      'POST /statuses': (body) => ({
        status: 201,
        body: makeStatus({ ...(body as object), content: '<p>Just us</p>' }),
      }),
    });
    renderApp('/');
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: 'New post' }), 'Just us');

    await user.click(screen.getByRole('button', { name: /Share with/ }));
    await user.click(screen.getByRole('radio', { name: /^Aspects/ }));
    await user.click(screen.getByRole('button', { name: 'Post' }));

    expect(await screen.findByText('Choose at least one aspect.')).toBeInTheDocument();
    expect(postCalls(fetchMock)).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: /Share with/ }));
    await user.click(screen.getByRole('checkbox', { name: /Friends/ }));
    expect(screen.getByRole('button', { name: /Share with/ })).toHaveTextContent('Friends');
    await user.click(screen.getByRole('button', { name: 'Post' }));

    await waitFor(() => expect(postCalls(fetchMock)).toHaveLength(1));
    expect(JSON.parse(String(postCalls(fetchMock)[0]?.[1]?.body))).toMatchObject({
      content: 'Just us',
      visibility: 'limited',
      aspectIds: [friends.id],
    });
    expect(screen.queryByText('Choose at least one aspect.')).not.toBeInTheDocument();
  });

  it('publishes for the fediverse by default, and for the whole web when asked', async () => {
    const fetchMock = signedInApi({
      'POST /statuses': (body) => ({ status: 201, body: makeStatus(body as object) }),
    });
    renderApp('/');
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: 'New post' });
    expect(screen.getByRole('button', { name: /Share with/ })).toHaveTextContent('Fediverse');
    await user.type(box, 'Fediverse only');
    await user.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(postCalls(fetchMock)).toHaveLength(1));
    const first = JSON.parse(String(postCalls(fetchMock)[0]?.[1]?.body));
    expect(first).toMatchObject({ visibility: 'public' });
    expect(first.indexable).toBeUndefined();

    await user.type(await screen.findByRole('textbox', { name: 'New post' }), 'For everyone');
    await user.click(screen.getByRole('button', { name: /Share with/ }));
    await user.click(screen.getByRole('radio', { name: /^Internet/ }));
    expect(screen.getByRole('button', { name: /Share with/ })).toHaveTextContent('Internet');
    await user.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(postCalls(fetchMock)).toHaveLength(2));
    expect(JSON.parse(String(postCalls(fetchMock)[1]?.[1]?.body))).toMatchObject({
      content: 'For everyone',
      visibility: 'public',
      indexable: true,
    });
  });

  it('uploads media and saves its description before posting', async () => {
    const mediaId = nextId();
    const uploads: FormData[] = [];
    const fetchMock = signedInApi({
      'POST /media': (form) => {
        uploads.push(form as FormData);
        return {
          status: 201,
          body: {
            id: mediaId,
            type: 'image',
            url: '/media/red.png',
            previewUrl: null,
            description: '',
            width: 64,
            height: 32,
            blurhash: null,
          },
        };
      },
      [`PUT /media/${mediaId}`]: (body) => ({
        body: { id: mediaId, description: (body as { description: string }).description },
      }),
      'POST /statuses': (body) => ({ status: 201, body: makeStatus(body as object) }),
    });
    renderApp('/');
    const user = userEvent.setup();
    await screen.findByRole('textbox', { name: 'New post' });

    const file = new File(['png'], 'red.png', { type: 'image/png' });
    await user.upload(screen.getByTestId('composer-file-input'), file);
    const attachments = await screen.findByRole('list', { name: 'Attached media' });
    expect(uploads[0]?.get('description')).toBe('');
    expect([...(uploads[0]?.keys() ?? [])]).toEqual(['description', 'file']);

    await user.click(await within(attachments).findByRole('button', { name: 'Add description' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Description of attachment 1' }),
      'A red rectangle',
    );
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(within(attachments).getByRole('img')).toHaveAccessibleName('A red rectangle');

    await user.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(postCalls(fetchMock)).toHaveLength(1));

    const order = fetchMock.mock.calls.map(([url, init]) => `${init?.method} ${url}`);
    const put = order.indexOf(`PUT /api/v1/media/${mediaId}`);
    expect(put).toBeGreaterThan(-1);
    expect(put).toBeLessThan(order.indexOf('POST /api/v1/statuses'));
    expect(JSON.parse(String(postCalls(fetchMock)[0]?.[1]?.body))).toMatchObject({
      mediaIds: [mediaId],
      visibility: 'public',
    });
  });

  it('rejects files that are too large', async () => {
    signedInApi();
    renderApp('/');
    const user = userEvent.setup();
    await screen.findByRole('textbox', { name: 'New post' });
    const big = new File(['x'], 'huge.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 17 * 1024 * 1024 });
    await user.upload(screen.getByTestId('composer-file-input'), big);
    expect(await screen.findByText('huge.png is larger than 8 MB.')).toBeInTheDocument();
  });

  it('inserts an emoji where the cursor is, found by searching', async () => {
    signedInApi();
    renderApp('/');
    const user = userEvent.setup();
    const textbox = await screen.findByRole('textbox', { name: 'New post' });
    await user.type(textbox, 'Hello world');
    (textbox as HTMLTextAreaElement).setSelectionRange(5, 5);
    await user.click(screen.getByRole('button', { name: 'Emoji' }));
    const panel = await screen.findByRole('dialog', { name: 'Emoji' });
    await user.type(within(panel).getByRole('searchbox', { name: 'Search emoji' }), 'waving hand');
    await user.click(await within(panel).findByRole('button', { name: 'waving hand' }));
    expect(textbox).toHaveValue('Hello👋 world');
    await waitFor(() => expect(textbox).toHaveFocus());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Emoji' })).not.toBeInTheDocument();
  });

  it('shows the preview of a pasted link while writing', async () => {
    const asked: string[] = [];
    mockApi({
      'GET /me': { body: aliceUser },
      'GET /instance': instance(),
      'GET /timelines/home': { body: [] },
      'GET /link_preview': (_body, url) => {
        asked.push(url.searchParams.get('url') ?? '');
        return {
          body: {
            card: {
              url: 'https://disbigle.com/it/2026/x',
              title: 'Una notizia',
              description: 'Descrizione',
              siteName: 'Disbigle',
              image: null,
              width: null,
              height: null,
            },
          },
        };
      },
    });
    renderApp('/');
    const user = userEvent.setup();
    await user.type(
      await screen.findByRole('textbox', { name: 'New post' }),
      'Leggete https://disbigle.com/it/2026/x ',
    );
    expect(await screen.findByRole('link', { name: /Una notizia/ })).toHaveAttribute(
      'href',
      'https://disbigle.com/it/2026/x',
    );
    expect(asked).toEqual(['https://disbigle.com/it/2026/x']);
  });

  it('formats with the toolbar and shortcuts, and previews the post', async () => {
    let previewed: unknown;
    mockApi({
      'GET /me': { body: aliceUser },
      'GET /instance': instance(),
      'GET /timelines/home': { body: [] },
      'POST /statuses/preview': (body) => {
        previewed = body;
        return { body: { html: '<p><strong>Ciao</strong> a tutti</p>' } };
      },
    });
    renderApp('/');
    const user = userEvent.setup();
    const box = (await screen.findByRole('textbox', { name: 'New post' })) as HTMLTextAreaElement;
    await user.type(box, 'Ciao a tutti');
    box.setSelectionRange(0, 4);
    await user.click(screen.getByRole('button', { name: 'Bold (Ctrl+B)' }));
    expect(box).toHaveValue('**Ciao** a tutti');

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('Ciao', { selector: 'strong' })).toBeInTheDocument();
    expect(previewed).toEqual({ content: '**Ciao** a tutti' });
    await user.click(screen.getByRole('button', { name: 'Write' }));
    expect(screen.getByRole('textbox', { name: 'New post' })).toBeVisible();
  });
});
