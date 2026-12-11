import { isIP } from 'node:net';

export type AuditPhase = 'intent' | 'outcome';
export type AuditResult = 'SUCCESS' | 'FAILURE' | 'UNKNOWN';

/** Opaque IDs only (ADR-0018): a kind such as `job` or `user` and the entity's ID. */
export interface AuditTarget {
  type: string;
  id: string;
}

export interface AuditRowInput {
  auditId: string;
  phase: AuditPhase;
  requestId: string;
  /** The request's x-correlation-id. */
  correlationId: string;
  actorUserId: string;
  actorRoles: readonly string[];
  ipTruncated: string | null;
  aal: string;
  action: string;
  target: AuditTarget | undefined;
  reason: string | undefined;
  result: AuditResult | undefined;
  diff: Record<string, unknown> | undefined;
}

const MAPPED_V4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

function truncateV4(ip: string): string {
  const [a, b, c] = ip.split('.');
  return `${a}.${b}.${c}.0`;
}

function truncateV6(ip: string): string {
  const [head = '', tail] = ip.split('::');
  const groups = head === '' ? [] : head.split(':');
  const rest = tail === undefined || tail === '' ? [] : tail.split(':');
  const full = tail === undefined ? groups : [...groups, ...Array<string>(8 - groups.length - rest.length).fill('0'), ...rest];
  return `${full.slice(0, 3).map((g) => parseInt(g, 16).toString(16)).join(':')}::`;
}

/** IPv4 keeps /24, IPv6 keeps /48. Anything that is not an IP address is dropped, never stored. */
export function truncateIp(ip: string | undefined): string | null {
  const value = ip?.trim();
  if (value === undefined || value === '') return null;
  const mapped = MAPPED_V4.exec(value);
  const candidate = mapped?.[1] ?? value;
  switch (isIP(candidate)) {
    case 4:
      return truncateV4(candidate);
    case 6:
      return truncateV6(candidate);
    default:
      return null;
  }
}

/** The caller's address as the Vercel edge reports it. */
export function clientIp(headers: Record<string, string>): string | undefined {
  return headers['x-vercel-forwarded-for'] ?? headers['x-real-ip'] ?? headers['x-forwarded-for']?.split(',')[0];
}
