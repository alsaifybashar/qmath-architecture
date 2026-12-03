import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import openapiTS, { astToString } from 'openapi-typescript';

export const MODULES = [
  'auth', 'profile', 'content', 'exams', 'tutor', 'analytics',
  'adaptive', 'planner', 'notifications', 'gamification', 'billing', 'admin',
];

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'src', 'api', 'generated');
const header = '// Generated from packages/contracts/openapi by `pnpm run openapi:generate`. Do not edit.\n\n';

export async function render(module) {
  const ast = await openapiTS(pathToFileURL(join(here, `${module}.yaml`)), { alphabetize: true });
  return header + astToString(ast);
}

async function main() {
  const check = process.argv.includes('--check');
  await mkdir(outDir, { recursive: true });
  const stale = [];
  for (const module of MODULES) {
    const target = join(outDir, `${module}.ts`);
    const next = await render(module);
    if (check) {
      const current = await readFile(target, 'utf8').catch(() => null);
      if (current !== next) stale.push(`${module}.ts`);
    } else {
      await writeFile(target, next);
    }
  }
  if (stale.length > 0) {
    process.stderr.write(`Generated API types are stale: ${stale.join(', ')}. Run pnpm run openapi:generate.\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
