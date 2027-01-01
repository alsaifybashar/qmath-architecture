// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearQueue } from '../../lessons/save-queue';
import { SectionView } from '../reader';
import { testFiles } from '../test-book';
import { LibraryView } from '../views';
import { COLOURS, type Mark } from './api';
import { BookMarks } from './book-marks';
import { markMessages } from './messages';
import { stillWaiting, waitingMarks } from './use-marks';

const m = markMessages('en');
const EDITION = '2026-12-31.a';
type Call = { method: string; path: string; body: Record<string, unknown> | undefined };
let root: Root;
/** The marks on the server, by student, and the answers that come before its own ones. */
let server: Map<string, Mark[]>;
let positions: Map<string, string>;
let calls: Call[];
let fail: (call: Call) => Response | undefined;
/** The server takes the request, and its answer never comes. */
let lose: (call: Call) => boolean;
let inits: RequestInit[];
let hold: Promise<void> | undefined;
/** Who is signed in now, perhaps in another tab. */
let session: string;
let highlights: Map<string, Set<Range>>;

const conflict = (reason: string, more: object = {}) => Response.json({ code: 'CONFLICT', status: 409, extra: { reason }, ...more }, { status: 409 });
const marksOf = (owner = 'A') => server.get(owner) ?? [];
/** api.md §4.2, as far as the page needs it. */
function answer({ method, path, body }: Call, owner: string): Response {
  const url = new URL(path, 'http://x');
  const marks = marksOf(owner);
  const id = url.pathname.split('/').at(-1) ?? '';
  const mark = marks.find((a) => a.annotationId === id);
  const put = (next: Mark) => {
    server.set(owner, [next, ...marks.filter((a) => a !== mark)]);
    return Response.json(next);
  };
  if (url.pathname.includes('reading-positions')) {
    if (method === 'PUT') positions.set(owner, String(body?.['sectionId']));
    return Response.json({ bookId: id, sectionId: positions.get(owner) ?? null });
  }
  if (method === 'GET') {
    const limit = Number(url.searchParams.get('limit') ?? 20);
    const from = Number(url.searchParams.get('cursor') ?? 0);
    const sectionId = url.searchParams.get('sectionId');
    const some = marks.filter((a) => sectionId === null || a.sectionId === sectionId);
    return Response.json({ items: some.slice(from, from + limit), nextCursor: some.length > from + limit ? String(from + limit) : null });
  }
  if (method === 'DELETE') {
    if (mark && mark.version !== url.searchParams.get('version')) return conflict('COMMENT_CHANGED');
    server.set(
      owner,
      marks.filter((a) => a !== mark),
    );
    return new Response(null, { status: 204 });
  }
  if (body?.['kind']) return mark ? Response.json(mark) : put({ startBlock: null, startOffset: null, endBlock: null, endOffset: null, quote: null, colour: null, ...body, annotationId: id, comment: '', version: null } as Mark);
  if (!mark) return Response.json({ code: 'NOT_FOUND', status: 404 }, { status: 404 });
  if (body?.['colour']) return put({ ...mark, colour: body['colour'] as Mark['colour'] });
  if (body?.['version'] !== mark.version) return conflict('COMMENT_CHANGED');
  return put({ ...mark, comment: String(body?.['comment']), version: body?.['comment'] === '' ? null : `v${calls.length}` });
}

