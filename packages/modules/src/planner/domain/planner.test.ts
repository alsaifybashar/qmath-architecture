import { describe, expect, it } from 'vitest';
import { currentStreak, habitCalendar, itemCreateSchema, itemQuerySchema, itemUpdateSchema, scheduleReminders, stockholmDate } from './planner.js';

const NOW = Date.parse('2026-12-12T10:00:00Z');

describe('scheduleReminders', () => {
  it('fires each reminder offsetMin before the due time, and marks past ones fired', () => {
    const rows = scheduleReminders('2026-12-13T10:00:00Z', [{ offsetMin: 60, channels: ['email'] }, { offsetMin: 2880, channels: ['inapp'] }], NOW);
    expect(rows).toEqual([
      { offsetMin: 60, channels: ['email'], dueAt: '2026-12-13T09:00:00.000Z', firedAt: null },
      { offsetMin: 2880, channels: ['inapp'], dueAt: '2026-12-11T10:00:00.000Z', firedAt: '2026-12-12T10:00:00.000Z' },
    ]);
  });
});

describe('habits', () => {
  it('builds a calendar ending today', () => {
    const days = habitCalendar(new Set(['2026-12-11']), '2026-12-12', 3);
    expect(days).toEqual([
      { date: '2026-12-10', active: false },
      { date: '2026-12-11', active: true },
      { date: '2026-12-12', active: false },
    ]);
  });

  it('keeps a streak current over one missed day, not two', () => {
    expect(currentStreak({ current_days: 4, last_active_day: '2026-12-10' }, '2026-12-12')).toBe(4);
    expect(currentStreak({ current_days: 4, last_active_day: '2026-12-09' }, '2026-12-12')).toBe(0);
    expect(currentStreak(undefined, '2026-12-12')).toBe(0);
  });

  it('uses the Stockholm date', () => {
    expect(stockholmDate(Date.parse('2026-12-12T23:30:00Z'))).toBe('2026-12-13');
  });
});

describe('schemas', () => {
  const create = { type: 'task', title: 'Läs kapitel 3', dueAt: '2026-12-13T10:00:00Z', reminders: [] };

  it('accepts the contract shape and rejects unknown fields, duplicate channels and empty updates', () => {
    expect(itemCreateSchema.safeParse(create).success).toBe(true);
    expect(itemCreateSchema.safeParse({ ...create, userId: 'x' }).success).toBe(false);
    expect(itemCreateSchema.safeParse({ ...create, reminders: [{ offsetMin: 5, channels: ['email', 'email'] }] }).success).toBe(false);
    expect(itemCreateSchema.safeParse({ ...create, title: '' }).success).toBe(false);
    expect(itemUpdateSchema.safeParse({}).success).toBe(false);
    expect(itemUpdateSchema.safeParse({ type: 'task' }).success).toBe(false);
    expect(itemQuerySchema.safeParse({ from: 'monday' }).success).toBe(false);
  });
});
