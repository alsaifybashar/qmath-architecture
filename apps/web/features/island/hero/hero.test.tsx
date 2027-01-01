// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_LEVEL, type Island } from '../layout';
import { islandMessages } from '../messages';
import { IslandHero } from './hero';
import { LevelPanel } from './level-panel';
import { heroMessages } from './messages';

const three = vi.hoisted(() => ({
  fails: false,
  options: undefined as { interactive: boolean; sway: boolean; onPick: (topicId?: string) => void; onLost: () => void } | undefined,
  scene: { show: vi.fn(), choose: vi.fn(), turn: vi.fn(), zoom: vi.fn(), pause: vi.fn(), dispose: vi.fn() },
}));
vi.mock('../scene', () => ({
  createScene: (options: typeof three.options) => {
    if (three.fails) throw new Error('no WebGL');
    three.options = options;
    return three.scene;
  },
}));

const at = (level: number, more: Partial<Island> = {}): Island => ({
  weekStart: '2027-01-04',
  biome: 'tropical',
  xp: (level - 1) * 40 + 18,
  xpPerLevel: 40,
  level,
  topics: [{ topicId: 'T1', xp: 48, strong: false }],
  today: { date: '2027-01-06', xp: 22, focusMin: 0, selfReportedXp: 0, selfReportedMax: 20 },
  dailyGoal: 40,
  ...more,
});
const KEY = 'qm-island-paused';
const m = islandMessages('en');

