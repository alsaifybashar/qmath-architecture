import { AmbientLight, BasicShadowMap, DirectionalLight, Group, OrthographicCamera, Raycaster, Scene, Sphere, Vector2, Vector3, WebGLRenderer, type Object3D } from 'three';
import { FIRST_AZIMUTH, timeOfDay, type Landmark, type Layout, type TimeOfDay } from './layout';
import { Materials, PixelPass } from './pixel-art';
import { TILE, buildIsland, type Move } from './shapes';

const LIGHT: Record<TimeOfDay, { sun: number; intensity: number; sky: number; from: [number, number, number] }> = {
  morning: { sun: 0xffe0c0, intensity: 1.75, sky: 1.25, from: [7, 8, 1] },
  day: { sun: 0xfff6e6, intensity: 1.75, sky: 1.35, from: [4, 10, 1] },
  evening: { sun: 0xffc48c, intensity: 1.75, sky: 1.1, from: [-4, 8, 6] },
  night: { sun: 0x9db8ff, intensity: 1, sky: 0.75, from: [-2, 10, 5] },
};
/** Height of the view over the horizon, in radians. */
const LOWEST = 0.2;
const HIGHEST = 1.25;
/** Each step of 1 pixel to the side and half a pixel down: the even stairs of isometric pixel art. */
const ISOMETRIC = Math.PI / 6;
const FARTHEST = 0.7;
const CLOSEST = 4;
const CHOSEN_ZOOM = 1.6;
const GROW_MS = 600;
const NARROW = 560;
/** The camera swings this far to each side, in radians, and back in this many seconds. */
const SWAY = (9 * Math.PI) / 180;
const SWAY_S = 45;
/** At most 30 frames a second while only the sway moves the camera. A little under the exact 33.3, because the times of the frames are rounded. */
const CALM_FRAME_MS = 32;
/** From here on the camera stands where it should, in radians or units. */
const ARRIVED = 0.002;
const AXES = ['azimuth', 'elevation', 'zoom', 'x', 'z'] as const;
/** What must fit at zoom 1: the tile from corner to corner, and from its lower edge to the top of the highest object. */
const WIDE = TILE * Math.SQRT2 * 1.05;
const HIGH = 9.2;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const easeOutBack = (x: number) => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;

export interface IslandScene {
  /** Draws an island. What the one before it did not have grows out of the ground, unless `grow` is false. */
  show(layout: Layout, grow?: boolean): void;
  /** Moves the camera to a landmark, or back to the whole island. */
  choose(topicId: string | undefined): void;
  turn(radians: number): void;
  zoom(factor: number): void;
  /** Paused is as with reduced motion: one frame for each change, and nothing moves by itself. */
  pause(on: boolean): void;
  dispose(): void;
}

interface Options {
  /** Takes the canvas, and all pointer and key input when the scene is interactive. */
  view: HTMLElement;
  /** Its children with `data-topic` follow their landmark. */
  labels: HTMLElement;
  /** False: no pointer, wheel or key input, so the page scrolls over the scene. */
  interactive?: boolean;
  /** True: the camera swings slowly to and fro, at 30 frames a second at most. Only for a page with a pause button. */
  sway?: boolean;
  onPick: (topicId: string | undefined) => void;
  onLost: () => void;
}

