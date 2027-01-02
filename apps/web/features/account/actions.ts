'use server';

import { safeNextPath } from '@qmath/authz';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { POST as postExport } from '../../app/api/profile/v1/me/exports/route';
import { DELETE as deleteMe, PATCH as patchMe } from '../../app/api/profile/v1/me/route';
import { THEMES } from '../../design/theme';
import { isLocale, type Locale } from '../../i18n/config';
import type { ResultKey } from './messages';
import { DETAIL_FIELDS, moveSignUpDetails, studentDetails } from './details';
import { applySavedTheme, setThemeCookie, shownTheme } from './profile-theme';
import { enabledProviders } from './providers';
import { accountPath, callRoute, completeProfilePath, formLocale, homePath, mailLink, postAuthPath, requireSignedIn, sessionClient, setupMfaPath, signInPath } from './session';

export interface ActionState {
  result?: ResultKey;
  /** Substituted for `{detail}` in the result message. */
  detail?: string;
}

export interface TotpEnrolment {
  factorId?: string;
  qrCode?: string;
  secret?: string;
  failed?: boolean;
}

const MIN_PASSWORD = 12;
const TOTP_CODE = /^\d{6}$/;

const text = (formData: FormData, name: string) => String(formData.get(name) ?? '').trim();
const failure = (status: number): ActionState => ({ result: status === 503 ? 'unavailable' : 'failed' });

/** Next accepts a Server Action only when Origin matches the host, so this is the app's own origin. */
async function callbackUrl(next: string): Promise<string | undefined> {
  const origin = (await headers()).get('origin');
  return origin === null ? undefined : `${origin}/auth/callback?next=${encodeURIComponent(next)}`;
}

const signupWelcome = (locale: Locale, requested?: string) => setupMfaPath(locale, safeNextPath(requested, homePath(locale)));

function passwordProblem(formData: FormData): ActionState | undefined {
  const password = String(formData.get('password') ?? '');
  if (password.length < MIN_PASSWORD) return { result: 'passwordTooShort' };
  return formData.get('repeat') === password ? undefined : { result: 'passwordsDiffer' };
}

export async function signInWithPassword(_: ActionState, formData: FormData): Promise<ActionState> {
  const locale = formLocale(formData);
  const { error } = await (await sessionClient()).auth.signInWithPassword({ email: text(formData, 'email'), password: String(formData.get('password') ?? '') });
  if (error !== null) return { result: 'signInFailed' };
  await moveSignUpDetails();
  await applySavedTheme();
  redirect(postAuthPath(locale, safeNextPath(text(formData, 'next'), homePath(locale))));
}

/** Microsoft personal accounts use Supabase's `azure` provider, which needs the `email` scope. */
export async function signInWithProvider(_: ActionState, formData: FormData): Promise<ActionState> {
  const locale = formLocale(formData);
  const provider = enabledProviders().find((p) => p === formData.get('provider'));
  const redirectTo = await callbackUrl(postAuthPath(locale, safeNextPath(text(formData, 'next'), homePath(locale))));
  if (provider === undefined || redirectTo === undefined) return { result: 'signInFailed' };
  const { data, error } = await (await sessionClient()).auth.signInWithOAuth({
    provider,
    options: { redirectTo, skipBrowserRedirect: true, ...(provider === 'azure' ? { scopes: 'email' } : {}) },
  });
  if (error !== null || !data.url) return { result: 'signInFailed' };
  redirect(data.url);
}

/** Supabase answers an address that already has an account like a new one, so the form does not reveal who has one. */
export async function signUp(_: ActionState, formData: FormData): Promise<ActionState> {
  const problem = passwordProblem(formData);
  if (problem !== undefined) return problem;
  const password = String(formData.get('password'));
  const details = studentDetails(formData);
  if (details === undefined) return { result: 'detailsInvalid' };
  const locale = formLocale(formData);
  const emailRedirectTo = await callbackUrl(postAuthPath(locale, signupWelcome(locale, text(formData, 'next'))));
  if (emailRedirectTo === undefined) return { result: 'failed' };
  const { error } = await mailLink((auth) => auth.signUp({ email: text(formData, 'email'), password, options: { emailRedirectTo, data: { locale, displayName: details.firstName, details } } }));
  if (error === null) {
    const next = text(formData, 'next');
    redirect(`/${locale}/check-email${next ? `?next=${encodeURIComponent(safeNextPath(next, homePath(locale)))}` : ''}`);
  }
  return { result: error.code === 'weak_password' ? 'passwordTooShort' : 'failed' };
}

