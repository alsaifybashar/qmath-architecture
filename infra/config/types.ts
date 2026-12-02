import type { EDGE_REGION, PRIMARY_REGION } from './accounts.js';

export type EnvName = 'dev' | 'prod';

export const ENV_NAMES: readonly EnvName[] = ['dev', 'prod'];

export interface EnvDomains {
  readonly app: string;
  readonly admin: string;
  readonly auth: string;
  readonly authAdmin?: string;
  readonly originApi: string;
  readonly originAdminApi?: string;
}

export interface EnvConfig {
  readonly name: EnvName;
  readonly account: string;
  readonly region: typeof PRIMARY_REGION;
  readonly edgeRegion: typeof EDGE_REGION;
  readonly baseDomain: string;
  readonly domains: EnvDomains;
  readonly logRetentionDays: number;
  readonly codeSigning: 'warn' | 'enforce';
}
