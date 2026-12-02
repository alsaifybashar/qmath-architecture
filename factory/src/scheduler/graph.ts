import type { TaskSpec } from "../types.js";

/** Returns one cycle (as a list of IDs) if the dependency graph has any, else undefined. */
export function findCycle(tasks: TaskSpec[]): string[] | undefined {
  const deps = new Map(tasks.map((t) => [t.id, t.depends_on]));
  const state = new Map<string, 1 | 2>(); // 1 = visiting, 2 = done
  const stack: string[] = [];

  const visit = (id: string): string[] | undefined => {
    const s = state.get(id);
    if (s === 2) return undefined;
    if (s === 1) return [...stack.slice(stack.indexOf(id)), id];
    state.set(id, 1);
    stack.push(id);
    for (const d of deps.get(id) ?? []) {
      if (!deps.has(d)) continue; // missing deps are reported separately
      const c = visit(d);
      if (c) return c;
    }
    stack.pop();
    state.set(id, 2);
    return undefined;
  };

  for (const t of tasks) {
    const c = visit(t.id);
    if (c) return c;
  }
  return undefined;
}

/** Kahn topological order; ties broken by wave then ID so the order is stable. */
export function topoOrder(tasks: TaskSpec[]): string[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const indeg = new Map<string, number>(tasks.map((t) => [t.id, 0]));
  const children = new Map<string, string[]>();
  for (const t of tasks) {
    for (const d of t.depends_on) {
      if (!byId.has(d)) continue;
      indeg.set(t.id, (indeg.get(t.id) ?? 0) + 1);
      children.set(d, [...(children.get(d) ?? []), t.id]);
    }
  }
  const cmp = (a: string, b: string) => byId.get(a)!.wave - byId.get(b)!.wave || a.localeCompare(b);
  const ready = [...indeg].filter(([, n]) => n === 0).map(([id]) => id).sort(cmp);
  const out: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    out.push(id);
    for (const c of children.get(id) ?? []) {
      const n = indeg.get(c)! - 1;
      indeg.set(c, n);
      if (n === 0) {
        ready.push(c);
        ready.sort(cmp);
      }
    }
  }
  return out;
}

/** All transitive dependents of a task (used to show blast radius when a task FAILS). */
export function dependentsOf(tasks: TaskSpec[], id: string): string[] {
  const children = new Map<string, string[]>();
  for (const t of tasks) for (const d of t.depends_on) children.set(d, [...(children.get(d) ?? []), t.id]);
  const seen = new Set<string>();
  const walk = (x: string) => {
    for (const c of children.get(x) ?? []) if (!seen.has(c)) { seen.add(c); walk(c); }
  };
  walk(id);
  return [...seen].sort();
}

/** True if `a` transitively depends on `b` or vice versa. */
export function ordered(tasks: TaskSpec[], a: string, b: string): boolean {
  return dependentsOf(tasks, a).includes(b) || dependentsOf(tasks, b).includes(a);
}
