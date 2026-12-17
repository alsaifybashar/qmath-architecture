import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compareSnapshots } from './compare.js';
import { loadBaseSnapshot, loadSnapshot } from './snapshot.js';
import type { Violation } from './types.js';

const USAGE = `Usage: pnpm --filter @qmath/contracts run compat [--base <git-ref>] [--module <key>]

Fails when the OpenAPI documents or event schemas changed in a breaking way compared with the base ref
(default origin/main). --module limits the check to one module's OpenAPI document and the event
detail-types it publishes or consumes (events.md §5).
`;

const out = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

export function formatReport(violations: readonly Violation[], base: string, module?: string): string {
  const scope = module === undefined ? 'all contracts' : `module ${module}`;
  if (violations.length === 0) return `contract compatibility: no breaking changes in ${scope} against ${base}`;
  const lines = violations.map((v) => `  [${v.kind}] ${v.location}: ${v.message}`);
  return [
    `contract compatibility: ${violations.length} breaking change(s) in ${scope} against ${base}`,
    ...lines,
    'Breaking events need a new `.v2` detail-type and breaking routes a new path version (events.md §1, api.md §2.6). Pre-launch, a route, property or enum value (`x-deprecated-values`) marked deprecated in the base may be removed (api.md §2.6).',
  ].join('\n');
}

export async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv.filter((arg) => arg !== '--'),
    options: {
      base: { type: 'string', default: 'origin/main' },
      module: { type: 'string' },
      'package-dir': { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    out(USAGE);
    return 0;
  }
  const packageDir = resolve(values['package-dir'] ?? resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
  const base = await loadBaseSnapshot(packageDir, values.base);
  const head = await loadSnapshot(packageDir);
  const violations = compareSnapshots(base.snapshot, head, values.module);
  out(formatReport(violations, `${values.base} (${base.commit.slice(0, 12)})`, values.module));
  return violations.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`compat: ${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
      process.exitCode = 2;
    },
  );
}