describe('IslandHero', () => {
  let root: Root;
  let idle: (() => void)[];
  const draw = (props: Partial<ComponentProps<typeof IslandHero>> = {}) => act(async () => root.render(<IslandHero island={at(4)} interactive locale="en" {...props} />));
  /** The page has nothing to do any more, so the scene loads. */
  const settle = () =>
    act(async () => {
      for (const f of idle.splice(0)) f();
      await vi.dynamicImportSettled();
    });
  const open = async (props?: Parameters<typeof draw>[0]) => {
    await draw(props);
    await settle();
  };
  const button = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
  const pause = () => button('Pause the movement');
  const note = () => document.querySelector('[role="status"]')?.textContent;
  const picture = () => document.querySelector('canvas');
  const shown = () => three.scene.show.mock.lastCall as [{ level: number }, boolean];

  beforeEach(() => {
    vi.clearAllMocks();
    three.fails = false;
    three.options = undefined;
    localStorage.clear();
    idle = [];
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('requestIdleCallback', (f: () => void) => idle.push(f));
    document.body.innerHTML = '<main id="qm-content" tabindex="-1"></main>';
    root = createRoot(document.body.firstElementChild as HTMLElement);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows the still picture until the page is idle, then the scene', async () => {
    await draw({ children: <p>panel</p> });
    expect(three.options).toBeUndefined();
    expect(picture()).not.toBeNull();
    expect(document.body.textContent).toContain('panel');
    await settle();
    expect(three.options).toMatchObject({ interactive: true, sway: true });
    expect(shown()).toEqual([expect.objectContaining({ level: 4 }), false]);
    expect(picture()).toBeNull();
  });

  it('has no buttons to turn and nothing to focus when it is not interactive', async () => {
    await open({ interactive: false });
    expect(three.options?.interactive).toBe(false);
    expect([...document.querySelectorAll('button')]).toEqual([pause()]);
    expect(document.querySelector('[tabindex="0"]')).toBeNull();
    expect(document.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(m.picture(4));
  });

  it('turns, zooms and names the chosen landmark', async () => {
    const onChoose = vi.fn();
    await open({ onChoose, chosen: 'T1', topics: [{ topicId: 'T1', title: 'Limits' }] });
    for (const name of [m.turnLeft, m.turnRight, m.zoomIn, m.zoomOut]) button(name)?.click();
    expect(three.scene.turn).toHaveBeenCalledTimes(2);
    expect(three.scene.zoom).toHaveBeenCalledTimes(2);
    expect(three.scene.choose).toHaveBeenLastCalledWith('T1');
    expect(document.querySelector('.qm-frost[data-topic="T1"]')?.textContent).toBe('Limits');
    three.options?.onPick(undefined);
    expect(onChoose).toHaveBeenCalledWith(undefined);
  });

  it('pauses, and the browser remembers only what the student chose', async () => {
    await open();
    expect(three.scene.pause).toHaveBeenLastCalledWith(false);
    expect(localStorage.length).toBe(0);
    await act(async () => pause()?.click());
    expect(pause()?.getAttribute('aria-pressed')).toBe('true');
    expect(three.scene.pause).toHaveBeenLastCalledWith(true);
    expect(document.querySelector('[data-paused="true"]')).not.toBeNull();
    expect(localStorage.getItem(KEY)).toBe('1');

    await act(async () => root.render(null));
    await open();
    expect(three.scene.pause).toHaveBeenLastCalledWith(true);
    await act(async () => pause()?.click());
    expect(three.scene.pause).toHaveBeenLastCalledWith(false);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('pauses also when the browser blocks storage', async () => {
    const blocked = () => {
      throw new Error('SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    await open();
    await act(async () => pause()?.click());
    expect(three.scene.pause).toHaveBeenLastCalledWith(true);
  });

  it('keeps the picture when there is no WebGL', async () => {
    three.fails = true;
    const onBroken = vi.fn();
    await open({ onBroken });
    expect(onBroken).toHaveBeenCalledTimes(1);
    expect(picture()?.getAttribute('aria-label')).toBe(m.picture(4));
    expect(button(m.turnLeft)).toBeNull();
  });

  it('goes back to the picture when the context is lost, and does not lose the focus', async () => {
    const onBroken = vi.fn();
    await open({ onBroken });
    button(m.turnLeft)?.focus();
    await act(async () => three.options?.onLost());
    expect(three.scene.dispose).toHaveBeenCalledTimes(1);
    expect(onBroken).toHaveBeenCalledTimes(1);
    expect(picture()).not.toBeNull();
    expect(document.activeElement?.id).toBe('qm-content');
  });

  it('frees the scene when the page is left, and loads none after that', async () => {
    await open();
    await act(async () => root.render(null));
    expect(three.scene.dispose).toHaveBeenCalledTimes(1);

    three.options = undefined;
    await draw();
    await act(async () => root.render(null));
    await settle();
    expect(three.options).toBeUndefined();
  });

  it('says for 4 seconds what a new level brought, and lets it grow', async () => {
    await open();
    expect(note()).toBe('');
    vi.useFakeTimers();
    await draw({ island: at(5) });
    expect(shown()).toEqual([expect.objectContaining({ level: 5 }), true]);
    expect(note()).toBe('Level 5New: a dock with a boat');
    await act(async () => vi.advanceTimersByTime(3_900));
    expect(note()).not.toBe('');
    await act(async () => vi.advanceTimersByTime(200));
    expect(note()).toBe('');
  });

  it('makes a new scene when it becomes interactive', async () => {
    await open({ interactive: false });
    await open({ interactive: true });
    expect(three.scene.dispose).toHaveBeenCalledTimes(1);
    expect(three.options?.interactive).toBe(true);
    expect(shown()[0].level).toBe(4);
  });

  it('never shows a level that is not reached, and says nothing when the level goes down', async () => {
    await open({ shownLevel: 6 });
    expect(shown()[0].level).toBe(4);
    await draw({ island: at(3) });
    expect(shown()[0].level).toBe(3);
    expect(note()).toBe('');
  });

  it('says nothing of another week or while the student looks at an earlier level', async () => {
    await open();
    await draw({ island: at(5, { weekStart: '2027-01-11' }) });
    expect(note()).toBe('');
    expect(shown()).toEqual([expect.objectContaining({ level: 5 }), false]);

    await draw({ island: at(5, { weekStart: '2027-01-11' }), shownLevel: 3 });
    expect(shown()).toEqual([expect.objectContaining({ level: 3 }), false]);
    await draw({ island: at(6, { weekStart: '2027-01-11' }), shownLevel: 3 });
    expect(note()).toBe('');
    await draw({ island: at(6, { weekStart: '2027-01-11' }) });
    expect(note()).toBe('');
  });
});

describe('LevelPanel', () => {
  it.each(Array.from({ length: MAX_LEVEL }, (_, i) => i + 1))('shows level %i in both languages', async (level) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const box = document.createElement('div');
    const root = createRoot(box);
    for (const locale of ['en', 'sv'] as const) {
      const t = islandMessages(locale);
      await act(async () => root.render(<LevelPanel island={at(level)} locale={locale} />));
      const top = level === MAX_LEVEL;
      expect(box.textContent).toContain(t.level(level));
      expect(box.textContent).toContain(t.daysLeft(4));
      expect(box.textContent).toContain(top ? t.highestLevel(258) : t.toNextLevel(18, 40, level + 1));
      expect(box.querySelector('progress')?.value).toBe(top ? 40 : 18);
      expect(box.querySelector('progress')?.max).toBe(40);
    }
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });
});

it('has words for everything a level adds', () => {
  expect(heroMessages('en').adds(['cabin', 'dock'])).toBe('a small cabin and a dock with a boat');
  expect(heroMessages('sv').adds(['cabin', 'dock'])).toBe('en liten stuga och en brygga med en båt');
  for (const locale of ['en', 'sv'] as const) for (const what of ['camp', 'cabin', 'dock', 'mill', 'lighthouse', 'bigger'] as const) expect(heroMessages(locale).adds([what])).toMatch(/^(an?|ett?|en) /);
});
