import { expect, it, vi } from 'vitest';
import { IslandPage } from './island-page';

const student = vi.hoisted(() => ({ id: 'U' as string | undefined }));
vi.mock('../practice/student-id', () => ({ studentId: async () => student.id }));

it('hands the student ID to the page, and shows the page without one too', async () => {
  expect((await IslandPage({ locale: 'en' })).props).toEqual({ locale: 'en', owner: 'U' });
  student.id = undefined;
  expect((await IslandPage({ locale: 'sv' })).props).toEqual({ locale: 'sv', owner: undefined });
});