const settle = (ms = 7_000) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** Holds every request from now on, until the returned function is called. */
const holdAll = () => {
  let go = () => {};
  hold = new Promise((done) => (go = done));
  return async () => {
    hold = undefined;
    go();
    await settle();
  };
};
const show = async (view: ReactNode) => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(view));
  // KaTeX comes from a file, which the clock of the test does not wait for.
  for (let i = 0; i < 20; i++) await act(async () => void (await import('katex')));
  await settle();
};
const read = async (owner: string | undefined = 'A', sectionId = 'sec-vectors') => {
  session = owner;
  await show(<SectionView locale="en" bookId="made-up" sectionId={sectionId} owner={owner} />);
  await vi.waitFor(() => expect(document.querySelector('.qm-block-button')).not.toBeNull());
  await settle();
};
const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const textNode = (id: string, part: string) => {
  const walk = document.createTreeWalker(document.getElementById(id) as Node, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) if (n.data.includes(part)) return { node: n, at: n.data.indexOf(part) };
  throw new Error(`no "${part}" in ${id}`);
};
const select = async (id: string, from: string, id2: string, to: string) => {
  const [a, b] = [textNode(id, from), textNode(id2, to)];
  await act(async () => {
    getSelection()?.setBaseAndExtent(a.node, a.at, b.node, b.at + to.length);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await settle(300);
};
const button = (name: string, within = '') => [...document.querySelectorAll<HTMLElement>(`${within} button`)].find((b) => b.textContent === name);
const press = async (name: string, within = '.qm-marks-ui') => {
  const found = button(name, within);
  if (!found) throw new Error(`no button "${name}"`);
  await act(async () => found.click());
  await settle();
};
const pick = (name: string) => press(name, '.qm-mark-picker');
const field = () => $('.qm-mark-picker textarea') as HTMLTextAreaElement;
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
const cards = () => [...document.querySelectorAll<HTMLElement>('.qm-book-marks li')].map((li) => li.textContent ?? '');
const openCard = async (part: string) => {
  const card = [...document.querySelectorAll<HTMLElement>('.qm-book-marks li button')].find((b) => b.textContent?.includes(part));
  await act(async () => card?.click());
  await settle(300);
};
const notice = () => $('.qm-mark-notice')?.textContent ?? '';
const kept = () => Object.keys(sessionStorage).filter((key) => key.startsWith('qm:note:'));
const down = () => Response.json({}, { status: 502 });
const puts = () => calls.filter((c) => c.method === 'PUT' && c.path.includes('/annotations/'));
const comment = async (text: string) => {
  await select('p1', 'length', 'p1', 'direction');
  await pick(m.comment);
  await type(text);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  sessionStorage.clear();
  localStorage.clear();
  server = new Map();
  positions = new Map();
  calls = [];
  fail = () => undefined;
  lose = () => false;
  inits = [];
  hold = undefined;
  highlights = new Map();
  vi.stubGlobal('CSS', { highlights });
  vi.stubGlobal('Highlight', class extends Set<Range> { constructor(...ranges: Range[]) { super(ranges); } });
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    if (path.startsWith('/content/')) return testFiles[path] === undefined ? new Response('', { status: 404 }) : Response.json(testFiles[path]);
    const call = { method: init.method ?? 'GET', path, body: init.body === undefined ? undefined : (JSON.parse(String(init.body)) as Record<string, unknown>) };
    calls.push(call);
    inits.push(init);
    await hold;
    if (new Headers(init.headers).get('x-qmath-page-owner') !== session) return Response.json({ code: 'UNAUTHENTICATED', status: 401 }, { status: 401 });
    const failure = fail(call);
    if (failure) return failure;
    const got = answer(call, session);
    if (lose(call)) throw new TypeError('lost');
    return got;
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('marking', () => {
  it('marks whole words across a formula, draws them, and finds them after a reload', async () => {
    await read();
    await select('p1', 'ector', 'p1', 'leng');
    await pick(m.colours.unsure);
    expect(marksOf()).toMatchObject([{ kind: 'highlight', bookId: 'made-up', edition: EDITION, sectionId: 'sec-vectors', startBlock: 'p1', startOffset: 2, endBlock: 'p1', quote: 'vector \uFFFC has a length', colour: 'unsure', comment: '' }]);
    expect(marksOf()[0]?.annotationId).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    expect($('.qm-mark-picker')).toBeNull();
    await read();
    expect([...(highlights.get('qm-unsure') ?? [])]).toHaveLength(1);
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toContain(m.colours.unsure);
    expect($('.qm-book-marks .katex')).not.toBeNull();
    expect($('#p1 > .qm-block-button')?.getAttribute('aria-label')).toContain(m.colours.unsure);
  });

  it('draws only the words of the quote, not a figure or the title of a box between two paragraphs', async () => {
    await read();
    const figure = Object.assign(document.createElement('div'), { textContent: 'Turn v around' });
    document.getElementById('p2')?.after(figure);
    const between = [figure, document.querySelector('#def-multiple .bk-box-title') as Element];
    const drawn = (name: string) => [...(highlights.get(name) ?? [])];
    await select('p1', 'direction', 'def-multiple-p1', 'multiple');
    const picked = drawn('qm-picked');
    await pick(m.colours.learned);
    for (const ranges of [picked, drawn('qm-learned')]) {
      expect(ranges[0]?.toString()).toMatch(/^direction/);
      expect(ranges.at(-1)?.toString()).toBe('A multiple');
      for (const el of between) expect(ranges.some((range) => range.intersectsNode(el))).toBe(false);
    }
  });

  it('keeps the choices beside the words when the text above them grows, also while a comment is written', async () => {
    const watching = new Map<Element, () => void>();
    vi.stubGlobal('ResizeObserver', class {
      seen: Element[] = [];
      constructor(private readonly changed: () => void) {}
      observe(el: Element) { this.seen.push(el); watching.set(el, this.changed); }
      disconnect() { for (const el of this.seen) if (watching.get(el) === this.changed) watching.delete(el); }
    });
    let top = 300;
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(50, top, 100, 20));
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => [new DOMRect(50, top, 100, 20)] as unknown as DOMRectList);
    await read();
    const text = $('.qm-book-text') as HTMLElement;
    const y = () => $('.qm-mark-picker')?.style.getPropertyValue('--qm-y');
    const grow = async (by: number) => {
      top += by;
      await act(async () => watching.get(text)?.());
    };
    await select('p1', 'length', 'p1', 'direction');
    expect(y()).toBe('330px');
    await grow(200);
    expect(y()).toBe('530px');
    await pick(m.comment);
    await type('half a sent');
    const before = y();
    await grow(0);
    expect(y()).toBe(before);
    // Also when the words are not on the screen now.
    await grow(5000);
    expect(parseFloat(y() ?? '') - parseFloat(before ?? '')).toBe(5000);
    expect($('.qm-mark-picker')?.hasAttribute('data-at')).toBe(false);
    expect(field().value).toBe('half a sent');
    expect(document.activeElement).toBe(field());
    await pick(m.close);
    expect(watching.has(text)).toBe(false);
  });

  it('marks over several paragraphs, and the list still works without highlights in the browser', async () => {
    vi.stubGlobal('CSS', {});
    await read();
    await select('p1', 'never', 'def-multiple-p1', 'multiple');
    await pick(m.colours.learned);
    expect(marksOf()[0]).toMatchObject({ startBlock: 'p1', endBlock: 'def-multiple-p1' });
    expect(cards()).toHaveLength(1);
  });

  it('marks a paragraph from the keyboard, goes on with the arrows and comes back', async () => {
    await read();
    const blocks = [...document.querySelectorAll<HTMLElement>('.qm-block-button')];
    expect(blocks.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    blocks[0]?.focus();
    await act(async () => void blocks[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    expect(document.activeElement).toBe(blocks[1]);
    await act(async () => blocks[0]?.click());
    expect($('.qm-mark-picker')?.contains(document.activeElement)).toBe(true);
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect($('.qm-mark-picker')).toBeNull();
    expect(marksOf()).toEqual([]);
  });

  it('changes the kind, one request after another, so that the last one counts', async () => {
    await read();
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.important);
    let go = () => {};
    hold = new Promise((done) => (go = done));
    const before = puts().length;
    for (const colour of ['learned', 'unsure'] as const) {
      await openCard('length');
      await pick(m.colours[colour]);
    }
    expect(puts()).toHaveLength(before + 1);
    go();
    hold = undefined;
    await settle();
    expect(puts()).toHaveLength(before + 2);
    expect(marksOf()[0]?.colour).toBe('unsure');
    expect(cards()[0]).toContain(m.colours.unsure);
  });

  it('removes a mark, and brings it back with its comment', async () => {
    await read();
    await comment('Mine');
    await pick('Save');
    await openCard('Mine');
    await pick(m.remove);
    expect(marksOf()).toEqual([]);
    expect(document.activeElement?.textContent).toBe(m.undo);
    await press(m.undo);
    expect(marksOf()).toMatchObject([{ comment: 'Mine', quote: 'length and a direction' }]);
    expect(kept()).toEqual([]);
  });

  it('sets and removes one bookmark, and remembers the section', async () => {
    await read();
    expect(positions.get('A')).toBe('sec-vectors');
    await act(async () => button(m.bookmark)?.click());
    await settle();
    expect(button(m.bookmark)?.getAttribute('aria-pressed')).toBe('true');
    expect(marksOf()).toMatchObject([{ kind: 'bookmark', sectionId: 'sec-vectors' }]);
    await act(async () => button(m.bookmark)?.click());
    await settle();
    expect(marksOf()).toEqual([]);
  });

  it('leaves a visitor to read', async () => {
    session = '';
    await show(<SectionView locale="sv" bookId="made-up" sectionId="sec-vectors" />);
    expect($('.qm-block-button')).toBeNull();
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain(markMessages('sv').visitor);
  });
});

describe('a comment', () => {
  it('is in the list and in the tab from the first letter, and on the server when it is saved', async () => {
    await read();
    await comment('Ask');
    expect(cards()[0]).toContain('Ask');
    expect(kept()).toHaveLength(1);
    expect(puts()).toEqual([]);
    await pick('Save');
    expect(marksOf()).toMatchObject([{ comment: 'Ask', colour: 'important' }]);
    expect(kept()).toEqual([]);
  });

  it('comes back after a reload, also when it was never saved', async () => {
    await read();
    await comment('Half a thought');
    await pick(m.close);
    await read();
    expect(cards()[0]).toContain('Half a thought');
    expect(notice()).toContain(m.waiting(1));
    await press(m.saveNow, '.qm-mark-notice');
    expect(marksOf()).toMatchObject([{ comment: 'Half a thought' }]);
  });

  it('leaves nothing when it is typed and cleared', async () => {
    await read();
    await comment('x');
    await type('');
    await pick(m.close);
    expect([cards(), kept(), marksOf()]).toEqual([[], [], []]);
  });

  it('that changed on another device is shown, and the student chooses', async () => {
    await read();
    await comment('First');
    await pick('Save');
    server.set('A', [{ ...(marksOf()[0] as Mark), comment: 'From the phone', version: 'phone' }]);
    await openCard('First');
    await type('From the desk');
    const before = puts().length;
    await pick('Save');
    expect(puts()).toHaveLength(before + 1);
    expect($('.qm-mark-picker')?.textContent).toContain('From the phone');
    expect(marksOf()[0]?.comment).toBe('From the phone');
    await pick('Save my text instead');
    expect(marksOf()[0]?.comment).toBe('From the desk');
  });

  it('that the student has not seen keeps its mark from being removed', async () => {
    await read();
    await comment('First');
    await pick('Save');
    server.set('A', [{ ...(marksOf()[0] as Mark), comment: 'From the phone', version: 'phone' }]);
    await openCard('First');
    await pick(m.remove);
    expect(notice()).toContain(m.removeChanged);
    expect(cards()[0]).toContain('From the phone');
    expect(marksOf()).toHaveLength(1);
  });
});

describe('when something is wrong', () => {
  it('keeps a mark that could not be saved through a reload, and saves it later', async () => {
    await read();
    fail = (call) => (call.method === 'PUT' ? down() : undefined);
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.learned);
    expect(notice()).toContain(m.failed(1));
    expect(cards()).toHaveLength(1);
    fail = down;
    await read();
    expect(cards()[0]).toContain(m.colours.learned);
    fail = () => undefined;
    await press(m.saveNow, '.qm-mark-notice');
    expect(marksOf()).toMatchObject([{ colour: 'learned' }]);
    expect([kept(), notice()]).toEqual([[], '']);
  });

  it('lets the student read when the marks do not load', async () => {
    fail = down;
    await read();
    expect($('#p1')).not.toBeNull();
    expect(notice()).toContain(m.loadFailed);
    fail = () => undefined;
    await press(m.retry, '.qm-mark-notice');
    expect(notice()).toBe('');
  });

  it('tells after one time limit that the marks are late, and goes on trying', async () => {
    const answer = holdAll();
    await read();
    expect(notice()).toBe('');
    await settle(15_000);
    expect(notice()).toBe(`${m.loadSlow}${m.close}`);
    expect($('.qm-book-marks')?.textContent).toContain(m.loadSlow);
    await answer();
    expect(notice()).toBe('');
    expect($('.qm-book-marks')?.textContent).toContain(m.none);
  });

  it('leads from the list to all marks and notes', async () => {
    await read();
    expect([...document.querySelectorAll('.qm-book-marks a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([[m.allNotes, '/en/notes']]);
  });

  it('gives the words of the server for a limit, and does not ask again by itself', async () => {
    await read();
    const message = { en: 'The book is full.', sv: 'Boken är full.' };
    fail = (call) => (call.body?.['kind'] ? conflict('MARK_LIMIT', { extra: { reason: 'MARK_LIMIT', limit: 2000 }, message }) : undefined);
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.important);
    expect(puts()).toHaveLength(1);
    expect(notice()).toContain(message.en);
    expect(kept()).toHaveLength(1);
  });

  it('takes another ID when this one is in use', async () => {
    await read();
    fail = (call) => (call.body?.['kind'] ? conflict('ID_USED') : undefined);
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.important);
    fail = () => undefined;
    await press(m.retry, '.qm-mark-notice');
    const [first, second] = puts().map((c) => c.path);
    expect(second).not.toBe(first);
    expect(marksOf()).toHaveLength(1);
  });

  it('can save a mark again that was removed on another device', async () => {
    await read();
    await comment('Mine');
    await pick('Save');
    server.set('A', []);
    await openCard('Mine');
    await pick(m.colours.learned);
    expect(notice()).toContain(m.gone);
    await press(m.saveNow, '.qm-mark-notice');
    expect(marksOf()).toMatchObject([{ comment: 'Mine', colour: 'learned' }]);
  });

  it('puts the old kind back when the new one is not saved', async () => {
    await read();
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.important);
    fail = (call) => (call.method === 'PUT' ? down() : undefined);
    await openCard('length');
    await pick(m.colours.learned);
    expect(cards()[0]).toContain(m.colours.important);
    expect(notice()).toContain(m.colourFailed);
  });

  it('never writes to another student, and keeps the mark', async () => {
    await read();
    session = 'B';
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.important);
    expect(notice()).toContain(m.signedOut);
    expect([marksOf('A'), marksOf('B')]).toEqual([[], []]);
    expect(kept()).toHaveLength(1);
  });

  it('shows the next student on this device nothing, and leaves nothing after a sign-out', async () => {
    await read();
    await comment('Private');
    await read('B');
    expect(document.body.textContent).not.toContain('Private');
    expect(kept()).toEqual([]);
    await comment('Also private');
    expect(kept()).toHaveLength(1);
    clearQueue();
    expect(kept()).toEqual([]);
  });

  it('asks before the page is left only when the browser keeps nothing', async () => {
    const leaves = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    await read();
    fail = (call) => (call.method === 'PUT' ? down() : undefined);
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.important);
    expect(leaves()).toBe(true);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    sessionStorage.clear();
    await select('p1', 'never', 'p1', 'never');
    await pick(m.colours.important);
    expect(notice()).toContain(m.editor.notKept);
    expect(leaves()).toBe(false);
  });
});

