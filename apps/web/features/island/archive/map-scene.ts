import { AmbientLight, BasicShadowMap, DirectionalLight, Group, Mesh, OrthographicCamera, Plane, Raycaster, Scene, Vector2, Vector3, WebGLRenderer, type BufferGeometry, type Material } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FIRST_AZIMUTH, layoutOf } from '../layout';
import { Materials, PixelPass } from '../pixel-art';
import { TILE, buildIsland } from '../shapes';
import type { IslandSummary } from './weeks';

/** From one island to the next to its right, corner to corner, with a gap. */
const STEP = TILE * Math.SQRT2 * 1.03;
/** The view from the side, as on the island page. */
const ELEVATION = Math.PI / 6;
/** World units from top to bottom: the four rows with their highest objects. The width shows as many weeks as fit. */
const HIGH = 20;
const NARROW = 560;
const RIGHT = new Vector3(Math.cos(FIRST_AZIMUTH), 0, -Math.sin(FIRST_AZIMUTH));
const NEAR = new Vector3(Math.sin(FIRST_AZIMUTH), 0, Math.cos(FIRST_AZIMUTH));
const SEA = new Plane(new Vector3(0, 1, 0), 0.5);

/** The newest week is on the right. Each column has two islands and sits between the rows of the one before it. */
const placeOf = (i: number) => {
  const column = Math.floor(i / 2);
  return { x: (-column * STEP) / 2, z: ((i % 2) * 2 + (column % 2)) * (STEP / 2) };
};
const onSea = ({ x, z }: { x: number; z: number }) => RIGHT.clone().multiplyScalar(x).addScaledVector(NEAR, z);
const clamp = (value: number, min: number, max: number) => (min > max ? (min + max) / 2 : Math.min(max, Math.max(min, value)));

/** The finished island with one mesh for each material: nothing moves on the map, so it is drawn only when the map does. */
function buildStill({ weekStart, biome, level }: IslandSummary, materials: Materials): Group {
  const { old } = buildIsland(layoutOf({ weekStart, biome, topics: [] }, level), materials, false);
  old.updateMatrixWorld(true);
  const byMaterial = new Map<Material, BufferGeometry[]>();
  old.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const material = node.material as Material;
    byMaterial.set(material, [...(byMaterial.get(material) ?? []), (node.geometry as BufferGeometry).applyMatrix4(node.matrixWorld)]);
  });
  const still = new Group();
  for (const [material, geometries] of byMaterial) {
    const mesh = new Mesh(mergeGeometries(geometries), material);
    mesh.castShadow = mesh.receiveShadow = true;
    still.add(mesh);
  }
  return still;
}

export interface MapScene {
  /** All islands read so far, newest first. */
  show(islands: readonly IslandSummary[]): void;
  /** Moves by some columns: a positive number to older weeks. */
  move(columns: number): void;
  dispose(): void;
}

interface Options {
  view: HTMLElement;
  /** Its children with `data-week` follow their island. */
  labels: HTMLElement;
  onPick: (weekStart: string) => void;
  /** The oldest island is almost in view. */
  onEnd: () => void;
  onLost: () => void;
}

