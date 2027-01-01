import { schema, uuidv7 } from '@disbigle/db';
import type { MediaAttachment } from '@disbigle/shared';
import { and, desc, eq, isNull, lt, notInArray, sql } from 'drizzle-orm';
import sharp, { type Sharp } from 'sharp';
import { type CoreContext, emit } from '../context.ts';
import { DomainError } from '../errors.ts';
import { serializeMedia } from '../social/statuses.ts';
import type { MediaStorage } from './storage.ts';

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
export const ACCEPTED_MEDIA_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'audio/ogg',
  'audio/mp4',
];
const MAX_IMAGE_SIDE = 2560;
const PREVIEW_SIDE = 640;
/** Decoding bigger images (a few KB of PNG can claim gigapixels) is refused outright. */
export const MAX_INPUT_PIXELS = 25_000_000;
/** The same limit for animations, where the pixels of every frame count. */
const MAX_ANIMATED_PIXELS = 100_000_000;

const imageFormats: Record<string, 'jpeg' | 'png' | 'webp' | 'gif' | 'avif'> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};
const extensions: Record<string, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  gif: 'gif',
  avif: 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
};

export interface UploadInput {
  data: Buffer;
  mimeType: string;
  description?: string;
}

export function datedPath(id: string, extension: string, suffix = ''): string {
  const now = new Date();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${now.getUTCFullYear()}/${month}/${id}${suffix}.${extension}`;
}

/** How to open an image: animated GIF and WebP files keep all their frames. */
async function inputOptions(data: Buffer) {
  const still = { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS } as const;
  const meta = await sharp(data, still).metadata();
  const animated = (meta.format === 'gif' || meta.format === 'webp') && (meta.pages ?? 1) > 1;
  return animated ? { ...still, animated, limitInputPixels: MAX_ANIMATED_PIXELS } : still;
}

/** Height of the picture: sharp stacks the frames of an animation in one tall image. */
function frameHeight(info: { height: number; pageHeight?: number }): number {
  return info.pageHeight ?? info.height;
}

/**
 * Stores an uploaded file for a later post. Images are re-encoded: this applies the EXIF
 * orientation and strips every metadata block (including GPS position) before anything is saved.
 */
export async function uploadMedia(
  ctx: CoreContext & { storage: MediaStorage },
  actorId: string,
  input: UploadInput,
): Promise<MediaAttachment> {
  const id = uuidv7();
  const description = (input.description ?? '').trim().slice(0, 1500);
  const format = imageFormats[input.mimeType];
  let row: typeof schema.mediaAttachments.$inferInsert;

  if (format) {
    if (input.data.length > MAX_IMAGE_BYTES)
      throw new DomainError('bad_request', 'Image is too large');
    let options: Awaited<ReturnType<typeof inputOptions>>;
    let image: Sharp;
    try {
      options = await inputOptions(input.data);
      image = sharp(input.data, options);
      // Too many pixels, counting every frame, is found out here.
      await image.metadata();
    } catch {
      throw new DomainError('bad_request', 'The file is not a valid image');
    }
    const resized = image.rotate().resize({
      width: MAX_IMAGE_SIDE,
      height: MAX_IMAGE_SIDE,
      fit: 'inside',
      withoutEnlargement: true,
    });
    const output = await (format === 'jpeg'
      ? resized.jpeg({ quality: 85, mozjpeg: true })
      : format === 'png'
        ? resized.png()
        : format === 'gif'
          ? resized.gif()
          : format === 'avif'
            ? resized.avif()
            : resized.webp({ quality: 85 })
    ).toBuffer({ resolveWithObject: true });
    // The preview is what timelines show, so an animation moves there too.
    const preview = await sharp(input.data, options)
      .rotate()
      .resize({
        width: PREVIEW_SIDE,
        height: PREVIEW_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toBuffer();

    const filePath = datedPath(id, extensions[format] ?? 'bin');
    const previewPath = datedPath(id, 'webp', '_preview');
    await ctx.storage.put(filePath, output.data);
    await ctx.storage.put(previewPath, preview);
    row = {
      id,
      actorId,
      type: 'image',
      mimeType: format === 'jpeg' ? 'image/jpeg' : `image/${format}`,
      filePath,
      previewPath,
      width: output.info.width,
      height: frameHeight(output.info),
      description,
    };
  } else if (/^(video\/(mp4|webm)|audio\/(mpeg|ogg|mp4))$/.test(input.mimeType)) {
    if (input.data.length > MAX_VIDEO_BYTES)
      throw new DomainError('bad_request', 'File is too large');
    const filePath = datedPath(id, extensions[input.mimeType] ?? 'bin');
    await ctx.storage.put(filePath, input.data);
    row = {
      id,
      actorId,
      type: input.mimeType.startsWith('video/') ? 'video' : 'audio',
      mimeType: input.mimeType,
      filePath,
      description,
    };
  } else {
    throw new DomainError('bad_request', 'Unsupported file type');
  }

  const [saved] = await ctx.db.insert(schema.mediaAttachments).values(row).returning();
  if (!saved) throw new Error('Insert failed');
  return serializeMedia(ctx, saved);
}

/** Updates the alt text of one of your attachments. */
export async function updateMediaDescription(
  ctx: CoreContext,
  actorId: string,
  mediaId: string,
  description: string,
): Promise<MediaAttachment> {
  const [updated] = await ctx.db
    .update(schema.mediaAttachments)
    .set({ description: description.trim().slice(0, 1500) })
    .where(
      and(eq(schema.mediaAttachments.id, mediaId), eq(schema.mediaAttachments.actorId, actorId)),
    )
    .returning();
  if (!updated) throw new DomainError('not_found', 'Media not found');
  return serializeMedia(ctx, updated);
}

/** Deletes uploads never attached to a post, older than `olderThan`. Returns how many were removed. */
export async function cleanupUnattachedMedia(
  ctx: CoreContext & { storage: MediaStorage },
  olderThan: Date,
): Promise<number> {
  const { mediaAttachments, scheduledPosts } = schema;
  const stale = await ctx.db
    .delete(mediaAttachments)
    .where(
      and(
        isNull(mediaAttachments.postId),
        lt(mediaAttachments.createdAt, olderThan),
        // Kept for a scheduled post, published later.
        sql`not exists (select 1 from ${scheduledPosts}
          where jsonb_exists(${scheduledPosts.params}->'mediaIds', ${mediaAttachments.id}::text))`,
      ),
    )
    .returning();
  for (const media of stale) {
    if (media.filePath) await ctx.storage.delete(media.filePath);
    if (media.previewPath) await ctx.storage.delete(media.previewPath);
  }
  return stale.length;
}

const profileImageSizes = {
  avatar: { width: 400, height: 400 },
  header: { width: 1500, height: 500 },
} as const;

/**
 * Replaces the avatar or header image of a local account. The image is cropped to the
 * expected aspect ratio, re-encoded (metadata stripped) and stored as WebP.
 */
export async function updateProfileImage(
  ctx: CoreContext & { storage: MediaStorage },
  actorId: string,
  kind: 'avatar' | 'header',
  input: { data: Buffer; mimeType: string },
): Promise<string> {
  if (!imageFormats[input.mimeType]) throw new DomainError('bad_request', 'Unsupported file type');
  if (input.data.length > MAX_IMAGE_BYTES)
    throw new DomainError('bad_request', 'Image is too large');
  const size = profileImageSizes[kind];
  let output: Buffer;
  try {
    output = await sharp(input.data, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ ...size, fit: 'cover', position: 'attention' })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    throw new DomainError('bad_request', 'The file is not a valid image');
  }
  const path = datedPath(`${kind}-${uuidv7()}`, 'webp');
  await ctx.storage.put(path, output);
  const url = `${ctx.config.PUBLIC_URL}/media/${path}`;
  const [previous] = await ctx.db.select().from(schema.actors).where(eq(schema.actors.id, actorId));
  await ctx.db
    .update(schema.actors)
    .set(
      kind === 'avatar'
        ? { avatarUrl: url, updatedAt: new Date() }
        : { headerUrl: url, updatedAt: new Date() },
    )
    .where(eq(schema.actors.id, actorId));
  const old = kind === 'avatar' ? previous?.avatarUrl : previous?.headerUrl;
  const prefix = `${ctx.config.PUBLIC_URL}/media/`;
  if (old?.startsWith(prefix))
    await ctx.storage.delete(old.slice(prefix.length)).catch(() => undefined);
  await emit(ctx, { type: 'profile.updated', actorId });
  return url;
}

/** Removes the avatar or header image. */
export async function removeProfileImage(
  ctx: CoreContext & { storage: MediaStorage },
  actorId: string,
  kind: 'avatar' | 'header',
): Promise<void> {
  await ctx.db
    .update(schema.actors)
    .set(kind === 'avatar' ? { avatarUrl: null } : { headerUrl: null })
    .where(eq(schema.actors.id, actorId));
  await emit(ctx, { type: 'profile.updated', actorId });
}

/**
 * Remote image attachments not cached yet, newest first. `skip` lists attachments whose download
 * failed recently: without it they would fill every batch and keep newer images waiting.
 */
export async function listUncachedRemoteMedia(
  ctx: CoreContext,
  limit: number,
  skip: string[] = [],
) {
  const { mediaAttachments } = schema;
  return ctx.db
    .select()
    .from(mediaAttachments)
    .where(
      and(
        isNull(mediaAttachments.filePath),
        sql`${mediaAttachments.remoteUrl} is not null`,
        eq(mediaAttachments.type, 'image'),
        sql`${mediaAttachments.createdAt} > now() - interval '7 days'`,
        ...(skip.length > 0 ? [notInArray(mediaAttachments.id, skip)] : []),
      ),
    )
    .orderBy(desc(mediaAttachments.createdAt))
    .limit(limit);
}

/**
 * Stores a local copy of a remote image (re-encoded, metadata stripped, with a preview) so readers
 * load it from this server instead of revealing themselves to the remote one.
 */
export async function storeCachedRemoteImage(
  ctx: CoreContext & { storage: MediaStorage },
  mediaId: string,
  data: Buffer,
): Promise<boolean> {
  let output: { data: Buffer; info: { width: number; height: number; pageHeight?: number } };
  let preview: Buffer;
  try {
    const options = await inputOptions(data);
    output = await sharp(data, options)
      .rotate()
      .resize({
        width: MAX_IMAGE_SIDE,
        height: MAX_IMAGE_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    preview = await sharp(data, options)
      .rotate()
      .resize({
        width: PREVIEW_SIDE,
        height: PREVIEW_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toBuffer();
  } catch {
    return false;
  }
  const filePath = datedPath(`cache-${mediaId}`, 'webp');
  const previewPath = datedPath(`cache-${mediaId}`, 'webp', '_preview');
  await ctx.storage.put(filePath, output.data);
  await ctx.storage.put(previewPath, preview);
  await ctx.db
    .update(schema.mediaAttachments)
    .set({
      filePath,
      previewPath,
      mimeType: 'image/webp',
      width: output.info.width,
      height: frameHeight(output.info),
    })
    .where(eq(schema.mediaAttachments.id, mediaId));
  return true;
}

/** Remote accounts whose avatar or header is still loaded from their server. */
export async function listUncachedRemoteProfileImages(ctx: CoreContext, limit: number) {
  const { actors } = schema;
  return ctx.db
    .select()
    .from(actors)
    .where(
      sql`${actors.domain} is not null and ${actors.suspendedAt} is null and (
        (${actors.avatarRemoteUrl} is not null and ${actors.avatarUrl} = ${actors.avatarRemoteUrl})
        or (${actors.headerRemoteUrl} is not null and ${actors.headerUrl} = ${actors.headerRemoteUrl}))`,
    )
    .limit(limit);
}

/** Stores a local, re-encoded copy of a remote account's avatar or header. */
export async function storeCachedProfileImage(
  ctx: CoreContext & { storage: MediaStorage },
  actorId: string,
  kind: 'avatar' | 'header',
  data: Buffer,
): Promise<boolean> {
  const size = profileImageSizes[kind];
  let output: Buffer;
  try {
    output = await sharp(data, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ ...size, fit: 'cover', position: 'attention' })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    return false;
  }
  const path = datedPath(`remote-${kind}-${uuidv7()}`, 'webp');
  await ctx.storage.put(path, output);
  const url = `${ctx.config.PUBLIC_URL}/media/${path}`;
  await ctx.db
    .update(schema.actors)
    .set(kind === 'avatar' ? { avatarUrl: url } : { headerUrl: url })
    .where(eq(schema.actors.id, actorId));
  return true;
}
