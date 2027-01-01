import { useEffect, useRef, useState } from 'react';
import type { ApiResult, Problem } from '../../exams/api';
import { clearDrafts, dropDraft, keepDraft, storedDrafts, type Draft } from '../../notes/drafts';
import { COLOURS, TIMEOUT_MS, inTurn, isBusy, marksApi, reasonOf, ulid, type Colour, type Mark } from './api';
import { quoteOf, type Passage } from './passage';

/** A mark as this page knows it. */
export interface MyMark extends Mark {
  /** Stays the same for as long as the page is open; `annotationId` can change. */
  key: string;
  /** The server does not have it, as far as this page knows. `draft`: the student has typed a comment, but not asked to save it. */
  unsaved?: 'draft' | 'sent' | undefined;
  /** A comment that is not saved, with the version that it was written on. */
  draft?: Draft | undefined;
  /** Why the last request failed. */
  problem?: Problem | undefined;
  busy?: boolean | undefined;
}

const nameOf = (key: string) => `mark:${key}`;

/** Keeps in this tab what the server does not have, like the draft of a note. */
function store(owner: string, { problem: _problem, busy: _busy, ...mark }: MyMark) {
  if (isWaiting(mark)) keepDraft(owner, nameOf(mark.key), mark);
  else dropDraft(owner, nameOf(mark.key));
}

function isMyMark(v: unknown): v is MyMark {
  const m = (v ?? {}) as Partial<Record<keyof MyMark, unknown>>;
  const draft = m.draft as Partial<Draft> | undefined;
  return (
    (['key', 'annotationId', 'bookId', 'edition', 'sectionId', 'startBlock', 'endBlock', 'quote', 'comment'] as const).every((k) => typeof m[k] === 'string') &&
    Number.isInteger(m.startOffset) &&
    Number.isInteger(m.endOffset) &&
    COLOURS.includes(m.colour as Colour) &&
    (draft === undefined || (typeof draft.text === 'string' && (draft.version === null || typeof draft.version === 'string')))
  );
}

/** The marks and comments of `owner` that wait in this tab, in all books. */
export const waitingMarks = (owner: string): MyMark[] => storedDrafts(owner, nameOf('')).filter(isMyMark);
/** The server does not have all of it. */
export const isWaiting = (mark: MyMark) => mark.unsaved !== undefined || mark.draft !== undefined;
/** Of `waiting`, the marks that `server` does not have yet. The others are forgotten in this tab: the page was left before the answer came. */
export const stillWaiting = (owner: string, waiting: MyMark[], server: Mark[]) =>
  waiting.filter((mark) => {
    const there = server.find((s) => s.annotationId === mark.annotationId);
    const same = there?.colour === mark.colour && (mark.draft === undefined || mark.draft.text === there.comment);
    if (same) dropDraft(owner, nameOf(mark.key));
    return !same;
  });
export const isStored = (owner: string, mark: MyMark) => waitingMarks(owner).some((m) => m.key === mark.key && m.draft?.text === mark.draft?.text && m.colour === mark.colour);

export function newMark(text: HTMLElement, passage: Passage, at: Pick<Mark, 'bookId' | 'edition' | 'sectionId'>): MyMark {
  const annotationId = ulid();
  return { key: annotationId, annotationId, kind: 'highlight', ...at, ...passage, quote: quoteOf(text, passage), colour: 'important', comment: '', version: null, unsaved: 'draft' };
}

/** The server no longer has this mark. The page does, with its comment, and can save it again. */
const lost = (mark: MyMark): MyMark => {
  const text = mark.draft?.text ?? mark.comment;
  return { ...mark, unsaved: 'sent', comment: '', version: null, draft: text === '' ? undefined : { text, version: null } };
};

