'use client';

import { memo, useDeferredValue, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { faultyBox, readingOf, type Draft } from './answers';
import { boxesOf, boxName, emptyBoxes, joinBoxes, type Grid } from './grid';
import { MathsKeys, stayInside } from './maths-keys';
import type { ExamMessages } from './messages';
import { MATHS_FIELD, Reading, usePaused } from './reading';
import { Markdown } from './stem';

/** A matrix as LaTeX. A box without a formula stays open: □ while it is empty, … while its text is not read. */
export function matrixLatex(boxes: readonly string[], cols: number): string {
  const cells = boxes.map((box) => {
    const reading = readingOf(box);
    return reading && 'latex' in reading ? reading.latex : box.trim() === '' ? '\\square' : '\\ldots';
  });
  const rows = Array.from({ length: cells.length / cols }, (_, row) => cells.slice(row * cols, (row + 1) * cols).join(' & '));
  return `\\begin{pmatrix}${rows.join(' \\\\ ')}\\end{pmatrix}`;
}

type ReadingMessages = Pick<ExamMessages, 'readFormula' | 'cannotRead' | 'box'>;

/** The whole matrix as the grader reads it, and below it each box that cannot be read. Drawn again only for another text. */
const MatrixReading = memo(function MatrixReading({ text, rows, cols, box, readFormula, cannotRead }: { text: string } & Grid & ReadingMessages) {
  const boxes = text === '' ? undefined : boxesOf(text, { rows, cols });
  if (boxes === undefined) return null;
  return (
    <>
      <Markdown text={readFormula(matrixLatex(boxes, cols))} />
      {boxes.map((typed, i) => {
        const reading = readingOf(typed);
        return reading && 'unreadable' in reading ? (
          <div key={i}>
            <Reading text={typed} box={boxName({ box }, i, { cols })} readFormula={readFormula} cannotRead={cannotRead} />
          </div>
        ) : null;
      })}
    </>
  );
});

interface Props {
  id: string;
  grid: Grid;
  draft: Draft;
  onChange: (d: Draft) => void;
  rejected: boolean;
  note: string | undefined;
  announceNote: boolean;
  m: ExamMessages;
}

/** The answer to a question with a `grid`: a box for each number of a vector or matrix, which together are one text. */
export function GridInput({ id, grid, draft, onChange, rejected, note, announceNote, m }: Props) {
  const { rows, cols } = grid;
  const fitting = boxesOf(draft.text, grid);
  const boxes = fitting ?? emptyBoxes(grid);
  // The buttons write into the box used last.
  const [used, setUsed] = useState(0);
  // Only the box that changed is read aloud: the whole matrix after each number would be too much.
  const [changed, setChanged] = useState<number>();
  const shown = useDeferredValue(draft.text);
  const paused = { text: usePaused(draft.text), box: usePaused(changed) };
  const spoken = paused.box === undefined ? undefined : boxesOf(paused.text, grid)?.[paused.box];
  const faulty = note === undefined ? undefined : faultyBox(draft.text, grid)?.index;
  const error = `${id}-error`;

  function type(index: number, text: string) {
    setChanged(index);
    onChange({ ...draft, text: joinBoxes(boxes.map((box, i) => (i === index ? text : box)), grid) });
  }

  /** From the edge of the text an arrow key goes to the next box. Inside the text it moves the cursor, as in any field. */
  function move(e: KeyboardEvent<HTMLInputElement>, index: number) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return;
    const { selectionStart: at, selectionEnd, value } = e.currentTarget;
    if (at !== selectionEnd) return;
    const [first, last] = [at === 0, at === value.length];
    const column = index % cols;
    const to = {
      ArrowLeft: first && column > 0 ? index - 1 : undefined,
      ArrowRight: last && column < cols - 1 ? index + 1 : undefined,
      ArrowUp: first || last ? index - cols : undefined,
      ArrowDown: first || last ? index + cols : undefined,
    }[e.key];
    const next = to === undefined ? null : (document.getElementById(`${id}-${to}`) as HTMLInputElement | null);
    if (!next) return;
    e.preventDefault();
    next.focus();
    const cursor = e.key === 'ArrowRight' ? 0 : next.value.length;
    next.setSelectionRange(cursor, cursor);
  }

  return (
    <div role="group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-help`} className="qm-exam-answer" onBlur={stayInside}>
      <span id={`${id}-label`} className="qm-exam-label">
        {m.answerLabel}
      </span>
      <span id={`${id}-help`} className="qm-exam-help">
        {m.typingGrid}
      </span>
      {fitting ? null : <span className="qm-exam-written">{m.otherSize(draft.text)}</span>}
      <div className="qm-exam-grid">
        <div>
          {Array.from({ length: rows }, (_, row) => (
            <div key={row}>
              {boxes.slice(row * cols, (row + 1) * cols).map((text, column) => {
                const index = row * cols + column;
                const invalid = rejected || index === faulty;
                return (
                  <input
                    key={column}
                    id={`${id}-${index}`}
                    {...MATHS_FIELD}
                    aria-label={boxName(m, index, grid)}
                    aria-invalid={invalid}
                    aria-describedby={invalid ? error : undefined}
                    value={text}
                    onFocus={() => setUsed(index)}
                    onKeyDown={(e) => move(e, index)}
                    onChange={(e) => type(index, e.target.value)}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <MathsKeys field={`${id}-${used}`} />
      <div className="qm-exam-read" role="group" aria-label={m.readingLabel} style={{ '--qm-rows': rows } as CSSProperties}>
        <MatrixReading text={shown} rows={rows} cols={cols} box={m.box} readFormula={m.readFormula} cannotRead={m.cannotRead} />
      </div>
      <span className="qm-exam-spoken" aria-live="polite">
        {spoken === undefined || paused.box === undefined ? null : <Reading text={spoken} box={boxName(m, paused.box, grid)} readFormula={m.readFormula} cannotRead={m.cannotRead} />}
      </span>
      {rejected || note !== undefined ? (
        <span id={error} role={rejected || announceNote ? 'alert' : undefined} className="qm-exam-problem">
          {rejected ? m.rejected : null} {note}
        </span>
      ) : null}
    </div>
  );
}