/** The same answer whatever happens: an error can only mean that the address has an account waiting for confirmation. */
export async function resendConfirmation(_: ActionState, formData: FormData): Promise<ActionState> {
  const locale = formLocale(formData);
  const emailRedirectTo = await callbackUrl(postAuthPath(locale, signupWelcome(locale, text(formData, 'next'))));
  if (emailRedirectTo !== undefined) await mailLink((auth) => auth.resend({ type: 'signup', email: text(formData, 'email'), options: { emailRedirectTo } }));
  return { result: 'confirmationSent' };
}

/** The same answer whether or not the address has an account. The link signs in and opens the password form. */
export async function requestPasswordReset(_: ActionState, formData: FormData): Promise<ActionState> {
  const redirectTo = await callbackUrl(`/${formLocale(formData)}/reset-password`);
  if (redirectTo !== undefined) await mailLink((auth) => auth.resetPasswordForEmail(text(formData, 'email'), { redirectTo }));
  return { result: 'resetSent' };
}

export async function changePassword(_: ActionState, formData: FormData): Promise<ActionState> {
  const locale = formLocale(formData);
  await requireSignedIn(locale, formData.get('recovery') === '1' ? `/${locale}/reset-password` : accountPath(locale));
  const problem = passwordProblem(formData);
  if (problem !== undefined) return problem;
  const { error } = await (await sessionClient()).auth.updateUser({ password: String(formData.get('password')) });
  if (error === null) return { result: 'passwordChanged' };
  return { result: error.code === 'weak_password' ? 'passwordTooShort' : 'failed' };
}

/** Verifies a code for the session's own factor (sign-in step or new enrolment); success lifts the session to `aal2`. */
export async function verifyTotp(_: ActionState, formData: FormData): Promise<ActionState> {
  const locale = formLocale(formData);
  const factorId = text(formData, 'factorId');
  const code = text(formData, 'code').replace(/\s/g, '');
  if (factorId === '' || !TOTP_CODE.test(code)) return { result: 'codeRejected' };
  const { error } = await (await sessionClient()).auth.mfa.challengeAndVerify({ factorId, code });
  if (error !== null) return { result: 'codeRejected' };
  redirect(safeNextPath(text(formData, 'next'), homePath(locale)));
}

/** New provider accounts, and accounts from before the sign-up form asked for them, give their details before entering the app. */
export async function completeProfile(_: ActionState, formData: FormData): Promise<ActionState> {
  const locale = formLocale(formData);
  const next = safeNextPath(text(formData, 'next'), homePath(locale));
  await requireSignedIn(locale, completeProfilePath(locale, next));
  const details = studentDetails(formData);
  if (details === undefined) return { result: 'detailsInvalid' };
  const { status } = await callRoute(patchMe, 'PATCH', '/api/profile/v1/me', { ...details, displayName: text(formData, 'displayName') || details.firstName });
  if (status !== 200) return failure(status);
  await moveSignUpDetails();
  // A new provider account lacks these details, so this is where it is offered MFA.
  redirect(next.startsWith(`/${locale}/setup-mfa`) ? next : setupMfaPath(locale, next));
}

