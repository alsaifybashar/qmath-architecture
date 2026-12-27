// @vitest-environment happy-dom
import type * as Three from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IslandSummary } from './weeks';

const gl = vi.hoisted(() => ({ contexts: 0, scene: undefined as Three.Scene | undefined, camera: undefined as Three.Camera | undefined, renders: 0, forceContextLoss: vi.fn() }));
vi.mock('three', async (original) => {
  const three = await original<typeof Three>();
  return {
    ...three,
    WebGLRenderer: class {
      constructor() {
        gl.contexts++;
      }
      domElement = document.createElement('canvas');
      shadowMap = {};
      setRenderTarget() {}
      setSize() {}
      dispose() {}
      forceContextLoss = gl.forceContextLoss;
      render(scene: Three.Scene, camera: Three.Camera) {
        camera.updateMatrixWorld();
        if (!(scene instanceof three.Scene)) return;
        gl.scene = scene;
        gl.camera = camera;
        gl.renders++;
      }
    },
  };
});
const { createMapScene } = await import('./map-scene');

const BIOMES = ['tropical', 'winter', 'volcano', 'crystal', 'mountain', 'autumn'] as const;
const islandsOf = (n: number): IslandSummary[] =>
  Array.from({ length: n }, (_, i) => ({ weekStart: new Date(Date.UTC(2026, 11, 14 - 7 * i)).toISOString().slice(0, 10), biome: BIOMES[i % 6] ?? 'winter', xp: 260, xpPerLevel: 40, level: 7, focusMin: 60 }));

