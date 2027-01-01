// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { clearQueue } from '../lessons/save-queue';
import type { Note } from './api';
import { noteMessages } from './messages';
import { LessonNote } from './note';
import { NotesView } from './notes-view';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/courses/C/lessons/L' }));

const m = noteMessages('en');
const KEY = 'qm:note:A:L';
let root: Root;
let at: HTMLElement;
/** The note on the server, and the answers that come before the server's own ones. */
let server: Note;
let failures: Response[];
let requests: { path: string; method: string; body: Record<string, unknown> | undefined }[];
/** Who is signed in now, perhaps in another tab. */
let session: string;
let hold: Promise<void> | undefined;

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(7_000)));
const open = async (view: ReactNode) => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  at = document.body.appendChild(document.createElement('div'));
  root = createRoot(at);
  await act(async () => root.render(view));
  await settle();
};
const lesson = (owner = 'A') => {
  session = owner;
  return open(<LessonNote locale="en" lessonId="L" />);
};
const field = () => at.querySelector('textarea') as HTMLTextAreaElement;
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
const button = (name: string) => [...at.querySelectorAll('button')].find((b) => b.textContent === name);
const press = async (name: string) => {
  await act(async () => button(name)?.click());
  await settle();
};
const status = () => [...at.querySelectorAll('[role=status]')].map((s) => s.textContent).join('|');
const draft = () => JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { text: string } | null;
/** False when the browser would ask before it leaves the page. */
const leaves = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
const down = (n = 3) => Array.from({ length: n }, () => Response.json({}, { status: 502 }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  sessionStorage.clear();
  localStorage.clear();
  server = { lessonId: 'L', text: 'Old', version: 'v1', bookmarked: false };
  failures = [];
  requests = [];
  hold = undefined;
  session = 'A';
  let n = 1;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const body = init.body === undefined ? undefined : (JSON.parse(String(init.body)) as Record<string, unknown>);
    if (url.endsWith('/profile/v1/me')) return session === '' ? Response.json({ code: 'UNAUTHENTICATED' }, { status: 401 }) : Response.json({ userId: session });
    // The marks in books have their own tests (library/marks).
    if (url.startsWith('/content/books/')) return Response.json({ books: [] });
    if (url.includes('/v1/annotations')) return Response.json({ items: [], nextCursor: null });
    requests.push({ path: url, method: init.method ?? 'GET', body });
    if (new Headers(init.headers).get('x-qmath-page-owner') !== session) return Response.json({ code: 'UNAUTHENTICATED' }, { status: 401 });
    const failure = failures.shift();
    if (failure) return failure;
    if (body && 'text' in body) {
      await hold;
      if (body['text'] !== server.text && body['version'] !== server.version) return Response.json({ code: 'CONFLICT' }, { status: 409 });
      server = { ...server, text: String(body['text']), version: body['text'] === '' ? null : `v${++n}` };
    }
    if (body && 'bookmarked' in body) server = { ...server, bookmarked: body['bookmarked'] === true };
    return Response.json(server);
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the note of a lesson', () => {
  it('shows and saves the text as it is, and forgets the draft', async () => {
    server = { ...server, text: '# <b>x</b>' };
    await lesson();
    expect(field().value).toBe('# <b>x</b>');
    expect(at.querySelector('b')).toBeNull();
    await type('New\ntext');
    expect(draft()).toEqual({ text: 'New\ntext', version: 'v1' });
    expect(status()).toContain(m.unsaved);
    await press(m.save);
    expect(server.text).toBe('New\ntext');
    expect(status()).toContain(m.saved);
    expect(sessionStorage).toHaveLength(0);
    expect(localStorage).toHaveLength(0);
  });

  it('keeps the text after a failed save and through a reload, and saves it then', async () => {
    await lesson();
    await type('Mine');
    failures = down();
    await press(m.save);
    expect(field().value).toBe('Mine');
    expect(status()).toContain(`${m.saveFailed} ${m.kept}`);
    await lesson();
    expect(field().value).toBe('Mine');
    expect(status()).toContain(m.unsaved);
    await press(m.save);
    expect(server.text).toBe('Mine');
  });

  it('gives the text back when the saved note cannot be loaded, and does not overwrite that note', async () => {
    await lesson();
    await type('Mine');
    server = { ...server, text: 'Other', version: 'v9' };
    failures = down();
    await lesson();
    expect(field().value).toBe('Mine');
    expect(at.querySelector('[role=alert]')?.textContent).toContain(m.loadFailed);
    expect(button(m.bookmark)).toBeUndefined();
    await press(m.save);
    expect(server.text).toBe('Other');
    expect(at.textContent).toContain(m.conflict);
    // The API answers again, so the saved note is known now.
    await press(m.useOther);
    expect([field().value, draft(), leaves()]).toEqual(['Other', null, true]);
    expect(status()).not.toContain(m.unsaved);
    expect(button(m.bookmark)).toBeDefined();
  });

  it('offers to try again when nothing could be loaded, and keeps the focus', async () => {
    failures = down();
    await lesson();
    expect(at.querySelector('textarea')).toBeNull();
    await press(m.retry);
    expect(field().value).toBe('Old');
    expect(document.activeElement?.id).toBe('qm-lesson-note');
  });

  it('asks once and shows both texts when the note has changed elsewhere; the student chooses', async () => {
    for (const [choice, expected] of [[m.keepMine, 'Mine'], [m.useOther, 'Theirs']] as const) {
      server = { ...server, text: 'Old', version: 'v1' };
      await lesson();
      await type('Mine');
      server = { ...server, text: 'Theirs', version: 'v9' };
      requests = [];
      await press(m.save);
      expect(requests.map((r) => r.method)).toEqual(['PUT', 'GET']);
      expect(field().value).toBe('Mine');
      expect(at.querySelector('[role=alert]')?.textContent).toContain('Theirs');
      await press(choice);
      expect([server.text, field().value]).toEqual([expected, expected]);
      expect(document.activeElement).toBe(field());
      expect(at.querySelector('[role=alert]')).toBeNull();
      expect(sessionStorage).toHaveLength(0);
    }
  });

  it('keeps what is typed while a save is under way', async () => {
    await lesson();
    await type('One');
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    await act(async () => button(m.save)?.click());
    await type('One two');
    release();
    await settle();
    expect([server.text, field().value, draft()?.text]).toEqual(['One', 'One two', 'One two']);
    expect(status()).toContain(m.unsaved);
    await press(m.save);
    expect(server.text).toBe('One two');
  });

  it('refuses a text that is too long before it is sent, and cuts nothing', async () => {
    await lesson();
    await type('å'.repeat(4001));
    requests = [];
    await press(m.save);
    expect(requests).toEqual([]);
    expect(status()).toContain('4,001');
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(field().value).toHaveLength(4001);
  });

  it('leads to the sign-in after the session ended, with the text kept', async () => {
    await lesson();
    await type('Mine');
    failures = [Response.json({ code: 'UNAUTHENTICATED' }, { status: 401 })];
    await press(m.save);
    expect(at.querySelector('a[href^="/en/sign-in?next="]')).not.toBeNull();
    expect(at.textContent).toContain(`${m.signedOut} ${m.kept}`);
  });

  it('never shows or keeps the text of another student, and leaves nothing after a sign-out', async () => {
    await lesson();
    await type('Mine');
    server = { lessonId: 'L', text: '', version: null, bookmarked: false };
    await lesson('B');
    expect(field().value).toBe('');
    expect(draft()).toBeNull();
    await type('B');
    expect(sessionStorage).toHaveLength(1);
    clearQueue();
    expect(sessionStorage).toHaveLength(0);
  });

  it('works without storage', async () => {
    vi.stubGlobal('sessionStorage', undefined);
    await lesson();
    await type('Mine');
    failures = down();
    await press(m.save);
    expect(field().value).toBe('Mine');
    expect(status()).toContain(m.saveFailed);
    expect(status()).not.toContain(m.kept);
    expect(status()).toContain(m.notKept);
    // Signing in leaves the page, so the browser asks first.
    session = '';
    await press(m.save);
    expect(at.textContent).toContain(`${m.signedOut} ${m.notKept}`);
    expect(leaves()).toBe(false);
    session = 'A';
    await press(m.save);
    expect(leaves()).toBe(true);
  });

  it('does not say that a text is kept when only an older one is', async () => {
    await lesson();
    await type('Mine');
    expect(leaves()).toBe(true);
    const real = sessionStorage;
    const full = () => {
      throw new Error('full');
    };
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => real.getItem(k), removeItem: (k: string) => real.removeItem(k), setItem: full });
    await type('Mine, longer');
    expect(draft()?.text).toBe('Mine');
    expect(status()).toContain(m.notKept);
    expect(leaves()).toBe(false);
    failures = down();
    await press(m.save);
    expect(status()).toContain(`${m.saveFailed} ${m.notKept}`);
    await press(m.save);
    expect([server.text, draft(), leaves()]).toEqual(['Mine, longer', null, true]);
  });

  it('keeps newer text of the form that came after "Try again" when an older save is answered', async () => {
    for (const typedOn of [false, true]) {
      server = { lessonId: 'L', text: 'Old', version: 'v1', bookmarked: false };
      await lesson();
      await type('One');
      failures = down();
      await lesson();
      let release = () => {};
      hold = new Promise((resolve) => (release = resolve));
      await act(async () => button(m.save)?.click());
      if (typedOn) await type('One, first form');
      await press(m.retry);
      await type('One two');
      release();
      await settle();
      hold = undefined;
      expect([server.text, field().value, draft()?.text]).toEqual(['One', 'One two', 'One two']);
      sessionStorage.clear();
    }
  });

  it('keeps the removal of a note that waits while the saved note cannot be loaded', async () => {
    await lesson();
    await type('');
    failures = down();
    await lesson();
    expect(field().value).toBe('');
    expect(status()).toContain(m.unsaved);
    await type('x');
    await type('');
    expect(draft()).toEqual({ text: '', version: 'v1' });
    await press(m.save);
    expect([server.text, draft()]).toEqual(['', null]);
    expect(status()).toContain(m.removed);
  });

  it.each([null, 'Private of B'])('does nothing on the account of a student who signed in in another tab (their note: %s)', async (theirs) => {
    await lesson();
    await type('Mine');
    const other: Note = { lessonId: 'L', text: theirs ?? '', version: theirs && 'v1', bookmarked: false };
    server = other;
    session = 'B';
    await press(m.save);
    await press(m.bookmark);
    expect(server).toBe(other);
    expect(at.textContent).not.toContain('Private of B');
    expect(button(m.keepMine)).toBeUndefined();
    expect(field().value).toBe('Mine');
    expect(at.querySelector('a[href^="/en/sign-in?next="]')).not.toBeNull();
    // The sign-in leads back to the lesson: as B without a trace of the text, else with it.
    if (theirs === null) {
      await lesson('A');
      expect(field().value).toBe('Mine');
    }
    await lesson('B');
    expect(field().value).toBe(theirs ?? '');
    expect(sessionStorage).toHaveLength(0);
  });

  it('asks who is signed in again when the note has to be loaded again', async () => {
    failures = down();
    await lesson();
    server = { ...server, text: 'Private of B' };
    session = 'B';
    await press(m.retry);
    expect(field().value).toBe('Private of B');
    expect(requests.at(-1)?.path).toContain('/v1/notes/');
  });

  it('shows a visitor nothing, and a failure to ask who is signed in as the load error', async () => {
    await lesson('');
    expect(at.textContent).toBe('');
    expect(requests).toEqual([]);
    vi.stubGlobal('fetch', async () => Response.json({}, { status: 502 }));
    await open(<LessonNote locale="en" lessonId="L" />);
    expect(status() + at.textContent).toContain(m.loadFailed);
    expect(button(m.retry)).toBeDefined();
  });

  it('leads a signed-out bookmark press to the sign-in, in words about the bookmark', async () => {
    await lesson();
    session = 'B';
    await press(m.bookmark);
    expect(at.textContent).toContain(m.bookmarkSignedOut);
    expect(at.textContent).not.toContain(m.signedOut);
    expect(at.querySelector('a[href^="/en/sign-in"]')).not.toBeNull();
  });

  it('sets the bookmark without touching the text that is not saved', async () => {
    await lesson();
    await type('Mine');
    await press(m.bookmark);
    expect(button(m.bookmark)?.getAttribute('aria-pressed')).toBe('true');
    expect([server.bookmarked, server.text, field().value]).toEqual([true, 'Old', 'Mine']);
    failures = down();
    await press(m.bookmark);
    expect(button(m.bookmark)?.getAttribute('aria-pressed')).toBe('true');
    expect(status()).toContain(m.bookmarkFailed);
  });
});

