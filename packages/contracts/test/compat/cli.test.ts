/* eslint-disable @typescript-eslint/no-dynamic-delete -- removes a route chosen at run time */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { main } from '../../scripts/compat/cli.js';

const realPackage = new URL('../..', import.meta.url).pathname;
const TIMEOUT = 60_000;
const roots: string[] = [];

/** A throwaway git repo that holds a copy of this package at `packages/contracts`, committed as the base. */
function createRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'qmath-compat-test-'));
  roots.push(root);
  const pkg = join(root, 'packages', 'contracts');
  for (const entry of ['src', 'openapi', 'package.json']) cpSync(join(realPackage, entry), join(pkg, entry), { recursive: true });
  symlinkSync(join(realPackage, 'node_modules'), join(pkg, 'node_modules'), 'dir');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', 'packages/contracts/src', 'packages/contracts/openapi', 'packages/contracts/package.json');
  git('commit', '-q', '-m', 'base');
  return pkg;
}

function edit(pkg: string, file: string, change: (text: string) => string): void {
  const path = join(pkg, file);
  writeFileSync(path, change(readFileSync(path, 'utf8')));
}

const dropRoute = (pkg: string, file: string): void =>
  edit(pkg, file, (text) => {
    const doc = parse(text) as { paths: Record<string, unknown> };
    delete doc.paths[Object.keys(doc.paths)[0] as string];
    return stringify(doc);
  });

const dropEventField = (pkg: string): void =>
  edit(pkg, 'src/events/schemas/billing.ts', (text) => {
    expect(text).toContain('cancelAtPeriodEnd: z.boolean(),');
    return text.replace('cancelAtPeriodEnd: z.boolean(),', '');
  });

async function run(pkg: string, ...args: string[]): Promise<{ code: number; output: string }> {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    const code = await main(['--package-dir', pkg, '--base', 'HEAD', ...args]);
    return { code, output: write.mock.calls.map(([chunk]) => String(chunk)).join('') };
  } finally {
    write.mockRestore();
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('compat CLI against a git base', () => {
  it('passes when nothing changed', async () => {
    const { code, output } = await run(createRepo());
    expect(code).toBe(0);
    expect(output).toContain('no breaking changes');
  }, TIMEOUT);

  it('fails for an additive event change without a schemaVersion bump, and passes with one', async () => {
    const pkg = createRepo();
    edit(pkg, 'src/events/schemas/billing.ts', (text) => text.replace('cancelAtPeriodEnd: z.boolean(),', 'cancelAtPeriodEnd: z.boolean(),\n      note: code.optional(),'));
    const unbumped = await run(pkg);
    expect(unbumped.code).toBe(1);
    expect(unbumped.output).toContain('[schema-version-not-bumped] event subscription.changed');
    edit(pkg, 'src/events/envelope.ts', (text) => {
      expect(text).toContain('SCHEMA_VERSION = 1 as const');
      return text.replace('SCHEMA_VERSION = 1 as const', 'SCHEMA_VERSION = 2 as const');
    });
    const { code } = await run(pkg);
    expect(code).toBe(0);
  }, TIMEOUT);

  it('fails on a removed event field and a removed route', async () => {
    const pkg = createRepo();
    dropEventField(pkg);
    dropRoute(pkg, 'openapi/planner.yaml');
    const { code, output } = await run(pkg);
    expect(code).toBe(1);
    expect(output).toContain('[property-removed] event subscription.changed: detail.data.cancelAtPeriodEnd');
    expect(output).toContain('[operation-removed]');
  }, TIMEOUT);

  it('--module only reports the chosen module and ignores the others', async () => {
    const pkg = createRepo();
    dropEventField(pkg);
    dropRoute(pkg, 'openapi/planner.yaml');
    const billing = await run(pkg, '--module', 'billing');
    expect(billing.code).toBe(1);
    expect(billing.output).toContain('event subscription.changed');
    expect(billing.output).not.toContain('[operation-removed]');
    const planner = await run(pkg, '--module', 'planner');
    expect(planner.code).toBe(1);
    expect(planner.output).toContain('[operation-removed]');
    expect(planner.output).not.toContain('event subscription.changed');
    expect((await run(pkg, '--module', 'gamification')).code).toBe(0);
  }, TIMEOUT);

  it('fails with a clear error when the base ref does not exist or the module is unknown', async () => {
    const pkg = createRepo();
    await expect(main(['--package-dir', pkg, '--base', 'no-such-ref'])).rejects.toThrow(/cannot resolve base ref/);
    await expect(run(pkg, '--module', 'nope')).rejects.toThrow(/unknown module/);
  }, TIMEOUT);

  it('treats a base without contracts as nothing to compare', async () => {
    const pkg = createRepo();
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'empty'], { cwd: pkg, stdio: 'ignore' });
    execFileSync('git', ['rm', '-rq', '--cached', 'src', 'openapi', 'package.json'], { cwd: pkg, stdio: 'ignore' });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'remove'], { cwd: pkg, stdio: 'ignore' });
    expect((await run(pkg)).code).toBe(0);
  }, TIMEOUT);
});
