import type { GateResult, TaskSpec, Usage } from "../types.js";
import { text } from "../llm/bedrock.js";
import { tierFor } from "../models.js";
import { formatGateFailure } from "../worker/gates.js";

const SYSTEM = `You turn failing CI output into short, actionable feedback for a coding agent that will retry the task.
Output at most 12 lines: the root cause, the file(s) and line(s) involved if visible, and what to change.
If the failure looks environmental (network, registry outage, flaky timeout) start the first line with "ENVIRONMENT:".
Do not repeat the log; quote at most two short error lines.`;

/** Summarizes a gate failure with a cheap model; falls back to the raw tail if the call fails. */
export async function triageGateFailure(spec: TaskSpec, gates: GateResult): Promise<{ feedback: string; usage: Usage; environmental: boolean }> {
  const raw = formatGateFailure(gates);
  try {
    const r = await text(tierFor("triage"), SYSTEM, `Task ${spec.id}: ${spec.title}\n\n${raw}`);
    return { feedback: `${r.value}\n\n(raw)\n${raw.slice(-2_500)}`, usage: r.usage, environmental: r.value.startsWith("ENVIRONMENT:") };
  } catch {
    return { feedback: raw.slice(-4_000), usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 }, environmental: false };
  }
}