describe('the page with all notes', () => {
  const item = (n: number, over = {}) => ({ lessonId: `L${n}`, text: `Note ${n}`, version: 'v1', bookmarked: n % 2 === 0, courseId: 'C', courseTitle: 'Algebra', lessonTitle: `Lesson ${n}`, ...over });
  const page = (items: object[], nextCursor: string | null = null) => Response.json({ items, nextCursor });
  const show = (owner?: string) => {
    session = owner ?? '';
    return open(<NotesView locale="en" owner={owner} />);
  };
  const titles = () => [...at.querySelectorAll('h3')].map((h) => h.textContent);

  it('asks for nothing without a session', async () => {
    await show();
    expect(requests).toEqual([]);
    expect(at.querySelector('a[href^="/en/sign-in"]')).not.toBeNull();
  });

  it('lists notes page by page, each lesson once, and moves the focus to the first new one', async () => {
    failures = [page([item(1), item(2)], 'next')];
    await show('A');
    expect(titles()).toEqual(['Lesson 1', 'Lesson 2']);
    failures = [page([item(2), item(3)])];
    await press(m.more);
    expect(requests.at(-1)?.path).toBe('/api/content/v1/notes?cursor=next');
    expect(titles()).toEqual(['Lesson 1', 'Lesson 2', 'Lesson 3']);
    expect(document.activeElement?.textContent).toBe('Lesson 3');
    expect(button(m.more)).toBeUndefined();
  });

  it('reads row by row: every note is one card, first the note and then what to do with it', async () => {
    failures = [page([item(1), item(2), item(3)])];
    await show('A');
    const list = at.querySelector('ul.qm-columns');
    expect([...(list?.children ?? [])].map((li) => li.querySelector('h3')?.textContent)).toEqual(['Lesson 1', 'Lesson 2', 'Lesson 3']);
    const parts = 'h3, .qm-note-text, .qm-bookmark, summary, textarea';
    expect([...(list?.firstElementChild?.querySelectorAll(parts) ?? [])].map((e) => e.className || e.localName)).toEqual(['h3', 'qm-note-text', 'qm-bookmark', 'summary', 'textarea']);
  });

  it('keeps the list when the next page fails, and tries again', async () => {
    failures = [page([item(1)], 'next')];
    await show('A');
    failures = down();
    await press(m.more);
    expect(titles()).toEqual(['Lesson 1']);
    failures = [page([item(2)])];
    await press(m.retry);
    expect(titles()).toEqual(['Lesson 1', 'Lesson 2']);
  });

  it('shows the note as text, without a link when the lesson is gone, and lets the student change it', async () => {
    failures = [page([item(1, { lessonId: 'L', text: '<img src=x> # a\nb', lessonTitle: null })])];
    server = { ...server, text: '<img src=x> # a\nb' };
    vi.stubGlobal('confirm', () => true);
    await show('A');
    expect(at.querySelector('h3')?.textContent).toBe(m.noLesson);
    expect(at.querySelector('h3 a, img')).toBeNull();
    expect(at.querySelector('.qm-note-text')?.textContent).toBe('<img src=x> # a\nb');
    await type('');
    await press(m.save);
    expect(server.text).toBe('');
    expect(at.querySelector('.qm-note-text')).toBeNull();
    expect(status()).toContain(m.removed);
  });

  it('shows no notes of a student who signed in in another tab, and keeps the text on the screen', async () => {
    failures = [page([item(1, { lessonId: 'L' })], 'next')];
    await show('A');
    await type('Mine');
    session = 'B';
    failures = [page([item(2, { text: 'Private of B' })])];
    await press(m.more);
    expect(titles()).toEqual(['Lesson 1']);
    expect(field().value).toBe('Mine');
    expect(at.querySelector('a[href^="/en/sign-in"]')).not.toBeNull();
    expect(button(m.more)).toBeUndefined();
  });

  it('does not say that a note is removed when there was none', async () => {
    server = { lessonId: 'L', text: '', version: null, bookmarked: false };
    await lesson();
    await type('  ');
    await press(m.save);
    expect(status()).not.toContain(m.removed);
  });

  it('asks before the last thing in a lesson that is not published is removed', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const removal = async (over: object, name: string, clear = false) => {
      server = { ...server, text: 'Old', version: 'v1', bookmarked: true, ...over };
      failures = [page([{ ...item(1), ...server, lessonTitle: null }])];
      await show('A');
      if (clear) await type('');
      requests = [];
      confirm.mockClear();
      await press(name);
      return [confirm.mock.calls.length, requests.length];
    };
    expect(await removal({ text: '', version: null }, m.bookmark)).toEqual([1, 0]);
    expect(button(m.bookmark)?.getAttribute('aria-pressed')).toBe('true');
    expect(await removal({ bookmarked: false }, m.save, true)).toEqual([1, 0]);
    // Something is left, so the student can take it back.
    expect(await removal({}, m.bookmark)).toEqual([0, 1]);
    expect(await removal({}, m.save, true)).toEqual([0, 1]);
    confirm.mockReturnValue(true);
    expect(await removal({ text: '', version: null }, m.bookmark)).toEqual([1, 1]);
    expect(server.bookmarked).toBe(false);
  });

  it('says that there is nothing yet, and what failed', async () => {
    failures = [page([])];
    await show('A');
    expect(at.textContent).toContain(m.empty);
    failures = [Response.json({ code: 'MAINTENANCE', message: { en: 'Back at noon.', sv: 'Åter kl. 12.' } }, { status: 503 })];
    await show('A');
    expect(at.querySelector('[role=alert]')?.textContent).toBe('Back at noon.');
  });
});

it('has the limit in the hint of both languages', () => {
  for (const locale of LOCALES) expect(noteMessages(locale).hint.replace(/\D/g, '')).toBe('4000');
});