describe('what must not be lost', () => {
  const save = async (text: string) => {
    await comment(text);
    await pick('Save');
  };
  const elsewhere = (change: Partial<Mark>) => void server.set('A', [{ ...(marksOf()[0] as Mark), ...change }, ...marksOf().slice(1)]);
  /** The next list is the one of now, but it comes only when the returned function is called. */
  const slowList = () => {
    const list = Response.json({ items: marksOf(), nextCursor: null });
    let go = () => {};
    const real = fetch;
    vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
      if (!path.includes('annotations?')) return real(path, init);
      await new Promise<void>((done) => (go = done));
      return list;
    });
    return async () => {
      go();
      await settle();
    };
  };

  it('shows the comment of the other device also when the student types on while it is read', async () => {
    await read();
    await save('First');
    elsewhere({ comment: 'From the phone', version: 'phone' });
    await openCard('First');
    await type('From the desk');
    const go = slowList();
    await pick('Save');
    await type('From the desk, and more');
    await go();
    expect($('.qm-mark-picker .qm-notice')?.textContent).toContain('From the phone');
    await pick('Discard my text');
    expect(field().value).toBe('From the phone');
    expect(cards()[0]).toContain('From the phone');
  });

  it('tells of a mark that was still being saved when the student went to another section', async () => {
    await read();
    fail = (call) => (call.method === 'PUT' ? down() : undefined);
    await select('p1', 'length', 'p1', 'length');
    await act(async () => button(m.colours.learned, '.qm-mark-picker')?.click());
    await read('A', 'sec-lines');
    // The save can still be under way.
    expect(notice()).toBe('');
    expect(kept()).toHaveLength(1);
    await settle(15_000);
    expect(notice()).toContain(m.elsewhere(1));
    expect($('.qm-mark-notice a')?.getAttribute('href')).toBe('/en/notes');
    expect(inits.find((_, i) => calls[i]?.body?.['kind'])?.keepalive).toBe(true);
  });

  it('does not tell of a save that gets there late, and takes the notice back when it was wrong', async () => {
    await read();
    fail = (call) => (call.method === 'PUT' ? down() : undefined);
    await select('p1', 'length', 'p1', 'length');
    await act(async () => button(m.colours.learned, '.qm-mark-picker')?.click());
    const late = { ...(waitingMarks('A')[0] as Mark), comment: '', version: null };
    await read('A', 'sec-lines');
    server.set('A', [late]);
    await settle(15_000);
    expect([notice(), kept()]).toEqual(['', []]);

    server.set('A', []);
    await read();
    await select('p2', 'Compare', 'p2', 'Compare');
    await act(async () => button(m.colours.learned, '.qm-mark-picker')?.click());
    const later = { ...(waitingMarks('A')[0] as Mark), comment: '', version: null };
    await read('A', 'sec-lines');
    await settle(15_000);
    expect(notice()).toContain(m.elsewhere(1));
    expect(kept()).toHaveLength(1);
    server.set('A', [later]);
    await settle(30_000);
    expect([notice(), kept()]).toEqual(['', []]);
  });

  it('forgets a waiting mark only when the server has its kind and its comment', () => {
    const mark = { ...stored(1), key: 'k', unsaved: 'sent' as const, draft: { text: 'Mine', version: null } };
    const check = (there: Mark[], waiting: Parameters<typeof stillWaiting>[1][number] = mark) => {
      sessionStorage.setItem('qm:note:A:mark:k', JSON.stringify(waiting));
      return [stillWaiting('A', [waiting], there).length, kept().length];
    };
    expect(check([])).toEqual([1, 1]);
    expect(check([{ ...stored(1), comment: '' }])).toEqual([1, 1]);
    expect(check([{ ...stored(1), comment: 'Mine', colour: 'unsure' }])).toEqual([1, 1]);
    expect(check([{ ...stored(2), comment: 'Mine' }])).toEqual([1, 1]);
    expect(check([{ ...stored(1), comment: 'Mine' }])).toEqual([0, 0]);
    expect(check([stored(1)], { ...mark, draft: undefined })).toEqual([0, 0]);
  });

  it('keeps a changed comment through a reload, and forgets it when the server has it', async () => {
    await read();
    await save('First');
    await openCard('First');
    await type('Second');
    await pick(m.close);
    await read();
    expect(cards()[0]).toContain('Second');
    expect(kept()).toHaveLength(1);
    lose = (call) => call.method === 'PUT';
    await press(m.saveNow, '.qm-mark-notice');
    lose = () => false;
    expect(marksOf()[0]?.comment).toBe('Second');
    expect(kept()).toHaveLength(1);
    await read();
    expect([notice(), kept()]).toEqual(['', []]);
  });

  it('keeps what was typed after "Save" also when the choices are closed before the answer', async () => {
    await read();
    await comment('One');
    const go = holdAll();
    await act(async () => button('Save', '.qm-mark-picker')?.click());
    await type('One and two');
    await act(async () => button(m.close, '.qm-mark-picker')?.click());
    await go();
    expect(cards()[0]).toContain('One and two');
    expect(kept()).toHaveLength(1);
    await press(m.saveNow, '.qm-mark-notice');
    expect(marksOf()).toMatchObject([{ comment: 'One and two' }]);
  });

  it('forgets a saved comment that the server stored with another character', async () => {
    await read();
    await comment('Half \ud83d');
    await pick(m.close);
    fail = (call) => (call.body?.['comment'] === undefined ? undefined : Response.json({ ...(marksOf()[0] as Mark), comment: 'Half \ufffd', version: 'v' }));
    await press(m.saveNow, '.qm-mark-notice');
    expect([notice(), kept()]).toEqual(['', []]);
    expect(cards()[0]).toContain('Half \ufffd');
  });

  it('does not tell of it when the server has it after all', async () => {
    await read();
    lose = (call) => call.method === 'PUT';
    await select('p1', 'length', 'p1', 'length');
    await act(async () => button(m.colours.learned, '.qm-mark-picker')?.click());
    lose = () => false;
    await read('A', 'sec-lines');
    expect(marksOf()).toHaveLength(1);
    expect(notice()).toBe('');
    expect(kept()).toEqual([]);
  });

  it('asks before the page is left while a mark is being saved that the browser does not keep', async () => {
    await read();
    // Not a spy, as above: a second one on the same method is never called.
    const setItem = () => {
      throw new Error('full');
    };
    vi.stubGlobal('sessionStorage', { setItem, getItem: () => null, removeItem: () => undefined });
    const go = holdAll();
    await select('p1', 'length', 'p1', 'length');
    await act(async () => button(m.colours.learned, '.qm-mark-picker')?.click());
    const leaves = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(leaves()).toBe(false);
    await go();
    expect(leaves()).toBe(true);
  });

  it('keeps the kind that was chosen after a lost answer', async () => {
    await read();
    lose = (call) => call.method === 'PUT';
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.important);
    expect(marksOf()[0]?.colour).toBe('important');
    await openCard('length');
    await pick(m.colours.learned);
    lose = () => false;
    await press(m.retry, '.qm-mark-notice');
    expect(marksOf()).toMatchObject([{ colour: 'learned' }]);
    expect(cards()[0]).toContain(m.colours.learned);
    expect(kept()).toEqual([]);
  });

  it('keeps that kind through a reload too', async () => {
    await read();
    lose = (call) => call.method === 'PUT';
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.important);
    await openCard('length');
    await pick(m.colours.learned);
    lose = () => false;
    await read();
    expect(cards()[0]).toContain(m.colours.learned);
    await press(m.saveNow, '.qm-mark-notice');
    expect(marksOf()).toMatchObject([{ colour: 'learned' }]);
  });

  it('leaves the mark open that the student writes on when another one is saved', async () => {
    await read();
    await comment('A');
    const go = holdAll();
    await act(async () => button('Save', '.qm-mark-picker')?.click());
    await select('p-last', 'end', 'p-last', 'end');
    await pick(m.comment);
    await type('B');
    await go();
    expect(field()?.value).toBe('B');
    expect(marksOf()).toMatchObject([{ comment: 'A' }]);
  });

  it('goes back to the kind on the server when two changes fail', async () => {
    await read();
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.important);
    fail = (call) => (call.method === 'PUT' ? down() : undefined);
    for (const colour of ['learned', 'unsure'] as const) {
      await openCard('length');
      await act(async () => button(m.colours[colour], '.qm-mark-picker')?.click());
    }
    await settle(30_000);
    expect(cards()[0]).toContain(m.colours.important);
  });

  it.each(['change', 'removal'])('keeps a %s that is newer than the list', async (what) => {
    await read();
    await select('p2', 'Compare', 'p2', 'Compare');
    await pick(m.colours.important);
    await save('First');
    elsewhere({ comment: 'From the phone', version: 'phone' });
    await openCard('First');
    await type('Mine');
    const go = slowList();
    await pick('Save');
    await openCard('Compare');
    await pick(what === 'change' ? m.colours.unsure : m.remove);
    await go();
    expect(cards()).toHaveLength(what === 'change' ? 2 : 1);
    if (what === 'change') expect(cards()[1]).toContain(m.colours.unsure);
  });

  it('keeps a comment whose mark was removed on another device, and saves both again', async () => {
    await read();
    await save('First');
    server.set('A', []);
    await openCard('First');
    await type('Second');
    await pick('Save');
    expect(cards()[0]).toContain('Second');
    expect(kept()).toHaveLength(1);
    await pick('Save');
    expect(marksOf()).toMatchObject([{ comment: 'Second' }]);
  });

  it('keeps what is typed while the text before it is being saved', async () => {
    await read();
    await comment('One');
    const go = holdAll();
    await act(async () => button('Save', '.qm-mark-picker')?.click());
    await type('One and two');
    await go();
    expect(field().value).toBe('One and two');
    expect(marksOf()).toMatchObject([{ comment: 'One' }]);
    expect(kept()).toHaveLength(1);
    await pick('Save');
    expect(marksOf()).toMatchObject([{ comment: 'One and two' }]);
  });
});

