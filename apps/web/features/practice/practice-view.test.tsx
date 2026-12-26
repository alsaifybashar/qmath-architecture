// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { practiceMessages } from './messages';
import { PracticeView } from './practice-view';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/practice/C/T' }));

const m = practiceMessages('en');
let root: Root;
const hrefs = async (catalog: () => Response) => {
  vi.stubGlobal('fetch', async (url: string) => (url.endsWith('catalog.json') ? catalog() : Response.json({ itemIds: [], unattemptedCount: 0 })));
  await act(async () => root.render(<PracticeView locale="en" owner="U" courseId="C" topicId="T" />));
  await vi.waitFor(() => expect(document.body.textContent).toContain(m.nothingNew));
  return [...document.querySelectorAll('a')].map((a) => a.getAttribute('href'));
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it.each([
  ['lists the course', () => Response.json({ courses: [{ courseId: 'C', title: 'Calculus' }] }), ['/en/courses/C', '/en/practice/C']],
  ['does not list it', () => Response.json({ courses: [{ courseId: 'D', title: 'Algebra' }] }), ['/en/courses']],
  ['cannot be loaded', () => new Response(null, { status: 503 }), ['/en/courses/C', '/en/practice/C']],
])('an empty practice page leads somewhere when the catalogue %s', async (_, catalog, expected) => {
  expect(await hrefs(catalog)).toEqual(expected);
});
