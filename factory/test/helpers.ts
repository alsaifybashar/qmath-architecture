import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Task, TaskSpec, TaskState, TaskStatus } from "../src/types.js";
import { FileTaskStore } from "../src/store/file.js";

export const NOW = new Date("2026-12-02T10:00:00Z");

export function spec(id: string, over: Partial<TaskSpec> = {}): TaskSpec {
  return {
    id,
    epic: id.split("-")[0]!,
    title: `task ${id}`,
    wave: 0,
    role: "ts-backend",
    depends_on: [],
    owns_paths: [`pkg/${id}/**`],
    inputs: [],
    srs: [],
    adrs: [],
    acceptance: ["true"],
    done_when: "done",
    max_attempts: 3,
    deploys_dev: false,
    ...over,
  };
}

export function state(id: string, status: TaskStatus, over: Partial<TaskState> = {}): TaskState {
  return { id, status, attempt: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, updatedAt: NOW.toISOString(), version: 0, ...over };
}

export const task = (s: TaskSpec, status: TaskStatus, over: Partial<TaskState> = {}): Task => ({ spec: s, state: state(s.id, status, over) });

export function tmpStore(): FileTaskStore {
  return new FileTaskStore(join(mkdtempSync(join(tmpdir(), "factory-test-")), "state.json"));
}
