import type { GamificationComponents } from '@qmath/contracts/api';
import { problems } from '@qmath/server';
import { z } from 'zod';
import type { Campus } from './campus.js';

export type Presence = GamificationComponents['schemas']['Presence'];

/** "Now": a page reports every 5 minutes, so one report may be lost. */
export const PRESENT_MS = 10 * 60_000;
const SMALLEST = 10;
const STEP = 5;

/** 0 stands for "fewer than 10". The rest is rounded down, so that one student who comes or goes is rarely seen (ADR-0070). */
export const blur = (count: number): number => (count < SMALLEST ? 0 : count - (count % STEP));

const reportSchema = z.strictObject({ courseId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/) });
const sharingSchema = z.strictObject({ share: z.boolean(), policyVersion: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,31}$/) });

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return result.data;
}
export const parseReport = (input: unknown) => parse(reportSchema, input);
export const parseSharing = (input: unknown) => parse(sharingSchema, input);

export function toPresence(rows: readonly { campus: string | null; students: number }[], sharing: boolean, campus: Campus | undefined): Presence {
  return {
    others: blur(rows.reduce((sum, r) => sum + r.students, 0)),
    campuses: rows
      .flatMap((r) => (r.campus !== null && blur(r.students) > 0 ? [{ campus: r.campus as Campus, students: blur(r.students) }] : []))
      .sort((a, b) => b.students - a.students || a.campus.localeCompare(b.campus)),
    sharing,
    ...(campus ? { campus } : {}),
  };
}
