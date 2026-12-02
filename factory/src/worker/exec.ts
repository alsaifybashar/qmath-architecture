import { spawn, execFileSync } from "node:child_process";

export interface ExecResult {
  command: string;
  exitCode: number;
  durationMs: number;
  /** Last ~8 KB of combined stdout/stderr. */
  tail: string;
}

const TAIL = 8_000;

/** Runs a shell command (acceptance commands are shell strings from reviewed backlog YAML). */
export function sh(command: string, cwd: string, timeoutMs = 20 * 60_000): Promise<ExecResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn("bash", ["-lc", command], { cwd, env: { ...process.env, CI: "1" } });
    let buf = "";
    const onData = (d: Buffer) => {
      buf += d.toString();
      if (buf.length > TAIL * 4) buf = buf.slice(-TAIL * 2);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const timer = setTimeout(() => {
      buf += `\n[factory] command timed out after ${timeoutMs / 1000}s`;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ command, exitCode: code ?? 124, durationMs: Date.now() - started, tail: buf.slice(-TAIL) });
    });
  });
}

/**
 * Auth for the harness's own git calls only. It is passed via GIT_CONFIG_* env vars on each
 * execFileSync, never written to .git/config and never put in process.env, so the coding
 * agent's shell (which inherits process.env) cannot read or use the token.
 */
let gitAuthEnv: Record<string, string> = {};
export function setGitAuth(token: string | undefined) {
  gitAuthEnv = token
    ? {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
        GIT_TERMINAL_PROMPT: "0",
      }
    : {};
}

/** git with an argument array (no shell), throwing on failure. */
export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...gitAuthEnv } }).trim();
}

export function gitOk(cwd: string, ...args: string[]): boolean {
  try {
    git(cwd, ...args);
    return true;
  } catch {
    return false;
  }
}
