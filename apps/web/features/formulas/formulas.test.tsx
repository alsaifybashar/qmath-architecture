import { LessonBody, type RenderLocale } from '@qmath/render';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { LOCALES } from '../../i18n/config';
import type { Loaded } from '../lessons/bundles';
import { formulasHref, formulasPath, isFormulaSheet, type FormulaSheet } from './formulas';
import { formulaMessages } from './messages';

const bundle = vi.hoisted(() => ({ path: '', sheet: undefined as unknown, outline: undefined as unknown }));
vi.mock('../lessons/use-bundle', () => ({
  useBundle: (path: string) => (path.endsWith('outline.json') ? bundle.outline : ((bundle.path = path), bundle.sheet)),
}));
vi.mock('../lessons/use-progress', () => ({ useProgress: () => [undefined, () => undefined] }));
vi.mock('next/dynamic', () => ({ default: () => (props: { markdown: string; locale: RenderLocale }) => <LessonBody {...props} /> }));
const { FormulaSheetView } = await import('./views');
const { CourseOutlineView } = await import('../lessons/views');

const sheet: FormulaSheet = {
  title: 'Analys',
  lessons: [
    { lessonId: 'L2', title: 'Derivata', markdown: ':::formula Kedjeregeln\n$f(g(x))$\n:::' },
    { lessonId: 'L1', title: 'Gränsvärden', markdown: ':::formula Gränsvärde\nText\n:::' },
  ],
  premiumFormulas: false,
};
const page = (loaded: Loaded<FormulaSheet>, billing = false) => {
  bundle.sheet = loaded;
  return renderToStaticMarkup(
    <ModuleStatusContext value={{ statuses: { billing: { available: billing } }, settled: true }}>
      <FormulaSheetView locale="sv" courseId="C1" />
    </ModuleStatusContext>,
  );
};

describe('the formula sheet page', () => {
  it('shows each formula under a link to its lesson, in the order of the file, with a print button', () => {
    const html = page({ state: 'ok', data: sheet });
    expect(bundle.path).toBe('/content/v1/sv/courses/C1/formulas.json');
    expect(html).toMatch(
      /<h1>Formelblad: Analys<\/h1><button type="button">Skriv ut<\/button>.*href="\/sv\/courses\/C1\/lessons\/L2">Derivata<.*<figcaption>Kedjeregeln<.*class="katex".*lessons\/L1">Gränsvärden<.*<figcaption>Gränsvärde</s,
    );
    expect(html).not.toContain(formulaMessages('sv').unavailable);
  });

  it('says that premium lessons have more, without an upgrade prompt while billing is off', () => {
    const data = { ...sheet, premiumFormulas: true };
    expect(page({ state: 'ok', data }, true)).toContain('Det finns fler formler i kursens Premium-lektioner.');
    expect(page({ state: 'ok', data })).toContain('Kursen har fler formler, i lektioner som inte är tillgängliga än.');
    expect(page({ state: 'ok', data })).not.toContain('Premium');
    const only = page({ state: 'ok', data: { ...data, lessons: [] } });
    expect(only).toContain('Kursen har fler formler');
    expect(only).not.toMatch(/<button|har inget formelblad/);
  });

  it.each<[string, Loaded<FormulaSheet>, string]>([
    ['an empty sheet', { state: 'ok', data: { ...sheet, lessons: [] } }, 'har inget formelblad än'],
    ['no file', { state: 'error', missing: true }, 'har inget formelblad än'],
    ['a failed load', { state: 'error' }, 'kunde inte laddas'],
  ])('explains %s and offers no printing', (_name, loaded, text) => {
    const html = page(loaded);
    expect(html).toContain(text);
    expect(html).not.toContain('<button');
  });

  it('refuses a malformed file', () => {
    expect(isFormulaSheet(sheet)).toBe(true);
    for (const v of [null, {}, { ...sheet, title: 1 }, { ...sheet, lessons: [null] }, { ...sheet, lessons: [{ lessonId: 'L', title: 'x' }] }]) expect(isFormulaSheet(v)).toBe(false);
    expect(formulasPath('en', 'C1')).toBe('/content/v1/en/courses/C1/formulas.json');
  });

  it('has every string in both locales', () => {
    for (const m of LOCALES.map(formulaMessages)) for (const v of Object.values(m)) expect(typeof v === 'function' ? v('x') : v).toMatch(/\S/);
  });
});

describe('the course page', () => {
  const course = (outline: object) => {
    bundle.outline = { state: 'ok', data: { courseId: 'C1', title: 'Analys', chapters: [], ...outline } };
    return renderToStaticMarkup(<CourseOutlineView locale="sv" courseId="C1" />);
  };

  it('links to the sheet only when the course has formulas', () => {
    const link = `href="${formulasHref('sv', 'C1')}">Formelblad</a>`;
    expect(course({ formulas: true })).toContain(link);
    expect(course({})).not.toContain('/formulas');
  });
});
