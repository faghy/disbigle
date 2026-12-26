/**
 * A hug travels as a Like with this emoji as its content: servers with reactions (Misskey and its
 * relatives) read it as such, the others see a plain like.
 */
export const HUG = '🤗';

/** Whether the content of a Like or an EmojiReact from another server is a hug. */
export function isHug(content: { toString(): string } | null): boolean {
  const emoji = content
    ?.toString()
    .trim()
    .replace(/\uFE0F/g, '');
  return emoji === HUG || emoji === '🫂';
}
