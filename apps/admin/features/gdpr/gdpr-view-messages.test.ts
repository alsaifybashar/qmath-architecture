import { describe, expect, it } from 'vitest';
import { gdprView } from './gdpr-view-messages';

describe('gdpr view messages', () => {
  it('has the same keys in both languages and a word for every state', () => {
    expect(Object.keys(gdprView.sv).sort()).toEqual(Object.keys(gdprView.en).sort());
    const states = ['open', 'progress', 'done', 'cancelled', 'overdue', 'stuck'];
    for (const l of [gdprView.en, gdprView.sv]) expect(Object.keys(l.states).sort()).toEqual([...states].sort());
  });
});
