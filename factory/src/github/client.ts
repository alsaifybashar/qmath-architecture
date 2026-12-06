import type { TaskSpec, TaskState } from "../types.js";

export const branchFor = (taskId: string) => `agent/${taskId}`;
export const taskIdFromBranch = (branch: string) => (branch.startsWith("agent/") ? branch.slice("agent/".length) : undefined);

export function prBody(spec: TaskSpec, state: TaskState, review: string, gates: string, notes?: string): string {
  return `## ${spec.id}: ${spec.title}

**Epic:** ${spec.epic} · **Wave:** ${spec.wave} · **Role:** ${spec.role} · **Attempt:** ${state.attempt}/${spec.max_attempts}
**SRS:** ${spec.srs.join(", ") || "-"} · **ADRs:** ${spec.adrs.join(", ") || "-"}

### Done when
${spec.done_when}

### Gates
${gates}

### Automated review
${review}
${notes ? `\n### Agent notes\nWritten by the agent for the reviewer: decisions, gaps outside its owned paths, and doc inconsistencies.\n\n${notes.replace(/^# .*\n+/, "")}\n` : ""}
---
Opened by Qmath Factory. Merge to mark the task DONE; close without merging to send it back to the agent with your review comments.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
`;
}
