import { daysLeft } from '../readiness/api';

export interface Session {
  /** The Idempotency-Key of its request: the same on every retry, and new with every new plan. */
  key: string;
  dueAt: string;
  /** What the planner stores. */
  title: string;
  lessons: string[];
}
export interface Plan {
  sessions: Session[];
  /** The last study day, kept free for practice. */
  practice?: Date;
}

const MAX_SESSIONS = 30;
const MAX_TITLE = 200;
// shortcut: an exam further away gets a plan for the first two years, raise it if a course ever takes longer.
const MAX_DAYS = 730;

/** The lesson names that fit, whole, and how many are left out. Only a name that is too long by itself is cut. */
export function sessionTitle(lessons: readonly string[], more: (rest: number) => string): string {
  for (let n = lessons.length; n > 0; n--) {
    const title = lessons.slice(0, n).join(', ') + (n < lessons.length ? more(lessons.length - n) : '');
    if (title.length <= MAX_TITLE) return title;
  }
  const end = `…${lessons.length > 1 ? more(lessons.length - 1) : ''}`;
  // Never half an emoji: Postgres refuses a lone surrogate.
  return (lessons[0] ?? '').slice(0, MAX_TITLE - end.length).replace(/[\uD800-\uDBFF]$/, '') + end;
}

/** The chosen weekdays (0 is Sunday) from tomorrow to the day before the exam, as calendar days of the student. */
export function studyDays(examAt: string, weekdays: readonly number[], now: Date): Date[] {
  const days: Date[] = [];
  for (let n = 1; n < Math.min(daysLeft(examAt, now), MAX_DAYS); n++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12);
    if (weekdays.includes(day.getDay())) days.push(day);
  }
  return days;
}

/** An exam at 00:00 has a date but no known time, as in `isAhead`: only the next day comes after it. */
export function isAfterExam(dueAt: string, examAt: string): boolean {
  const exam = new Date(examAt);
  const noTime = exam.getTime() === new Date(exam.getFullYear(), exam.getMonth(), exam.getDate()).getTime();
  return noTime ? daysLeft(dueAt, exam) > 0 : Date.parse(dueAt) > exam.getTime();
}

/** Spreads the lessons, in their order, evenly over the days: at most one session a day, and none without a lesson. */
export function makePlan(lessons: readonly string[], days: readonly Date[], time: string, more: (rest: number) => string): Plan {
  const practice = days.length >= 3 ? days.at(-1) : undefined;
  const free = practice ? days.slice(0, -1) : days;
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  const count = Math.min(lessons.length, free.length, MAX_SESSIONS);
  const sessions = Array.from({ length: count }, (_, i) => {
    const day = free[Math.floor((i * free.length) / count)] as Date;
    const part = lessons.slice(Math.floor((i * lessons.length) / count), Math.floor(((i + 1) * lessons.length) / count));
    return {
      key: crypto.randomUUID(),
      // Local parts, so the clock time stays the same over a change to summer time.
      dueAt: new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).toISOString(),
      title: sessionTitle(part, more),
      lessons: part,
    };
  });
  return { sessions, ...(practice ? { practice } : {}) };
}
