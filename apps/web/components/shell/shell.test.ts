import { describe, expect, it } from 'vitest';
import CityRoute from '../../app/[locale]/(app)/city/page';
import { LOCALES } from '../../i18n/config';
import { isAvailable, isOff, maintenanceMessage, parseClientConfig } from './client-config';
import { shellMessages } from './messages';
import { SECTIONS, isCurrentSection, sectionHref } from './sections';

describe('parseClientConfig', () => {
  it('marks a module in maintenance or flagged off as unavailable, with its bilingual message', () => {
    const statuses = parseClientConfig({
      modules: {
        exams: { maintenance: true, message: { en: 'Back at 10:00', sv: 'Tillbaka 10:00' } },
        planner: { enabled: false },
        content: { enabled: true, maintenance: false },
      },
    });
    expect(statuses.exams).toEqual({ available: false, message: { en: 'Back at 10:00', sv: 'Tillbaka 10:00' } });
    expect(isAvailable(statuses, 'planner')).toBe(false);
    expect([isOff(statuses, 'planner'), isOff(statuses, 'exams'), isOff(statuses, 'content')]).toEqual([true, false, false]);
    expect(isAvailable(statuses, 'content')).toBe(true);
    expect(isAvailable(statuses, 'gamification')).toBe(true);
  });

  it('hides the tutor when client.json says tutor.available=false (README §5.4)', () => {
    const statuses = parseClientConfig({ tutor: { available: false } });
    expect([isAvailable(statuses, 'tutor'), isOff(statuses, 'tutor')]).toEqual([false, true]);
  });

  it.each([null, 'x', [], { modules: 'x' }, { modules: { exams: 'down' } }, { modules: { exams: { message: { en: 'only en' } } } }])(
    'treats a malformed config (%o) as all available',
    (body) => {
      const statuses = parseClientConfig(body);
      expect([...SECTIONS.flatMap((s) => s.module ?? []), 'adaptive' as const, 'billing' as const].every((module) => isAvailable(statuses, module) && !isOff(statuses, module))).toBe(true);
      expect(statuses.exams?.message).toBeUndefined();
    },
  );

  it('reads adaptive, which gates practice and mastery but no section', () => {
    expect(parseClientConfig({ modules: { adaptive: { enabled: false } } })).toEqual({ adaptive: { available: false, off: true } });
    expect(parseClientConfig({ modules: { adaptive: { maintenance: true } } })).toEqual({ adaptive: { available: false } });
  });

  it('reads billing, which gates the pricing page and upgrade links, and ignores modules the shell does not gate', () => {
    expect(parseClientConfig({ modules: { billing: { enabled: false }, profile: { maintenance: true } } })).toEqual({ billing: { available: false, off: true } });
  });
});

describe('sections', () => {
  it('has the island and no city, and marks it on its pages below too', () => {
    expect(SECTIONS.map((s) => s.key)).toEqual(['dashboard', 'courses', 'library', 'exams', 'island', 'planner', 'tutor', 'inbox']);
    expect(LOCALES.map((l) => shellMessages(l).sections.island)).toEqual(['Island', 'Ön']);
    expect(isCurrentSection('/sv/island/progress', 'sv', 'island')).toBe(true);
  });

  it.each(LOCALES)('leads an old link to the city to the island (%s)', async (locale) => {
    const digest = await CityRoute({ params: Promise.resolve({ locale }) }).catch((e: { digest?: string }) => e.digest);
    expect(digest).toContain(`;/${locale}/island;`);
  });

  it('links every section under the locale and marks the current one', () => {
    expect(sectionHref('sv', 'exams')).toBe('/sv/exams');
    expect(isCurrentSection('/sv/exams', 'sv', 'exams')).toBe(true);
    expect(isCurrentSection('/sv/exams/01J/result', 'sv', 'exams')).toBe(true);
    expect(isCurrentSection('/sv/examsx', 'sv', 'exams')).toBe(false);
    expect(isCurrentSection('/en/exams', 'sv', 'exams')).toBe(false);
    expect(isCurrentSection(null, 'sv', 'exams')).toBe(false);
  });
});

describe('shell messages', () => {
  it('has every string in both locales, and a name for every section', () => {
    const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v).map((s) => `${k}.${s}`) : [k]));
    expect(keys(shellMessages('sv'))).toEqual(keys(shellMessages('en')));
    for (const locale of LOCALES) {
      for (const { key } of SECTIONS) expect(shellMessages(locale).sections[key]).toMatch(/\S/);
    }
  });
});

describe('maintenanceMessage', () => {
  const statuses = parseClientConfig({ modules: { exams: { maintenance: true, message: { en: 'Back at 10:00', sv: 'Tillbaka 10:00' } }, planner: { enabled: false } } });

  it('shows the admin message in the page locale', () => {
    expect(maintenanceMessage(statuses, 'exams', 'sv', shellMessages('sv').maintenanceBody)).toBe('Tillbaka 10:00');
    expect(maintenanceMessage(statuses, 'exams', 'en', shellMessages('en').maintenanceBody)).toBe('Back at 10:00');
  });

  it('falls back to the default bilingual text when no message was set', () => {
    expect(maintenanceMessage(statuses, 'planner', 'sv', shellMessages('sv').maintenanceBody)).toBe(shellMessages('sv').maintenanceBody);
  });
});
