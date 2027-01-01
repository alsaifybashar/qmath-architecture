import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./actions', () => ({ signInWithPassword: vi.fn(), signInWithProvider: vi.fn(), signUp: vi.fn(), requestPasswordReset: vi.fn(), resendConfirmation: vi.fn(), enrolTotp: vi.fn(), verifyTotp: vi.fn() }));
/** What a visitor reads, without the markup between the words. */
const words = (html: string) => html.replace(/<[^>]+>/g, '');
const { default: SignInPage } = await import('../../app/[locale]/(auth)/sign-in/page');
const { default: SignUpPage } = await import('../../app/[locale]/(auth)/sign-up/page');
const { default: AuthLinkErrorPage } = await import('../../app/[locale]/(auth)/auth-link-error/page');
const { default: ForgotPasswordPage } = await import('../../app/[locale]/(auth)/forgot-password/page');

afterEach(() => vi.unstubAllEnvs());

async function signInPage(authProviders: string | undefined) {
  vi.stubEnv('AUTH_PROVIDERS', authProviders);
  return renderToStaticMarkup(await SignInPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({}) }));
}

describe('a failed email link', () => {
  it('has a dedicated recovery screen with a way to get a new link', async () => {
    const html = renderToStaticMarkup(await AuthLinkErrorPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({ kind: 'confirmation' }) }));
    expect(html).toContain('The sign-in was not completed.');
    expect(html).toContain('id="resend-email"');
    expect(await signInPage(undefined)).toContain('/en/forgot-password');
    expect(renderToStaticMarkup(await ForgotPasswordPage({ params: Promise.resolve({ locale: 'en' }) }))).toContain('id="reset-email"');
    const recovery = renderToStaticMarkup(await AuthLinkErrorPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({ kind: 'reset' }) }));
    expect(recovery).toContain('id="reset-email"');
  });
});

describe('social sign-in on the sign-in page', () => {
  it.each([undefined, '', 'github'])('shows no provider and no heading for AUTH_PROVIDERS=%s', async (value) => {
    const html = await signInPage(value);
    expect(html).not.toMatch(/continue with/i);
    expect(html).not.toContain('qm-auth-or');
  });

  it('shows only the listed providers', async () => {
    const html = words(await signInPage('apple, google'));
    expect(html).toContain('Continue with Google');
    expect(html).toContain('Continue with Apple');
    expect(html).not.toContain('Continue with Microsoft');
  });
});

describe('signup page', () => {
  it('collects a display name and shows configured providers outside the adult-only pilot', async () => {
    vi.stubEnv('AUTH_PROVIDERS', 'google');
    const normal = renderToStaticMarkup(await SignUpPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({}) }));
    expect(normal).toContain('id="displayName"');
    expect(words(normal)).toContain('Continue with Google');
    expect(normal).toContain('name="intent" value="signup"');
    expect(normal).toContain('/en/terms');
    vi.stubEnv('FORMLA_SIGNUP_PILOT', '1');
    const pilot = renderToStaticMarkup(await SignUpPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({}) }));
    expect(pilot).toContain('name="adultConfirmed"');
    expect(words(pilot)).not.toContain('Continue with Google');
  });
});
