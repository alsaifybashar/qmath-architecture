import { DirectionalLight, Group, HemisphereLight, PCFSoftShadowMap, PerspectiveCamera, Raycaster, Scene, Sphere, Vector2, Vector3, WebGLRenderer, type Object3D } from 'three';
import { timeOfDay, type Landmark, type Layout, type TimeOfDay } from './layout';
import { Materials, buildIsland, type Move } from './shapes';

const LIGHT: Record<TimeOfDay, { sun: number; intensity: number; sky: number; from: [number, number, number] }> = {
  morning: { sun: 0xffe4cc, intensity: 1.9, sky: 1.45, from: [8, 6, 4] },
  day: { sun: 0xfff6e6, intensity: 2.1, sky: 1.5, from: [5, 10, 6] },
  evening: { sun: 0xffd0a0, intensity: 2, sky: 1.35, from: [-7, 7, 6] },
  night: { sun: 0x9db8ff, intensity: 0.9, sky: 0.75, from: [-4, 9, 5] },
};
/** Height of the view over the horizon, in radians. */
const LOWEST = 0.2;
const HIGHEST = 1.25;
const NEAREST = 8;
const FARTHEST = 44;
const GROW_MS = 600;
const NARROW = 700;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const easeOutBack = (x: number) => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;
const farFrom = (level: number) => 17.5 + level * 0.95;

export interface IslandScene {
  /** Draws an island. What the one before it did not have grows out of the ground. */
  show(layout: Layout): void;
  /** Moves the camera to a landmark, or back to the whole island. */
  choose(topicId: string | undefined): void;
  turn(radians: number): void;
  zoom(factor: number): void;
  dispose(): void;
}

interface Options {
  /** Takes the canvas, and all pointer and key input. */
  view: HTMLElement;
  /** Its children with `data-topic` follow their landmark. */
  labels: HTMLElement;
  onPick: (topicId: string | undefined) => void;
  onLost: () => void;
}

/** Throws when the browser has no WebGL. */
export function createScene({ view, labels, onPick, onLost }: Options): IslandScene {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  const canvas = renderer.domElement;
  view.append(canvas);

  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1, 0.1, 120);
  const materials = new Materials();
  const sun = new DirectionalLight();
  const sky = new HemisphereLight(0xffffff, 0x6a7a68, 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1536, 1536);
  Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, far: 45 });
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.03;
  let home = new Group();
  scene.add(sun, sky, home);

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const target = { azimuth: 0.35, elevation: 0.52, distance: farFrom(1), x: 0, z: 0 };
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

  const wake = () => {
    if (request === 0 && inView && !document.hidden) request = requestAnimationFrame(frame);
  };

  const landmarks = () => layout?.objects.filter((o): o is Landmark => o.kind === 'landmark') ?? [];
  const point = new Vector3();
  function placeLabels() {
    const byTopic = new Map(landmarks().map((o) => [o.topicId, o]));
    for (const label of labels.querySelectorAll<HTMLElement>('[data-topic]')) {
      const o = byTopic.get(label.dataset['topic'] ?? '');
      if (!o) continue;
      point.set(o.x, 0.4 + 1.75 * o.scale, o.z).project(camera);
      label.style.transform = `translate(${((point.x + 1) * width) / 2}px, ${((1 - point.y) * height) / 2}px) translate(-50%, -100%)`;
    }
  }

  function frame(now: number) {
    request = 0;
    if (!layout || width === 0 || height === 0) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const step = calm.matches ? 1 : 1 - Math.exp(-dt * 5);
    for (const key of ['azimuth', 'elevation', 'distance', 'x', 'z'] as const) current[key] += (target[key] - current[key]) * step;
    const { azimuth, elevation, distance, x, z } = current;
    camera.position.set(x + Math.sin(azimuth) * Math.cos(elevation) * distance, Math.sin(elevation) * distance, z + Math.cos(azimuth) * Math.cos(elevation) * distance);
    camera.lookAt(x, 0.35, z);
    if (!calm.matches) for (const [node, move] of movers) move(node, now, dt);
    if (growing) {
      const done = calm.matches ? 1 : clamp((now - growing.since) / GROW_MS, 0.001, 1);
      growing.node.scale.y = Math.max(0.001, easeOutBack(done));
      if (done === 1) growing = undefined;
    }
    renderer.render(scene, camera);
    placeLabels();
    if (!calm.matches) wake();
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
    const before = target.distance;
    target.distance = clamp(before * factor, NEAREST, FARTHEST);
    wake();
    return target.distance !== before;
  };

  function aim() {
    const o = landmarks().find((l) => l.topicId === chosen);
    Object.assign(target, o ? { x: o.x * 0.6, z: o.z * 0.6, distance: 14 } : { x: 0, z: 0, distance: farFrom(layout?.level ?? 1) });
    wake();
  }

  const pointers = new Map<number, PointerEvent>();
  let moved = 0;
  let gap = 0;
  const ray = new Raycaster();
  function pick(event: PointerEvent) {
    const box = view.getBoundingClientRect();
    ray.setFromCamera(new Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), camera);
    const hits = landmarks().flatMap((o) => {
      const hit = ray.ray.intersectSphere(new Sphere(new Vector3(o.x, 0.8 * o.scale, o.z), 0.95 * o.scale), new Vector3());
      return hit ? [{ topicId: o.topicId, distance: hit.distanceTo(camera.position) }] : [];
    });
    onPick(hits.sort((a, b) => a.distance - b.distance)[0]?.topicId);
  }

  const off = new AbortController();
  const { signal } = off;
  view.addEventListener(
    'pointerdown',
    (e) => {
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
      pointers.set(e.pointerId, e);
      const dx = e.clientX - before.clientX;
      const dy = e.clientY - before.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      const [a, b] = [...pointers.values()];
      if (a && b) {
        const now = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        if (gap > 0 && now > 0) zoom(gap / now);
        gap = now;
      } else turn(-dx * 0.007, dy * 0.005);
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
      if ((e.ctrlKey || document.activeElement === view) && (zoom(1 + Math.sign(e.deltaY) * 0.08) || e.ctrlKey)) e.preventDefault();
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
        '+': () => zoom(0.9),
        '-': () => zoom(1.1),
      }[e.key];
      if (!act) return;
      e.preventDefault();
      act();
    },
    { signal },
  );
  canvas.addEventListener('webglcontextlost', onLost, { signal });
  document.addEventListener('visibilitychange', wake, { signal });
  calm.addEventListener('change', wake, { signal });

  const sizes = new ResizeObserver(() => {
    ({ clientWidth: width, clientHeight: height } = view);
    if (width === 0 || height === 0) return;
    // The pixel look: few pixels, which the style sheet scales up without smoothing.
    renderer.setPixelRatio(width < NARROW ? 0.6 : 0.42);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = width < NARROW ? Math.min(50, 32 * Math.max(1, 1.25 / camera.aspect)) : 32;
    camera.updateProjectionMatrix();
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
    show(next) {
      const known = layout && !calm.matches ? new Set(layout.objects.map((o) => o.id)) : undefined;
      if (!layout) target.distance = current.distance = farFrom(next.level);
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
      sun.dispose();
      renderer.dispose();
      // Browsers keep only a few contexts, and free a dropped one late.
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