/** Starts enrolment on a button press, never on render, so a reload cannot replace a factor already scanned. */
export async function enrolTotp(locale: Locale): Promise<TotpEnrolment> {
  await requireSignedIn(locale);
  const { auth } = await sessionClient();
  const { data: factors, error: listError } = await auth.mfa.listFactors();
  if (listError !== null) return { failed: true };
  // An unverified factor from an earlier attempt would block a new one.
  for (const stale of factors.all.filter((f) => f.factor_type === 'totp' && f.status === 'unverified')) {
    await auth.mfa.unenroll({ factorId: stale.id });
  }
  const { data, error } = await auth.mfa.enroll({ factorType: 'totp' });
  if (error !== null) return { failed: true };
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

export async function removeTotp(_: ActionState, formData: FormData): Promise<ActionState> {
  await requireSignedIn(formLocale(formData));
  const { auth } = await sessionClient();
  const { error } = await auth.mfa.unenroll({ factorId: text(formData, 'factorId') });
  if (error !== null) return { result: 'failed' };
  redirect(accountPath(formLocale(formData)));
}

export async function saveProfile(_: ActionState, formData: FormData): Promise<ActionState> {
  const locale = formLocale(formData);
  await requireSignedIn(locale);
  const displayName = text(formData, 'displayName');
  if (displayName === '' && formData.get('displayName')) return { result: 'nameBlank' };
  // All or none: an older account can save its theme without giving them.
  const details = DETAIL_FIELDS.some((name) => text(formData, name) !== '') ? studentDetails(formData) : {};
  if (details === undefined) return { result: 'detailsInvalid' };
  const language = text(formData, 'language');
  // The form shows this browser's theme, which can differ from the stored one: only a changed choice is the student's.
  const shown = await shownTheme();
  const theme = THEMES.find((t) => t === text(formData, 'theme') && t !== shown);
  const update = {
    ...(displayName === '' ? {} : { displayName }),
    ...details,
    locale: language,
    timezone: text(formData, 'timezone'),
    ...(theme === undefined ? {} : { theme }),
  };
  const { status } = await callRoute(patchMe, 'PATCH', '/api/profile/v1/me', update);
  if (status !== 200) return failure(status);
  await moveSignUpDetails();
  if (theme !== undefined) await setThemeCookie(theme);
  if (isLocale(language) && language !== locale) redirect(`${accountPath(language)}?saved=1`);
  revalidatePath(accountPath(locale));
  return { result: 'saved' };
}

/**
 * `DELETE /api/profile/v1/me` needs a sign-in in the last 5 minutes: on `REAUTH_REQUIRED` the student signs in again
 * and comes back here. On success the auth user is already banned, so the local session is cleared too.
 */
export async function deleteAccount(_: ActionState, formData: FormData): Promise<ActionState> {
  const locale = formLocale(formData);
  if (text(formData, 'confirm') !== 'DELETE') return { result: 'confirmMismatch' };
  await requireSignedIn(locale);
  const { status, body } = await callRoute(deleteMe, 'DELETE', '/api/profile/v1/me', { confirm: 'DELETE' });
  if (status === 401) redirect(`${signInPath(locale, accountPath(locale))}${body?.['code'] === 'REAUTH_REQUIRED' ? '&reauth=1' : ''}`);
  if (status !== 202 || typeof body?.['executeAt'] !== 'string') return failure(status);
  await (await sessionClient()).auth.signOut({ scope: 'local' });
  const detail = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(body['executeAt']));
  return { result: 'deletionScheduled', detail };
}

export interface ExportRequestState extends ActionState {
  exportRequestId?: string;
}

/**
 * `POST /api/profile/v1/me/exports` needs a sign-in in the last 5 minutes, like account deletion: on `REAUTH_REQUIRED`
 * the student signs in again and comes back here. A 429 means an export is already pending or processing.
 */
export async function requestDataExport(_: ExportRequestState, formData: FormData): Promise<ExportRequestState> {
  const locale = formLocale(formData);
  await requireSignedIn(locale);
  const { status, body } = await callRoute(postExport, 'POST', '/api/profile/v1/me/exports');
  if (status === 401) redirect(`${signInPath(locale, accountPath(locale))}${body?.['code'] === 'REAUTH_REQUIRED' ? '&reauth=1' : ''}`);
  if (status === 429) return { result: 'exportInProgress' };
  if (status !== 202 || typeof body?.['exportRequestId'] !== 'string') return failure(status);
  return { result: 'exportRequested', exportRequestId: body['exportRequestId'] };
}
