import picomatch from "picomatch";
import { dirname } from "node:path/posix";
import { literalPrefix } from "../scheduler/paths.js";
import type { GateResult, TaskSpec } from "../types.js";
import { sh } from "./exec.js";

/** Files any task may touch in addition to its owned paths. The shared docs are here because owning them would serialize every task. */
export const ALWAYS_ALLOWED = [
  "pnpm-lock.yaml",
  ".factory/notes.md",
  ".factory/split.json",
  "docs/architecture/README.md",
  "docs/architecture/contracts/api.md",
  "docs/architecture/contracts/events.md",
  "docs/architecture/security/dpia.md",
  "docs/architecture/traceability.md",
];

/** Paths agents may never change, whatever the task says. */
export const FORBIDDEN = ["factory/**", "backlog/**", ".claude/**", ".github/**", "CLAUDE.md", "docs/architecture/adr/**", "SRS.md"];

export interface ScopeCheck {
  ok: boolean;
  outOfScope: string[];
  forbidden: string[];
}

const DEP_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

/**
 * True when `after` differs from `before` only by new entries in the dependency lists. Agents often need a
 * library in a package whose package.json another task owns; adding one is safe, but changing scripts,
 * exports or existing versions is not.
 */
export function onlyAddsDependencies(before: string | undefined, after: string | undefined): boolean {
  if (before === undefined || after === undefined) return false;
  let a: Record<string, unknown>, b: Record<string, unknown>;
  try {
    a = JSON.parse(before);
    b = JSON.parse(after);
  } catch {
    return false;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if ((DEP_FIELDS as readonly string[]).includes(k)) continue;
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
  }
  return DEP_FIELDS.every((f) => {
    const old = (a[f] ?? {}) as Record<string, unknown>;
    const now = (b[f] ?? {}) as Record<string, unknown>;
    return Object.entries(old).every(([name, v]) => now[name] === v);
  });
}

/** True when the task owns at least one path inside the directory that holds this package.json. */
export function ownsInsidePackage(spec: Pick<TaskSpec, "owns_paths">, manifest: string): boolean {
  const dir = dirname(manifest);
  if (dir === ".") return false; // the root package.json stays with its owner
  return spec.owns_paths.some((p) => literalPrefix(p).startsWith(`${dir}/`));
}

/** Next.js folder names such as `[locale]` and `(app)` are literal here; picomatch reads them as a character class and a group. */
const literalFolders = (pattern: string) => pattern.replace(/[[\]()]/g, "\\$&");

/**
 * Checks the changed files against the task's owned paths (agents must stay in their lane).
 * `addsDependenciesOnly` says whether a changed package.json only gained dependencies; such a change is
 * allowed in a package the task owns paths in.
 */
export function checkScope(spec: TaskSpec, changedFiles: string[], addsDependenciesOnly: (file: string) => boolean = () => false): ScopeCheck {
  const allowed = picomatch([...spec.owns_paths, ...ALWAYS_ALLOWED].map(literalFolders), { dot: true });
  const forbidden = picomatch(FORBIDDEN, { dot: true });
  const forbiddenHits = changedFiles.filter((f) => forbidden(f));
  const depOnly = (f: string) => f.endsWith("package.json") && ownsInsidePackage(spec, f) && addsDependenciesOnly(f);
  const outOfScope = changedFiles.filter((f) => !allowed(f) && !forbidden(f) && !depOnly(f));
  return { ok: forbiddenHits.length === 0 && outOfScope.length === 0, outOfScope, forbidden: forbiddenHits };
}

/**
 * Output that means a command ran nothing: `pnpm --filter <pkg>` exits 0 when no package matches,
 * so a gate for a package that does not exist yet would pass vacuously.
 */
const RAN_NOTHING = /No projects matched the filters|No package found with name/;

/** Treats a vacuous success (a filter that matched no package) as a failure, with an explanation. */
export function checkRanSomething<T extends { exitCode: number; tail: string }>(r: T): T {
  if (r.exitCode !== 0 || !RAN_NOTHING.test(r.tail)) return r;
  return {
    ...r,
    exitCode: 3,
    tail: `${r.tail}\n[factory] The command exited 0 but matched no workspace package, so nothing was tested. ` +
      `Create the package (if it is in your owned paths) or report the missing dependency in .factory/notes.md.`,
  };
}

/**
 * The install CI runs. A failure here is a gate failure: before, install errors were swallowed, so a lockfile
 * that did not match package.json, or a build script pnpm refuses to run, passed locally and failed in CI.
 */
export const INSTALL = "if [ -f package.json ]; then pnpm install --frozen-lockfile; fi";

/**
 * The secret scan CI runs on a PR's commits. It scans every commit on the branch, so a leak that a later
 * commit removes still fails; the agent must rewrite its own commits. Skipped where gitleaks or the
 * repo's config is missing.
 */
export const SECRET_SCAN =
  'if [ -f .gitleaks.toml ] && command -v gitleaks >/dev/null; then ' +
  'gitleaks git --config .gitleaks.toml --log-opts="origin/${FACTORY_BASE_BRANCH:-main}..HEAD" --redact --no-banner .; fi';

/** Installs dependencies once, runs every acceptance command, then the secret scan. Stops at the first failure. */
export async function runGates(spec: TaskSpec, cwd: string, opts: { install?: string; secretScan?: string } = {}): Promise<GateResult> {
  const results: GateResult["results"] = [];
  const install = await sh(opts.install ?? INSTALL, cwd, 15 * 60_000);
  if (install.exitCode !== 0) {
    results.push({
      ...install,
      tail: `${install.tail}\n[factory] Dependency install failed, the same way it would in CI. Run pnpm install, commit pnpm-lock.yaml, ` +
        `and if pnpm reports ignored build scripts, record the package in .factory/notes.md (the root pnpm-workspace.yaml is not yours).`,
    });
    return { passed: false, results };
  }
  for (const command of spec.acceptance) {
    const r = checkRanSomething(await sh(command, cwd));
    results.push(r);
    if (r.exitCode !== 0) return { passed: false, results };
  }
  const scan = await sh(opts.secretScan ?? SECRET_SCAN, cwd, 5 * 60_000);
  if (scan.exitCode !== 0) {
    results.push({
      ...scan,
      tail: `${scan.tail}\n[factory] gitleaks found a secret or an AWS account ID outside ops/aws/ in this branch's commits, as CI would. ` +
        `Remove it (use an allowlisted placeholder such as 111122223333, or read IDs from environment variables), then squash your commits ` +
        `(git reset --soft origin/main && git commit) so no commit on the branch still contains it.`,
    });
    return { passed: false, results };
  }
  return { passed: true, results };
}

export function formatGateFailure(g: GateResult): string {
  const failed = g.results.find((r) => r.exitCode !== 0);
  if (!failed) return "All gates passed.";
  return `Command failed (exit ${failed.exitCode}): ${failed.command}\n--- output (tail) ---\n${failed.tail}`;
}
