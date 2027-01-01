import { authAnswer, sessionAccessToken } from '@qmath/authz';
import { studentDetailsSchema, type StudentDetails } from '@qmath/modules/profile';
import { PATCH as patchMe } from '../../app/api/profile/v1/me/route';
import { readMe } from './profile-theme';
import { callRoute, sessionClient } from './session';

export const DETAIL_FIELDS = ['firstName', 'lastName', 'dateOfBirth', 'university', 'studyYear', 'program'] as const;

/** The student details in a submitted form, or undefined when one is missing or wrong. */
export function studentDetails(formData: FormData): StudentDetails | undefined {
  const fields = Object.fromEntries(DETAIL_FIELDS.map((name) => [name, String(formData.get(name) ?? '').replace(/\s+/g, ' ').trim()]));
  return studentDetailsSchema.safeParse({ ...fields, studyYear: Number(fields['studyYear']) }).data;
}

/**
 * Sign-up has no session, so the details wait in the Auth user. The first sign-in moves them to the profile, which is
 * the only place that keeps them. When that fails, the next sign-in tries again, or the student is asked for them, and
 * saving them clears the copy in Auth. Read from the session's own token: no call for the students who have none.
 */
export async function moveSignUpDetails(): Promise<void> {
  try {
    const client = await sessionClient();
    const [, claims = ''] = ((await sessionAccessToken(client)) ?? '').split('.');
    const { user_metadata: metadata } = JSON.parse(Buffer.from(claims, 'base64url').toString()) as { user_metadata?: { details?: unknown } };
    const details = metadata?.details;
    if (!details) return;
    const me = await readMe();
    if (me.status !== 200) return;
    // A stored name can be newer than what was typed at sign-up.
    if (!me.body?.['firstName'] && (await callRoute(patchMe, 'PATCH', '/api/profile/v1/me', details)).status !== 200) return;
    await authAnswer(client.auth.updateUser({ data: { details: null } }));
  } catch {
    // Signing in matters more; the profile page asks for what is missing.
  }
}
