'use client';

import { memo, useDeferredValue, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { faultyBox, readingOf, type Draft } from './answers';
import { boxesOf, boxName, emptyBoxes, joinBoxes, type Grid } from './grid';
import { MathsKeys, stayInside } from './maths-keys';
import type { ExamMessages } from './messages';
import { MATHS_FIELD, Reading, unreadablePart, usePaused } from './reading';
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
const MatrixReading = memo(function MatrixReading({ id, text, rows, cols, box, readFormula, cannotRead }: { id: string; text: string } & Grid & ReadingMessages) {
  const boxes = text === '' ? undefined : boxesOf(text, { rows, cols });
  if (boxes === undefined) return null;
  return (
    <>
      <Markdown text={readFormula(matrixLatex(boxes, cols))} />
      {boxes.map((typed, i) =>
        unreadablePart(typed) ? (
          <div key={i} id={`${id}-${i}-why`}>
            <Reading text={typed} box={boxName({ box }, i, { cols })} readFormula={readFormula} cannotRead={cannotRead} />
          </div>
        ) : null,
      )}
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
  /** In an exam an empty or half-typed box is no fault yet, and Enter does not hand the exam in. */
  exam: boolean;
  m: ExamMessages;
}

/** The answer to a question with a `grid`: a box for each number of a vector or matrix, which together are one text. */
export function GridInput({ id, grid, draft, onChange, rejected, note, exam, m }: Props) {
  const { rows, cols } = grid;
  const fitting = boxesOf(draft.text, grid);
  const boxes = fitting ?? emptyBoxes(grid);
  // The buttons write into the box used last.
  const [used, setUsed] = useState(0);
  const shown = useDeferredValue(draft.text);
  // What the student typed since the last pause. Read aloud then: the last box, and each that cannot be read. Never the whole matrix.
  const [changed, setChanged] = useState<readonly { index: number; text: string }[]>([]);
  const paused = usePaused(changed);
  const spoken = paused.filter(({ index, text }, i) => boxes[index] === text && (i === paused.length - 1 || unreadablePart(text)));
  const unreadable = useMemo(() => boxes.map((box) => unreadablePart(box) !== undefined), [draft.text, rows, cols]);
  const fault = note === undefined ? undefined : faultyBox(draft.text, grid);
  const waits = exam && !rejected && fault !== undefined && fault.reason !== 'unreadable';
  const error = `${id}-error`;

  function type(index: number, text: string) {
    setChanged([...(changed === paused ? [] : changed.filter((box) => box.index !== index)), { index, text }]);
    onChange({ ...draft, text: joinBoxes(boxes.map((box, i) => (i === index ? text : box)), grid) });
  }

  const field = (index: number) => document.getElementById(`${id}-${index}`) as HTMLInputElement | null;
  const last = boxes.length - 1;

  /**
   * Enter goes to the next box, and in the last one of an exercise it checks the answer. From the edge of the text an arrow key goes
   * to the box beside it. Inside the text it moves the cursor, as in any field.
   */
  function move(e: KeyboardEvent<HTMLInputElement>, index: number) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      if (index === last && !exam) return;
      e.preventDefault();
      // A held Enter does not run through the boxes.
      if (index === last || e.repeat) return;
      // Selected, as after Tab.
      field(index + 1)?.focus();
      field(index + 1)?.select();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const { selectionStart: at, selectionEnd, value } = e.currentTarget;
    if (at !== selectionEnd) return;
    const [atStart, atEnd] = [at === 0, at === value.length];
    const column = index % cols;
    const to = {
      ArrowLeft: atStart && column > 0 ? index - 1 : undefined,
      ArrowRight: atEnd && column < cols - 1 ? index + 1 : undefined,
      ArrowUp: atStart || atEnd ? index - cols : undefined,
      ArrowDown: atStart || atEnd ? index + cols : undefined,
    }[e.key];
    const next = to === undefined ? null : field(to);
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
                const noted = rejected || (index === fault?.index && !waits);
                return (
                  <input
                    key={column}
                    id={`${id}-${index}`}
                    {...MATHS_FIELD}
                    aria-label={boxName(m, index, grid)}
                    enterKeyHint={index < last ? 'next' : undefined}
                    data-used={index === used || undefined}
                    aria-invalid={noted || unreadable[index]}
                    aria-describedby={noted ? error : unreadable[index] ? `${id}-${index}-why` : undefined}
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
      <MathsKeys field={`${id}-${used}`} box={boxName(m, used, grid)} />
      <div className="qm-exam-read" role="group" aria-label={m.readingLabel} style={{ '--qm-rows': rows } as CSSProperties}>
        <MatrixReading id={id} text={shown} rows={rows} cols={cols} box={m.box} readFormula={m.readFormula} cannotRead={m.cannotRead} />
      </div>
      <span className="qm-exam-spoken" aria-live="polite">
        {spoken.map(({ index, text }) => (
          <span key={index}>
            <Reading text={text} box={boxName(m, index, grid)} readFormula={m.readFormula} cannotRead={m.cannotRead} />{' '}
          </span>
        ))}
      </span>
      {rejected || note !== undefined ? (
        <span id={error} role={rejected || !exam ? 'alert' : undefined} className={waits ? 'qm-exam-help' : 'qm-exam-problem'}>
          {rejected ? m.rejected : null} {note}
        </span>
      ) : null}
    </div>
  );
}
