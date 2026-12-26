import { describe, expect, it } from 'vitest';
import { pageMetadata } from './page-metadata';
import { shellMessages } from './messages';

describe('pageMetadata', () => {
  const metadata = pageMetadata((locale) => shellMessages(locale).sections.planner);
  const title = (locale: string) => metadata({ params: Promise.resolve({ locale }) });

  it('names the page in its own language, and leaves an unknown locale to the 404', async () => {
    expect(await title('sv')).toEqual({ title: 'Planering · Formla' });
    expect(await title('en')).toEqual({ title: 'Planner · Formla' });
    expect(await title('fr')).toEqual({});
  });
});
