import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { examMessages } from '../exams/messages';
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

  it('renders statically, with no draft marker in the page, and 404s an unknown locale', async () => {
    const { LegalPage, generateMetadata } = legalPage('privacy');
    const html = renderToStaticMarkup(await LegalPage({ params: Promise.resolve({ locale: 'sv' }) }));
    expect(html).not.toMatch(/draft/i);
    expect(html).toContain('<h1>Integritetspolicy</h1>');
    expect(await generateMetadata({ params: Promise.resolve({ locale: 'en' }) })).toEqual({ title: 'Privacy policy · Formla' });
    await expect(LegalPage({ params: Promise.resolve({ locale: 'de' }) })).rejects.toThrow();
  });
});

describe('legal facts that must match the app', () => {
  it('lists on the cookie page exactly the device information the consent banner asks for', async () => {
    const { consentMessages } = await import('../consent/messages');
    for (const locale of LOCALES) expect(JSON.stringify(legalDocument(locale, 'cookies'))).toContain(consentMessages(locale).deviceSignalsHint);
  });

  it('names on the cookie page each kind of answer and set on the device, and whose it is', () => {
    for (const [locale, id] of [['en', 'account ID'], ['sv', 'konto-ID']] as const) {
      const items = legalDocument(locale, 'cookies').sections.flatMap((s) => s.blocks.flat());
      for (const key of ['qm:exam:exercise', 'qm:exam:practice', 'qm:exam:practice:review', 'qm:progress']) expect(items.find((i) => i.includes(`(${key} `))).toContain(id);
      expect(items.find((i) => i.includes('(qm:exam '))).toContain(examMessages(locale).unsentClear);
    }
  });

  it('promises no inactivity schedule and names no processor the app does not use', () => {
    for (const locale of LOCALES) expect(JSON.stringify(legalDocument(locale, 'privacy'))).not.toMatch(/24 (months|månader) (without|utan)|PostHog/);
  });
});
