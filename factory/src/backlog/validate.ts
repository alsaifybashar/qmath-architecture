import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TaskSpec } from "../types.js";
import { findCycle, ordered } from "../scheduler/graph.js";
import { pathSetsOverlap } from "../scheduler/paths.js";

export interface ValidationReport {
  errors: string[];
  warnings: string[];
  srsCoverage: { covered: string[]; missing: string[] };
}

const SRS_ID = /\b(?:C|PRV|NFR|FR-[A-Z]+)-\d{2}\b/g;

/** SRS IDs defined in traceability.md (first column of each table row). */
export function traceabilityIds(repoRoot: string): string[] {
  const p = join(repoRoot, "docs/architecture/traceability.md");
  if (!existsSync(p)) return [];
  const ids = new Set<string>();
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = /^\|\s*((?:C|PRV|NFR|FR-[A-Z]+)-\d{2})\s*\|/.exec(line);
    if (m?.[1]) ids.add(m[1]);
  }
  return [...ids].sort();
}

export function validateBacklog(tasks: TaskSpec[], repoRoot: string): ValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const byId = new Map<string, TaskSpec>();

  for (const t of tasks) {
    if (byId.has(t.id)) errors.push(`duplicate task id ${t.id}`);
    byId.set(t.id, t);
  }

  for (const t of tasks) {
    for (const d of t.depends_on) {
      const dep = byId.get(d);
      if (!dep) errors.push(`${t.id}: depends on unknown task ${d}`);
      else if (dep.wave > t.wave) errors.push(`${t.id} (wave ${t.wave}) depends on ${d} from a later wave ${dep.wave}`);
      if (d === t.id) errors.push(`${t.id}: depends on itself`);
    }
    for (const input of t.inputs) {
      const file = input.split("#")[0]!;
      if (!existsSync(join(repoRoot, file))) errors.push(`${t.id}: input ${file} does not exist`);
    }
    for (const s of t.srs) if (!s.match(SRS_ID)) errors.push(`${t.id}: malformed SRS id ${s}`);
    if (t.acceptance.length === 0) errors.push(`${t.id}: no acceptance commands`);
  }

  const cycle = findCycle(tasks);
  if (cycle) errors.push(`dependency cycle: ${cycle.join(" -> ")}`);

  // Overlapping owned paths are fine when the tasks are ordered by dependencies; otherwise the
  // scheduler will serialize them at runtime, which we surface as a warning.
  if (!cycle) {
    const byWave = new Map<number, TaskSpec[]>();
    for (const t of tasks) byWave.set(t.wave, [...(byWave.get(t.wave) ?? []), t]);
    for (const group of byWave.values()) {
      for (let i = 0; i < group.length; i++)
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i]!, b = group[j]!;
          if (pathSetsOverlap(a.owns_paths, b.owns_paths) && !ordered(tasks, a.id, b.id))
            warnings.push(`${a.id} and ${b.id} own overlapping paths and are unordered; they will run one at a time`);
        }
    }
  }

  const known = traceabilityIds(repoRoot);
  const covered = new Set(tasks.flatMap((t) => t.srs));
  for (const s of covered) if (known.length && !known.includes(s)) errors.push(`SRS id ${s} is not in traceability.md`);
  const missing = known.filter((k) => !covered.has(k));
  for (const m of missing) errors.push(`SRS requirement ${m} is not covered by any task`);

  return { errors, warnings, srsCoverage: { covered: [...covered].sort(), missing } };
}