/** The student's marks in one section. Each change shows at once; what the server does not take stays here and in this tab. */
export function useMarks(owner: string, at: Pick<Mark, 'bookId' | 'edition' | 'sectionId'>) {
  const { bookId, sectionId } = at;
  const [marks, setMarks] = useState<MyMark[]>([]);
  const [state, setState] = useState<'loading' | 'ok' | Problem>('loading');
  /** The list has not come within the time limit of one request. It is asked for again. */
  const [slow, setSlow] = useState(false);
  const now = useRef(marks);
  // Changed or deleted here since the list was asked for: the list can be older.
  const changed = useRef(new Set<string>());
  const gone = useRef(new Set<string>());
  /** The last kind that the server had of each mark. */
  const confirmed = useRef(new Map<string, Mark['colour']>());

  const set = (next: MyMark[]) => setMarks((now.current = next));
  const get = (key: string) => now.current.find((m) => m.key === key);
  /** `counts` is false for what is typed: it does not make a list older, which has the comment of another device. */
  const put = (mark: MyMark, counts = true) => {
    if (counts) changed.current.add(mark.key);
    if (mark.kind === 'highlight') store(owner, mark);
    set([...now.current.filter((m) => m.key !== mark.key), mark]);
  };
  const drop = (mark: MyMark) => {
    gone.current.add(mark.annotationId);
    dropDraft(owner, nameOf(mark.key));
    set(now.current.filter((m) => m.key !== mark.key));
  };
  /** The mark as the server gave it, with what the student has done here since. */
  const answered = (mark: Mark, { key, colour, draft }: MyMark) => {
    confirmed.current.set(key, mark.colour);
    put({ ...mark, key, colour, draft: draft && draft.text !== mark.comment ? draft : undefined });
  };

  const load = async () => {
    changed.current.clear();
    setState('loading');
    const timer = setTimeout(() => setSlow(true), TIMEOUT_MS);
    const got = await marksApi.section(owner, bookId, sectionId);
    clearTimeout(timer);
    setSlow(false);
    if (got.ok) {
      const mine = new Map(now.current.map((m) => [m.annotationId, m]));
      for (const mark of got.body) {
        const known = mine.get(mark.annotationId);
        if (known ? changed.current.has(known.key) || isBusy(known.key) : gone.current.has(mark.annotationId)) continue;
        // The answer to it was lost, and the student has chosen another kind since. "Save" sends that.
        if (known?.unsaved && known.colour !== mark.colour) continue;
        answered(mark, { ...known, ...mark, key: known?.key ?? mark.annotationId });
      }
      // What is not in the list stays: a mark that changed while the list was read can be missing from it.
    }
    setState(got.ok ? 'ok' : got.problem);
    return got;
  };
  useEffect(() => {
    clearDrafts(owner);
    set(waitingMarks(owner).filter((m) => m.bookId === bookId && m.sectionId === sectionId));
    void load();
  }, [owner, bookId, sectionId]);

  const create = (key: string) =>
    inTurn(key, async (): Promise<ApiResult<unknown>> => {
      const mark = get(key);
      if (!mark?.unsaved) return { ok: true, status: 200, body: null };
      // Another mark has this ID, so the next request is for a new one.
      const sent: MyMark = { ...mark, unsaved: 'sent', busy: true, problem: undefined, ...(reasonOf(mark.problem) === 'ID_USED' ? { annotationId: ulid() } : {}) };
      put(sent);
      let got = await marksApi.create(sent, owner);
      // An earlier request got there, its answer did not, and the student has chosen another kind since.
      if (got.ok && got.body.colour !== sent.colour) got = await marksApi.change(owner, sent.annotationId, { colour: sent.colour ?? 'important' });
      const latest = get(key);
      if (latest) {
        if (got.ok) answered(got.body, latest.colour === sent.colour ? { ...latest, colour: got.body.colour } : latest);
        else put({ ...latest, busy: false, problem: got.problem });
      }
      return got;
    });

  /** Saves a comment, after the mark itself when the server does not have that. */
  const comment = async (key: string, text: string, version: string | null): Promise<ApiResult<Draft>> => {
    const isNew = get(key)?.unsaved !== undefined;
    const made = await create(key);
    if (!made.ok) return made;
    if (isNew && text.trim() === '') return { ok: true, status: 200, body: { text: '', version: null } };
    return inTurn(key, async () => {
      const mark = get(key);
      if (!mark) return { ok: false, problem: { status: 404 } };
      put({ ...mark, busy: true, problem: undefined });
      const got = await marksApi.change(owner, mark.annotationId, { comment: text, version: isNew ? null : version });
      const latest = get(key) ?? mark;
      if (!got.ok) {
        const kept = { ...latest, busy: false, problem: got.problem, draft: latest.draft ?? { text, version } };
        put(got.problem.status === 404 ? lost(kept) : kept);
        return got;
      }
      const { comment: stored, version: next } = got.body;
      answered(got.body, { ...latest, draft: latest.draft && latest.draft.text !== text ? { text: latest.draft.text, version: next } : undefined });
      return { ok: true, status: 200, body: { text: stored, version: next } };
    });
  };

  /** Sends what the server does not have of this mark. */
  const save = (key: string) => {
    const draft = get(key)?.draft;
    return draft ? comment(key, draft.text, draft.version) : create(key);
  };

  /** The problem when the colour is not changed. */
  const recolour = async (key: string, colour: Colour): Promise<Problem | undefined> => {
    const before = get(key);
    if (!before || before.colour === colour) return undefined;
    put({ ...before, colour });
    return inTurn(key, async () => {
      const mark = get(key);
      // A mark that is not saved takes its colour along when it is.
      if (!mark || mark.unsaved) return undefined;
      const got = await marksApi.change(owner, mark.annotationId, { colour });
      const latest = get(key);
      if (!latest) return undefined;
      if (got.ok) return void answered(got.body, latest);
      if (got.problem.status === 404) return void put({ ...lost(latest), problem: got.problem });
      if (latest.colour === colour) put({ ...latest, colour: confirmed.current.get(key) ?? before.colour });
      return got.problem;
    });
  };

  /** The problem when the mark is still there. */
  const remove = async (mark: MyMark): Promise<Problem | undefined> => {
    drop(mark);
    if (mark.unsaved === 'draft') return undefined;
    const got = await inTurn(mark.key, () => marksApi.remove(owner, mark));
    // A mark that could not be saved is not worth a message: at most it comes back from the server one day.
    if (got.ok || mark.unsaved || get(mark.key)) return undefined;
    gone.current.delete(mark.annotationId);
    put(mark);
    if (reasonOf(got.problem) === 'COMMENT_CHANGED') await load();
    return got.problem;
  };
  const restore = (mark: MyMark) => {
    gone.current.delete(mark.annotationId);
    put(lost(mark));
    return save(mark.key);
  };

  const bookmark = marks.find((m) => m.kind === 'bookmark');
  const toggleBookmark = () =>
    inTurn(`bookmark:${bookId}:${sectionId}`, async (): Promise<Problem | undefined> => {
      if (bookmark) {
        const got = await marksApi.remove(owner, bookmark);
        if (!got.ok) return got.problem;
        drop(bookmark);
        return undefined;
      }
      const none = { startBlock: null, startOffset: null, endBlock: null, endOffset: null, quote: null, colour: null, comment: '', version: null };
      const got = await marksApi.create({ annotationId: ulid(), kind: 'bookmark', ...at, ...none }, owner);
      if (!got.ok) return got.problem;
      // It can be the bookmark of another device, with an ID of its own.
      put({ ...got.body, key: got.body.annotationId });
      return undefined;
    });

  return { marks: marks.filter((m) => m.kind === 'highlight'), bookmark, state, slow, load, get, put, drop, save, comment, recolour, remove, restore, toggleBookmark };
}
