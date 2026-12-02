import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import AjvModule from "ajv";
import type { TaskSpec } from "../types.js";
import { expandModule, type ModulesFile } from "./expand.js";

// ajv ships CJS; under NodeNext the default export is nested.
const Ajv = (AjvModule as unknown as { default: typeof AjvModule }).default ?? AjvModule;

export interface Backlog {
  tasks: TaskSpec[];
  /** Symbolic refs from module expansion, e.g. PRF:api -> PRF-02. */
  refs: Map<string, string>;
}

export class BacklogError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Backlog is invalid:\n  - ${problems.join("\n  - ")}`);
  }
}

interface RawTask extends Omit<TaskSpec, "epic" | "depends_on" | "srs" | "adrs" | "max_attempts" | "deploys_dev"> {
  depends_on?: string[];
  srs?: string[];
  adrs?: string[];
  max_attempts?: number;
  deploys_dev?: boolean;
}

/** Loads `backlog/epics/*.yaml` + `backlog/modules.yaml`, expands modules and resolves symbolic deps. */
export function loadBacklog(backlogDir: string): Backlog {
  const schema = JSON.parse(readFileSync(join(backlogDir, "schema.json"), "utf8"));
  const ajv = new Ajv({ allErrors: true });
  const validateEpic = ajv.compile(schema);
  const problems: string[] = [];
  const tasks: TaskSpec[] = [];
  const refs = new Map<string, string>();

  const modulesPath = join(backlogDir, "modules.yaml");
  if (existsSync(modulesPath)) {
    const mf = parse(readFileSync(modulesPath, "utf8")) as ModulesFile;
    for (const m of mf.modules) {
      const out = expandModule(m, mf.defaults.foundation_deps);
      tasks.push(...out.tasks);
      out.refs.forEach((v, k) => refs.set(k, v));
    }
  }

  const epicDir = join(backlogDir, "epics");
  for (const file of readdirSync(epicDir).filter((f) => f.endsWith(".yaml")).sort()) {
    const doc = parse(readFileSync(join(epicDir, file), "utf8"));
    if (!validateEpic(doc)) {
      for (const e of validateEpic.errors ?? []) problems.push(`${file}${e.instancePath}: ${e.message}`);
      continue;
    }
    const epic = doc as { epic: string; tasks: RawTask[] };
    for (const t of epic.tasks) {
      tasks.push({
        ...t,
        epic: epic.epic,
        depends_on: t.depends_on ?? [],
        srs: t.srs ?? [],
        adrs: t.adrs ?? [],
        max_attempts: t.max_attempts ?? 3,
        deploys_dev: t.deploys_dev ?? false,
      });
    }
  }

  // Resolve symbolic dependencies (EPIC:step) to concrete IDs.
  for (const t of tasks) {
    t.depends_on = t.depends_on.map((d) => {
      if (!d.includes(":")) return d;
      const id = refs.get(d);
      if (!id) problems.push(`${t.id}: unknown symbolic dependency ${d}`);
      return id ?? d;
    });
  }

  if (problems.length) throw new BacklogError(problems);
  return { tasks, refs };
}
