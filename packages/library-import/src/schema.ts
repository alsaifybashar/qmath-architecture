import { z } from 'zod';

/** The files of a book, as docs/plans/library/format.md describes them. */
export const ID = /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/;

const id = z.string().regex(ID);
const text = z.string().trim().min(1);
const https = z.url({ protocol: /^https$/ });
const subject = z.enum([
  'linear-algebra',
  'calculus',
  'differential-equations',
  'analysis',
  'numerical-analysis',
  'probability-statistics',
  'abstract-algebra',
  'physics',
  'electromagnetics',
]);

const about = {
  id,
  edition: z.string().regex(/^[a-z0-9.-]+$/),
  lang: z.string().regex(/^[a-z]{2}$/),
  title: text,
  authors: z.array(text).min(1),
  subject,
  // A licence is added here after somebody has read it: the library is free, but shows changed texts.
  licence: z.strictObject({ name: z.enum(['CC BY 4.0', 'CC BY-SA 4.0']), url: https }),
};

export const indexSchema = z.strictObject({ books: z.array(z.strictObject(about)) });

export const bookSchema = z.strictObject({
  ...about,
  source: z.strictObject({
    url: https.endsWith('/'),
    repository: https,
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    fetchedAt: z.iso.date(),
  }),
  changes: z.array(z.strictObject({ en: text, sv: text })).min(1),
  macros: z.record(z.string().regex(/^\\[A-Za-z]+$/), z.string().min(1)),
  chapters: z
    .array(
      z.strictObject({
        id,
        number: z.string(),
        title: text,
        sections: z.array(z.strictObject({ id, number: z.string(), title: text })).min(1),
      }),
    )
    .min(1),
});

export const searchSchema = z.strictObject({
  entries: z.array(z.strictObject({ kind: z.enum(['heading', 'term']), text, sectionId: id, anchor: id.optional() })).min(1),
});

export const sectionSchema = z.strictObject({
  id,
  number: z.string(),
  title: text,
  html: text,
  blocks: z.array(id).min(1),
  figures: z.array(z.strictObject({ id, number: z.string(), caption: text })),
});

/** Written by hand. `@qmath/render` checks each widget. */
export const interactiveSchema = z.strictObject({ figures: z.array(z.strictObject({ after: id, widget: z.looseObject({ type: text }) })).min(1) });

export type Book = z.infer<typeof bookSchema>;
export type Section = z.infer<typeof sectionSchema>;
export type Search = z.infer<typeof searchSchema>;
