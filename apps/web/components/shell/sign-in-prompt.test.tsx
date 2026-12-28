import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/sv/exams/01J/result' }));
const { SignInPrompt, loadFailure } = await import('./sign-in-prompt');

describe('signed-out sections', () => {
  it('asks for sign-in only on a 401', () => {
    expect([401, 403, 500, 503, 0].map(loadFailure)).toEqual(['signedOut', 'failed', 'failed', 'failed', 'failed']);
  });

  it('links to sign-in with the current page as `next`, and to sign-up', () => {
    const html = renderToStaticMarkup(<SignInPrompt locale="sv" />);
    expect(html).toContain('href="/sv/sign-in?next=%2Fsv%2Fexams%2F01J%2Fresult"');
    expect(html).toContain('href="/sv/sign-up"');
  });

  it('shows the section\'s own message when it has one', () => {
    expect(renderToStaticMarkup(<SignInPrompt locale="sv" message="Logga in för att öva." />)).toContain('<p>Logga in för att öva.</p>');
  });

  it('shows Pip when it stands for a whole page, not inside a lesson or an exercise', () => {
    expect(renderToStaticMarkup(<SignInPrompt locale="en" />)).toContain('<svg');
    expect(renderToStaticMarkup(<SignInPrompt locale="en" message="Sign in to practise." />)).not.toContain('<svg');
  });
});
