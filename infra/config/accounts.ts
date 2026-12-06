// Verified from the management account with organizations:ListAccounts on 2026-12-06.
export const ORGANIZATION_ID = 'o-cvgi7a46ul';

// ADR-0001/ADR-0039 accounts that are not yet created in the organization (ADR-0042). The marker is
// not an account ID, so synth works but any deploy or bootstrap aimed at these accounts fails.
export const NOT_CREATED_PREFIX = 'NOT-CREATED-';

export const ACCOUNTS = {
  management: '863251547407',
  security: `${NOT_CREATED_PREFIX}qmath-security`,
  dev: '379161608901',
  prod: `${NOT_CREATED_PREFIX}qmath-prod`,
  recovery: `${NOT_CREATED_PREFIX}qmath-recovery`,
} as const;

export type AccountName = keyof typeof ACCOUNTS;

// Member account with no role in ADR-0001/ADR-0039; closed once Identity Center no longer
// depends on it (ADR-0042).
export const OTHER_ACCOUNTS = {
  identityDelegatedAdmin: '537388953449',
} as const;

// The current instance, home region us-east-1. ADR-0042 replaces it with an eu-north-1 instance;
// update these values when docs/operations/org-bootstrap.md step 3 is done.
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
