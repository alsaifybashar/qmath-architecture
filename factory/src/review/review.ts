import { z } from "zod";
import type { ReviewVerdict, TaskSpec, Usage } from "../types.js";
import { structured, RefusalError } from "../llm/claude.js";
import { tierFor } from "../models.js";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readDocRef } from "../backlog/docs.js";

export const VerdictSchema = z.object({
  verdict: z.enum(["approve", "changes"]),
  summary: z.string(),
  issues: z.array(z.object({ severity: z.enum(["blocker", "major", "minor"]), file: z.string().optional(), message: z.string() })),
});

const SYSTEM = `You review pull requests written by AI agents for the Qmath platform. You are the last automated gate before a human.
Approve only if the diff fully satisfies the task's done_when, follows the cited ADRs and contracts, and introduces no security, privacy (GDPR, EU residency) or cost regressions.
Request changes for: missing parts of the task, contract drift (routes, event names, fields), access to another module's schema or tables, a table without Row-Level Security or a policy wider than needed, PII in events or logs, a userId taken from anything but the qm:uid claim, AWS policies wider than needed, Bedrock calls outside eu. inference profiles or outside the tutor module, anything hosted outside the EU (Vercel fra1, Supabase eu-central-1), an edited migration that is already on main, missing tests for core logic.
Ignore style nits that linters catch. Mark an issue "blocker" only if merging would be wrong; "minor" issues alone never justify "changes".
Each issue message must say what to change, concretely enough for the author agent to fix it without asking.
The repository conventions (CLAUDE.md) bind the author and you. Where the task text and the conventions or a higher-numbered ADR disagree (for example on a runtime version), the conventions and the higher ADR win; do not ask the author to follow stale task text.
On a retry you get your previous review. First check whether each of its issues is fixed. Raise a new major or blocker issue only for a real defect (a broken requirement, a security hole, contract drift), not for further hardening the previous review could have asked for; put such suggestions under minor.`;

const MAX_DIFF = 180_000;

const MAX_CONVENTIONS = 30_000;

export function conventions(repoRoot: string): string {
  const p = join(repoRoot, "CLAUDE.md");
  return existsSync(p) ? readFileSync(p, "utf8").slice(0, MAX_CONVENTIONS) : "(none)";
}

export async function reviewDiff(
  repoRoot: string,
  spec: TaskSpec,
  diff: string,
  gateSummary: string,
  previousReview?: string,
): Promise<{ verdict: ReviewVerdict; usage: Usage }> {
  const docs = spec.inputs.slice(0, 6).map((r) => `<doc ref="${r}">\n${safeDoc(repoRoot, r)}\n</doc>`).join("\n");
  const previous = previousReview ? `<previous_review>\n${previousReview}\n</previous_review>\n` : "";
  const user = `<conventions file="CLAUDE.md">
${conventions(repoRoot)}
</conventions>
${previous}<task>
${JSON.stringify({ id: spec.id, title: spec.title, description: spec.description, done_when: spec.done_when, owns_paths: spec.owns_paths, srs: spec.srs, adrs: spec.adrs }, null, 2)}
</task>
<documentation>
${docs}
</documentation>
<gates>
${gateSummary}
</gates>
<diff truncated="${diff.length > MAX_DIFF}">
${diff.slice(0, MAX_DIFF)}
</diff>
Review the diff against the task. Return the verdict.`;

  try {
    const r = await structured({ tier: tierFor("reviewer"), system: SYSTEM, user, schema: VerdictSchema, effort: "high" });
    const v = r.value;
    // Guard: never block on minor-only issues.
    if (v.verdict === "changes" && v.issues.every((i) => i.severity === "minor")) v.verdict = "approve";
    return { verdict: v, usage: r.usage };
  } catch (e) {
    if (e instanceof RefusalError)
      return {
        verdict: { verdict: "approve", summary: "Automated review declined; flagged for careful human review.", issues: [{ severity: "major", message: "Automated reviewer declined. A human must review this PR in full." }] },
        usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
      };
    throw e;
  }
}

export function formatVerdict(v: ReviewVerdict): string {
  const lines = v.issues.map((i) => `- [${i.severity}]${i.file ? ` ${i.file}:` : ""} ${i.message}`);
  return `Reviewer verdict: ${v.verdict}\n${v.summary}\n${lines.join("\n")}`.trim();
}

function safeDoc(root: string, ref: string) {
  try {
    return readDocRef(root, ref, 15_000);
  } catch {
    return "(unreadable)";
  }
}
