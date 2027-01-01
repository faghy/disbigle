import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanupUnattachedMedia,
  createPost,
  LocalMediaStorage,
  registerUser,
  updateMediaDescription,
  uploadMedia,
} from '../src/index.ts';
import { uniqueUser, useTestContext } from './helpers.ts';

const base = useTestContext();
let dir = '';
let storage: LocalMediaStorage;
const ctx = () => ({ ...base(), storage });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'disbigle-media-'));
  storage = new LocalMediaStorage(dir);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function photoWithGps(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: '#3366ff' } })
    .jpeg()
    .withExif({
      IFD0: { Make: 'TestCam' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '45/1 27/1 0/1' },
    })
    .toBuffer();
}

/** A GIF with one plain colour per frame. */
async function animatedGif(frames: number, side: number) {
  const pixels = Buffer.alloc(side * side * frames * 3);
  for (let i = 0; i < frames; i++)
    pixels.fill((i * 50) % 256, side * side * 3 * i, side * side * 3 * (i + 1));
  return sharp(pixels, {
    raw: { width: side, height: side * frames, channels: 3, pageHeight: side },
    limitInputPixels: false,
  })
    .gif({ effort: 1 })
    .toBuffer();
}

async function storedMetadata(url: string | null) {
  return sharp(await readFile(join(dir, url?.split('/media/')[1] ?? ''))).metadata();
}

