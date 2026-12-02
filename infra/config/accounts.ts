export const ORGANIZATION_ID = 'o-v85a9fz81u';

export const ACCOUNTS = {
  management: '598373965627',
  security: '698448790972',
  dev: '117545859546',
  prod: '714856392867',
  recovery: '756721308025',
} as const;

export type AccountName = keyof typeof ACCOUNTS;

export const PRIMARY_REGION = 'eu-north-1';
export const EDGE_REGION = 'us-east-1';