describe('the focus and the words', () => {
  const marksButton = () => button(`Marks ${cards().length}`);

  it('goes to the paragraph of the mark after Undo and a good "Try again", and to "Marks" after Close', async () => {
    await read();
    await select('p1', 'length', 'p1', 'length');
    await pick(m.colours.important);
    await openCard('length');
    await pick(m.remove);
    await press(m.undo);
    expect(document.activeElement).toBe($('#p1 > .qm-block-button'));
    fail = (call) => (call.method === 'PUT' ? down() : undefined);
    await select('p2', 'Compare', 'p2', 'Compare');
    await pick(m.colours.important);
    fail = () => undefined;
    button(m.retry, '.qm-mark-notice')?.focus();
    await press(m.retry, '.qm-mark-notice');
    expect(document.activeElement).toBe($('#p2 > .qm-block-button'));
    await openCard('Compare');
    await pick(m.remove);
    await press(m.close, '.qm-mark-notice');
    expect(document.activeElement).not.toBe(document.body);
    expect([$('#p2 > .qm-block-button'), marksButton()]).toContain(document.activeElement);
  });

  it('says "Saving…" on the card while the mark is saved', async () => {
    await read();
    const go = holdAll();
    await select('p1', 'length', 'p1', 'length');
    await act(async () => button(m.colours.important, '.qm-mark-picker')?.click());
    expect(cards()[0]).toContain(m.saving);
    await go();
    expect(cards()[0]).not.toContain(m.saving);
  });
});

