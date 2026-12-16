import { describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'accept-language': 'sv' }),
}));

const { gdprMessages, outcome } = await import('./messages');

describe('gdpr outcome', () => {
  it('maps known codes, falls back to a generic failure, ignores unknown or inherited keys', async () => {
    const m = await gdprMessages();
    expect(outcome(m, { done: 'approve' })).toEqual({ text: m.done['approve'], error: false });
    expect(outcome(m, { error: 'FORBIDDEN' })?.text).toBe(m.errors['FORBIDDEN']);
    expect(outcome(m, { error: 'toString' })).toEqual({ text: m.failed, error: true });
    expect(outcome(m, { done: 'constructor' })).toBeUndefined();
    expect(outcome(m, {})).toBeUndefined();
    expect(m.approve).toBe('Godkänn radering');
  });
});
