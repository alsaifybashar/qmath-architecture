import { describe, expect, it } from 'vitest';
import type { S3Client } from '@aws-sdk/client-s3';
import { questionBlocks } from '@qmath/render';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createContentAdmin } from '../admin/index.js';
import { buildArtifacts, buildFormulas, buildOutline, buildSearch, estimateTokens, MAX_PACK_TOKENS, PublishRejected, type PublishItem } from './bundle.js';
import { createContentPublisher, s3PublishStore, type PublishStore } from './index.js';

const JOB = '01JTESTJ0B000000000000000A';
const ITEM = '01JTEST1TEM00000000000000A';
const COURSE = '01JTESTC0VRSE0000000000000';
const CORR = '01JTESTC0RR000000000000000';
const TOPIC = 'top_limits';

const lessonBody = { markdown: '# Gränsvärden', title: 'Gränsvärden', changeNote: 'secret reviewer note', widgets: [{ type: 'graph' }] };
const item: PublishItem = { itemId: ITEM, itemType: 'lesson', courseId: COURSE, premium: false, topicIds: [TOPIC], version: 3, bodies: { sv: lessonBody } };

describe('buildArtifacts', () => {
  it('builds a content-hashed lesson bundle and a context pack without the change note', () => {
    const a = buildArtifacts(item);
    expect(a.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.bundle?.key).toBe(`sv/courses/${COURSE}/${a.contentHash}/${ITEM}.json`);
    expect(JSON.parse(a.bundle?.json ?? '')).toEqual({
      lessonId: ITEM, courseId: COURSE, version: 3, title: 'Gränsvärden', body: '# Gränsvärden', widgets: [{ type: 'graph' }],
    });
    expect(a.contextPack?.key).toBe(`context-packs/${ITEM}/3.json`);
    expect(a.contextPack?.json).not.toContain('secret');
    expect(a.bundle?.json).not.toContain('secret');
    expect(buildArtifacts(item).contentHash).toBe(a.contentHash);
    expect(buildArtifacts({ ...item, bodies: { sv: { ...lessonBody, markdown: 'changed' } } }).contentHash).not.toBe(a.contentHash);
  });

  it('marks a premium lesson for the private bucket, under the same key layout', () => {
    const bundle = buildArtifacts({ ...item, premium: true }).bundle;
    expect(bundle?.premium).toBe(true);
    expect(bundle?.key).toMatch(new RegExp(`^sv/courses/${COURSE}/[0-9a-f]{64}/${ITEM}\\.json$`));
    expect(buildArtifacts(item).bundle?.premium).toBe(false);
  });

  it('rejects a context pack over 3,000 tokens', () => {
    const big = { ...item, bodies: { sv: { ...lessonBody, markdown: 'x'.repeat(MAX_PACK_TOKENS * 3) } } };
    expect(() => buildArtifacts(big)).toThrow(PublishRejected);
    expect(estimateTokens('abcdef')).toBe(2);
  });

  it('rejects a lesson version with more than one locale instead of dropping one', () => {
    expect(() => buildArtifacts({ ...item, bodies: { en: lessonBody, sv: lessonBody } })).toThrow(PublishRejected);
  });

  it('keeps graded items off public paths', () => {
    const a = buildArtifacts({ ...item, itemType: 'examQuestion', bodies: { en: { stem: 'q', answerKey: 42, changeNote: 'n', hints: ['h'] }, sv: { changeNote: 'n' } } });
    expect(a.bundle).toBeUndefined();
    expect(a.contextPack).toBeUndefined();
    expect(a.gradingPack?.key).toBe(`grading-packs/${ITEM}/3.json`);
    expect(a.gradingPack?.json).toContain('answerKey');
    expect(a.gradingPack?.json).not.toContain('changeNote');
    expect(a.gradingPack?.json).not.toContain('hints');
    const viz = buildArtifacts({ ...item, itemType: 'visualization', bodies: { en: {} } });
    expect(viz).toEqual({ contentHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it('links each outline lesson to its bundle', () => {
    const hash = 'a'.repeat(64);
    const outline = buildOutline('en', { id: COURSE, slug: 'calculus-one', title: null, chapters: [] }, [{ lesson_id: ITEM, premium: true, body: { title: 'Limits' }, content_hash: hash }]);
    expect(outline.chapters[0]?.lessons[0]).toEqual({
      lessonId: ITEM, title: 'Limits', premium: true, bundlePath: `/content/v1/premium/en/courses/${COURSE}/${hash}/${ITEM}.json`,
    });
  });
});

describe('buildSearch', () => {
  const row = { lesson_id: ITEM, course_id: COURSE, premium: true, title: 'Limits', topics: ['Limits and continuity'] };

  it('takes only the headings from the text of a premium lesson', () => {
    const markdown = [
      'Secret intro', '', '# Limits', 'secret text', '## The *squeeze* theorem for $x_1$ ##', '', 'Secret paragraph above a rule', '---', '',
      '```', '# secret code', '```', '', '    # secret indented code', '', '- ```', '  # secret code in a list', '  ```', '', '#secret-tag', '#', '### Practice',
    ].join('\n');
    const file = buildSearch('en', [{ ...row, markdown }]);
    expect(file).toEqual({
      locale: 'en',
      lessons: [{ lessonId: ITEM, courseId: COURSE, title: 'Limits', premium: true, topics: ['Limits and continuity'], headings: ['Limits', 'The *squeeze* theorem for $x_1$', 'Practice'] }],
    });
    expect(JSON.stringify(file)).not.toMatch(/secret/i);
  });
});

describe('a question with an answer to open', () => {
  const question = ':::question Secret?\n```\n# secret code\n```\n:::';
  const lesson = (markdown: string) => ({ lesson_id: ITEM, premium: false, body: { title: 'Limits', markdown }, content_hash: 'a'.repeat(64) });
  const course = { id: COURSE, slug: 'calculus-one', title: 'Calculus', chapters: [] };
  const search = (markdown: string) => buildSearch('en', [{ lesson_id: ITEM, course_id: COURSE, premium: false, title: 'Limits', topics: [], markdown }]).lessons[0]?.headings;

  it('is in the lesson, but not in the search file, the outline or on the formula sheet', () => {
    const markdown = `# Limits\n\n- list\n${question}\n\n:::formula Limit\nText\n:::\n\n${question}`;
    expect(buildArtifacts({ ...item, bodies: { en: { title: 'Limits', markdown } } }).bundle?.json).toContain('Secret?');
    expect(search(markdown)).toEqual(['Limits']);
    expect(buildFormulas('en', course, [lesson(markdown)]).lessons).toEqual([{ lessonId: ITEM, title: 'Limits', markdown: ':::formula Limit\nText\n:::' }]);
    expect(buildOutline('en', course, [lesson(question)])).not.toHaveProperty('formulas');
  });

  it.each([
    ['sv', 'Visa svaret'],
    ['en', 'Show the answer'],
  ])('is in the saved preview, in the language of the version (%s)', async (locale, label) => {
    const preview = (item_type: string) =>
      createContentAdmin(fakeDb(() => [{ item_id: ITEM, item_type, version: 1, locale, body: { markdown: question } }]).db).previewVersion({ adminId: '01JTESTADM1N0000000000000A', groups: ['cms-editor'] }, ITEM, 1);
    expect((await preview('lesson')).html).toContain(`<summary>${label}</summary>`);
    // Students see it as text there.
    for (const type of ['exercise', 'examQuestion']) expect((await preview(type)).html).toContain('<p>:::question');
  });

  it('keeps a formula off the sheet that holds a question', () => {
    expect(buildFormulas('en', course, [lesson(`:::formula Title\n${question}\n:::`)]).lessons).toEqual([]);
  });

  it.each(['', '- list\n', '- list\n\n', '1. list\n   - list\n'])('never has a heading that the search file finds, after %j', (before) => {
    for (const indent of ['', ' ', '  ', '   ', '    ', '     '])
      for (const line of ['# secret', '- # secret', '> # secret', '```\n# secret\n```', `${indent}\`\`\`\n# secret\n${indent}\`\`\``]) {
        const markdown = `${before}:::question Why?\ntext\n${indent}${line}\n:::`;
        if (questionBlocks(markdown).length > 0) expect(search(markdown), markdown).toEqual([]);
      }
  });
});

describe('buildFormulas', () => {
  const [FREE, PREMIUM, PLAIN] = ['01JTEST1TEM00000000000000B', '01JTEST1TEM00000000000000C', '01JTEST1TEM00000000000000D'];
  const chain = ':::formula Chain rule\n$f(g(x))$\n:::';
  const lesson = (lesson_id: string, title: string, markdown: string, premium = false) => ({ lesson_id, premium, body: { title, markdown }, content_hash: 'a'.repeat(64) });
  const rows = [
    lesson(PLAIN, 'Intro', 'No formula'),
    lesson(FREE, 'Limits', ':::formula Limit\nText\n:::'),
    lesson(PREMIUM, 'Secret', `${chain.replace('Chain', 'Secret')}`, true),
    lesson(ITEM, 'Derivatives', `Lesson text\n\n${chain}`),
  ];
  const course = { id: COURSE, slug: 'calculus-one', title: 'Calculus', chapters: [{ title: { en: 'First', sv: 'Först' }, lessonIds: [ITEM] }] };

  it('holds the formulas of free lessons in outline order, and of premium lessons only that there are some', () => {
    const sheet = buildFormulas('en', course, rows);
    expect(sheet).toEqual({
      locale: 'en',
      courseId: COURSE,
      title: 'Calculus',
      lessons: [
        { lessonId: ITEM, title: 'Derivatives', markdown: chain },
        { lessonId: FREE, title: 'Limits', markdown: ':::formula Limit\nText\n:::' },
      ],
      premiumFormulas: true,
    });
    expect(JSON.stringify(sheet)).not.toContain('Secret');
    expect(buildFormulas('en', course, rows.slice(0, 2)).premiumFormulas).toBe(false);
  });

  it('is announced in the outline only when a lesson has a formula', () => {
    expect(buildOutline('en', course, rows)).toMatchObject({ formulas: true });
    expect(buildOutline('en', course, [rows[2] as (typeof rows)[number]])).toMatchObject({ formulas: true });
    expect(buildOutline('en', course, rows.slice(0, 1))).not.toHaveProperty('formulas');
  });
});

interface Scenario {
  messages?: { msg_id: number; read_ct: number; message: unknown }[];
  lock?: boolean;
  job?: Record<string, unknown> | null;
  version?: Record<string, unknown> | Record<string, unknown>[] | null;
  question?: Record<string, unknown> | null;
  /** Whether the lesson is live when a public file is built; by default it is. */
  live?: () => boolean;
  /** Its body, when it matters. */
  liveBody?: Record<string, unknown>;
  /** Jobs whose fifth attempt died without a trace. */
  died?: { id: string }[];
}

const bankQuestion = {
  type: 'numeric', stem: { en: 'What is 2+2?', sv: 'Vad är 2+2?' }, answer_key: 4, solution: { en: 'Add: $2+2=4$.', sv: 'Addera: $2+2=4$.' },
  tolerance: '0.5', units: null, symbolic_form: null, rubric: null,
};

function setup(s: Scenario = {}, store: Partial<PublishStore> = {}, purge: (paths: string[]) => Promise<void> = async () => undefined) {
  const messages = [...(s.messages ?? [{ msg_id: 7, read_ct: 1, message: { jobId: JOB } }])];
  const job = s.job === undefined
    ? { id: JOB, item_id: ITEM, version: 3, action: 'publish', status: 'queued', correlation_id: CORR, item_type: 'lesson', course_id: COURSE, premium: false, topic_ids: [TOPIC] }
    : s.job;
  const version = s.version === undefined ? { locale: 'sv', status: 'approved', body: lessonBody } : s.version;
  const { db, calls } = fakeDb((text) => {
    if (text.includes('read_events')) return messages.splice(0, 1);
    if (text.includes('pg_try_advisory_xact_lock')) return [{ ok: s.lock ?? true }];
    if (text.includes('read_ct >= $1')) return s.died?.splice(0) ?? [];
    if (text.includes('from content.publish_jobs j')) return job ? [job] : [];
    if (text.startsWith('select locale, status, body')) return Array.isArray(version) ? version : version ? [version] : [];
    if (text.includes('from content.questions')) return s.question === null ? [] : [s.question ?? bankQuestion];
    if (text.startsWith('select slug')) return [{ slug: 'calculus-one', title: { en: 'Calculus', sv: 'Analys' }, chapters: [{ title: { en: 'Limits', sv: 'Gränser' }, lessonIds: [ITEM] }] }];
    if (text.startsWith('select distinct i.course_id')) return (job?.['item_type'] ?? 'lesson') === 'lesson' ? [{ course_id: COURSE }] : [];
    if (text.includes('v.content_hash')) return s.live?.() === false ? [] : [{ lesson_id: ITEM, premium: false, body: s.liveBody ?? lessonBody, content_hash: 'b'.repeat(64) }];
    if (text.includes('as markdown')) return s.live?.() === false ? [] : [{ lesson_id: ITEM, course_id: COURSE, premium: false, title: lessonBody.title, markdown: lessonBody.markdown, topics: ['Gränsvärden'] }];
    if (text.includes('bool_or(i.premium)')) return s.live?.() === false ? [] : [{ course_id: COURSE, slug: 'calculus-one', title: 'Analys', premium: false, topics: [{ topicId: TOPIC, title: 'Gränsvärden' }] }];
    return [];
  });
  const writes: { bucket: 'public' | 'premium' | 'private'; key: string; json: string }[] = [];
  const fullStore: PublishStore = {
    putPublic: store.putPublic ?? (async (key, json) => void writes.push({ bucket: 'public', key, json })),
    putPremium: store.putPremium ?? (async (key, json) => void writes.push({ bucket: 'premium', key, json })),
    putPrivate: store.putPrivate ?? (async (key, json) => void writes.push({ bucket: 'private', key, json })),
  };
  const purged: string[][] = [];
  const errors: unknown[] = [];
  const publish = createContentPublisher({
    db,
    store: fullStore,
    purge: async (paths) => {
      purged.push(paths);
      await purge(paths);
    },
    onError: (error) => void errors.push(error),
  });
  const sql = (fragment: string) => calls.filter((c) => c.text.includes(fragment));
  return { publish, calls, writes, purged, errors, sql };
}

const PUBLIC_FILES = ['outline.json', 'search.json', 'formulas.json', 'catalog.json'].flatMap((file) =>
  ['en', 'sv'].map((locale) => (/^[of]/.test(file) ? `${locale}/courses/${COURSE}/${file}` : `${locale}/${file}`)),
);

describe('content publisher', () => {
  it('writes a premium lesson to the private bucket only', async () => {
    const { publish, writes } = setup({ job: { id: JOB, item_id: ITEM, version: 3, action: 'publish', status: 'queued', correlation_id: CORR, item_type: 'lesson', course_id: COURSE, premium: true, topic_ids: [TOPIC] } });
    expect((await publish()).succeeded).toBe(1);
    expect(writes[0]?.bucket).toBe('premium');
    expect(writes.filter((w) => w.key.endsWith(`/${ITEM}.json`)).map((w) => w.bucket)).toEqual(['premium']);
  });

  it('publishes a lesson: bundle and pack first, outlines, search files and formula sheets, catalogues last, then the event and the archive', async () => {
    const { publish, writes, purged, sql, calls } = setup();
    expect(await publish()).toEqual({ read: 1, succeeded: 1, skipped: 0, retried: 0, failed: 0, busy: 0 });
    expect(writes.map((w) => `${w.bucket}:${w.key.replace(/[0-9a-f]{64}/, 'H')}`)).toEqual([
      `public:sv/courses/${COURSE}/H/${ITEM}.json`,
      `private:context-packs/${ITEM}/3.json`,
      `public:en/courses/${COURSE}/outline.json`,
      `public:sv/courses/${COURSE}/outline.json`,
      'public:en/search.json',
      'public:sv/search.json',
      `public:en/courses/${COURSE}/formulas.json`,
      `public:sv/courses/${COURSE}/formulas.json`,
      'public:en/catalog.json',
      'public:sv/catalog.json',
    ]);
    expect([2, 3].map((i) => (JSON.parse(writes[i]?.json ?? '') as { title: string }).title)).toEqual(['Calculus', 'Analys']);
    expect(JSON.parse(writes[5]?.json ?? '')).toEqual({
      locale: 'sv', lessons: [{ lessonId: ITEM, courseId: COURSE, title: 'Gränsvärden', premium: false, topics: ['Gränsvärden'], headings: ['Gränsvärden'] }],
    });
    expect(JSON.parse(writes[9]?.json ?? '')).toEqual({ locale: 'sv', courses: [{ courseId: COURSE, title: 'Analys', premium: false, topics: [{ topicId: TOPIC, title: 'Gränsvärden' }] }] });
    const published = sql("set status = 'published'")[0];
    expect(published?.values).toEqual([ITEM, 3, expect.stringMatching(/^[0-9a-f]{64}$/), `context-packs/${ITEM}/3.json`]);
    const outbox = sql('.outbox (')[0];
    expect(outbox?.values[2]).toBe('content.published');
    const envelope = JSON.parse(String(outbox?.values[3]));
    expect(envelope.meta.correlationId).toBe(CORR);
    expect(envelope.data).toEqual({
      itemType: 'lesson', itemId: ITEM, version: 3, courseId: COURSE, topicIds: [TOPIC], locales: ['sv'], contextPackKey: `context-packs/${ITEM}/3.json`, publishJobId: JOB,
    });
    const order = calls.map((c) => c.text);
    expect(order.findIndex((t) => t.includes("status = 'succeeded'"))).toBeLessThan(order.findIndex((t) => t.includes('pgmq.archive')));
    expect(sql('pgmq.archive')[0]?.values).toEqual(['7']);
    expect(purged).toEqual([[
      `/content/v1/en/courses/${COURSE}/outline.json`, `/content/v1/sv/courses/${COURSE}/outline.json`,
      '/content/v1/en/search.json', '/content/v1/sv/search.json', `/content/v1/en/courses/${COURSE}/formulas.json`, `/content/v1/sv/courses/${COURSE}/formulas.json`,
      '/content/v1/en/catalog.json', '/content/v1/sv/catalog.json',
    ]]);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
  });

  it('publishing sv supersedes only sv rows and sets only the sv live version, so en stays live', async () => {
    const { publish, sql } = setup();
    await publish();
    expect(sql("set status = 'superseded'").map((c) => [c.text.includes('locale = any($2)'), c.values])).toEqual([[true, [ITEM, ['sv']]]]);
    const live = sql('published_version_sv = case')[0];
    expect(live?.text).toContain("published_version_en = case when 'en' = any($3) then $2 else published_version_en end");
    expect(live?.values).toEqual([ITEM, 3, ['sv'], [TOPIC]]);
  });

  it('skips a job that already finished, so a redelivered message is harmless', async () => {
    const { publish, writes, sql } = setup({ job: { id: JOB, status: 'succeeded' } });
    expect((await publish()).skipped).toBe(1);
    expect(writes).toEqual([]);
    expect(sql('.outbox (')).toHaveLength(0);
    expect(sql('pgmq.archive')).toHaveLength(1);
  });

  it('leaves the message and the old catalogue when Storage fails, and retries', async () => {
    const { publish, writes, sql } = setup({}, { putPrivate: async () => { throw new Error('storage down'); } });
    expect(await publish()).toMatchObject({ read: 1, retried: 1, succeeded: 0 });
    expect(writes.map((w) => w.key)).not.toContain('sv/catalog.json');
    expect(sql('.outbox (')).toHaveLength(0);
    expect(sql('pgmq.archive')).toHaveLength(0);
    expect(sql('set error_code')[0]?.values).toEqual([JOB, 'PUBLISH_ERROR', false]);
  });

  it('fails the job on the last read so the next read dead-letters the message', async () => {
    const { publish, sql } = setup(
      { messages: [{ msg_id: 7, read_ct: 5, message: { jobId: JOB } }] },
      { putPublic: async () => { throw new Error('storage down'); } },
    );
    expect((await publish()).failed).toBe(1);
    expect(sql('set error_code')[0]?.values).toEqual([JOB, 'PUBLISH_ERROR', true]);
    expect(sql('pgmq.archive')).toHaveLength(0);
  });

  it.each(['en', 'sv'])('puts every public file back to what is live when a job finally fails at %s/catalog.json', async (locale) => {
    let failed = false;
    const formulaBody = { title: 'Never live', markdown: ':::formula Never live\n$x$\n:::' };
    const files = new Map<string, string>();
    const { publish, purged, errors } = setup(
      {
        messages: [{ msg_id: 7, read_ct: 5, message: { jobId: JOB } }],
        version: { locale: 'sv', status: 'approved', body: formulaBody },
        live: () => !failed,
        liveBody: formulaBody,
      },
      {
        putPublic: async (key, json) => {
          if (key === `${locale}/catalog.json` && !failed) {
            failed = true;
            expect(files.get(`sv/courses/${COURSE}/outline.json`)).toContain('"formulas":true');
            expect(files.get(`sv/courses/${COURSE}/formulas.json`)).toContain('Never live');
            throw new Error('storage down');
          }
          files.set(key, json);
        },
      },
    );
    expect((await publish()).failed).toBe(1);
    const file = (key: string) => JSON.parse(files.get(key) ?? '') as unknown;
    for (const l of ['en', 'sv']) {
      const title = l === 'en' ? 'Calculus' : 'Analys';
      expect(file(`${l}/courses/${COURSE}/outline.json`)).toEqual({ courseId: COURSE, title, chapters: [] });
      expect(file(`${l}/search.json`)).toEqual({ locale: l, lessons: [] });
      expect(file(`${l}/courses/${COURSE}/formulas.json`)).toEqual({ locale: l, courseId: COURSE, title, lessons: [], premiumFormulas: false });
      expect(file(`${l}/catalog.json`)).toEqual({ locale: l, courses: [] });
    }
    expect(purged.map((paths) => [...paths].sort())).toEqual([PUBLIC_FILES.map((key) => `/content/v1/${key}`).sort()]);
    expect(errors).toEqual([]);
  });

  it('restores only after every write of the failed attempt has ended', async () => {
    const log: string[] = [];
    let failed = false;
    const { publish } = setup(
      { messages: [{ msg_id: 7, read_ct: 5, message: { jobId: JOB } }] },
      {
        putPublic: async (key) => {
          if (key === 'en/catalog.json' && !failed) {
            failed = true;
            throw new Error('storage down');
          }
          if (key === 'sv/catalog.json') {
            if (!log.includes('late write')) await new Promise((resolve) => setTimeout(resolve, 20));
            log.push(log.includes('late write') ? 'restored' : 'late write');
          }
        },
      },
    );
    expect((await publish()).failed).toBe(1);
    expect(log).toEqual(['late write', 'restored']);
  });

  it('restores the other public files when one of them cannot be written', async () => {
    const files = new Set<string>();
    const { publish, errors } = setup(
      { messages: [], died: [{ id: JOB }] },
      {
        putPublic: async (key) => {
          if (key.endsWith('outline.json')) throw new Error('storage down');
          files.add(key);
        },
      },
    );
    await publish();
    expect([...files].sort()).toEqual(PUBLIC_FILES.filter((key) => !key.endsWith('outline.json')).sort());
    expect(errors).toHaveLength(1);
  });

  it('restores the public files when a retry is refused, as the attempt before it may have written them', async () => {
    const { publish, writes } = setup({ messages: [{ msg_id: 7, read_ct: 2, message: { jobId: JOB } }], version: null });
    expect((await publish()).failed).toBe(1);
    expect(writes.map((w) => w.key).sort()).toEqual([...PUBLIC_FILES].sort());
  });

  it('reports search files it cannot put back, still fails the job, and goes on with the next one', async () => {
    const down = new Error('storage down');
    // Both files, by the job and then by the restore.
    let failing = 4;
    const { publish, errors, sql } = setup(
      { messages: [{ msg_id: 7, read_ct: 5, message: { jobId: JOB } }, { msg_id: 8, read_ct: 1, message: { jobId: JOB } }] },
      {
        putPublic: async (key) => {
          if (key.endsWith('search.json') && failing-- > 0) throw down;
        },
      },
    );
    expect(await publish()).toMatchObject({ read: 2, failed: 1, succeeded: 1 });
    expect(sql('set error_code').map((c) => c.values)).toEqual([[JOB, 'PUBLISH_ERROR', true]]);
    expect(errors).toEqual([expect.objectContaining({ cause: down })]);
  });

  it('starts no job once restoring the public files has used up the drain time', async () => {
    let time = 0;
    const { db } = fakeDb((text) => {
      if (text.includes('read_ct >= $1')) return [{ id: JOB }];
      if (text.includes('read_events')) return [{ msg_id: 7, read_ct: 1, message: { jobId: JOB } }];
      if (text.startsWith('select distinct i.course_id')) return [{ course_id: COURSE }];
      return text.includes('as ok') ? [{ ok: true }] : [];
    });
    const store: PublishStore = { putPublic: async () => void (time += 5_000), putPremium: async () => undefined, putPrivate: async () => undefined };
    expect(await createContentPublisher({ db, store, purge: async () => undefined, now: () => time })()).toMatchObject({ read: 0 });
  });

  it('puts every public file back when the fifth attempt died without a trace', async () => {
    const { publish, writes } = setup({ messages: [], died: [{ id: JOB }] });
    expect(await publish()).toMatchObject({ read: 0, failed: 0 });
    expect(writes.map((w) => w.key).sort()).toEqual([...PUBLIC_FILES].sort());
  });

  it('fails at once and dead-letters when the publish can never succeed', async () => {
    const big = { ...lessonBody, markdown: 'x'.repeat(MAX_PACK_TOKENS * 3) };
    for (const [version, code] of [
      [{ locale: 'sv', status: 'approved', body: big }, 'CONTEXT_PACK_TOO_LARGE'],
      [{ locale: 'sv', status: 'draft', body: lessonBody }, 'VERSION_NOT_APPROVED'],
      [null, 'VERSION_NOT_APPROVED'],
    ] as const) {
      const { publish, writes, sql } = setup({ version });
      expect((await publish()).failed).toBe(1);
      expect(writes).toEqual([]);
      expect(sql('set error_code')[0]?.values).toEqual([JOB, code, true]);
      expect(sql("pgmq.send('content_publish_dlq'")[0]?.values).toEqual([JSON.stringify({ jobId: JOB })]);
      expect(sql('pgmq.archive')).toHaveLength(1);
    }
  });

  it('reads nothing while another publisher holds the lock', async () => {
    const { publish, calls } = setup({ lock: false });
    expect(await publish()).toEqual({ read: 0, succeeded: 0, skipped: 0, retried: 0, failed: 0, busy: 1 });
    expect(calls).toHaveLength(1);
  });

  it('fails the jobs of messages past their last read before a read can dead-letter them', async () => {
    const { publish, calls, sql } = setup({ messages: [] });
    expect((await publish()).read).toBe(0);
    expect(sql('read_ct >= $1')[0]?.values).toEqual([5]);
    const order = calls.map((c) => c.text);
    expect(order.findIndex((t) => t.includes('read_ct >= $1'))).toBeLessThan(order.findIndex((t) => t.includes('read_events')));
  });

  it('dead-letters a message without a job ID', async () => {
    const { publish, sql } = setup({ messages: [{ msg_id: 9, read_ct: 1, message: { jobId: 'nope' } }] });
    expect((await publish()).failed).toBe(1);
    expect(sql("pgmq.send('content_publish_dlq'")[0]?.values).toEqual([JSON.stringify({ jobId: 'nope' })]);
    expect(sql('pgmq.archive')[0]?.values).toEqual(['9']);
  });

  it('writes the search files and the catalogues again when an author changed a topic, catalogues last, and no event', async () => {
    const { publish, writes, purged, sql } = setup({ messages: [{ msg_id: 9, read_ct: 1, message: { catalog: true } }] });
    expect(await publish()).toMatchObject({ read: 1, succeeded: 1, failed: 0 });
    const files = ['en/search.json', 'sv/search.json', 'en/catalog.json', 'sv/catalog.json'];
    expect(writes.map((w) => w.key)).toEqual(files);
    expect(purged).toEqual([files.map((f) => `/content/v1/${f}`)]);
    expect(sql('pgmq.archive')[0]?.values).toEqual(['9']);
    expect(sql('.outbox (')).toEqual([]);
  });

  it('leaves that message in the queue when Storage fails or another publisher works', async () => {
    const messages = [{ msg_id: 9, read_ct: 5, message: { catalog: true } }];
    const down = setup({ messages }, { putPublic: async () => Promise.reject(new Error('storage down')) });
    expect(await down.publish()).toMatchObject({ retried: 1, succeeded: 0 });
    expect(down.sql('pgmq.archive')).toEqual([]);
    expect(down.purged).toEqual([]);
    const busy = setup({ messages, lock: false });
    expect(await busy.publish()).toMatchObject({ busy: 1 });
    expect(busy.sql('pgmq.archive')).toEqual([]);
  });

  it('still succeeds when the cache purge fails', async () => {
    const { publish } = setup({}, {}, async () => { throw new Error('vercel down'); });
    expect((await publish()).succeeded).toBe(1);
  });

  const examJob = { id: JOB, item_id: ITEM, version: 2, action: 'publish', status: 'queued', correlation_id: null, item_type: 'examQuestion', course_id: COURSE, premium: false, topic_ids: [], question_id: ITEM };

  const both = [{ locale: 'en', status: 'approved', body: { markdown: 'What is 2+2?' } }, { locale: 'sv', status: 'approved', body: { markdown: 'Vad är 2+2?' } }];

  it('publishes both locales of an exam question version as one private grading pack with the answer key and solutions', async () => {
    const { publish, writes, sql } = setup({ job: examJob, version: both });
    expect((await publish()).succeeded).toBe(1);
    // The search files and catalogues follow, as the question can bring a topic they do not name yet; the outlines hold lessons only.
    expect(writes.map((w) => `${w.bucket}:${w.key}`)).toEqual([`private:grading-packs/${ITEM}/2.json`, 'public:en/search.json', 'public:sv/search.json', 'public:en/catalog.json', 'public:sv/catalog.json']);
    expect(sql('from content.questions')[0]?.values).toEqual([ITEM, 2]);
    const pack = JSON.parse(writes[0]?.json ?? '');
    expect(pack.bodies).toEqual({ en: { markdown: 'What is 2+2?' }, sv: { markdown: 'Vad är 2+2?' } });
    expect(pack.question).toEqual({ type: 'numeric', stem: bankQuestion.stem, answerKey: 4, solution: bankQuestion.solution, tolerance: 0.5 });
    expect(sql("set status = 'superseded'")[0]?.values).toEqual([ITEM, ['en', 'sv']]);
    expect(sql('published_version_en = case')[0]?.values).toEqual([ITEM, 2, ['en', 'sv'], []]);
    const envelope = JSON.parse(String(sql('.outbox (')[0]?.values[3]));
    expect(envelope.data.locales).toEqual(['en', 'sv']);
    expect(envelope.data).not.toHaveProperty('contextPackKey');
  });

  it('takes the topics of the version it publishes, and keeps those of the item for a version without', async () => {
    for (const [own, expected] of [[{ topicIds: ['new'] }, ['new']], [{}, ['live']]] as const) {
      const { publish, writes, sql } = setup({ job: { ...examJob, topic_ids: ['live'] }, version: both.map((v) => ({ ...v, body: { ...v.body, ...own } })) });
      expect((await publish()).succeeded).toBe(1);
      expect(JSON.parse(writes[0]?.json ?? '').topicIds).toEqual(expected);
      expect(sql('topic_ids = $4')[0]?.values[3]).toEqual(expected);
      expect(JSON.parse(String(sql('.outbox (')[0]?.values[3])).data.topicIds).toEqual(expected);
    }
  });

  it.each(['exercise', 'examQuestion'])('rewrites the search files with the catalogues for an %s, so that both have the same names of topics', async (item_type) => {
    const { publish, writes } = setup({ job: { ...examJob, item_type }, version: both });
    expect((await publish()).succeeded).toBe(1);
    expect(writes.map((w) => w.key)).toEqual([`grading-packs/${ITEM}/2.json`, 'en/search.json', 'sv/search.json', 'en/catalog.json', 'sv/catalog.json']);
  });

  it('adds the level of an exercise to its event, never that of an exam question, and never to a pack', async () => {
    const question = { ...bankQuestion, difficulty: 'hard' };
    for (const [itemType, expected] of [['exercise', 'hard'], ['examQuestion', undefined]] as const) {
      const { publish, writes, sql } = setup({ job: { ...examJob, item_type: itemType }, version: both, question });
      expect((await publish()).succeeded).toBe(1);
      expect(JSON.parse(String(sql('.outbox (')[0]?.values[3])).data.difficulty).toBe(expected);
      expect(writes.map((w) => w.json).join()).not.toContain('difficulty');
    }
    const { publish, sql } = setup({ job: { ...examJob, item_type: 'exercise' }, version: both });
    await publish();
    expect(JSON.parse(String(sql('.outbox (')[0]?.values[3])).data).not.toHaveProperty('difficulty');
  });

  it('refuses a version whose other locale is not approved', async () => {
    const { publish, writes, sql } = setup({ job: examJob, version: [both[0] as Record<string, unknown>, { ...both[1], status: 'review' }] });
    expect((await publish()).failed).toBe(1);
    expect(writes).toEqual([]);
    expect(sql('set error_code')[0]?.values).toEqual([JOB, 'VERSION_NOT_APPROVED', true]);
  });

  it('fails and dead-letters a graded item whose question is missing or has no solution, writing nothing', async () => {
    for (const question of [null, { ...bankQuestion, solution: { en: 'x', sv: '' } }]) {
      const { publish, writes, sql } = setup({ job: examJob, question, version: { locale: 'en', status: 'approved', body: {} } });
      expect((await publish()).failed).toBe(1);
      expect(writes).toEqual([]);
      expect(sql('set error_code')[0]?.values).toEqual([JOB, 'QUESTION_INCOMPLETE', true]);
    }
  });

  it('never puts a solution in a public lesson bundle', async () => {
    const { writes, publish } = setup();
    await publish();
    expect(writes.filter((w) => w.bucket === 'public').some((w) => w.json.includes('$2+2=4$'))).toBe(false);
  });

  it('unpublishes both locales, so republishing one later cannot bring the other back', async () => {
    const { publish, writes, sql } = setup({
      live: () => false,
      job: { id: JOB, item_id: ITEM, version: 3, action: 'unpublish', status: 'queued', correlation_id: CORR, item_type: 'lesson', course_id: COURSE, premium: false, topic_ids: [] },
    });
    expect((await publish()).succeeded).toBe(1);
    expect(sql('published_version_en = null, published_version_sv = null')[0]?.values).toEqual([ITEM]);
    expect(sql("set status = 'superseded'")[0]?.values).toEqual([ITEM]);
    expect(writes.map((w) => w.key)).toEqual([`en/courses/${COURSE}/outline.json`, `sv/courses/${COURSE}/outline.json`, 'en/search.json', 'sv/search.json', `en/courses/${COURSE}/formulas.json`, `sv/courses/${COURSE}/formulas.json`, 'en/catalog.json', 'sv/catalog.json']);
    expect(JSON.parse(writes[3]?.json ?? '')).toEqual({ locale: 'sv', lessons: [] });
    expect(sql('.outbox (')).toHaveLength(0);
  });

  it('fails a job whose item has no course', async () => {
    const { publish, sql } = setup({ job: { id: JOB, item_id: ITEM, version: 3, action: 'publish', status: 'queued', item_type: 'examTemplate', course_id: null, topic_ids: [] } });
    expect((await publish()).failed).toBe(1);
    expect(sql('set error_code')[0]?.values).toEqual([JOB, 'COURSE_REQUIRED', true]);
  });
});

describe('s3PublishStore', () => {
  it('writes public bundles, premium bundles and private packs to their buckets', async () => {
    const sent: { input: Record<string, unknown> }[] = [];
    const client = { send: async (command: { input: Record<string, unknown> }) => void sent.push(command) } as unknown as S3Client;
    const store = s3PublishStore(client);
    await store.putPublic('en/catalog.json', '{}');
    await store.putPremium('en/courses/c/h/l.json', '{}');
    await store.putPrivate('context-packs/x/1.json', '{}');
    expect(sent.map((c) => [c.input['Bucket'], c.input['Key'], c.input['ContentType']])).toEqual([
      ['content-published', 'en/catalog.json', 'application/json'],
      ['content-premium', 'en/courses/c/h/l.json', 'application/json'],
      ['content-assets', 'context-packs/x/1.json', 'application/json'],
    ]);
  });
});
