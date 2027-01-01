import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { accountMessages } from './messages';

const at = { path: '', search: '' };
vi.mock('next/navigation', () => ({ usePathname: () => at.path, useSearchParams: () => new URLSearchParams(at.search) }));
const { AuthSwitch } = await import('./auth-switch');

it.each([
  ['/en/sign-in', '', '/en/sign-up'],
  ['/en/sign-in', 'next=%2Fen%2Fcourses', '/en/sign-up?next=%2Fen%2Fcourses'],
  ['/en/sign-up', 'next=%2Fen%2Fcourses', '/en/sign-in?next=%2Fen%2Fcourses'],
  ['/en/check-email', '', '/en/sign-in'],
  ['/en/sign-in/mfa', 'next=%2Fen%2Fcourses', undefined],
  ['/en/setup-mfa', '', undefined],
])('%s?%s leads to %s', (path, search, href) => {
  Object.assign(at, { path, search });
  const html = renderToStaticMarkup(<AuthSwitch locale="en" m={accountMessages('en')} />);
  expect(/href="([^"]*)"/.exec(html)?.[1]).toBe(href);
});
