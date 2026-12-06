// Verified from the management account with organizations:ListAccounts on 2026-12-06.
export const ORGANIZATION_ID = 'o-cvgi7a46ul';

// ADR-0001/ADR-0039 accounts that are not yet created in the organization. The marker is not an
// account ID, so synth works but any deploy or bootstrap aimed at these accounts fails.
export const NOT_CREATED_PREFIX = 'NOT-CREATED-';

export const ACCOUNTS = {
  management: '863251547407',
  security: `${NOT_CREATED_PREFIX}qmath-security`,
  dev: `${NOT_CREATED_PREFIX}qmath-dev`,
  prod: `${NOT_CREATED_PREFIX}qmath-prod`,
  recovery: `${NOT_CREATED_PREFIX}qmath-recovery`,
} as const;

export type AccountName = keyof typeof ACCOUNTS;

// Member accounts that exist but have no role in ADR-0001/ADR-0039 yet.
export const OTHER_ACCOUNTS = {
  identityDelegatedAdmin: '537388953449',
  minimumDelightfulProduct: '379161608901',
} as const;

// Owned by the management account; delegated admin is OTHER_ACCOUNTS.identityDelegatedAdmin.
// Permission sets are not enabled on this instance. Home region is us-east-1, not eu-north-1 as
// README §3.2 expects.
export const IDENTITY_CENTER = {
  instanceArn: 'arn:aws:sso:::instance/ssoins-7223c62d221f37d7',
  identityStoreId: '4448c4f8-20a1-70dc-0d4b-295ed2c63b00',
  homeRegion: 'us-east-1',
} as const;

export function isCreated(account: string): boolean {
  return /^\d{12}$/.test(account);
}

export const PRIMARY_REGION = 'eu-north-1';
export const EDGE_REGION = 'us-east-1';
