import { ACCOUNTS, EDGE_REGION, PRIMARY_REGION } from './accounts.js';
import { BASE_DOMAIN } from './domain.js';
import type { EnvConfig } from './types.js';

export const devConfig: EnvConfig = {
  name: 'dev',
  account: ACCOUNTS.dev,
  region: PRIMARY_REGION,
  edgeRegion: EDGE_REGION,
  baseDomain: BASE_DOMAIN,
  domains: {
    app: `app.dev.${BASE_DOMAIN}`,
    admin: `admin.dev.${BASE_DOMAIN}`,
    auth: `auth.dev.${BASE_DOMAIN}`,
    originApi: `origin-api.dev.${BASE_DOMAIN}`,
  },
  logRetentionDays: 7,
  codeSigning: 'warn',
};