const stored = (n: number, more: Partial<Mark> = {}): Mark => ({
  annotationId: `01A${String(n).padStart(23, '0')}`, kind: 'highlight', bookId: 'made-up', edition: EDITION, sectionId: 'sec-lines',
  startBlock: 'lines-p1', startOffset: 0, endBlock: 'lines-p1', endOffset: 13, quote: 'All multiples', colour: 'important', comment: `Comment ${n}`, version: 'v', ...more,
});
const list = async () => {
  await show(<BookMarks locale="en" owner="A" />);
  return [...document.querySelectorAll<HTMLElement>('.qm-all-marks li')];
};

describe('all marks on the page with the notes', () => {
  beforeEach(() => void (session = 'A'));

  it('lists them by book with a link to the place, the unsaved ones first', async () => {
    server.set('A', [stored(1), stored(2, { kind: 'bookmark', startBlock: null, startOffset: null, endBlock: null, endOffset: null, quote: null, colour: null, comment: '', version: null })]);
    await read();
    await comment('Waiting');
    const items = await list();
    expect(items.map((li) => li.querySelector('a')?.getAttribute('href'))).toEqual(['/en/library/made-up/sec-vectors#p1', '/en/library/made-up/sec-lines#lines-p1', '/en/library/made-up/sec-lines']);
    expect(items[0]?.textContent).toContain('Waiting');
    expect(items[0]?.textContent).toContain(m.notSaved);
    expect(items[1]?.textContent).toContain('2.1 Lines through the origin');
    expect(items[2]?.textContent).toContain(m.bookmark);
  });

  it('shows more, and never the same mark twice', async () => {
    server.set('A', Array.from({ length: 51 }, (_, i) => stored(i)));
    expect(await list()).toHaveLength(50);
    server.set('A', [stored(99), ...marksOf()]);
    await press(m.more, '.qm-all-marks');
    expect(document.querySelectorAll('.qm-all-marks li')).toHaveLength(51);
    expect(document.activeElement?.tagName).toBe('LI');
  });

  it('keeps marks whose text has changed, or whose book is gone', async () => {
    server.set('A', [stored(1, { edition: 'old', quote: 'Words that are gone' }), stored(2, { bookId: 'no-book' })]);
    const items = await list();
    expect(items[0]?.textContent).toContain(m.textChanged);
    expect(items[0]?.textContent).toContain('Words that are gone');
    expect(items[0]?.querySelector('a')?.getAttribute('href')).toBe('/en/library/made-up/sec-lines');
    expect(items[1]?.textContent).toContain('Comment 2');
    expect(items[1]?.querySelector('a')).toBeNull();
    expect(document.body.textContent).toContain(m.bookGone);
  });

  it('says that the text has changed when the section is gone', async () => {
    server.set('A', [stored(1, { edition: 'old', sectionId: 'sec-gone' })]);
    const [item] = await list();
    expect(item?.textContent).toContain(m.textChanged);
    expect(item?.textContent).toContain('All multiples');
  });

  it('says that there are none only when the server says so', async () => {
    await list();
    expect(document.body.textContent).toContain(m.noneInBooks);
    fail = down;
    await list();
    expect(document.body.textContent).not.toContain(m.noneInBooks);
    expect($('[role=alert]')?.textContent).toContain(m.listFailed);
    fail = () => undefined;
    await press(m.retry, '.qm-all-marks');
    expect($('[role=alert]')).toBeNull();
  });
});

