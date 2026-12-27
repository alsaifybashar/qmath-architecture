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
  const open = () => {
    const scene = createScene({ view, labels, onPick, onLost });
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
    document.body.innerHTML = '<div tabindex="0"></div><div><span data-topic="T1"></span></div>';
    [view, labels] = [...document.body.children] as [HTMLElement, HTMLElement];
    Object.defineProperties(view, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    view.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    view.setPointerCapture = () => undefined;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => void frames.splice(0));
    vi.stubGlobal('matchMedia', () => Object.defineProperty(new EventTarget(), 'matches', { get: () => calm }));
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

    expect(fire('wheel', { deltaY: 1 })).toBe(false);
    view.focus();
    expect(changes(() => expect(fire('wheel', { deltaY: 1 })).toBe(true))).toBe(true);
    for (let i = 0; i < 40; i++) fire('wheel', { deltaY: 1 });
    // At the end of the range the page scrolls again.
    expect(fire('wheel', { deltaY: 1 })).toBe(false);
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

it('three is loaded only by the scene, and the scene only on demand by the stage', () => {
  const root = join(import.meta.dirname, '../..');
  const sources = ['app', 'components', 'features']
    .flatMap((dir) => readdirSync(join(root, dir), { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile() && /\.tsx?$/.test(f.name) && !/\.test\./.test(f.name))
    .map((f) => [relative(root, join(f.parentPath, f.name)), readFileSync(join(f.parentPath, f.name), 'utf8')] as const);
  const using = (pattern: RegExp) => sources.filter(([, text]) => pattern.test(text)).map(([name]) => name).sort();
  expect(using(/from 'three['/]/)).toEqual(['features/island/archive/map-scene.ts', 'features/island/pixel-art.ts', 'features/island/scene.ts', 'features/island/shapes.ts']);
  expect(using(/^import (?!type).* from '[^']*\/(scene|map-scene|shapes|pixel-art)'/m)).toEqual(['features/island/archive/map-scene.ts', 'features/island/scene.ts', 'features/island/shapes.ts']);
  expect(using(/import\('[^']*\/(map-)?scene'\)/)).toEqual(['features/island/archive/map-stage.tsx', 'features/island/stage.tsx']);
});
