import { webcrypto } from 'node:crypto';

/** A fresh attempt seed that fits `exams.attempts.seed` (bigint), as the decimal string Postgres returns. */
export function newSeed(): string {
  return String(webcrypto.getRandomValues(new BigInt64Array(1))[0]);
}

/** mulberry32 seeded from the stored 64-bit seed: the same seed always gives the same exam (README §5.3). */
export function seededRandom(seed: string | bigint): () => number {
  const s = BigInt.asUintN(64, BigInt(seed));
  let state = Number(BigInt.asUintN(32, s ^ (s >> 32n)));
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates on a copy. */
export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const picked = out[j] as T;
    out[j] = out[i] as T;
    out[i] = picked;
  }
  return out;
}
