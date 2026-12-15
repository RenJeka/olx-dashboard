import { describe, expect, it, vi } from 'vitest';
import { runInChunks, toggleInSet } from './array';

describe('runInChunks', () => {
  it('обробляє порції по черзі й повертає відповіді в порядку порцій', async () => {
    const seen: number[][] = [];
    const fn = async (batch: number[]) => {
      seen.push(batch);
      return batch.length;
    };
    const progress = vi.fn();

    const result = await runInChunks([1, 2, 3, 4, 5], 2, fn, progress);

    expect(seen).toEqual([[1, 2], [3, 4], [5]]);
    expect(result).toEqual([2, 2, 1]);
    expect(progress.mock.calls).toEqual([[2], [4], [5]]);
  });

  it('порожній вхід — жодного виклику', async () => {
    const fn = vi.fn(async () => 0);
    expect(await runInChunks([], 3, fn)).toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });

  it('помилка порції зупиняє обробку наступних', async () => {
    const fn = vi.fn(async (batch: number[]) => {
      if (batch[0] === 3) throw new Error('збій');
      return batch;
    });
    const progress = vi.fn();

    await expect(runInChunks([1, 2, 3, 4, 5], 2, fn, progress)).rejects.toThrow('збій');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(progress.mock.calls).toEqual([[2]]);
  });
});

describe('toggleInSet', () => {
  it('додає відсутній і прибирає наявний, вихідний Set не змінює', () => {
    const start = new Set([1, 2]);
    expect(toggleInSet(start, 3)).toEqual(new Set([1, 2, 3]));
    expect(toggleInSet(start, 2)).toEqual(new Set([1]));
    expect(start).toEqual(new Set([1, 2]));
  });

  it('порожній Set — додає', () => {
    expect(toggleInSet(new Set<string>(), 'a')).toEqual(new Set(['a']));
  });
});
