import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import ExamsPage from '../../app/[locale]/(app)/exams/page';
import { parseClientConfig } from '../../components/shell/client-config';
import { shellMessages } from '../../components/shell/messages';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { readinessMessages } from '../readiness/messages';

vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [] }) }));

it.each(['en', 'sv'] as const)('keeps the readiness, the review and the mistakes while exams is in maintenance (%s)', async (locale) => {
  const page = await ExamsPage({ params: Promise.resolve({ locale }) });
  const html = renderToStaticMarkup(<ModuleStatusContext value={{ statuses: parseClientConfig({ modules: { exams: { maintenance: true }, gamification: { enabled: false } } }), settled: true }}>{page}</ModuleStatusContext>);
  const parts = ['id="qm-exam-running"', readinessMessages(locale).heading, shellMessages(locale).maintenanceHeading, `href="/${locale}/practice/review"`, `href="/${locale}/mistakes"`].map((part) => html.indexOf(part));
  expect(parts).not.toContain(-1);
  expect(parts).toEqual([...parts].sort((a, b) => a - b));
});
