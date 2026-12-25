import { describe, expect, it } from 'vitest'
import { formatNumber, readNumber, scaleAmount } from './scaleAmount'

describe('scaleAmount', () => {
  it.each([
    ['2 tbsp', 2, '4 tbsp'],
    ['1½ cups', 2, '3 cups'],
    ['1 cup', 2, '2 cups'],
    ['2 cups', 0.5, '1 cup'],
    ['½ cup', 0.5, '¼ cup'],
    ['1 1/2 tsp', 2, '3 tsp'],
    ['500 g', 1.5, '750 g'],
    ['130 g', 1.5, '195 g'],
    ['123 g', 1.5, '185 g'],
    ['2–3', 2, '4–6'],
    ['1 × 400 g can', 2, '2 × 400 g can'],
    ['2 × 400 ml cans', 0.5, '1 × 400 ml cans'],
    ['3 cloves', 4 / 3, '4 cloves'],
    ['1 large', 0.5, '½ large'],
    ['0.5 tsp', 3, '1½ tsp'],
    ['1 tsp', 0.6, '0.6 tsp'],
    ['1 tsp', 0.7, '⅔ tsp'],
    ['handful', 2, 'handful'],
    ['', 2, ''],
    ['2 tbsp', 1, '2 tbsp'],
  ])('%j × %d → %j', (amount, factor, expected) => {
    expect(scaleAmount(amount, factor)).toBe(expected)
  })
})

describe('readNumber', () => {
  it('reads every way a recipe writes a number', () => {
    expect(readNumber('1½')).toBe(1.5)
    expect(readNumber('1 1/2')).toBe(1.5)
    expect(readNumber('3/4')).toBe(0.75)
    expect(readNumber('2,5')).toBe(2.5)
    expect(readNumber('⅓')).toBeCloseTo(1 / 3)
    expect(readNumber('lots')).toBeNull()
  })
})

describe('formatNumber', () => {
  it('rounds to friendly forms', () => {
    expect(formatNumber(0.333)).toBe('⅓')
    expect(formatNumber(2.98)).toBe('3')
    expect(formatNumber(12.4)).toBe('12')
    expect(formatNumber(47, 'g')).toBe('45')
  })
})
