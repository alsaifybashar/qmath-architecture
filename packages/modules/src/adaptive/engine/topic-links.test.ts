import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linksOrNone } from './topic-links.js';

describe('linksOrNone', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const onError = vi.fn();
  beforeEach(() => void onError.mockClear());

  it('gives what was read, and leaves no timer', async () => {
    const links = new Map([['T2', ['T1']]]);
    expect(await linksOrNone(async () => links, onError)).toBe(links);
    expect(onError).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives none and reports once when the read fails, or fails after it was given up', async () => {
    expect(await linksOrNone(async () => Promise.reject(new Error('down')), onError)).toEqual(new Map());
    expect(onError).toHaveBeenCalledTimes(1);
    let fail = (_: Error) => {};
    const late = linksOrNone(() => new Promise((_, reject) => (fail = reject)), onError);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await late).toEqual(new Map());
    fail(new Error('too late'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledTimes(2);
  });
});
