import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import { parse } from 'yaml';
import { isObj } from './refs.js';
import type { ContractSnapshot, ModuleEventRoles } from './types.js';

const EMPTY: ContractSnapshot = { events: {}, matrix: {}, openapi: {} };

/** Reads the event JSON Schemas, the producer/consumer matrix and the OpenAPI documents from a `packages/contracts` directory. */
export async function loadSnapshot(packageDir: string): Promise<ContractSnapshot> {
  const root = resolve(packageDir);
  const eventsEntry = join(root, 'src', 'events', 'index.ts');
  let events: ContractSnapshot['events'] = {};
  let matrix: Record<string, ModuleEventRoles> = {};
  if (existsSync(eventsEntry)) {
    const loaded = (await tsImport(pathToFileURL(eventsEntry).href, { parentURL: import.meta.url, tsconfig: false })) as Record<string, unknown>;
    if (isObj(loaded['eventJsonSchemas'])) events = loaded['eventJsonSchemas'];
    if (isObj(loaded['MODULE_EVENT_MATRIX'])) matrix = loaded['MODULE_EVENT_MATRIX'] as Record<string, ModuleEventRoles>;
  }
  const openapi: Record<string, unknown> = {};
  const openapiDir = join(root, 'openapi');
  if (existsSync(openapiDir)) {
    for (const name of readdirSync(openapiDir).filter((file) => file.endsWith('.yaml') && file !== 'redocly.yaml')) {
      openapi[name] = parse(readFileSync(join(openapiDir, name), 'utf8'));
    }
  }
  return { events, matrix, openapi };
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
}

export interface BaseSnapshot {
  readonly snapshot: ContractSnapshot;
  /** The commit the head was compared with. */
  readonly commit: string;
}

/** Snapshot of `packageDir` at `ref` (or at its merge-base with HEAD, so changes that landed on the base branch are not counted as removals). */
export async function loadBaseSnapshot(packageDir: string, ref: string): Promise<BaseSnapshot> {
  const cwd = resolve(packageDir);
  let commit: string;
  try {
    commit = git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  } catch {
    throw new Error(`cannot resolve base ref "${ref}"; fetch it first (CI needs fetch-depth: 0)`);
  }
  try {
    commit = git(cwd, ['merge-base', commit, 'HEAD']);
  } catch {
    // Unrelated histories or a shallow clone: compare with the ref itself.
  }
  const prefix = git(cwd, ['rev-parse', '--show-prefix']).replace(/\/$/, '');
  const tree = prefix === '' ? commit : `${commit}:${prefix}`;
  try {
    git(cwd, ['cat-file', '-e', `${commit}:${prefix === '' ? '.' : prefix}`]);
  } catch {
    return { snapshot: EMPTY, commit };
  }

  const dir = mkdtempSync(join(tmpdir(), 'qmath-compat-base-'));
  try {
    const tarball = join(dir, 'base.tar');
    // `git archive` run in a subdirectory only archives paths below it, so run it from the top level.
    git(git(cwd, ['rev-parse', '--show-toplevel']), ['archive', '--format=tar', '-o', tarball, tree]);
    const extracted = join(dir, 'package');
    mkdirSync(extracted);
    execFileSync('tar', ['-xf', tarball, '-C', extracted]);
    symlinkSync(join(cwd, 'node_modules'), join(extracted, 'node_modules'), 'dir');
    return { snapshot: await loadSnapshot(extracted), commit };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
