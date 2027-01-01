/** Text that is not saved yet, with the version of the note it was written on. */
export interface Draft {
  text: string;
  version: string | null;
}

// sessionStorage: it lasts through a reload and a sign-in, is gone when the tab closes, and two tabs never mix their texts.
const PREFIX = 'qm:note:';
const keyOf = (owner: string, lessonId: string) => `${PREFIX}${owner}:${lessonId}`;

// The browser throws when it blocks sessionStorage or it is full: then only the page has the text.
function attempt<T>(use: () => T): T | undefined {
  try {
    return use();
  } catch {
    return undefined;
  }
}

/** `lessonId` can also name a mark in a book (library/marks/use-marks.ts). */
export const keepDraft = (owner: string, lessonId: string, draft: object) => attempt(() => sessionStorage.setItem(keyOf(owner, lessonId), JSON.stringify(draft)));

export const dropDraft = (owner: string, lessonId: string) => attempt(() => sessionStorage.removeItem(keyOf(owner, lessonId)));

export function loadDraft(owner: string, lessonId: string): Draft | undefined {
  return attempt(() => {
    const draft = JSON.parse(sessionStorage.getItem(keyOf(owner, lessonId)) ?? 'null') as Partial<Draft> | null;
    return typeof draft?.text === 'string' && (draft.version === null || typeof draft.version === 'string') ? { text: draft.text, version: draft.version } : undefined;
  });
}

/** What is stored for `owner` under the names that begin with `start`. */
export const storedDrafts = (owner: string, start: string): unknown[] =>
  attempt(() =>
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith(keyOf(owner, start)))
      .map((key) => JSON.parse(sessionStorage.getItem(key) ?? 'null') as unknown),
  ) ?? [];

/** Every draft in this tab except those of `owner`. Without an owner all of them: on sign-out and account deletion. */
export const clearDrafts = (owner?: string) =>
  attempt(() => {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(PREFIX) && (owner === undefined || !key.startsWith(keyOf(owner, '')))) sessionStorage.removeItem(key);
    }
  });
