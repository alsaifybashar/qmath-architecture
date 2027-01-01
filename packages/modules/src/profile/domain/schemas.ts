import { z } from 'zod';

/** Request bodies from openapi/profile.yaml, strict like the contract (`additionalProperties: false`). */
const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'must be an IANA time zone');

/** What a student tells us when they create an account. `studyYear` 6 is year 6 or later. */
export const studentDetailsSchema = z.strictObject({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  dateOfBirth: z.iso.date().refine((d) => d >= '1900-01-01' && d <= new Date().toISOString().slice(0, 10), 'must be a past date'),
  university: z.string().trim().min(1).max(120),
  studyYear: z.int().min(1).max(6),
  program: z.string().trim().min(1).max(120),
});

export type StudentDetails = z.infer<typeof studentDetailsSchema>;

export const profileUpdateSchema = z
  .strictObject({
    displayName: z.string().trim().min(1).max(80),
    ...studentDetailsSchema.shape,
    locale: z.enum(['en', 'sv']),
    timezone,
    theme: z.enum(['light', 'dark', 'system']),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required');

export const consentUpdateSchema = z.strictObject({
  analytics: z.boolean(),
  deviceSignals: z.boolean(),
  marketingEmail: z.boolean(),
  // The event's versionTag (events.md): it travels on user.consent.changed.
  policyVersion: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,63}$/),
  bannerHash: z.string().min(1).max(128),
});

export const erasureRequestSchema = z.strictObject({ confirm: z.literal('DELETE') });

export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;
export type ConsentUpdate = z.infer<typeof consentUpdateSchema>;

/** The user.updated `changed` values; theme is UI-only and emits no event. */
export const EVENT_FIELDS = ['displayName', 'locale', 'timezone'] as const;

/** Self-service erasure grace (events.md §6.1). */
export const ERASURE_GRACE_DAYS = 7;
