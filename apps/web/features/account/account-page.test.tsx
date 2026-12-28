import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

let displayName: string;
vi.mock('./session', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requireSignedIn: async () => undefined,
  sessionClient: async () => ({ auth: { mfa: { listFactors: async () => ({ data: { totp: [] } }) } } }),
  callRoute: async () => ({ status: 200, body: { displayName, locale: 'en', timezone: 'UTC', theme: 'system' } }),
}));
vi.mock('./profile-theme', () => ({ shownTheme: async () => 'dark' }));
vi.mock('./actions', () => ({ changePassword: vi.fn(), deleteAccount: vi.fn(), removeTotp: vi.fn(), saveProfile: vi.fn(), enrolTotp: vi.fn(), verifyTotp: vi.fn(), requestDataExport: vi.fn() }));
vi.mock('../../app/api/profile/v1/me/route', () => ({ GET: undefined }));
vi.mock('../../app/api/profile/v1/me/exports/route', () => ({ GET: undefined }));
const { default: AccountPage } = await import('../../app/[locale]/(app)/account/page');

it.each([
  ['', false],
  ['Test', true],
])('with the stored name "%s", an empty name field stops the save: %s', async (stored, required) => {
  displayName = stored;
  const html = renderToStaticMarkup(await AccountPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({}) }));
  expect(html.match(/<input id="displayName"[^>]*>/)?.[0].includes('required')).toBe(required);
});
