import type { ExamsComponents } from '@qmath/contracts/api';
import type { ApiResult } from '../exams/api';
import { READ_MS, retryUntil } from '../practice/practice-set';
import { call, type Drawn } from './api';

/** exams answers for this many at a time (api.md §4.3). */
const MAX_IDS = 50;

type Found = ApiResult<ReadonlyMap<string, Drawn>>;

async function read(ids: readonly string[]): Promise<Found> {
  const got = await retryUntil(AbortSignal.timeout(READ_MS), (init) =>
    call<ExamsComponents['schemas']['ExerciseDrawList']>(`/exams/v1/exercise-draws?ids=${ids.map(encodeURIComponent).join(',')}`, init),
  );
  return got.ok ? { ...got, body: new Map(got.body.items.map(({ exerciseId, draw, stem }) => [exerciseId, { draw, stem }])) } : got;
}

let asked: { ids: Set<string>; found: Promise<(id: string) => Promise<Found>> } | undefined;

/**
 * The student's next draw of an exercise. The exercises of a page that ask at the same time share one request. A failure too when
 * exams does not know the numbers yet: it hears of a publish some seconds after content.
 */
export async function nextDraw(exerciseId: string): Promise<ApiResult<Drawn>> {
  asked ??= {
    ids: new Set(),
    found: Promise.resolve().then(() => {
      const ids = [...(asked?.ids ?? [])];
      asked = undefined;
      const parts = Array.from({ length: Math.ceil(ids.length / MAX_IDS) }, (_, i) => read(ids.slice(i * MAX_IDS, (i + 1) * MAX_IDS)));
      return (id) => parts[Math.floor(ids.indexOf(id) / MAX_IDS)] as Promise<Found>;
    }),
  };
  asked.ids.add(exerciseId);
  const found = await (await asked.found)(exerciseId);
  if (!found.ok) return found;
  const drawn = found.body.get(exerciseId);
  return drawn ? { ok: true, status: 200, body: drawn } : { ok: false, problem: { status: 0 } };
}
