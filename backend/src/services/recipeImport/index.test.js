import { describe, expect, it } from 'vitest';
import { cleanUrl, pageKey } from './index.js';

describe('cleanUrl', () => {
  it('drops tracking and the #part but keeps the rest', () => {
    expect(cleanUrl('http://www.example.com/laksa/?utm_source=x&page=2#comments')).toBe('http://www.example.com/laksa/?page=2');
    expect(cleanUrl('https://example.com/a?fbclid=1')).toBe('https://example.com/a');
    expect(cleanUrl('ftp://example.com')).toBeNull();
    expect(cleanUrl('nope')).toBeNull();
  });
});

describe('pageKey', () => {
  it('treats the same page written differently as one', () => {
    const key = pageKey('https://example.com/laksa');
    expect(pageKey('http://www.example.com/laksa/')).toBe(key);
    expect(pageKey('https://EXAMPLE.com/laksa?utm_medium=x#top')).toBe(key);
    expect(pageKey('https://example.com/laksa?b=2&a=1')).toBe(pageKey('https://example.com/laksa?a=1&b=2'));
    expect(pageKey('https://example.com/pho')).not.toBe(key);
  });
});
