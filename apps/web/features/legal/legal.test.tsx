import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { EFFECTIVE, LEGAL_KINDS, legalDocument } from './documents';
import { legalPage } from './view';

const shape = (kind: (typeof LEGAL_KINDS)[number], locale: (typeof LOCALES)[number]) =>
  legalDocument(locale, kind).sections.map((s) => s.blocks.map((b) => (typeof b === 'string' ? 'p' : b.length)));

describe('legal documents', () => {
  it.each(LEGAL_KINDS)('%s has the same sections, paragraphs and list items in English and Swedish, none empty', (kind) => {
    expect(shape(kind, 'sv')).toEqual(shape(kind, 'en'));
    for (const locale of LOCALES) {
      const text = JSON.stringify(legalDocument(locale, kind));
      expect(text).not.toMatch(/""/);
      expect(text).toContain(EFFECTIVE);
    }
    expect(legalDocument('sv', kind).title).not.toBe(legalDocument('en', kind).title);
  });

  it('renders statically with the draft marker as an HTML comment only, and 404s an unknown locale', async () => {
    const { LegalPage, generateMetadata } = legalPage('privacy');
    const html = renderToStaticMarkup(await LegalPage({ params: Promise.resolve({ locale: 'sv' }) }));
    expect(html).toContain('<!-- Draft — to be approved -->');
    expect(html.replace(/<!--.*?-->/g, '')).not.toMatch(/draft/i);
    expect(html).toContain('<h1>Integritetspolicy</h1>');
    expect(await generateMetadata({ params: Promise.resolve({ locale: 'en' }) })).toEqual({ title: 'Privacy policy · Qmath' });
    await expect(LegalPage({ params: Promise.resolve({ locale: 'de' }) })).rejects.toThrow();
  });
});
