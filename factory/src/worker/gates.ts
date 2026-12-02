import picomatch from "picomatch";
import type { GateResult, TaskSpec } from "../types.js";
import { sh } from "./exec.js";

/** Files any task may touch in addition to its owned paths. */
export const ALWAYS_ALLOWED = ["pnpm-lock.yaml", ".factory/notes.md", ".factory/split.json"];

/** Paths agents may never change, whatever the task says. */
export const FORBIDDEN = ["factory/**", "backlog/**", ".github/workflows/factory*.yml", "docs/architecture/adr/**", "SRS.md"];

export interface ScopeCheck {
  ok: boolean;
  outOfScope: string[];
  forbidden: string[];
}

/** Checks the changed files against the task's owned paths (agents must stay in their lane). */
export function checkScope(spec: TaskSpec, changedFiles: string[]): ScopeCheck {
  const allowed = picomatch([...spec.owns_paths, ...ALWAYS_ALLOWED], { dot: true });
  const forbidden = picomatch(FORBIDDEN, { dot: true });
  const forbiddenHits = changedFiles.filter((f) => forbidden(f));
  const outOfScope = changedFiles.filter((f) => !allowed(f) && !forbidden(f));
  return { ok: forbiddenHits.length === 0 && outOfScope.length === 0, outOfScope, forbidden: forbiddenHits };
}

/** Installs dependencies once, then runs every acceptance command. Stops at the first failure. */
export async function runGates(spec: TaskSpec, cwd: string, opts: { install?: string } = {}): Promise<GateResult> {
  const results: GateResult["results"] = [];
  const install = opts.install ?? "test -f package.json && (pnpm install --frozen-lockfile=false || true) || true";
  await sh(install, cwd, 15 * 60_000);
  for (const command of spec.acceptance) {
    const r = await sh(command, cwd);
    results.push(r);
    if (r.exitCode !== 0) return { passed: false, results };
  }
  return { passed: true, results };
}

export function formatGateFailure(g: GateResult): string {
  const failed = g.results.find((r) => r.exitCode !== 0);
  if (!failed) return "All gates passed.";
  return `Command failed (exit ${failed.exitCode}): ${failed.command}\n--- output (tail) ---\n${failed.tail}`;
}
