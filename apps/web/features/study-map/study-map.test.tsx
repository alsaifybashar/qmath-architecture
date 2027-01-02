// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { POLICY_VERSION } from '../consent/consent';
import { REPORT_MS, StudyPresence, type Presence } from './presence';
import { SharingSetting } from './sharing-setting';
import { StudyMap } from './study-map';

const scene = { show: vi.fn(), pause: vi.fn(), dispose: vi.fn() };
const createCampusScene = vi.fn((_: unknown) => scene);
vi.mock('./scene', () => ({ createCampusScene: (o: unknown) => createCampusScene(o) }));

let root: Root;
let answer: Presence | undefined;
let savesChoice: boolean;
let losesAnswer: boolean;
let sent: { path: string; body: unknown }[];

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  vi.clearAllMocks();
  createCampusScene.mockImplementation(() => scene);
  sent = [];
  savesChoice = true;
  losesAnswer = false;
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
    if (init?.body === undefined) return answer ? Response.json({ share: answer.sharing }) : Response.json({}, { status: 503 });
    const body = JSON.parse(String(init.body)) as { share?: boolean };
    sent.push({ path: url, body });
    if (url.endsWith('/sharing')) {
      if (!savesChoice) return Response.json({}, { status: 503 });
      if (answer) answer = { ...answer, sharing: body.share === true };
      return losesAnswer ? Response.json({}, { status: 503 }) : Response.json({ share: body.share });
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
  expect(document.querySelector('li')).toBeNull();
  await act(async () => (document.querySelector('.qm-study-size') as HTMLButtonElement).click());
  expect([...document.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Linköping University 40+', 'KTH, Stockholm 15+']);
  expect(scene.show).toHaveBeenLastCalledWith(40, 'You');
});

const box = () => document.querySelector('input') as HTMLInputElement;

it('keeps the choice in the settings: off at first, saved with the policy the student saw', async () => {
  await open(<SharingSetting locale="en" />);
  expect(box().checked).toBe(false);
  await act(async () => box().click());
  await settle();
  expect(sent).toEqual([{ path: '/api/gamification/v1/presence/sharing', body: { share: true, policyVersion: POLICY_VERSION } }]);
  expect(box().checked).toBe(true);
  expect(text()).toContain('Saved.');
});

it('goes back when the choice was not saved', async () => {
  savesChoice = false;
  await open(<SharingSetting locale="en" />);
  await act(async () => box().click());
  await settle();
  expect(box().checked).toBe(false);
  expect(text()).toContain('Your choice was not saved');
});

it('shows what is stored when the answer was lost after the choice was saved', async () => {
  losesAnswer = true;
  await open(<SharingSetting locale="en" />);
  await act(async () => box().click());
  await settle();
  expect(box().checked).toBe(true);
  expect(text()).toContain('Saved.');
});

it('offers no choice while it cannot be read', async () => {
  answer = undefined;
  await open(<SharingSetting locale="en" />);
  expect(box().disabled).toBe(true);
  expect(text()).toContain('We cannot read your choice right now.');
});

it('keeps the numbers without WebGL, and the map without the numbers', async () => {
  createCampusScene.mockImplementation(() => {
    throw new Error('No WebGL');
  });
  answer = { others: 15, campuses: [], sharing: false };
  await open();
  expect(text()).toContain('15+');
  expect(document.querySelector('.qm-study-view')).toBeNull();
  expect(document.querySelector('button')).toBeNull();
  expect(text()).not.toContain('The map shows');
});

it('says so when the others cannot be counted', async () => {
  answer = undefined;
  await open();
  expect(text()).toContain('We cannot count the others right now.');
  expect(document.querySelector('.qm-study-view')).not.toBeNull();
});

describe('the size of the map', () => {
  const card = () => document.querySelector('.qm-study') as HTMLElement;
  const large = () => card().dataset['large'] === 'true';
  const button = () => document.querySelector('.qm-study-size') as HTMLButtonElement;
  // React makes enter and leave from over and out.
  const pointer = (type: 'pointerover' | 'pointerout', pointerType = 'mouse') => act(async () => void card().dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType })));
  const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
  const click = (on: Element) => act(async () => void on.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true })));

  beforeEach(async () => {
    answer = { others: 65, campuses: [{ campus: 'liu', students: 40 }], sharing: false };
    await open();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  it('grows after 3 seconds under the mouse and shrinks 2 seconds after it left', async () => {
    await pointer('pointerover');
    await wait(2999);
    expect(large()).toBe(false);
    await wait(1);
    expect(large()).toBe(true);
    expect(text()).toContain('Linköping University 40+');
    await pointer('pointerout');
    await wait(1999);
    expect(large()).toBe(true);
    await wait(1);
    expect(large()).toBe(false);
  });

  it('stays small when the mouse only passes, and large when it comes back in time', async () => {
    await pointer('pointerover');
    await wait(1000);
    await pointer('pointerout');
    await wait(10_000);
    expect(large()).toBe(false);
    await click(card());
    await pointer('pointerout');
    await wait(1000);
    await pointer('pointerover');
    await wait(10_000);
    expect(large()).toBe(true);
  });

  it('grows on a click and shrinks on a click outside or Escape', async () => {
    await click(card());
    expect(large()).toBe(true);
    await click(card());
    expect(large()).toBe(true);
    await click(document.body);
    expect(large()).toBe(false);
    await click(card());
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(large()).toBe(false);
  });

  it('has a button for the keyboard, and the pause button does not change the size', async () => {
    await click(document.querySelector('.qm-study-pause') as Element);
    expect(large()).toBe(false);
    await click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    await click(button());
    expect(large()).toBe(false);
  });

  it('shrinks when the keyboard leaves it, not while it is inside', async () => {
    const tab = () => act(async () => void document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab' })));
    await click(button());
    (document.querySelector('.qm-study-pause') as HTMLElement).focus();
    await tab();
    expect(large()).toBe(true);
    (document.activeElement as HTMLElement).blur();
    await tab();
    expect(large()).toBe(false);
  });

  it('does not take a finger for a mouse that left', async () => {
    await click(card());
    await pointer('pointerout', 'touch');
    await wait(10_000);
    expect(large()).toBe(true);
  });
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
