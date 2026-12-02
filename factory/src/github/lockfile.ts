import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { parseAllDocuments } from "yaml";
import { git, gitOk, sh } from "../worker/exec.js";
import type { Gh } from "./sync.js";

const LOCKFILE = "pnpm-lock.yaml";

/** `name@version` keys from every document's `packages` map (pnpm 12 writes a config document first). */
export function lockedPackages(text: string): Set<string> {
  const keys = new Set<string>();
  for (const doc of parseAllDocuments(text)) {
    const pkgs = (doc.toJS() as { packages?: Record<string, unknown> } | null)?.packages;
    for (const k of Object.keys(pkgs ?? {})) keys.add(k);
  }
  return keys;
}

/** Packages in the regenerated lockfile that neither parent lockfile had. */
export function newVersions(merged: string, ours: string, theirs: string): string[] {
  const known = new Set([...lockedPackages(ours), ...lockedPackages(theirs)]);
  return [...lockedPackages(merged)].filter((k) => !known.has(k)).sort();
}

export type FixResult =
  | { kind: "fixed"; branch: string }
  | { kind: "manual"; branch: string; reason: string };

const VERIFY = ["pnpm install --frozen-lockfile", "pnpm turbo run lint typecheck test"];

/**
 * Brings an agent branch up to date with main when the only conflict is pnpm-lock.yaml: lets
 * pnpm regenerate the lockfile (never a text resolution), and pushes the merge only if the
 * lockfile adds no versions that were not already locked and CI's install and checks pass.
 * Any other conflict is left to a human.
 */
export async function fixLockfileConflict(repoRoot: string, branch: string, base: string, log: (m: string) => void): Promise<FixResult> {
  const dir = join(repoRoot, ".factory-state", "work", `_merge-${branch.replace(/\//g, "-")}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const origin = git(repoRoot, "remote", "get-url", "origin");
  git(dir, "clone", "--no-tags", "--branch", branch, origin, ".");
  git(dir, "fetch", "origin", base);
  const manual = (reason: string): FixResult => ({ kind: "manual", branch, reason });

  if (gitOk(dir, "merge", "--no-edit", `origin/${base}`)) return manual("merged cleanly locally; GitHub may still be computing mergeability");
  const conflicted = git(dir, "diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
  if (conflicted.length !== 1 || conflicted[0] !== LOCKFILE) {
    gitOk(dir, "merge", "--abort");
    return manual(`conflicts outside the lockfile: ${conflicted.join(", ")}`);
  }

  const ours = git(dir, "show", `:2:${LOCKFILE}`);
  const theirs = git(dir, "show", `:3:${LOCKFILE}`);
  // pnpm merges a conflicted lockfile itself and keeps both sides' versions. If it cannot, start
  // from main's lockfile and let it re-resolve the branch's manifests.
  let install = await sh("pnpm install --no-frozen-lockfile", dir);
  if (install.exitCode !== 0) {
    git(dir, "checkout", "--theirs", LOCKFILE);
    install = await sh("pnpm install --no-frozen-lockfile", dir);
  }
  if (install.exitCode !== 0) return manual(`pnpm install failed:\n${install.tail.slice(-1500)}`);

  const merged = readFileSync(join(dir, LOCKFILE), "utf8");
  if (/^(<<<<<<<|=======|>>>>>>>)/m.test(merged)) return manual("pnpm left conflict markers in the lockfile");
  const added = newVersions(merged, ours, theirs);
  if (added.length) return manual(`the regenerated lockfile adds versions neither parent had: ${added.slice(0, 10).join(", ")}`);

  for (const cmd of VERIFY) {
    const r = await sh(cmd, dir, 40 * 60_000);
    if (r.exitCode !== 0) return manual(`\`${cmd}\` failed after the merge:\n${r.tail.slice(-1500)}`);
  }

  git(dir, "add", LOCKFILE);
  git(dir, "commit", "--no-edit", "-m", `Merge ${base} into ${branch}; regenerate ${LOCKFILE} with pnpm`, "-m", "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>");
  git(dir, "push", "origin", `HEAD:refs/heads/${branch}`);
  log(`[merge] ${branch}: merged ${base}, regenerated ${LOCKFILE}, checks passed, pushed`);
  rmSync(dir, { recursive: true, force: true });
  return { kind: "fixed", branch };
}

/** Open agent PRs that GitHub reports as conflicting with their base. */
export function conflictingAgentPrs(gh: Gh): { number: number; headRefName: string }[] {
  const out = gh("pr", "list", "--state", "open", "--limit", "200", "--json", "number,headRefName,mergeable");
  return (JSON.parse(out || "[]") as { number: number; headRefName: string; mergeable: string }[]).filter(
    (p) => p.headRefName.startsWith("agent/") && p.mergeable === "CONFLICTING",
  );
}
