import { describe, expect, it } from 'vitest';

import { tabDirection, tabIndex } from './tabs';

describe('tabIndex', () => {
  it.each([
    ['/', 0],
    ['/dinner', 0],
    ['/recipes', 1],
    ['/recipes/3', 1],
    ['/settings', 2],
  ])('%s is tab %i', (path, index) => {
    expect(tabIndex(path)).toBe(index);
  });
});

describe('tabDirection', () => {
  it.each([
    ['/', '/settings', 'right'],
    ['/settings', '/recipes', 'left'],
    ['/', '/', null],
    ['/recipes/3', '/settings', null],
    ['/', '/dinner', null],
  ])('%s to %s: %s', (from, to, direction) => {
    expect(tabDirection(from, to)).toBe(direction);
  });
});
