import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const token = vi.fn<() => Promise<string | undefined>>();
vi.mock('@qmath/authz', async (importOriginal) => ({ ...(await importOriginal<object>()), createSessionClient: () => ({}), sessionAccessToken: () => token() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [] }), headers: async () => new Headers() }));
const { default: HomePage } = await import('./page');

const render = async () => renderToStaticMarkup(await HomePage({ params: Promise.resolve({ locale: 'sv' }) }));

describe('home page', () => {
  it('shows the sample exercise as one labelled picture, with nothing to operate', async () => {
    const html = await render();
    expect(html).toContain('role="img" aria-label="Exempel på en övning');
    expect(html).not.toMatch(/<(input|button|form)/);
    expect(html).not.toContain('katex-error');
  });

  it('leads a visitor to sign-up, sign-in and the courses, also when the session cannot be read', async () => {
    token.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('auth is down'));
    for (const html of [await render(), await render()]) {
      for (const path of ['sign-up', 'sign-in', 'courses']) expect(html).toContain(`href="/sv/${path}"`);
      expect(html).not.toContain('href="/sv/dashboard"');
    }
  });

  it('leads a signed-in student to the dashboard only', async () => {
    token.mockResolvedValueOnce('access-token');
    expect((await render()).match(/href="[^"]*"/g)).toEqual(['href="/sv/dashboard"']);
  });
});