describe('createMapScene', () => {
  let frames: FrameRequestCallback[];
  let calm: boolean;
  let now: number;
  let view: HTMLElement;
  let labels: HTMLElement;
  const onPick = vi.fn();
  const onEnd = vi.fn();
  const onLost = vi.fn();
  /** Runs frames until the map rests. */
  const settle = () => {
    let ran = 0;
    for (; frames.length > 0 && ran < 500; ran++) for (const f of frames.splice(0)) f((now += 16));
    expect(ran).toBeLessThan(500);
    return ran;
  };
  const open = (n: number) => {
    const islands = islandsOf(n);
    labels.innerHTML = islands.map((i) => `<span data-week="${i.weekStart}"></span>`).join('');
    const scene = createMapScene({ view, labels, onPick, onEnd, onLost });
    scene.show(islands);
    settle();
    return { scene, islands };
  };
  const drawn = () => {
    let meshes = 0;
    gl.scene?.traverse((node) => (meshes += (node as Partial<Three.Mesh>).isMesh ? 1 : 0));
    return meshes;
  };
  const spot = (weekStart = '') => (/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(labels.querySelector<HTMLElement>(`[data-week="${weekStart}"]`)?.style.transform ?? '') ?? []).slice(1).map(Number) as [number, number];
  const fire = (type: string, init: object) => view.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), init));
  const drag = (from: number, to: number) => {
    fire('pointerdown', { pointerId: 1, button: 0, clientX: from, clientY: 100 });
    fire('pointermove', { pointerId: 1, clientX: to, clientY: 100 });
    fire('pointerup', { pointerId: 1, clientX: to, clientY: 100 });
    settle();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(gl, { contexts: 0, scene: undefined, renders: 0 });
    frames = [];
    calm = true;
    now = 1000;
    document.body.innerHTML = '<div tabindex="0"></div><div></div>';
    [view, labels] = [...document.body.children] as [HTMLElement, HTMLElement];
    Object.defineProperties(view, { clientWidth: { value: 900 }, clientHeight: { value: 600 } });
    view.getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 600 }) as DOMRect;
    view.setPointerCapture = () => undefined;
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => void frames.splice(0));
    vi.stubGlobal('matchMedia', () => ({ matches: calm }));
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly resized: () => void) {}
      observe() {
        this.resized();
      }
      disconnect() {}
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('stays under 200 draw calls with 52 islands, wherever the map is, in one context', () => {
    const { scene } = open(52);
    let most = 0;
    for (let i = 0; i < 26; i++) {
      // Every mesh is drawn once for its shadow and once for the picture, and the outlines are one more.
      most = Math.max(most, drawn() * 2 + 1);
      scene.move(1);
      settle();
    }
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThan(200);
    expect(gl.contexts).toBe(1);
    scene.dispose();
  }, 60_000);

  it('draws nothing while the map rests', () => {
    calm = false;
    const { scene } = open(8);
    const before = gl.renders;
    expect(settle()).toBe(0);
    scene.move(1);
    expect(settle()).toBeGreaterThan(1);
    expect(gl.renders).toBeGreaterThan(before);
    scene.dispose();
  }, 60_000);

  it('puts the newest week on the right, and moves by dragging, keys and buttons', () => {
    const { scene, islands } = open(20);
    const newest = islands[0]?.weekStart;
    const start = spot(newest)[0];
    expect(start).toBeGreaterThan(spot(islands[2]?.weekStart)[0]);
    expect(start).toBeLessThan(900);
    drag(100, 300);
    expect(spot(newest)[0]).toBeCloseTo(start + 200, 0);
    drag(300, 100);
    expect(spot(newest)[0]).toBeCloseTo(start, 0);
    fire('keydown', { key: 'ArrowLeft' });
    settle();
    expect(spot(newest)[0]).toBeGreaterThan(start);
    // Not past the newest week.
    scene.move(-10);
    settle();
    expect(spot(newest)[0]).toBeCloseTo(start, 0);
    expect(onPick).not.toHaveBeenCalled();
    scene.dispose();
  }, 60_000);

  it('asks for more only near the oldest week', () => {
    const { scene } = open(20);
    expect(onEnd).not.toHaveBeenCalled();
    scene.move(20);
    expect(onEnd).toHaveBeenCalled();
    scene.dispose();
  }, 60_000);

  it('opens the island under the pointer, and nothing after a drag or beside the islands', () => {
    const { scene, islands } = open(3);
    for (const { weekStart } of islands) {
      const [clientX, clientY] = spot(weekStart);
      fire('pointerdown', { pointerId: 1, button: 0, clientX, clientY: clientY - 60 });
      fire('pointerup', { pointerId: 1, clientX, clientY: clientY - 60 });
      expect(onPick).toHaveBeenLastCalledWith(weekStart);
    }
    const [clientX, clientY] = spot(islands[0]?.weekStart);
    fire('pointerdown', { pointerId: 1, button: 0, clientX, clientY: clientY - 100 });
    fire('pointermove', { pointerId: 1, clientX, clientY: clientY - 60 });
    fire('pointerup', { pointerId: 1, clientX, clientY: clientY - 60 });
    fire('pointerdown', { pointerId: 1, button: 0, clientX: 2, clientY: 2 });
    fire('pointerup', { pointerId: 1, clientX: 2, clientY: 2 });
    expect(onPick).toHaveBeenCalledTimes(3);
    scene.dispose();
  }, 60_000);

  it('opens the island whose top is under the pointer, not the week behind it', () => {
    const { scene, islands } = open(4);
    const groups = gl.scene?.children.filter((node) => (node as Partial<Three.Group>).isGroup) ?? [];
    expect(groups).toHaveLength(4);
    for (const [i, group] of groups.entries()) {
      // The highest point of the island, and a little below it.
      let top: Three.Vector3 | undefined;
      for (const mesh of group.children as Three.Mesh[]) {
        const p = mesh.geometry.getAttribute('position');
        for (let v = 0; v < p.count; v++) if (!top || p.getY(v) > top.y) top = mesh.position.clone().set(p.getX(v), p.getY(v), p.getZ(v));
      }
      const at = top?.add(group.position).setY(top.y - 0.15).project(gl.camera as Three.Camera);
      const [clientX, clientY] = [(((at?.x ?? 0) + 1) * 900) / 2, ((1 - (at?.y ?? 0)) * 600) / 2];
      fire('pointerdown', { pointerId: 1, button: 0, clientX, clientY });
      fire('pointerup', { pointerId: 1, clientX, clientY });
      expect(onPick, `island ${i}`).toHaveBeenLastCalledWith(islands[i]?.weekStart);
    }
    expect(onPick).toHaveBeenCalledTimes(4);
    scene.dispose();
  }, 60_000);

  it('does not take a pinch for a tap', () => {
    const { scene, islands } = open(3);
    const [clientX, clientY] = spot(islands[0]?.weekStart);
    fire('pointerdown', { pointerId: 1, button: 0, clientX, clientY: clientY - 60 });
    fire('pointerdown', { pointerId: 2, button: 0, clientX: clientX + 50, clientY: clientY - 60 });
    fire('pointermove', { pointerId: 2, clientX: clientX + 150, clientY: clientY - 60 });
    fire('pointerup', { pointerId: 2, clientX: clientX + 150, clientY: clientY - 60 });
    fire('pointerup', { pointerId: 1, clientX, clientY: clientY - 60 });
    expect(onPick).not.toHaveBeenCalled();
    scene.dispose();
  }, 60_000);

  it('says when the context is lost, and frees everything', () => {
    const { scene } = open(2);
    view.querySelector('canvas')?.dispatchEvent(new Event('webglcontextlost'));
    expect(onLost).toHaveBeenCalledTimes(1);
    scene.dispose();
    expect(drawn()).toBe(0);
    expect(gl.forceContextLoss).toHaveBeenCalled();
    expect(view.children).toHaveLength(0);
  }, 60_000);
});
