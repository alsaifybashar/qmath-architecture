import { ProblemError, parsePageParams, problems } from '@qmath/server';
import type { PageParams, ValidationIssue } from '@qmath/server';

const TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export interface AuditFilter {
  actor?: string;
  targetType?: string;
  targetId?: string;
  action?: string;
  from?: string;
  to?: string;
}

/** Unknown query parameters and repeated ones are rejected, as the contract lists every parameter. */
export function checkParams(params: URLSearchParams, allowed: readonly string[], issues: ValidationIssue[]): void {
  for (const name of new Set(params.keys())) {
    if (!allowed.includes(name)) issues.push({ path: name, message: 'Unknown query parameter' });
    else if (params.getAll(name).length > 1) issues.push({ path: name, message: 'Given more than once' });
  }
}

export function assertNoQuery(params: URLSearchParams): void {
  const issues: ValidationIssue[] = [];
  checkParams(params, [], issues);
  if (issues.length > 0) throw problems.validationFailed(issues);
}

export function parseJobId(raw: string | undefined): string {
  if (raw === undefined || raw.length < 1 || raw.length > 64) {
    throw problems.validationFailed([{ path: 'jobId', message: 'Must be 1 to 64 characters' }]);
  }
  return raw;
}

function timestamp(value: string): string | undefined {
  return RFC3339.test(value) && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : undefined;
}

/** `GET /v1/audit` query (admin.yaml queryAudit): filters plus `cursor` and `limit`. The cursor keys on `seq`. */
export function parseAuditQuery(params: URLSearchParams): { filter: AuditFilter; page: PageParams & { cursor: { seq: number } | undefined } } {
  const issues: ValidationIssue[] = [];
  checkParams(params, ['actor', 'target', 'action', 'from', 'to', 'cursor', 'limit'], issues);
  const filter: AuditFilter = {};
  const token = (name: 'actor' | 'action'): void => {
    const value = params.get(name);
    if (value === null) return;
    if (TOKEN.test(value)) filter[name] = value;
    else issues.push({ path: name, message: 'Must be 1 to 64 characters of A-Z a-z 0-9 _ . : -' });
  };
  token('actor');
  token('action');
  const target = params.get('target');
  if (target !== null) {
    const [type, id] = target.includes(':') ? [target.slice(0, target.indexOf(':')), target.slice(target.indexOf(':') + 1)] : [undefined, target];
    if (TOKEN.test(id) && (type === undefined || TOKEN.test(type))) {
      filter.targetId = id;
      if (type !== undefined) filter.targetType = type;
    } else issues.push({ path: 'target', message: 'Must be an ID or <type>:<id>' });
  }
  for (const name of ['from', 'to'] as const) {
    const value = params.get(name);
    if (value === null) continue;
    const parsed = timestamp(value);
    if (parsed === undefined) issues.push({ path: name, message: 'Must be an RFC 3339 timestamp' });
    else filter[name] = parsed;
  }
  if (filter.from !== undefined && filter.to !== undefined && filter.from > filter.to) {
    issues.push({ path: 'from', message: 'Must not be after to' });
  }
  let page: PageParams = { cursor: undefined, limit: 20 };
  try {
    page = parsePageParams(params);
  } catch (error) {
    if (!(error instanceof ProblemError)) throw error;
    issues.push(...((error.extra?.['errors'] as ValidationIssue[] | undefined) ?? []));
  }
  const seq = page.cursor?.['seq'];
  if (page.cursor !== undefined && !(typeof seq === 'number' && Number.isInteger(seq) && seq > 0)) {
    issues.push({ path: 'cursor', message: 'Invalid cursor' });
  }
  if (issues.length > 0) throw problems.validationFailed(issues);
  return { filter, page: { limit: page.limit, cursor: typeof seq === 'number' ? { seq } : undefined } };
}