describe('media uploads', () => {
  it('keeps animated GIFs moving, in the file and in the preview', async () => {
    const { actorId } = await registerUser(base(), uniqueUser());
    const media = await uploadMedia(ctx(), actorId, {
      data: await animatedGif(4, 800),
      mimeType: 'image/gif',
    });
    expect(media).toMatchObject({ type: 'image', width: 800, height: 800 });
    expect(media.url).toMatch(/\.gif$/);
    expect(await storedMetadata(media.url)).toMatchObject({ format: 'gif', pages: 4 });
    expect(await storedMetadata(media.previewUrl)).toMatchObject({
      format: 'webp',
      pages: 4,
      width: 640,
      height: 640,
    });
  });

  it('accepts long GIFs, up to a limit on the pixels of all frames', async () => {
    const { actorId } = await registerUser(base(), uniqueUser());
    const long = await uploadMedia(ctx(), actorId, {
      data: await animatedGif(110, 500),
      mimeType: 'image/gif',
    });
    expect(await storedMetadata(long.url)).toMatchObject({ pages: 110 });
    await expect(
      uploadMedia(ctx(), actorId, { data: await animatedGif(110, 1000), mimeType: 'image/gif' }),
    ).rejects.toMatchObject({ code: 'bad_request' });
  }, 30_000);

  it('re-encodes images, strips metadata, resizes and makes a preview', async () => {
    const { actorId } = await registerUser(base(), uniqueUser());
    const original = await photoWithGps(4000, 3000);
    expect((await sharp(original).metadata()).exif).toBeDefined();

    const media = await uploadMedia(ctx(), actorId, {
      data: original,
      mimeType: 'image/jpeg',
      description: 'Blue',
    });
    expect(media).toMatchObject({ type: 'image', width: 2560, height: 1920, description: 'Blue' });
    expect(media.url).toMatch(/^https:\/\/disbigle\.test\/media\/\d{4}\/\d{2}\/.+\.jpg$/);

    const stored = await readFile(join(dir, media.url.split('/media/')[1] ?? ''));
    const meta = await sharp(stored).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.width).toBe(2560);
    const preview = await sharp(
      await readFile(join(dir, media.previewUrl?.split('/media/')[1] ?? '')),
    ).metadata();
    expect(Math.max(preview.width ?? 0, preview.height ?? 0)).toBe(640);
  });

  it('rejects unsupported and corrupt files', async () => {
    const { actorId } = await registerUser(base(), uniqueUser());
    await expect(
      uploadMedia(ctx(), actorId, {
        data: Buffer.from('MZ...'),
        mimeType: 'application/x-msdownload',
      }),
    ).rejects.toMatchObject({ code: 'bad_request' });
    await expect(
      uploadMedia(ctx(), actorId, { data: Buffer.from('not an image'), mimeType: 'image/png' }),
    ).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('attaches uploads to a post once, by their owner only', async () => {
    const a = await registerUser(base(), uniqueUser());
    const b = await registerUser(base(), uniqueUser());
    const media = await uploadMedia(ctx(), a.actorId, {
      data: await photoWithGps(100, 100),
      mimeType: 'image/jpeg',
    });
    await expect(
      createPost(base(), b.actorId, { content: 'steal', mediaIds: [media.id] }),
    ).rejects.toMatchObject({
      code: 'not_found',
    });
    await updateMediaDescription(base(), a.actorId, media.id, 'A square');
    const post = await createPost(base(), a.actorId, { content: '', mediaIds: [media.id] });
    expect(post.media).toEqual([
      expect.objectContaining({ id: media.id, description: 'A square' }),
    ]);
    await expect(
      createPost(base(), a.actorId, { content: 'again', mediaIds: [media.id] }),
    ).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('cleans up stale unattached uploads', async () => {
    const { actorId } = await registerUser(base(), uniqueUser());
    await uploadMedia(ctx(), actorId, { data: await photoWithGps(50, 50), mimeType: 'image/jpeg' });
    expect(await cleanupUnattachedMedia(ctx(), new Date(Date.now() + 1000))).toBeGreaterThanOrEqual(
      1,
    );
  });
});

describe('remote media cache', () => {
  it('stores a local copy of a remote image and serves it instead', async () => {
    const {
      upsertRemoteActor,
      ingestRemotePost,
      listUncachedRemoteMedia,
      storeCachedRemoteImage,
      getStatus,
    } = await import('../src/index.ts');
    const remote = await upsertRemoteActor(base(), {
      username: 'carla',
      domain: 'remote.example',
      publicKeyPem: 'k',
      apUri: 'https://remote.example/users/carla',
      apInbox: 'https://remote.example/inbox',
      protocol: 'activitypub',
    });
    const postId = await ingestRemotePost(base(), {
      authorActorId: remote.id,
      apUri: 'https://remote.example/notes/photo',
      contentHtml: '<p>foto</p>',
      visibility: 'public',
      attachments: [
        { url: 'https://remote.example/photo.jpg', mimeType: 'image/jpeg', description: 'Sea' },
      ],
    });
    const [pending] = await listUncachedRemoteMedia(base(), 100).then((rows) =>
      rows.filter((r) => r.postId === postId),
    );
    expect(pending?.remoteUrl).toBe('https://remote.example/photo.jpg');
    // A recent failure is left out, so it cannot hold newer images back.
    const skipped = await listUncachedRemoteMedia(base(), 100, [pending?.id ?? '']);
    expect(skipped.some((r) => r.id === pending?.id)).toBe(false);
    expect(
      await storeCachedRemoteImage(ctx(), pending?.id ?? '', await photoWithGps(1200, 800)),
    ).toBe(true);
    const status = await getStatus(base(), null, postId ?? '');
    expect(status.media[0]?.url).toMatch(/^https:\/\/disbigle\.test\/media\/.+cache-.+\.webp$/);
    expect(status.media[0]?.description).toBe('Sea');
    expect(
      await storeCachedRemoteImage(ctx(), pending?.id ?? '', Buffer.from('not an image')),
    ).toBe(false);
    // An animation from another server keeps moving too.
    expect(await storeCachedRemoteImage(ctx(), pending?.id ?? '', await animatedGif(3, 200))).toBe(
      true,
    );
    const animation = (await getStatus(base(), null, postId ?? '')).media[0];
    expect(animation).toMatchObject({ width: 200, height: 200 });
    expect(await storedMetadata(animation?.url ?? null)).toMatchObject({ pages: 3 });
    expect(await storedMetadata(animation?.previewUrl ?? null)).toMatchObject({ pages: 3 });
  });
});

describe('remote profile image cache', () => {
  it('keeps the cached avatar until the remote one changes', async () => {
    const { upsertRemoteActor, listUncachedRemoteProfileImages, storeCachedProfileImage } =
      await import('../src/index.ts');
    const data = {
      username: 'dora',
      domain: 'remote2.example',
      publicKeyPem: 'k',
      apUri: 'https://remote2.example/users/dora',
      apInbox: 'https://remote2.example/inbox',
      avatarUrl: 'https://remote2.example/a1.png',
      protocol: 'activitypub' as const,
    };
    const actor = await upsertRemoteActor(base(), data);
    expect(actor).toMatchObject({ avatarUrl: data.avatarUrl, avatarRemoteUrl: data.avatarUrl });
    expect((await listUncachedRemoteProfileImages(base(), 100)).map((a) => a.id)).toContain(
      actor.id,
    );

    expect(
      await storeCachedProfileImage(ctx(), actor.id, 'avatar', await photoWithGps(600, 600)),
    ).toBe(true);
    const refreshed = await upsertRemoteActor(base(), data);
    expect(refreshed.avatarUrl).toMatch(
      /^https:\/\/disbigle\.test\/media\/.+remote-avatar-.+\.webp$/,
    );
    expect((await listUncachedRemoteProfileImages(base(), 100)).map((a) => a.id)).not.toContain(
      actor.id,
    );

    const changed = await upsertRemoteActor(base(), {
      ...data,
      avatarUrl: 'https://remote2.example/a2.png',
    });
    expect(changed.avatarUrl).toBe('https://remote2.example/a2.png');
  });
});
