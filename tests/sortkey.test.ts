import { describe, expect, it } from 'vitest';
import { workSortKey } from '../src/data/buildDb.ts';
import type { Work } from '../src/types/data.ts';

const w = (id: string, order?: number, start_date = '2020-01-01') => ({ id, order, start_date }) as unknown as Work;

describe('workSortKey', () => {
  it('orders negative, decimal and missing order values numerically on the same date', () => {
    const works = [w('a', 10), w('b', -10), w('c', 1.5), w('d', -20), w('e', 2), w('f')];
    const sorted = [...works].sort((x, y) => workSortKey(x).localeCompare(workSortKey(y))).map((x) => x.id);
    expect(sorted).toEqual(['d', 'b', 'c', 'e', 'a', 'f']);
  });
  it('sorts by start date before order', () => {
    expect(workSortKey(w('x', 1, '2019')) < workSortKey(w('y', -5, '2020'))).toBe(true);
  });
});
