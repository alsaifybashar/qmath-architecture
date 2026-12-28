import { z } from 'zod';

/** The level of an exercise (LRN-57). */
export const DIFFICULTY_LEVELS = ['easy', 'medium', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTY_LEVELS)[number];

/** Crockford base32 ULID. `userId` is always the internal `qmathUserId` (ADR-0026). */
export const ulid = z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/, 'must be a ULID');
export const userId = ulid;

/** Opaque identifier: no whitespace, so it cannot carry free text. */
export const opaqueId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,127}$/, 'must be an opaque id');

/** Short machine token (reason codes, item types, tags). No whitespace, so no free text. */
export const code = z.string().regex(/^[A-Za-z][A-Za-z0-9_.:+-]{0,63}$/, 'must be a machine code');

/** Version label such as a prompt or policy version. */
export const versionTag = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,63}$/, 'must be a version tag');

/** RFC 3339 UTC timestamp (trailing `Z`, no offset). */
export const timestamp = z.iso.datetime();

export const calendarDate = z.iso.date();

/** `YYYY-MM` billing/spend month. */
export const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must be YYYY-MM');

export const locale = z.enum(['en', 'sv']);

export const tier = z.enum(['free', 'premium']);

/** S3 object key referencing a large or sensitive blob. */
export const s3Key = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[^/\s]\S*$/, 'must be a relative S3 key without whitespace');

export const count = z.int().nonnegative();
export const positiveCount = z.int().positive();
export const amount = z.number().nonnegative().finite();
export const unitInterval = z.number().min(0).max(1);

export const topicIds = z.array(opaqueId).max(50);