/** Throws when the browser has no WebGL. */
export function createScene({ view, labels, interactive = true, sway = false, onPick, onLost }: Options): IslandScene {
  const renderer = new WebGLRenderer({ alpha: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = BasicShadowMap;
  const canvas = renderer.domElement;
  view.append(canvas);
  const pixels = new PixelPass(renderer);

  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 80);
  const materials = new Materials();
  const sun = new DirectionalLight();
  const sky = new AmbientLight();
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, far: 45 });
  sun.shadow.bias = -0.002;
  sun.shadow.normalBias = 0.03;
  let home = new Group();
  scene.add(sun, sky, home);

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const target = { azimuth: FIRST_AZIMUTH, elevation: ISOMETRIC, zoom: 1, x: 0, z: 0 };
  const current = { ...target };
  let layout: Layout | undefined;
  let chosen: string | undefined;
  let time: TimeOfDay | undefined;
  let movers: [Object3D, Move][] = [];
  let growing: { node: Object3D; since: number } | undefined;
  let width = 0;
  let height = 0;
  let inView = true;
  let request = 0;
  let last = 0;
  let paused = false;
  /** Seconds of sway so far. It stands still while the student steers, so the camera never jumps. */
  let swayed = 0;
  const pointers = new Map<number, PointerEvent>();
  const quiet = () => calm.matches || paused;
  const steered = () => pointers.size > 0 || AXES.some((axis) => Math.abs(target[axis] - current[axis]) > ARRIVED);

  const wake = () => {
    if (request === 0 && inView && !document.hidden) request = requestAnimationFrame(tick);
  };

  const landmarks = () => layout?.objects.filter((o): o is Landmark => o.kind === 'landmark') ?? [];
  const point = new Vector3();
  function placeLabels() {
    const byTopic = new Map(landmarks().map((o) => [o.topicId, o]));
    for (const label of labels.querySelectorAll<HTMLElement>('[data-topic]')) {
      const o = byTopic.get(label.dataset['topic'] ?? '');
      if (!o) continue;
      point.set(o.x, 0.2 + o.height * o.scale, o.z).project(camera);
      label.style.transform = `translate(${((point.x + 1) * width) / 2}px, ${((1 - point.y) * height) / 2}px) translate(-50%, -100%)`;
    }
  }

  function tick(now: number) {
    request = 0;
    if (sway && !quiet() && !growing && !steered() && now - last < CALM_FRAME_MS) wake();
    else frame(now);
  }

  function frame(now: number) {
    request = 0;
    if (!layout || width === 0 || height === 0) return;
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    const step = quiet() ? 1 : 1 - Math.exp(-dt * 5);
    if (sway && !quiet() && chosen === undefined && !steered()) swayed += dt;
    for (const axis of AXES) current[axis] += (target[axis] - current[axis]) * step;
    const { elevation, zoom: closeness, x, z } = current;
    const azimuth = current.azimuth + SWAY * Math.sin((swayed / SWAY_S) * 2 * Math.PI);
    camera.position.set(x + Math.sin(azimuth) * Math.cos(elevation) * 30, Math.sin(elevation) * 30, z + Math.cos(azimuth) * Math.cos(elevation) * 30);
    camera.lookAt(x, 0, z);
    camera.zoom = closeness;
    camera.updateProjectionMatrix();
    if (!quiet()) for (const [node, move] of movers) move(node, now, dt);
    if (growing) {
      const done = quiet() ? 1 : clamp((now - growing.since) / GROW_MS, 0.001, 1);
      growing.node.scale.y = Math.max(0.001, easeOutBack(done));
      if (done === 1) growing = undefined;
    }
    pixels.render(scene, camera);
    placeLabels();
    if (!quiet()) wake();
  }

  function build(known?: ReadonlySet<string>) {
    if (!layout) return;
    home.traverse((node) => (node as Partial<{ geometry: { dispose(): void } }>).geometry?.dispose());
    scene.remove(home);
    const { old, fresh } = buildIsland(layout, materials, time === 'evening' || time === 'night', known);
    home = new Group().add(old, fresh);
    scene.add(home);
    growing = known ? { node: fresh, since: performance.now() } : undefined;
    movers = [];
    home.traverse((node) => {
      const move = node.userData['move'] as Move | undefined;
      if (move) movers.push([node, move]);
    });
    wake();
  }

  function light() {
    const next = timeOfDay(new Date().getHours());
    if (next === time) return;
    time = next;
    view.dataset['time'] = next;
    const { sun: color, intensity, sky: skyIntensity, from } = LIGHT[next];
    sun.color.set(color);
    sun.intensity = intensity;
    sun.position.set(...from).multiplyScalar(1.8);
    sky.intensity = skyIntensity;
    build();
  }

  const turn = (azimuth: number, elevation = 0) => {
    target.azimuth += azimuth;
    target.elevation = clamp(target.elevation + elevation, LOWEST, HIGHEST);
    wake();
  };
  /** False at the end of the range. */
  const zoom = (factor: number) => {
    const before = target.zoom;
    target.zoom = clamp(before * factor, FARTHEST, CLOSEST);
    wake();
    return target.zoom !== before;
  };

  function aim() {
    const o = landmarks().find((l) => l.topicId === chosen);
    Object.assign(target, o ? { x: o.x * 0.7, z: o.z * 0.7, zoom: CHOSEN_ZOOM } : { x: 0, z: 0, zoom: 1 });
    wake();
  }

  let moved = 0;
  let gap = 0;
  const ray = new Raycaster();
  function pick(event: PointerEvent) {
    const box = view.getBoundingClientRect();
    ray.setFromCamera(new Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), camera);
    const hits = landmarks().flatMap((o) => {
      const hit = ray.ray.intersectSphere(new Sphere(new Vector3(o.x, 0.6 * o.scale, o.z), 0.75 * o.scale), new Vector3());
      return hit ? [{ topicId: o.topicId, distance: hit.distanceTo(ray.ray.origin) }] : [];
    });
    onPick(hits.sort((a, b) => a.distance - b.distance)[0]?.topicId);
  }

  const off = new AbortController();
  const { signal } = off;
  if (interactive) {
    view.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0) return;
        pointers.set(e.pointerId, e);
        if (pointers.size === 1) moved = 0;
        gap = 0;
        view.setPointerCapture(e.pointerId);
      },
      { signal },
    );
    view.addEventListener(
      'pointermove',
      (e) => {
        const before = pointers.get(e.pointerId);
        if (!before) return;
        // The button was let go where no pointerup came from, as in a menu.
        if (e.pointerType === 'mouse' && e.buttons === 0) return void pointers.delete(e.pointerId);
        pointers.set(e.pointerId, e);
        const dx = e.clientX - before.clientX;
        const dy = e.clientY - before.clientY;
        moved += Math.abs(dx) + Math.abs(dy);
        const [a, b] = [...pointers.values()];
        if (a && b) {
          const now = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
          if (gap > 0 && now > 0) zoom(now / gap);
          gap = now;
        } else turn(-dx * 0.007, e.pointerType === 'touch' ? 0 : dy * 0.005); // A vertical swipe scrolls the page.
      },
      { signal },
    );
    view.addEventListener('pointercancel', (e) => void pointers.delete(e.pointerId), { signal });
    view.addEventListener(
      'pointerup',
      (e) => {
        if (pointers.delete(e.pointerId) && pointers.size === 0 && moved <= 8) pick(e);
      },
      { signal },
    );
    // Only after a click in the scene or with Ctrl (also a pinch on a trackpad), so that the page scrolls past it.
    view.addEventListener(
      'wheel',
      (e) => {
        if ((e.ctrlKey || document.activeElement === view) && (zoom(1 - Math.sign(e.deltaY) * 0.08) || e.ctrlKey)) e.preventDefault();
      },
      { signal, passive: false },
    );
    view.addEventListener(
      'keydown',
      (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const act = {
          ArrowLeft: () => turn(-0.2),
          ArrowRight: () => turn(0.2),
          ArrowUp: () => turn(0, 0.12),
          ArrowDown: () => turn(0, -0.12),
          '+': () => zoom(1.1),
          '-': () => zoom(0.9),
        }[e.key];
        if (!act) return;
        e.preventDefault();
        act();
      },
      { signal },
    );
  }
  canvas.addEventListener('webglcontextlost', onLost, { signal });
  document.addEventListener('visibilitychange', wake, { signal });
  calm.addEventListener('change', wake, { signal });

  const sizes = new ResizeObserver(() => {
    const { clientWidth, clientHeight } = view;
    // Whole pixels of one even size, which the style sheet scales up without smoothing.
    const size = clientWidth < NARROW ? 2 : 3;
    const columns = Math.ceil(clientWidth / size);
    const rows = Math.ceil(clientHeight / size);
    width = columns * size;
    height = rows * size;
    if (width === 0 || height === 0) return;
    renderer.setSize(columns, rows, false);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    pixels.setSize(columns, rows);
    const unit = Math.max(WIDE / clientWidth, HIGH / clientHeight) / 2;
    Object.assign(camera, { left: -width * unit, right: width * unit, top: height * unit, bottom: -height * unit });
    // At once, because a new size clears the canvas.
    cancelAnimationFrame(request);
    frame(performance.now());
  });
  sizes.observe(view);
  const visible = new IntersectionObserver((entries) => {
    inView = entries.at(-1)?.isIntersecting ?? true;
    wake();
  });
  visible.observe(view);
  const clock = setInterval(light, 60_000);
  light();

  return {
    show(next, grow = true) {
      const known = layout && grow && !quiet() ? new Set(layout.objects.map((o) => o.id)) : undefined;
      layout = next;
      build(known);
      if (chosen !== undefined) aim();
    },
    choose(topicId) {
      if (topicId === chosen) return;
      chosen = topicId;
      aim();
    },
    turn: (radians) => turn(radians),
    zoom: (factor) => void zoom(factor),
    pause(on) {
      paused = on;
      wake();
    },
    dispose() {
      off.abort();
      clearInterval(clock);
      sizes.disconnect();
      visible.disconnect();
      cancelAnimationFrame(request);
      // Nothing may start the loop again.
      inView = false;
      home.traverse((node) => (node as Partial<{ geometry: { dispose(): void } }>).geometry?.dispose());
      materials.dispose();
      pixels.dispose();
      sun.dispose();
      renderer.dispose();
      // Browsers keep only a few contexts, and free a dropped one late.
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
