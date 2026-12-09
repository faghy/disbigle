/**
 * A hashtag's name, without `#`: letters, digits and underscores, joined by single hyphens
 * (`k-pop`, as diaspora* and Hubzilla allow). A hyphen never starts or ends it: `#tag-` is `#tag`.
 */
export const HASHTAG_NAME = String.raw`[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)*`;

const NAME_RE = new RegExp(`^${HASHTAG_NAME}$`, 'u');

/** A valid hashtag name: the pattern above, at most 100 characters, at least one non-digit. */
export function isHashtagName(name: string): boolean {
  return name.length <= 100 && NAME_RE.test(name) && /[\p{L}_]/u.test(name);
}

/** What someone may type to look hashtags up by prefix (`k-` while typing `k-pop`). */
export function isHashtagPrefix(prefix: string): boolean {
  return /^[\p{L}\p{N}_][\p{L}\p{N}_-]{0,99}$/u.test(prefix);
}
