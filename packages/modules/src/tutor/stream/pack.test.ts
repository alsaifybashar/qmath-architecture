import { describe, expect, it } from 'vitest';
import { s3PackLoader } from './pack.js';

const LESSON = '01JF9A00000000000000000003';

describe('s3PackLoader', () => {
  it('reads the published key once and keeps valid topic IDs', async () => {
    const keys: string[] = [];
    const load = s3PackLoader({}, async (key) => {
      keys.push(key);
      return JSON.stringify({ title: 'Derivata', topicIds: ['top_derivatives', 'bad id', 7] });
    });
    const pack = await load(LESSON, 3);
    expect(pack?.topicIds).toEqual(['top_derivatives']);
    expect(await load(LESSON, 3)).toBe(pack);
    expect(keys).toEqual([`context-packs/${LESSON}/3.json`]);
  });

  it('skips a missing, oversized or malformed pack', async () => {
    expect(await s3PackLoader({}, async () => undefined)(LESSON, 1)).toBeUndefined();
    expect(await s3PackLoader({}, async () => 'x'.repeat(9_001))(LESSON, 1)).toBeUndefined();
    expect(await s3PackLoader({}, async () => '{not json')(LESSON, 1)).toBeUndefined();
  });

  it('answers without a pack when Storage is not configured', async () => {
    expect(await s3PackLoader({})(LESSON, 1)).toBeUndefined();
  });
});
