import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkBranch } from "../src/cli/check.js";
import { spec } from "./helpers.js";

const task = spec("LRN-01", { owns_paths: ["pkg/**"], acceptance: ["test -f pkg/a.txt"] });

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "factory-check-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd: dir, stdio: "pipe" });
  const write = (file: string, text = "x") => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const commit = () => { git("add", "-A"); git("commit", "-qm", "c"); };
  git("init", "-qb", "main");
  write("other/b.txt", "some content that git would detect as a rename");
  commit();
  git("remote", "add", "origin", dir);
  git("checkout", "-qb", "agent/LRN-01");
  return { dir, git, write, commit };
}

describe("checkBranch", { timeout: 60_000 }, () => {
  const run = async (dir: string) => {
    const lines: string[] = [];
    return { ok: await checkBranch(task, dir, (m) => lines.push(m)), text: lines.join("\n") };
  };

  it("passes a change inside the task", async () => {
    const r = repo();
    r.write("pkg/a.txt"); r.commit();
    expect((await run(r.dir)).ok).toBe(true);
  });

  it("fails an empty branch, uncommitted work and a failing command", async () => {
    const r = repo();
    expect((await run(r.dir)).text).toContain("changes nothing");
    r.write("pkg/b.txt");
    expect((await run(r.dir)).text).toContain("uncommitted");
    r.commit();
    expect((await run(r.dir)).text).toContain("exit 1");
  });

  it("fails a file moved out of another task's folder", async () => {
    const r = repo();
    mkdirSync(join(r.dir, "pkg"));
    r.git("mv", "other/b.txt", "pkg/a.txt"); r.commit();
    expect((await run(r.dir)).text).toContain("out of scope: other/b.txt");
  });
});
