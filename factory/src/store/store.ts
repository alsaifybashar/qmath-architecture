import type { Task, TaskSpec, TaskState } from "../types.js";
import { transition, type Event } from "../scheduler/transitions.js";

export class ConflictError extends Error {}

export interface TaskStore {
  list(): Promise<Task[]>;
  get(id: string): Promise<Task | undefined>;
  /** Inserts or replaces the spec; keeps existing state unless `state` is given. */
  upsertSpec(spec: TaskSpec, initial: TaskState): Promise<"created" | "updated">;
  /** Writes `next` only if the stored version equals `expectedVersion`, else throws ConflictError. */
  putState(next: TaskState, expectedVersion: number): Promise<void>;
  /** Month key is yyyy-mm. Returns spend after adding. */
  addSpend(month: string, usd: number): Promise<number>;
  getSpend(month: string): Promise<number>;
  /** Lock so that only one loop execution selects tasks at a time. */
  acquireLock(owner: string, ttlSeconds: number): Promise<boolean>;
  releaseLock(owner: string): Promise<void>;
  /** Pause switch read at the top of each loop. */
  isPaused(): Promise<boolean>;
  setPaused(paused: boolean, reason?: string): Promise<void>;
}

export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);

/** Load -> pure transition -> conditional write; retries once on a concurrent update. */
export async function applyEvent(store: TaskStore, id: string, ev: Event, now = new Date()): Promise<TaskState> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const t = await store.get(id);
    if (!t) throw new Error(`unknown task ${id}`);
    const next = transition(t.spec, t.state, ev, now);
    try {
      await store.putState(next, t.state.version);
      return next;
    } catch (e) {
      if (!(e instanceof ConflictError) || attempt === 1) throw e;
    }
  }
  throw new Error("unreachable");
}
