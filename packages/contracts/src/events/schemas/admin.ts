import { z } from 'zod';
import { defineEvents } from '../define.js';
import { MODULES } from '../modules.js';
import { code, timestamp, versionTag } from '../primitives.js';

export const adminAndPlatformEvents = defineEvents({
  'config.deployed': {
    sources: ['admin'],
    data: z.strictObject({
      profile: z.enum(['feature-flags', 'maintenance', 'ai-limits']),
      version: versionTag,
      modulesInMaintenance: z.array(z.enum(MODULES)).max(MODULES.length),
    }),
  },
  'platform.deployment.completed': {
    sources: ['platform'],
    data: z.strictObject({
      module: code,
      env: code,
      sha: z.string().regex(/^[0-9a-f]{7,40}$/, 'must be a git SHA'),
      startedAt: timestamp,
      finishedAt: timestamp,
      result: code,
    }),
  },
});
