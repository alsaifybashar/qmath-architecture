import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const token = vi.fn<() => Promise<string | undefined>>();
vi.mock('@qmath/authz', async (importOriginal) => ({ ...(await importOriginal<object>()), createSessionClient: () => ({}), sessionAccessToken: () => token() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [] }), headers: async () => new Headers() }));
const { default: HomePage } = await import('./page');

const render = async () => renderToStaticMarkup(await HomePage({ params: Promise.resolve({ locale: 'sv' }) }));

describe('home page', () => {
  it('shows one question with four answers to choose from, rendered as maths, and no sign-up offer before a right answer', async () => {
    const html = await render();
    expect(html).toContain('Prova en fråga');
    expect(html.match(/type="radio"/g)).toHaveLength(4);
    expect(html).toContain('<math');
    expect(html).not.toContain('katex-error');
    expect(html).not.toContain('Fortsätt lära dig');
  });

  it('leads a visitor to sign-up, sign-in and the courses, also when the session cannot be read', async () => {
    token.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('auth is down'));
    for (const html of [await render(), await render()]) {
      for (const path of ['sign-up', 'sign-in', 'courses']) expect(html).toContain(`href="/sv/${path}"`);
      expect(html).not.toContain('href="/sv/dashboard"');
      // The launch e2e finds this link by its name, so the closing button is called something else.
      expect(html.match(/>Skapa konto</g)).toHaveLength(1);
    }
  });

  it('leads a signed-in student to the dashboard only', async () => {
    token.mockResolvedValueOnce('access-token');
    expect(new Set((await render()).match(/href="[^"]*"/g))).toEqual(new Set(['href="/sv/dashboard"']));
  });
});