describe('"Continue reading"', () => {
  const library = (owner?: string) => show(<LibraryView locale="en" owner={owner} />);
  const start = () => [...document.querySelectorAll('.qm-book-go a')].find((a) => a.textContent === m.startReading)?.getAttribute('href');
  const link = () => [...document.querySelectorAll('a')].find((a) => a.textContent === m.continueReading)?.getAttribute('href');

  it('goes to the section read last', async () => {
    session = 'A';
    await library('A');
    expect([link(), start(), $('.qm-book-shelf a')?.getAttribute('href')]).toEqual([undefined, '/en/library/made-up', '/en/library/made-up']);
    positions.set('A', 'sec-lines');
    await library('A');
    expect(link()).toBe('/en/library/made-up/sec-lines');
    expect($('.qm-book-shelf a')?.getAttribute('href')).toBe('/en/library/made-up/sec-lines');
  });

  it('is not there for a visitor, and becomes "Start reading" when the answer does not come', async () => {
    session = '';
    await library();
    expect([calls, $('.qm-book-go')]).toEqual([[], null]);
    session = 'A';
    fail = down;
    await library('A');
    expect([link(), start()]).toEqual([undefined, '/en/library/made-up']);
    expect($('.qm-book-shelf')).not.toBeNull();
  });
});

it('has every kind in both languages', () => {
  for (const colour of COLOURS) expect(markMessages('sv').colours[colour]).not.toBe(m.colours[colour]);
});
