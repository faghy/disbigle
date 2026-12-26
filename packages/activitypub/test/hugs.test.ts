import { describe, expect, it } from 'vitest';
import { isHug } from '../src/hugs.ts';

describe('hugs from other servers', () => {
  it('knows the hug emoji, not the other reactions', () => {
    expect(isHug('🤗')).toBe(true);
    expect(isHug(' 🫂\uFE0F')).toBe(true);
    expect(isHug('❤')).toBe(false);
    expect(isHug(':hug:')).toBe(false);
    expect(isHug(null)).toBe(false);
  });
});
