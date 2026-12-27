import { z } from 'zod';
import { defineEvents } from '../define.js';
import { GDPR_PARTICIPANT_MODULES } from '../modules.js';
import { code, count, locale, opaqueId, s3Key, timestamp, userId, versionTag } from '../primitives.js';

const requestedBy = z.enum(['self', 'admin']);
const gdprModule = z.enum(GDPR_PARTICIPANT_MODULES);

const userModeration = z.strictObject({
  userId,
  reasonCode: code,
  actor: opaqueId,
});

export const profileEvents = defineEvents({
  'user.created': {
    sources: ['profile'],
    data: z.strictObject({
      userId,
      locale,
      signUpMethod: z.enum(['email', 'google', 'microsoft', 'apple']),
      createdAt: timestamp,
    }),
  },
  'user.updated': {
    sources: ['profile'],
    data: z.strictObject({
      userId,
      changed: z.array(z.enum(['locale', 'timezone', 'displayName'])).min(1).max(3),
    }),
  },
  'user.consent.changed': {
    sources: ['profile'],
    data: z.strictObject({
      userId,
      analytics: z.boolean(),
      deviceSignals: z.boolean(),
      marketingEmail: z.boolean(),
      policyVersion: versionTag,
    }),
  },
  'user.suspended': { sources: ['profile'], data: userModeration },
  'user.reinstated': { sources: ['profile'], data: userModeration },
  'user.deletion.requested': {
    sources: ['profile'],
    data: z.strictObject({
      userId,
      erasureRequestId: opaqueId,
      requestedBy,
      executeAt: timestamp,
    }),
  },
  'user.deletion.cancelled': {
    sources: ['profile'],
    data: z.strictObject({
      userId,
      erasureRequestId: opaqueId,
      actor: opaqueId,
    }),
  },
  'user.deleted': {
    sources: ['profile'],
    data: z.strictObject({
      userId,
      erasureRequestId: opaqueId,
      requestedBy,
      requestedAt: timestamp,
    }),
  },
  'gdpr.erasure.completed': {
    sources: GDPR_PARTICIPANT_MODULES,
    data: z.strictObject({
      erasureRequestId: opaqueId,
      userId,
      module: gdprModule,
      deletedCounts: z.record(code, count),
    }),
  },
  'user.erasure.finalized': {
    sources: ['profile'],
    data: z.strictObject({
      erasureRequestId: opaqueId,
      userId,
      finalizedAt: timestamp,
    }),
  },
  'user.export.requested': {
    sources: ['profile'],
    data: z.strictObject({ exportRequestId: opaqueId, userId }),
  },
  'gdpr.export.part.ready': {
    sources: GDPR_PARTICIPANT_MODULES,
    data: z.strictObject({
      exportRequestId: opaqueId,
      module: gdprModule,
      s3Key,
      bytes: count,
    }),
  },
  'user.export.ready': {
    sources: ['profile'],
    data: z.strictObject({ exportRequestId: opaqueId, userId, expiresAt: timestamp }),
  },
  'user.inactivity.warned': {
    sources: ['profile'],
    data: z.strictObject({ userId, erasureStartsAt: timestamp }),
  },
});
