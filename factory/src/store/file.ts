import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Task, TaskSpec, TaskState } from "../types.js";
import { ConflictError, type TaskStore } from "./store.js";

interface FileData {
  tasks: Record<string, Task>;
  spend: Record<string, number>;
  lock?: { owner: string; until: number };
  paused?: { reason?: string };
}

/** JSON-file store for `factory run-local` and tests. Single process only. */
export class FileTaskStore implements TaskStore {
  constructor(private readonly path: string) {}

  private read(): FileData {
    if (!existsSync(this.path)) return { tasks: {}, spend: {} };
    return JSON.parse(readFileSync(this.path, "utf8")) as FileData;
  }

  private write(d: FileData) {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(d, null, 2));
    renameSync(tmp, this.path);
  }

  async list() {
    return Object.values(this.read().tasks).sort((a, b) => a.spec.id.localeCompare(b.spec.id));
  }

  async get(id: string) {
    return this.read().tasks[id];
  }

  async upsertSpec(spec: TaskSpec, initial: TaskState) {
    const d = this.read();
    const existing = d.tasks[spec.id];
    d.tasks[spec.id] = { spec, state: existing?.state ?? initial };
    this.write(d);
    return existing ? "updated" : "created";
  }

  async putState(next: TaskState, expectedVersion: number) {
    const d = this.read();
    const t = d.tasks[next.id];
    if (!t || t.state.version !== expectedVersion) throw new ConflictError(`${next.id}: version mismatch`);
    t.state = next;
    this.write(d);
  }

  async addSpend(month: string, usd: number) {
    const d = this.read();
    d.spend[month] = Math.round(((d.spend[month] ?? 0) + usd) * 10_000) / 10_000;
    this.write(d);
    return d.spend[month]!;
  }

  async getSpend(month: string) {
    return this.read().spend[month] ?? 0;
  }

  async acquireLock(owner: string, ttlSeconds: number) {
    const d = this.read();
    if (d.lock && d.lock.until > Date.now() && d.lock.owner !== owner) return false;
    d.lock = { owner, until: Date.now() + ttlSeconds * 1000 };
    this.write(d);
    return true;
  }

  async releaseLock(owner: string) {
    const d = this.read();
    if (d.lock?.owner === owner) delete d.lock;
    this.write(d);
  }

  async isPaused() {
    return Boolean(this.read().paused);
  }

  async setPaused(paused: boolean, reason?: string) {
    const d = this.read();
    if (paused) d.paused = { reason };
    else delete d.paused;
    this.write(d);
  }
}
