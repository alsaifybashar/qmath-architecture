import { problems } from '@qmath/server';
import type { AdminIdentity, Claims } from '@qmath/authz';
import type { AdminComponents } from '@qmath/contracts/api';

export type AdminMe = AdminComponents['schemas']['AdminIdentity'];

const MFA_METHODS: readonly string[] = ['totp', 'webauthn'];

/** The most recent second-factor entry in the token's `amr` claim. A session at `aal2` always has one. */
export function mfaMethodFromClaims(claims: Claims): AdminMe['mfaMethod'] {
  const amr = Array.isArray(claims['amr']) ? (claims['amr'] as unknown[]) : [];
  let latest: { method: AdminMe['mfaMethod']; at: number } | undefined;
  for (const entry of amr) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { method, timestamp } = entry as { method?: unknown; timestamp?: unknown };
    if (typeof method !== 'string' || !MFA_METHODS.includes(method)) continue;
    const at = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : 0;
    if (latest === undefined || at >= latest.at) latest = { method: method as AdminMe['mfaMethod'], at };
  }
  if (latest === undefined) throw problems.stepUpRequired();
  return latest.method;
}

export function toAdminMe(admin: AdminIdentity, claims: Claims): AdminMe {
  return { adminId: admin.adminId, groups: admin.groups, mfaMethod: mfaMethodFromClaims(claims) };
}
