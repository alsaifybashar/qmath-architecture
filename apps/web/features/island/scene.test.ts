// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import type * as Three from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layoutOf, type Landmark } from './layout';

const gl = vi.hoisted(() => ({ render: vi.fn((_scene: unknown, camera: { updateMatrixWorld: () => void }) => camera.updateMatrixWorld()), dispose: vi.fn(), forceContextLoss: vi.fn(), setSize: vi.fn() }));
vi.mock('three', async (original) => ({
  ...(await original<typeof Three>()),
  WebGLRenderer: class {
    domElement = document.createElement('canvas');
    shadowMap = {};
    setRenderTarget() {}
    render = gl.render;
    dispose = gl.dispose;
    forceContextLoss = gl.forceContextLoss;
    setSize = gl.setSize;
  },
}));
const { createScene } = await import('./scene');

const layout = layoutOf({ biome: 'volcano', weekStart: '2026-12-28', topics: [{ topicId: 'T1', xp: 20, strong: false }] }, 7);
const landmark = layout.objects.find((o): o is Landmark => o.kind === 'landmark');

describe('createScene', () => {
  let frames: FrameRequestCallback[];
  let calm: boolean;
  let calmed: EventTarget;
  let hidden: boolean;
  let see: (inView: boolean) => void;
  let view: HTMLElement;
  let labels: HTMLElement;
  let now: number;
  const onPick = vi.fn();
  const onLost = vi.fn();
  /** Runs the next frames, and says how many there were. */
  const run = (wanted: number) => {
    let ran = 0;
    for (; ran < wanted && frames.length > 0; ran++) for (const f of frames.splice(0)) f((now += 16));
    return ran;
  };
  const open = (options: { interactive?: boolean; sway?: boolean } = {}) => {
    const scene = createScene({ view, labels, onPick, onLost, ...options });
    scene.show(layout);
    return scene;
  };
  const label = () => (labels.firstElementChild as HTMLElement).style.transform;
  /** The scene, then the outlines: two passes for each frame. */
  const drawn = () => gl.render.mock.calls.length / 2;
  const fire = (type: string, init: object) => {
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), init);
    view.dispatchEvent(event);
    return event.defaultPrevented;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    frames = [];
    calm = false;
    hidden = false;
    now = performance.now();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    document.body.innerHTML = '<div tabindex="0"></div><div><span data-topic="T1"></span></div>';
    [view, labels] = [...document.body.children] as [HTMLElement, HTMLElement];
    Object.defineProperties(view, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    view.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    view.setPointerCapture = () => undefined;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => void frames.splice(0));
    vi.stubGlobal('matchMedia', () => (calmed = Object.defineProperty(new EventTarget(), 'matches', { get: () => calm })));
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly resized: () => void) {}
      observe() {
        this.resized();
      }
      disconnect() {}
    });
    vi.stubGlobal('IntersectionObserver', class {
      constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
        see = (isIntersecting) => seen([{ isIntersecting }]);
      }
      observe() {}
      disconnect() {}
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps moving, but not while the tab is hidden or the scene is out of view', () => {
    const scene = open();
    expect(run(5)).toBe(5);
    hidden = true;
    run(1);
    expect(run(5)).toBe(0);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(run(5)).toBe(5);
    see(false);
    run(1);
    expect(run(5)).toBe(0);
    see(true);
    expect(run(5)).toBe(5);
    scene.dispose();
  });

  it('with reduced motion draws only what the student asked for, at once', () => {
    calm = true;
    const scene = open();
    run(5);
    // Once for the size and once for the island.
    expect(drawn()).toBeLessThanOrEqual(2);
    const before = label();
    scene.turn(0.4);
    expect(run(5)).toBe(1);
    expect(label()).not.toBe(before);
    scene.dispose();
  });

  /** Runs `seconds` of frames, and gives how far to the side the camera stands then, in degrees. */
  const turned = (seconds: number) => {
    run(seconds * 62.5);
    const { x, z } = (gl.render.mock.lastCall?.[1] as unknown as Three.Camera).position;
    return (Math.atan2(x, z) * 180) / Math.PI;
  };

  it('draws at most 30 frames a second while it sways, and all of them while the student turns or something grows', () => {
    const scene = open({ sway: true });
    run(10);
    const during = (frames: number) => {
      const before = drawn();
      run(frames);
      return drawn() - before;
    };
    expect(during(60)).toBe(30);
    scene.turn(0.4);
    expect(during(30)).toBe(30);
    run(200);
    expect(during(60)).toBe(30);
    scene.show(renamed);
    expect(during(30)).toBe(30);
    fire('pointerdown', { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    run(100);
    expect(during(30)).toBe(30);
    scene.dispose();

    const old = open();
    run(10);
    expect(during(60)).toBe(60);
    old.dispose();
  });

  it('sways slowly to both sides and back, but not without being asked', () => {
    const still = open();
    expect(turned(20)).toBe(turned(0.1));
    still.dispose();

    const scene = open({ sway: true });
    const start = turned(0.1);
    expect(turned(11.25) - start).toBeCloseTo(9, 0);
    expect(turned(22.5) - start).toBeCloseTo(-9, 0);
    expect(turned(11.25) - start).toBeCloseTo(0, 0);
    scene.dispose();
  });

  it('does not sway while a landmark is chosen or the student holds the island', () => {
    const scene = open({ sway: true });
    const moves = () => Math.abs(turned(3) - turned(3)) > 0.01;
    expect(moves()).toBe(true);
    scene.choose('T1');
    turned(5);
    expect(moves()).toBe(false);
    scene.choose(undefined);
    turned(5);
    expect(moves()).toBe(true);
    fire('pointerdown', { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    expect(moves()).toBe(false);
    scene.dispose();
  });

  it('stands still when paused, and draws one frame for each change', () => {
    const scene = open({ sway: true });
    run(200);
    scene.pause(true);
    run(5);
    const before = drawn();
    expect(run(50)).toBe(0);
    for (const change of [() => scene.turn(0.4), () => scene.zoom(1.2), () => scene.choose('T1'), () => scene.show({ ...layout, level: 6 })]) {
      change();
      expect(run(50)).toBe(1);
    }
    expect(drawn() - before).toBe(4);
    scene.pause(false);
    expect(run(50)).toBe(50);
    scene.dispose();
  });

  const renamed = { ...layout, objects: layout.objects.map((o) => ({ ...o, id: `new ${o.id}` })) };
  /** Of what was there, and of what is new: 1 is full height. */
  const heights = () => {
    const scene = gl.render.mock.calls.at(-2)?.[0] as Three.Scene;
    return scene.children.at(-1)?.children.map((part) => part.scale.y);
  };

  it('lets what is new grow, and has it at full height at once when paused', () => {
    const scene = open();
    run(5);
    scene.show(renamed);
    run(5);
    expect(heights()?.[1]).toBeLessThan(1);
    scene.pause(true);
    run(1);
    expect(heights()).toEqual([1, 1]);
    scene.dispose();
  });

  it('lets nothing grow when it is told not to', () => {
    const scene = open();
    run(5);
    scene.show(renamed, false);
    run(5);
    expect(heights()).toEqual([1, 1]);
    scene.dispose();
  });

  it('moves again when the student no longer asks for reduced motion', () => {
    calm = true;
    const scene = open();
    run(5);
    expect(run(5)).toBe(0);
    calm = false;
    calmed.dispatchEvent(new Event('change'));
    expect(run(5)).toBe(5);
    scene.dispose();
  });

  it('takes no input when it is not interactive', () => {
    calm = true;
    const scene = open({ interactive: false });
    run(1);
    const before = label();
    view.focus();
    expect(fire('keydown', { key: 'ArrowLeft' })).toBe(false);
    expect(fire('wheel', { deltaY: 1, ctrlKey: true })).toBe(false);
    fire('pointerdown', { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fire('pointermove', { pointerId: 1, clientX: 160, clientY: 100 });
    fire('pointerup', { pointerId: 1, clientX: 100, clientY: 100 });
    expect(run(5)).toBe(0);
    expect(label()).toBe(before);
    expect(onPick).not.toHaveBeenCalled();
    scene.dispose();
  });

  it('turns and zooms with the keys, by dragging, by pinching and with the wheel', () => {
    calm = true;
    const scene = open();
    run(1);
    const changes = (act: () => void) => {
      const before = label();
      act();
      run(1);
      return label() !== before;
    };
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '-']) expect(changes(() => fire('keydown', { key })), key).toBe(true);
    expect(fire('keydown', { key: 'Tab' })).toBe(false);
    expect(changes(() => {
      fire('pointerdown', { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
      fire('pointermove', { pointerId: 1, clientX: 160, clientY: 100 });
    })).toBe(true);
    expect(changes(() => {
      fire('pointerdown', { pointerId: 2, button: 0, clientX: 300, clientY: 100 });
      fire('pointermove', { pointerId: 2, clientX: 310, clientY: 100 });
      fire('pointermove', { pointerId: 2, clientX: 400, clientY: 100 });
    })).toBe(true);
    fire('pointerup', { pointerId: 1, clientX: 160, clientY: 100 });
    fire('pointerup', { pointerId: 2, clientX: 400, clientY: 100 });
    expect(onPick).not.toHaveBeenCalled();

    // The page scrolls, also after a click in the scene.
    view.focus();
    expect(changes(() => expect(fire('wheel', { deltaY: 1 })).toBe(false))).toBe(false);
    for (const key of ['ctrlKey', 'metaKey']) expect(changes(() => expect(fire('wheel', { deltaY: 1, [key]: true })).toBe(true)), key).toBe(true);
    scene.dispose();
  });

  it('picks the landmark under the pointer, or none', () => {
    calm = true;
    const scene = open();
    run(1);
    const [, x = 0, y = 0] = (/translate\(([\d.]+)px, ([\d.]+)px\)/.exec(label()) ?? []).map(Number);
    const click = (clientX: number, clientY: number) => {
      fire('pointerdown', { pointerId: 1, button: 0, clientX, clientY });
      fire('pointerup', { pointerId: 1, clientX, clientY });
    };
    click(x, y + 30);
    expect(onPick).toHaveBeenLastCalledWith(landmark?.topicId);
    click(5, 5);
    expect(onPick).toHaveBeenLastCalledWith(undefined);
    scene.dispose();
  });

  it('leaves the other mouse buttons alone', () => {
    calm = true;
    const scene = open();
    run(1);
    const before = label();
    for (const button of [1, 2]) {
      fire('pointerdown', { pointerId: 1, pointerType: 'mouse', button, buttons: 2, clientX: 100, clientY: 100 });
      fire('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 2, clientX: 160, clientY: 100 });
      fire('pointerup', { pointerId: 1, pointerType: 'mouse', button, buttons: 0, clientX: 160, clientY: 100 });
    }
    run(1);
    expect(label()).toBe(before);
    expect(onPick).not.toHaveBeenCalled();
    scene.dispose();
  });

  it('stops turning when the button was let go unseen', () => {
    calm = true;
    const scene = open();
    run(1);
    const before = label();
    fire('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 100 });
    fire('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 160, clientY: 100 });
    fire('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 260, clientY: 100 });
    run(1);
    expect(label()).toBe(before);
    scene.dispose();
  });

  it('says when the context is lost, and frees everything when the page is left', () => {
    const scene = open();
    const canvas = view.querySelector('canvas');
    canvas?.dispatchEvent(new Event('webglcontextlost'));
    expect(onLost).toHaveBeenCalledTimes(1);
    scene.dispose();
    canvas?.dispatchEvent(new Event('webglcontextlost'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(run(5)).toBe(0);
    expect(gl.dispose).toHaveBeenCalled();
    expect(gl.forceContextLoss).toHaveBeenCalled();
    expect(view.children).toHaveLength(0);
  });
});

it('three and deck.gl are loaded only by their scenes, and the scenes only on demand', () => {
  const root = join(import.meta.dirname, '../..');
  const sources = ['app', 'components', 'features']
    .flatMap((dir) => readdirSync(join(root, dir), { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile() && /\.tsx?$/.test(f.name) && !/\.test\./.test(f.name))
    .map((f) => [relative(root, join(f.parentPath, f.name)), readFileSync(join(f.parentPath, f.name), 'utf8')] as const);
  const using = (pattern: RegExp) => sources.filter(([, text]) => pattern.test(text)).map(([name]) => name).sort();
  expect(using(/from 'three['/]/)).toEqual(['features/island/archive/map-scene.ts', 'features/island/pixel-art.ts', 'features/island/scene.ts', 'features/island/shapes.ts']);
  expect(using(/^import (?!type).* from '[^']*\/(scene|map-scene|shapes|pixel-art)'/m)).toEqual(['features/island/archive/map-scene.ts', 'features/island/scene.ts', 'features/island/shapes.ts']);
  expect(using(/import\('[^']*\/(map-)?scene'\)/)).toEqual(['features/island/archive/map-stage.tsx', 'features/island/hero/hero.tsx', 'features/study-map/study-map.tsx']);
  expect(using(/from '@deck\.gl\//)).toEqual(['features/study-map/scene.ts']);
});
