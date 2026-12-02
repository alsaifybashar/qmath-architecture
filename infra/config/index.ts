import { devConfig } from './dev.js';
import { prodConfig } from './prod.js';
import { ENV_NAMES, type EnvConfig, type EnvName } from './types.js';

export * from './accounts.js';
export * from './types.js';
export { devConfig, prodConfig };

const CONFIGS: Readonly<Record<EnvName, EnvConfig>> = { dev: devConfig, prod: prodConfig };

export function isEnvName(value: string): value is EnvName {
  return (ENV_NAMES as readonly string[]).includes(value);
}

export function getEnvConfig(name: string): EnvConfig {
  if (!isEnvName(name)) {
    throw new Error(`Unknown environment "${name}"; expected one of: ${ENV_NAMES.join(', ')}`);
  }
  return CONFIGS[name];
}

export function resolveEnvConfigs(selection: string | undefined): readonly EnvConfig[] {
  if (selection === undefined || selection === '' || selection === 'all') {
    return ENV_NAMES.map(getEnvConfig);
  }
  return [getEnvConfig(selection)];
}
