// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useParams: () => ({ locale: 'en' }), useRouter: () => ({ refresh }) }));
const { default: SectionError } = await import('../../app/[locale]/(app)/error');

it('"Try again" asks the server again and resets the section', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const reset = vi.fn();
  const root = createRoot(document.body);
  await act(async () => root.render(<SectionError error={new Error('x')} reset={reset} />));
  await act(async () => document.querySelector('button')?.click());
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(reset).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});
