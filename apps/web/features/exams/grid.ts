/** The size of an answer that is a matrix, a vector or a basis (ADR-0064). Its text is `1;2|3;4`. */
export interface Grid {
  rows: number;
  cols: number;
}

// `;` and `|` that a student types in a box, as in |x|, are kept as signs that look the same. Else the rest of the text would move
// to another box. The grader reads neither, so the box is still one that cannot be read.
const inText = (box: string) => box.replaceAll(';', '；').replaceAll('|', '∣');
const inBox = (cell: string) => cell.replaceAll('；', ';').replaceAll('∣', '|');

export const emptyBoxes = ({ rows, cols }: Grid): string[] => Array<string>(rows * cols).fill('');

/** What stands in each box, row by row. Undefined when the text has another size, as from an older version of the question. */
export function boxesOf(text: string, grid: Grid): string[] | undefined {
  if (text.trim() === '') return emptyBoxes(grid);
  const rows = text.split('|').map((row) => row.split(';'));
  return rows.length === grid.rows && rows.every((row) => row.length === grid.cols) ? rows.flat().map(inBox) : undefined;
}

/** The text of the boxes. Without anything in them it is empty, like that of an empty field. */
export function joinBoxes(boxes: readonly string[], { rows, cols }: Grid): string {
  if (boxes.every((box) => box.trim() === '')) return '';
  return Array.from({ length: rows }, (_, row) => boxes.slice(row * cols, (row + 1) * cols).map(inText).join(';')).join('|');
}

/** The name of a box, from its place in the list. */
export const boxName = (m: { box: (row: number, column: number) => string }, index: number, { cols }: Pick<Grid, 'cols'>) => m.box(Math.floor(index / cols) + 1, (index % cols) + 1);
