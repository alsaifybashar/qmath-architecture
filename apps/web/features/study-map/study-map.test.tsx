// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { POLICY_VERSION } from '../consent/consent';
import { REPORT_MS, StudyPresence, type Presence } from './presence';
import { StudyMap } from './study-map';

const scene = { show: vi.fn(), pause: vi.fn(), dispose: vi.fn() };
const createCampusScene = vi.fn((_: unknown) => scene);
vi.mock('./scene', () => ({ createCampusScene: (o: unknown) => createCampusScene(o) }));

let root: Root;
let answer: Presence | undefined;
let savesChoice: boolean;
let sent: { path: string; body: unknown }[];

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  vi.clearAllMocks();
  createCampusScene.mockImplementation(() => scene);
  sent = [];
  savesChoice = true;
  answer = { others: 0, campuses: [], sharing: false };
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private readonly tell: (e: { isIntersecting: boolean }[]) => void) {}
    observe() {
      this.tell([{ isIntersecting: true }]);
    }
    disconnect() {}
  });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/content/campus/liu.json') return Response.json({});
    const body = JSON.parse(String(init?.body)) as { share?: boolean };
    sent.push({ path: url, body });
    if (url.endsWith('/sharing')) {
      if (!savesChoice) return Response.json({}, { status: 503 });
      if (answer) answer = { ...answer, sharing: body.share === true };
      return Response.json({ share: body.share });
    }
    return answer ? Response.json(answer) : Response.json({}, { status: 503 });
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
const open = async (node = <StudyMap locale="en" courseId="C" />) => {
  await act(async () => root.render(node));
  await settle();
};
const text = () => document.body.textContent;

it('shows the campus without dots and without a number below ten', async () => {
  await open();
  expect(text()).toContain('Fewer than 10 others are studying this course now');
  expect(text()).not.toMatch(/\b0\b/);
  expect(scene.show).toHaveBeenLastCalledWith(0, undefined);
  expect(sent).toEqual([{ path: '/api/gamification/v1/presence', body: { courseId: 'C' } }]);
});

it('shows the numbers, a dot for each counted student, and "You" only on that campus', async () => {
  answer = { others: 65, campuses: [{ campus: 'liu', students: 40 }, { campus: 'kth', students: 15 }], sharing: true, campus: 'liu' };
  await open();
  expect(text()).toContain('65+');
  expect([...document.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Linköping University 40+', 'KTH, Stockholm 15+']);
  expect(text()).toContain('You are counted at Linköping University now.');
  expect(scene.show).toHaveBeenLastCalledWith(40, 'You');
});

it('says that a student on another network counts in the total only', async () => {
  answer = { others: 10, campuses: [], sharing: true };
  await open();
  expect(text()).toContain('You are not on a university network now');
  expect(scene.show).toHaveBeenLastCalledWith(0, undefined);
});

it('saves the choice with the policy the student saw, and counts again', async () => {
  await open();
  const box = document.querySelector('input') as HTMLInputElement;
  expect(box.checked).toBe(false);
  await act(async () => box.click());
  await settle();
  expect(sent.slice(1)).toEqual([
    { path: '/api/gamification/v1/presence/sharing', body: { share: true, policyVersion: POLICY_VERSION } },
    { path: '/api/gamification/v1/presence', body: { courseId: 'C' } },
  ]);
  expect(box.checked).toBe(true);
});

it('goes back when the choice was not saved', async () => {
  savesChoice = false;
  await open();
  await act(async () => (document.querySelector('input') as HTMLInputElement).click());
  await settle();
  expect(document.querySelector('input')?.checked).toBe(false);
  expect(text()).toContain('Your choice was not saved');
});

it('keeps the numbers without WebGL, and the map without the numbers', async () => {
  createCampusScene.mockImplementation(() => {
    throw new Error('No WebGL');
  });
  answer = { others: 15, campuses: [], sharing: false };
  await open();
  expect(text()).toContain('15+');
  expect(document.querySelector('.qm-study-scene')).toBeNull();
  expect(text()).not.toContain('The map shows');
});

it('says so when the others cannot be counted, and offers no choice yet', async () => {
  answer = undefined;
  await open();
  expect(text()).toContain('We cannot count the others right now.');
  expect(document.querySelector('.qm-study-scene')).not.toBeNull();
  expect(document.querySelector('input')?.disabled).toBe(true);
});

it('keeps the switch when a later report fails, so that the choice can be taken back', async () => {
  answer = { others: 10, campuses: [], sharing: true, campus: 'liu' };
  await open();
  answer = undefined;
  await act(async () => vi.advanceTimersByTime(REPORT_MS));
  await settle();
  expect(text()).toContain('We cannot count the others right now.');
  const box = document.querySelector('input') as HTMLInputElement;
  expect(box.checked).toBe(true);
  await act(async () => box.click());
  await settle();
  expect(sent).toContainEqual({ path: '/api/gamification/v1/presence/sharing', body: { share: false, policyVersion: POLICY_VERSION } });
  expect(box.checked).toBe(false);
});

it('reports every five minutes, not while the tab is hidden', async () => {
  await open(<StudyPresence courseId="C" />);
  expect(sent).toHaveLength(1);
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await act(async () => vi.advanceTimersByTime(REPORT_MS));
  expect(sent).toHaveLength(1);
  visibility.mockReturnValue('visible');
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  expect(sent).toHaveLength(2);
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  expect(sent).toHaveLength(2);
  visibility.mockRestore();
});

it('is absent and silent while gamification is down', async () => {
  await open(
    <ModuleStatusContext value={{ statuses: { gamification: { available: false } }, settled: true }}>
      <StudyMap locale="en" courseId="C" />
      <StudyPresence courseId="C" />
    </ModuleStatusContext>,
  );
  expect(text()).toBe('');
  expect(sent).toEqual([]);
});
