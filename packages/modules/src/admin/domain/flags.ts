import { problems } from '@qmath/server';
import type { ValidationIssue } from '@qmath/server';
import type { AdminComponents } from '@qmath/contracts/api';

export type Flag = AdminComponents['schemas']['Flag'];
export type FlagWrite = AdminComponents['schemas']['FlagWrite'];

export interface FlagRow {
  flag_id: string;
  key: string;
  enabled: boolean;
  version: number;
  updated_at: Date | string;
}

const FLAG_KEY = /^[a-z0-9][a-z0-9._-]*$/;

/** The `flagKey` path parameter of admin.yaml: 1 to 64 characters of `[a-z0-9._-]`, starting with a letter or digit. */
export function parseFlagKey(raw: string | undefined): string {
  if (raw === undefined || raw.length < 1 || raw.length > 64 || !FLAG_KEY.test(raw)) {
    throw problems.validationFailed([{ path: 'flagKey', message: 'Must be 1 to 64 characters of a-z 0-9 . _ -, starting with a letter or digit' }]);
  }
  return raw;
}

/** An object body with no keys outside `allowed`: the contract schemas set `additionalProperties: false`. */
export function asStrictObject(body: unknown, allowed: readonly string[], issues: ValidationIssue[]): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    issues.push({ path: '', message: 'Body must be a JSON object' });
    return {};
  }
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) issues.push({ path: key, message: 'Unknown field' });
  }
  return body as Record<string, unknown>;
}

/** `PUT /v1/flags/{flagKey}` body (admin.yaml FlagWrite). */
export function parseFlagWrite(body: unknown): FlagWrite {
  const issues: ValidationIssue[] = [];
  const object = asStrictObject(body, ['enabled'], issues);
  if (typeof object['enabled'] !== 'boolean') issues.push({ path: 'enabled', message: 'Required boolean' });
  if (issues.length > 0) throw problems.validationFailed(issues);
  return { enabled: object['enabled'] as boolean };
}

export function toFlag(row: FlagRow): Flag {
  return { flagKey: row.key, enabled: row.enabled, updatedAt: new Date(row.updated_at).toISOString() };
}
