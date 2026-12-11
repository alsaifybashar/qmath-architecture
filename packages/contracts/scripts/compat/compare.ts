import { compareEvents } from './events.js';
import { compareOpenApi } from './openapi.js';
import type { ContractSnapshot, Violation } from './types.js';

export function knownModules(...snapshots: readonly ContractSnapshot[]): string[] {
  const keys = new Set<string>();
  for (const snapshot of snapshots) {
    for (const key of Object.keys(snapshot.matrix)) keys.add(key);
    for (const name of Object.keys(snapshot.openapi)) if (name.endsWith('.yaml')) keys.add(name.slice(0, -'.yaml'.length));
  }
  keys.delete('shared');
  keys.delete('redocly');
  return [...keys].sort();
}

/** Breaking changes from `base` to `head`. `module` limits the check to that module's OpenAPI document and event detail-types. */
export function compareSnapshots(base: ContractSnapshot, head: ContractSnapshot, module?: string): Violation[] {
  if (module !== undefined && !knownModules(base, head).includes(module)) {
    throw new Error(`unknown module "${module}"; expected one of ${knownModules(base, head).join(', ')}`);
  }
  return [...compareOpenApi(base.openapi, head.openapi, module), ...compareEvents(base, head, module)];
}
