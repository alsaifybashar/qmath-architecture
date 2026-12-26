import type { TaskSpec } from "../types.js";
import { takeNotes } from "../worker/attempt.js";
import { git, gitOk } from "../worker/exec.js";
import { checkScope, formatGateFailure, onlyAddsDependencies, runGates } from "../worker/gates.js";

/** Scope check, acceptance commands and secret scan on the commits of a task branch. Prints the agent's notes for the PR text. */
export async function checkBranch(spec: TaskSpec, dir: string, log: (m: string) => void = console.log): Promise<boolean> {
  const notes = takeNotes(dir, spec);
  if (notes) log(`--- agent notes ---\n${notes}\n---`);
  if (git(dir, "status", "--porcelain")) {
    log("FAILED: uncommitted changes; commit or remove them first");
    return false;
  }
  git(dir, "fetch", "-q", "origin", "main");
  const base = git(dir, "merge-base", "origin/main", "HEAD");
  // --no-renames lists the old path of a moved file too; a move out of another task's folder is a change there.
  const changed = git(dir, "diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter(Boolean);
  if (!changed.length) {
    log("FAILED: the branch changes nothing");
    return false;
  }
  const show = (ref: string, f: string) => (gitOk(dir, "cat-file", "-e", `${ref}:${f}`) ? git(dir, "show", `${ref}:${f}`) : undefined);
  const scope = checkScope(spec, changed, (f) => onlyAddsDependencies(show(base, f), show("HEAD", f)));
  if (!scope.ok) {
    log(["FAILED: files outside the task", ...scope.forbidden.map((f) => `- forbidden: ${f}`), ...scope.outOfScope.map((f) => `- out of scope: ${f}`)].join("\n"));
    return false;
  }
  const gates = await runGates(spec, dir);
  for (const r of gates.results) log(`- \`${r.command}\` -> exit ${r.exitCode} (${Math.round(r.durationMs / 1000)}s)`);
  if (!gates.passed) {
    log(`FAILED: ${formatGateFailure(gates)}`);
    return false;
  }
  log(`OK ${git(dir, "rev-parse", "HEAD")}`);
  return true;
}