/** One WebGL context for the whole map. Only the islands in view exist, so a map of many years costs the same. Throws without WebGL. */
export function createMapScene({ view, labels, onPick, onEnd, onLost }: Options): MapScene {
  const renderer = new WebGLRenderer({ alpha: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = BasicShadowMap;
  const canvas = renderer.domElement;
  view.append(canvas);
  const pixels = new PixelPass(renderer);
  const materials = new Materials();
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 160);
  const sun = new DirectionalLight(0xfff6e6, 1.75);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.002;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target, new AmbientLight(0xffffff, 1.35));

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const built = new Map<string, Group>();
  let islands: readonly IslandSummary[] = [];
  /** Undefined until the first islands come: then the newest is at the right edge. */
  let target: number | undefined;
  let x = 0;
  let width = 0;
  let height = 0;
  /** World units in one CSS pixel. */
  let unit = 1;
  let request = 0;
  let last = 0;

  const wake = () => {
    if (request === 0) request = requestAnimationFrame(frame);
  };
  const half = () => (width * unit) / 2;
  /** Between the first and the last row in use. */
  const middle = () => Math.max(...islands.slice(0, 4).map((_, i) => placeOf(i).z)) / 2;

  function aim(to: number) {
    const end = placeOf(islands.length - 1).x - STEP / 2 + half();
    target = clamp(to, end, STEP / 2 - half());
    if (target - end < STEP / 2) onEnd();
    wake();
  }

  function drop(weekStart: string, group: Group) {
    for (const mesh of group.children) (mesh as Mesh).geometry.dispose();
    scene.remove(group);
    built.delete(weekStart);
  }

  /** Builds one missing island, and says whether there are more. */
  function fill(): boolean {
    const reach = half() + STEP / 2;
    const wanted = islands.map((island, i) => ({ island, at: placeOf(i) })).filter(({ at }) => Math.abs(at.x - x) < reach);
    const names = new Set(wanted.map(({ island }) => island.weekStart));
    for (const [weekStart, group] of [...built]) if (!names.has(weekStart)) drop(weekStart, group);
    const missing = wanted.filter(({ island }) => !built.has(island.weekStart));
    const [next] = missing;
    if (next) {
      const group = buildStill(next.island, materials);
      group.position.copy(onSea(next.at));
      group.updateMatrixWorld(true);
      built.set(next.island.weekStart, group);
      scene.add(group);
    }
    return missing.length > 1;
  }

  const point = new Vector3();
  function placeLabels() {
    const places = new Map(islands.map((island, i) => [island.weekStart, placeOf(i)]));
    for (const label of labels.querySelectorAll<HTMLElement>('[data-week]')) {
      const at = places.get(label.dataset['week'] ?? '');
      if (!at) continue;
      point.copy(onSea({ x: at.x, z: at.z + STEP * 0.36 })).project(camera);
      label.style.transform = `translate(${((point.x + 1) * width) / 2}px, ${((1 - point.y) * height) / 2}px) translate(-50%, -50%)`;
    }
  }

  function frame(now: number) {
    request = 0;
    if (target === undefined || width === 0 || height === 0) return;
    const step = calm.matches ? 1 : 1 - Math.exp(-Math.min(0.05, (now - last) / 1000) * 8);
    last = now;
    x = Math.abs(target - x) < 0.02 ? target : x + (target - x) * step;
    const more = fill();
    const centre = onSea({ x, z: middle() });
    camera.position.copy(centre).addScaledVector(NEAR, Math.cos(ELEVATION) * 70).setY(Math.sin(ELEVATION) * 70 + 0.6);
    camera.lookAt(centre.x, 0.6, centre.z);
    // In whole steps, so that the edges of the shadows do not crawl while the map moves.
    sun.target.position.copy(onSea({ x: Math.round(x / STEP) * STEP, z: middle() }));
    sun.position.copy(sun.target.position).add(new Vector3(14, 35, 3.5));
    pixels.render(scene, camera);
    placeLabels();
    if (more || x !== target) wake();
  }

  const off = new AbortController();
  const { signal } = off;
  let pointer: { id: number; x: number; y: number; moved: number } | undefined;
  const ray = new Raycaster();
  function pick(event: PointerEvent) {
    const box = view.getBoundingClientRect();
    ray.setFromCamera(new Vector2(((event.clientX - box.left) / width) * 2 - 1, 1 - ((event.clientY - box.top) / height) * 2), camera);
    // What stands high can cover the sea of the week behind it.
    const solid = ray.intersectObjects([...built.values()])[0]?.object.parent;
    const shown = [...built].find(([, group]) => group === solid);
    if (shown) return onPick(shown[0]);
    const hit = ray.ray.intersectPlane(SEA, new Vector3());
    if (!hit) return;
    // Tiles are squares on their corner, seen from here.
    const found = islands.find((_, i) => {
      const at = placeOf(i);
      return Math.abs(hit.dot(RIGHT) - at.x) + Math.abs(hit.dot(NEAR) - at.z) < STEP / 2;
    });
    if (found) onPick(found.weekStart);
  }
  const drag = (pixelsRight: number) => {
    if (target !== undefined) aim(target - pixelsRight * unit);
  };
  view.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      // A second finger makes it a pinch, which must not open a week.
      if (pointer) return void (pointer.moved = Infinity);
      pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
      view.setPointerCapture(e.pointerId);
    },
    { signal },
  );
  view.addEventListener(
    'pointermove',
    (e) => {
      if (pointer?.id !== e.pointerId) return;
      // The button was let go where no pointerup came from, as in a menu.
      if (e.pointerType === 'mouse' && e.buttons === 0) return void (pointer = undefined);
      const dx = e.clientX - pointer.x;
      pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: pointer.moved + Math.abs(dx) + Math.abs(e.clientY - pointer.y) };
      drag(dx);
    },
    { signal },
  );
  view.addEventListener('pointercancel', () => void (pointer = undefined), { signal });
  view.addEventListener(
    'pointerup',
    (e) => {
      if (pointer?.id !== e.pointerId) return;
      const { moved } = pointer;
      pointer = undefined;
      if (moved <= 8) pick(e);
    },
    { signal },
  );
  const move = (columns: number) => {
    if (target !== undefined) aim(target - (columns * STEP) / 2);
  };
  view.addEventListener(
    'keydown',
    (e) => {
      const columns = { ArrowLeft: 1, ArrowRight: -1 }[e.key];
      if (columns === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      move(columns);
    },
    { signal },
  );
  canvas.addEventListener('webglcontextlost', onLost, { signal });

  const sizes = new ResizeObserver(() => {
    const { clientWidth, clientHeight } = view;
    // Whole pixels of one even size, as on the island page.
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
    unit = HIGH / clientHeight;
    Object.assign(camera, { left: -half(), right: half(), top: (height * unit) / 2, bottom: (-height * unit) / 2 });
    camera.updateProjectionMatrix();
    const lit = half() + STEP;
    Object.assign(sun.shadow.camera, { left: -lit, right: lit, top: lit, bottom: -lit, far: 90 });
    sun.shadow.camera.updateProjectionMatrix();
    if (target === undefined) return;
    aim(target);
    // At once, because a new size clears the canvas.
    cancelAnimationFrame(request);
    frame(performance.now());
  });
  sizes.observe(view);

  return {
    show(next) {
      islands = next;
      if (islands.length === 0) return;
      const first = target === undefined;
      aim(target ?? 0);
      if (first) x = target ?? 0;
    },
    move,
    dispose() {
      off.abort();
      sizes.disconnect();
      cancelAnimationFrame(request);
      for (const [weekStart, group] of [...built]) drop(weekStart, group);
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
