import { ACCOUNTS, EDGE_REGION, PRIMARY_REGION } from './accounts.js';
import { BASE_DOMAIN } from './domain.js';
import type { EnvConfig } from './types.js';

export const prodConfig: EnvConfig = {
  name: 'prod',
  account: ACCOUNTS.prod,
  region: PRIMARY_REGION,
  edgeRegion: EDGE_REGION,
  baseDomain: BASE_DOMAIN,
  domains: {
    app: `app.${BASE_DOMAIN}`,
    admin: `admin.${BASE_DOMAIN}`,
    auth: `auth.${BASE_DOMAIN}`,
    authAdmin: `auth-admin.${BASE_DOMAIN}`,
    originApi: `origin-api.${BASE_DOMAIN}`,
    originAdminApi: `origin-admin-api.${BASE_DOMAIN}`,
  },
  logRetentionDays: 30,
  codeSigning: 'enforce',
};
