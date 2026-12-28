import { formulaBlocks, LessonBody, renderInline } from '@qmath/render';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { LOCALES } from '../../i18n/config';
import type { Loaded } from '../lessons/bundles';
import { formulasHref, formulasPath, isFormulaSheet, type FormulaSheet } from './formulas';
import { formulaMessages } from './messages';
import type { Renderer } from './self-test';

const bundle = vi.hoisted(() => ({ outline: undefined as unknown }));
vi.mock('../lessons/use-bundle', () => ({ useBundle: () => bundle.outline }));
vi.mock('../lessons/use-progress', () => ({ useProgress: () => [undefined, () => undefined] }));
const { FormulaSheetPage, loadRenderer } = await import('./views');
const { CourseOutlineView } = await import('../lessons/views');

const sheet: FormulaSheet = {
  title: 'Analys',
  lessons: [
    { lessonId: 'L2', title: 'Derivata', markdown: ':::formula Kedjeregeln\n$f(g(x))$\n:::' },
    { lessonId: 'L1', title: 'Gränsvärden', markdown: ':::formula Gränsvärde\nText\n:::' },
  ],
  premiumFormulas: false,
};
const ready: Loaded<Renderer> = { state: 'ok', data: { LessonBody, formulaBlocks, renderInline } };
const page = (loaded: Loaded<FormulaSheet>, billing = false, renderer: Loaded<Renderer> = ready) =>
  renderToStaticMarkup(
    <ModuleStatusContext value={{ statuses: { billing: { available: billing } }, settled: true }}>
      <FormulaSheetPage locale="sv" courseId="C1" sheet={loaded} renderer={renderer} />
    </ModuleStatusContext>,
  );

describe('the formula sheet page', () => {
  it('shows each formula under a link to its lesson, in the order of the file, with a print button and a test', () => {
    const html = page({ state: 'ok', data: sheet });
    expect(html).toMatch(
      /<h1>Formelblad: Analys<\/h1><div class="qm-actions"><button type="button">Skriv ut<\/button><button type="button" class="qm-button">Testa dig själv<\/button><\/div>.*href="\/sv\/courses\/C1\/lessons\/L2">Derivata<.*<figcaption>Kedjeregeln<.*class="katex".*lessons\/L1">Gränsvärden<.*<figcaption>Gränsvärde</s,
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
  ])('explains %s and offers no printing and no test', (_name, loaded, text) => {
    const html = page(loaded);
    expect(html).toContain(text);
    expect(html).not.toContain('<button');
    // It comes with its text, which a new status element would not announce.
    if (text.includes('formelblad')) expect(html).toContain('role="alert"');
  });

  it.each<[string, Loaded<Renderer>, string]>([
    ['is loading', { state: 'loading' }, 'Laddar…'],
    ['cannot load', { state: 'error' }, 'kunde inte laddas'],
  ])('offers no printing and no test while the maths renderer %s', (_name, renderer, text) => {
    const html = page({ state: 'ok', data: sheet }, false, renderer);
    expect(html).toContain(text);
    expect(html).not.toMatch(/<button|<h2/);
  });

  it('loads the maths renderer, and reports it when it cannot', async () => {
    expect(await loadRenderer()).toEqual(ready);
    vi.doMock('@qmath/render', () => {
      throw new Error('offline');
    });
    expect(await loadRenderer()).toEqual({ state: 'error' });
    vi.doUnmock('@qmath/render');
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
