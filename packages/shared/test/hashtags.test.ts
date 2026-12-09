import { describe, expect, it } from 'vitest';
import { isHashtagName, isHashtagPrefix } from '../src/index.ts';

describe('hashtag names', () => {
  it('accepts letters, digits, underscores and single inner hyphens', () => {
    for (const name of ['k-pop', 'lo-fi-hip-hop', 'fediverso', 'ok_1', '2026-anno', 'città']) {
      expect(isHashtagName(name)).toBe(true);
    }
  });

  it('rejects edge or double hyphens, digits only and names over 100 characters', () => {
    for (const name of ['-pop', 'k-', 'a--b', '2026', '2026-12', '', 'a b', 'x'.repeat(101)]) {
      expect(isHashtagName(name)).toBe(false);
    }
  });

  it('accepts a prefix being typed', () => {
    expect(isHashtagPrefix('k-')).toBe(true);
    expect(isHashtagPrefix('-k')).toBe(false);
  });
});
