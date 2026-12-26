import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { TaskSpec, TaskState } from "../types.js";
import { readDocRef } from "../backlog/docs.js";

export const SPLIT_FILE = ".factory/split.json";
/** Free-form notes for the reviewer and human; the harness moves them into the PR description. */
export const NOTES_FILE = ".factory/notes.md";

/** The role prompt lives in factory/agents/<role>.md; _common.md is prepended to all roles. */
export function rolePrompt(factoryDir: string, role: string): string {
  const common = readFileSync(join(factoryDir, "agents", "_common.md"), "utf8");
  const p = join(factoryDir, "agents", `${role}.md`);
  const specific = existsSync(p) ? readFileSync(p, "utf8") : "";
  return `${common}\n\n${specific}`.trim();
}

/** The user-turn prompt for one attempt: task spec, the cited documentation, and prior feedback. */
export function taskPrompt(repoRoot: string, spec: TaskSpec, state: Pick<TaskState, "attempt" | "lastFeedback">): string {
  const docs = spec.inputs
    .map((ref) => {
      try {
        return `<doc ref="${ref}">\n${readDocRef(repoRoot, ref, 30_000)}\n</doc>`;
      } catch {
        return `<doc ref="${ref}">(could not be read; open it yourself)</doc>`;
      }
    })
    .join("\n\n");

  const feedback = state.lastFeedback
    ? `\n<previous_attempt_feedback attempt="${state.attempt - 1}">\n${state.lastFeedback}\n</previous_attempt_feedback>\n` +
      `The branch already contains your previous attempt. Fix the problems above rather than starting over, unless the feedback says the approach is wrong.\n`
    : "";

  return `You are working on task ${spec.id} (attempt ${state.attempt} of ${spec.max_attempts}).

<task>
id: ${spec.id}
title: ${spec.title}
epic: ${spec.epic}
srs: ${spec.srs.join(", ") || "-"}
adrs: ${spec.adrs.join(", ") || "-"}
paths you own (change only these, plus lockfiles, the shared docs under docs/architecture that describe what you change, new test fixtures under them, and new entries in the dependency lists of the package.json of a package you own paths in):
${spec.owns_paths.map((p) => `  - ${p}`).join("\n")}
description: ${spec.description ?? "(see title and done_when)"}
done_when: ${spec.done_when}
acceptance commands (all must exit 0; the harness runs them after you finish):
${spec.acceptance.map((c) => `  $ ${c}`).join("\n")}
</task>

<documentation>
${docs}
</documentation>
${feedback}
How to work:
1. Read CLAUDE.md (if present) and the existing code you depend on before writing anything.
2. Implement the task completely within your owned paths. If a dependency outside your paths is missing or wrong, do not edit it: describe it in .factory/notes.md so the orchestrator can create a task.
3. Run the acceptance commands yourself and iterate until they pass.
4. Commit with a message "${spec.id}: <summary>". Do not push; the harness pushes and opens the PR.
5. If the task is clearly too large for one PR (more than ~600 changed lines or several independent parts), do not implement it. Instead write ${SPLIT_FILE} as {"reason": "...", "subtasks": [{"title": "...", "description": "...", "owns_paths": [...], "acceptance": [...], "done_when": "..."}]} with 2-5 subtasks, and stop.
`;
}
