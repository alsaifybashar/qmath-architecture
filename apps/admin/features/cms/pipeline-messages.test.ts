import { describe, expect, it } from 'vitest';
import { pipelineMessageSets } from './pipeline-messages';

const shape = (v: unknown): unknown =>
  typeof v === 'function' ? 'fn' : v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : 'text';

describe('pipeline messages', () => {
  it('has the same keys in English and Swedish, and no empty text', () => {
    expect(shape(pipelineMessageSets.sv)).toEqual(shape(pipelineMessageSets.en));
    const texts = (v: unknown): string[] => (typeof v === 'string' ? [v] : v !== null && typeof v === 'object' ? Object.values(v).flatMap(texts) : []);
    for (const set of Object.values(pipelineMessageSets)) expect(texts(set).every((t) => t.trim() !== '')).toBe(true);
  });

  it('says the number with the noun, one and many', () => {
    const { en, sv } = pipelineMessageSets;
    expect(en.next.publish(6, 'lesson')).toBe('Publish 6 approved lessons');
    expect(sv.next.publish(6, 'lesson')).toBe('Publicera 6 godkända lektioner');
    expect(en.pipeline.versions(1)).toBe('1 version');
    expect(sv.failed.title(2)).toBe('2 versioner kunde inte publiceras');
  });
});
