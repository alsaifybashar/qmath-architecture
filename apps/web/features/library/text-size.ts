const KEY = 'qm:book-size';
const SIZES = [90, 100, 110, 120, 130, 145];

/** In percent of the normal size of the text of a book. */
export function loadSize(): number {
  try {
    const kept = Number(localStorage.getItem(KEY));
    return SIZES.includes(kept) ? kept : 100;
  } catch {
    return 100;
  }
}

// The browser throws when it blocks localStorage: then the size counts for this page only.
export function saveSize(size: number) {
  try {
    localStorage.setItem(KEY, String(size));
  } catch {
    /* nothing to keep */
  }
}

export const changeSize = (size: number, by: 1 | -1) => SIZES[SIZES.indexOf(size) + by] ?? size;
