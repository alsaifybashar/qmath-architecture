import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isLocale } from '../../i18n/config';
import { legalDocument, type LegalKind } from './documents';

type Params = { params: Promise<{ locale: string }> };

// Draft for the controller's approval; the marker stays out of the visible text.
const DRAFT = { __html: '<!-- Draft — to be approved -->' };

/** A static legal page: no API call, so it renders with every backend down (CLAUDE.md §2.10). */
export function legalPage(kind: LegalKind) {
  async function generateMetadata({ params }: Params): Promise<Metadata> {
    const { locale } = await params;
    return isLocale(locale) ? { title: `${legalDocument(locale, kind).title} · Qmath` } : {};
  }
  async function LegalPage({ params }: Params) {
    const { locale } = await params;
    if (!isLocale(locale)) notFound();
    const doc = legalDocument(locale, kind);
    return (
      <article className="qm-legal">
        <div hidden dangerouslySetInnerHTML={DRAFT} />
        <h1>{doc.title}</h1>
        {doc.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.blocks.map((block, i) =>
              typeof block === 'string' ? (
                <p key={i}>{block}</p>
              ) : (
                <ul key={i}>
                  {block.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ),
            )}
          </section>
        ))}
      </article>
    );
  }
  return { generateMetadata, LegalPage };
}
