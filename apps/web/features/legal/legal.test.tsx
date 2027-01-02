import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { exerciseScope, keepDraft, saveLocal, unsentScope } from '../exams/answers';
import { idempotencyKey } from '../exams/api';
import { examMessages } from '../exams/messages';
import { enqueue } from '../lessons/save-queue';
import { MAX_QUOTE } from '../library/marks/passage';
import { saveSize } from '../library/text-size';
import { MAX_NOTE_CHARS } from '../notes/api';
import { keepDraft as keepNote } from '../notes/drafts';
import { save } from '../practice/practice-set';
import { REVIEW } from '../practice/review-set';
import { POLICY_VERSION, setConsent, syncConsent } from '../consent/consent';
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
  it('names the focus sessions and islands that gamification stores, and no city', () => {
    const [en, sv] = (['en', 'sv'] as const).map((locale) => JSON.stringify(legalDocument(locale, 'privacy')));
    expect(en).toMatch(/study island.*focus sessions/);
    expect(sv).toMatch(/studieö.*fokuspass/);
    expect(`${en}${sv}`).not.toMatch(/\bcity\b|staden/i);
  });

  it('lists on the cookie page exactly the device information the consent banner asks for', async () => {
    const { consentMessages } = await import('../consent/messages');
    for (const locale of LOCALES) expect(JSON.stringify(legalDocument(locale, 'cookies'))).toContain(consentMessages(locale).deviceSignalsHint);
  });

  it('names on the cookie page the keys that the app stores, with the account ID where they hold it', async () => {
    const keys: string[] = [];
    const store = { getItem: () => null, setItem: (key: string) => void keys.push(key), removeItem: () => {} };
    vi.stubGlobal('localStorage', store);
    vi.stubGlobal('fetch', async () => Response.json({ userId: 'U' }));
    keepDraft(exerciseScope('U', 'E'), { text: '5' });
    save('U', 'C', 'T', { exerciseIds: [], results: {}, repeats: false });
    save('U', REVIEW, undefined, { exerciseIds: [], results: {}, repeats: false });
    await enqueue('L', 1);
    vi.stubGlobal('sessionStorage', store);
    keepNote('U', 'L', { text: 'n', version: null });
    const withId = keys.length;
    saveSize(110);
    saveLocal(unsentScope('X'), {});
    for (const scope of ['start:X', 'submit:X']) idempotencyKey(scope, store);
    const consent = { analytics: false, deviceSignals: false, marketingEmail: false, policyVersion: POLICY_VERSION };
    setConsent(consent, store);
    await syncConsent(consent, 'h', async () => new Response(null, { status: 401 }), store);
    vi.unstubAllGlobals();
    const tracking = readFileSync(new URL('../../tracking/tracking.tsx', import.meta.url), 'utf8');
    for (const [locale, id] of [['en', 'account ID'], ['sv', 'konto-ID']] as const) {
      const items = legalDocument(locale, 'cookies').sections.flatMap((s) => s.blocks.flat());
      const named = items.flatMap((item) => (/\((qm:.+?) (?:in|i) /.exec(item)?.[1]?.split(/ and | och /) ?? []).map((key) => ({ key, item })));
      const longest = (key: string) => named.filter((n) => key.startsWith(n.key)).sort((a, b) => b.key.length - a.key.length)[0];
      expect(keys.map((key) => longest(key)?.item.includes(id))).toEqual(keys.map((_, i) => i < withId));
      for (const { key } of named) expect(keys.some((k) => longest(k)?.key === key) || tracking.includes(`'${key}'`), key).toBe(true);
      expect(longest('qm:exam:unsent:X')?.item).toContain(examMessages(locale).unsentClear);
    }
  });

  it('names what is kept of the books, and the length of a quote', () => {
    const [en, sv] = (['en', 'sv'] as const).map((locale) => JSON.stringify(legalDocument(locale, 'privacy')));
    for (const word of ['highlights', 'comments', 'bookmarks', 'last section you opened', `${MAX_QUOTE} characters`]) expect(en).toContain(word);
    for (const word of ['understrykningar', 'kommentarer', 'bokmärken', 'senaste avsnitt du öppnade', `${MAX_QUOTE} tecken`]) expect(sv).toContain(word);
  });

  it('names the note length that the app allows', () => {
    const grouped = (separator: string) => String(MAX_NOTE_CHARS).replace(/\B(?=(\d{3})+$)/g, separator);
    expect(JSON.stringify(legalDocument('en', 'privacy'))).toContain(grouped(','));
    expect(JSON.stringify(legalDocument('sv', 'privacy'))).toContain(grouped(' '));
  });

  it('promises no inactivity schedule and names no processor the app does not use', () => {
    for (const locale of LOCALES) expect(JSON.stringify(legalDocument(locale, 'privacy'))).not.toMatch(/24 (months|månader) (without|utan)|PostHog/);
  });
});

describe('the privacy policy names what an exercise answer carries (LRN-58)', () => {
  it('says that the time and the hints are kept, in both languages', () => {
    expect(JSON.stringify(legalDocument('en', 'privacy'))).toContain('the time you spent on each one (only while the page was open on screen) and how many hints you opened');
    expect(JSON.stringify(legalDocument('sv', 'privacy'))).toContain('tiden du la på varje (bara medan sidan var öppen på skärmen) och hur många ledtrådar du öppnade');
  });
});

describe('the privacy policy names the three signals before they are collected (LRN-83, ADR-0065)', () => {
  it.each([
    ['en', 'Not switched on yet: how sure', ['How sure you are:', 'What went wrong:', 'Time per exam question:'], /optional/, 'none of them until they are switched on. This happens only after our data protection officer', 'measured automatically, without a tap', /export your data.*deleted with your account at the latest.*Legal basis: \[/],
    ['sv', 'Inte påslaget än: hur säker', ['Hur säker du är:', 'Vad som gick fel:', 'Tid per provfråga:'], /frivillig/, 'inte in någon av dem förrän de har slagits på. Det sker först när vårt dataskyddsombud', 'mäts automatiskt, utan att du trycker', /exporterar dina uppgifter.*raderas senast när ditt konto raderas.*Rättslig grund: \[/],
  ] as const)('calls only the two questions optional and leaves the legal basis open (%s)', (locale, heading, openings, optional, notYet, noTap, keptUntil) => {
    const blocks = legalDocument(locale, 'privacy').sections.find((s) => s.heading.startsWith(heading))?.blocks ?? [];
    const signals = blocks.find((b) => typeof b !== 'string') ?? [];
    expect([...signals].map((item) => item.slice(0, item.indexOf(':') + 1))).toEqual(openings);
    expect(blocks.flat().filter((text) => optional.test(text))).toEqual(signals.slice(0, 2));
    expect(blocks[0]).toContain(notYet);
    expect(signals[2]).toContain(noTap);
    expect(blocks.at(-1)).toMatch(keptUntil);
  });
});

it.each([
  ['en', 'Not switched on yet: the map', 'none of this until it is switched on', 'do not save the address'],
  ['sv', 'Inte påslaget än: kartan', 'inte in något av detta förrän det är påslaget', 'sparar inte adressen'],
] as const)('the privacy policy names the study map before it collects anything (%s, ADR-0070)', (locale, heading, notYet, address) => {
  const text = legalDocument(locale, 'privacy').sections.find((s) => s.heading.startsWith(heading))?.blocks.join(' ');
  expect(text).toContain(notYet);
  expect(text).toContain(address);
});
