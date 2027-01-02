import { AmbientLight, Deck, DirectionalLight, LightingEffect, type Color, type Layer, type MapViewState } from '@deck.gl/core';
import { TripsLayer } from '@deck.gl/geo-layers';
import { ColumnLayer, PathLayer, ScatterplotLayer, SolidPolygonLayer, TextLayer } from '@deck.gl/layers';
import { ROUND, placeAt, walkOf, type CampusMap, type Point, type Walk } from './walks';

export interface CampusScene {
  /** How many dots walk, and whether the student is one of them. */
  show: (students: number, you: string | undefined) => void;
  pause: (paused: boolean) => void;
  dispose: () => void;
}

type Route = CampusMap['routes'][number];

const TRAIL = 9;
const FRAME_MS = 1000 / 30;
/** When everything stands. A paused scene starts here. */
const SETTLED = 4.2;
// shortcut: more students than this are not drawn one by one, raise it when a campus gets there.
const MOST = 300;

type Colors = Record<'land' | 'green' | 'wood' | 'water' | 'hard' | 'road' | 'uni' | 'other' | 'tree' | 'dot' | 'edge' | 'you' | 'text', Color> & { halo: [number, number, number] };
const LIGHT: Colors = {
  land: [236, 238, 247], green: [215, 232, 221], wood: [203, 225, 211], water: [190, 205, 235], hard: [226, 229, 241], road: [255, 255, 255],
  uni: [246, 246, 255], other: [226, 228, 242], tree: [150, 196, 168], dot: [255, 179, 40], edge: [92, 58, 0], you: [0, 178, 170], text: [30, 35, 53], halo: [255, 255, 255],
};
const DARK: Colors = {
  land: [30, 37, 68], green: [30, 58, 66], wood: [27, 52, 58], water: [20, 40, 92], hard: [37, 45, 80], road: [62, 72, 116],
  uni: [176, 182, 228], other: [88, 97, 146], tree: [52, 112, 98], dot: [255, 190, 70], edge: [60, 36, 0], you: [70, 235, 215], text: [237, 240, 250], halo: [14, 19, 34],
};

const ease = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
/** The dots, their trails and the signs keep their colour in the shadow of a building: a darker dot would look like another kind of student. */
class Sunlight extends LightingEffect {
  override getShaderModuleProps(...args: Parameters<LightingEffect['getShaderModuleProps']>) {
    const props: Record<string, object> = super.getShaderModuleProps(...args);
    return /^(trails|walkers|you|names)/.test(args[0].id) ? { ...props, deckShadowMap: { ...props.deckShadowMap, color: [0, 0, 0, 0] } } : props;
  }
}
/** Flat things share one height: they are drawn in order, without depth. */
const inOrder = { parameters: { depthWriteEnabled: false, depthCompare: 'always' } } as const;
const onTop = { parameters: { depthCompare: 'always' } } as const;

/** The campus with its walkers. Throws when the browser has no WebGL; `onLost` when it stops later. */
export function createCampusScene(options: { view: HTMLDivElement; map: CampusMap; dark: boolean; paused: boolean; onLost: () => void }): CampusScene {
  const { view, map, dark, onLost } = options;
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error('No WebGL');
  const c = dark ? DARK : LIGHT;
  const [x, y] = map.at;
  let width = view.clientWidth;
  const wide = () => width > 560;
  const font = getComputedStyle(view).fontFamily;

  const light = new Sunlight({
    ambient: new AmbientLight({ intensity: dark ? 0.9 : 1.15 }),
    sun: new DirectionalLight({ intensity: dark ? 1.9 : 1.5, direction: [1.3, -1, -1.5], castShadows: true }),
  });
  light.shadowColor = dark ? [0.02, 0.03, 0.1, 0.62] : [0.3, 0.3, 0.52, 0.38];
  const material = { ambient: dark ? 0.5 : 0.62, diffuse: dark ? 0.65 : 0.42, shininess: 8, specularColor: [20, 20, 30] as [number, number, number] };

  const E = 0.12;
  const flat = (id: string, data: Point[][][], color: Color) =>
    new SolidPolygonLayer<Point[][]>({ id, data, getPolygon: (d) => d, getFillColor: color, extruded: false, shadowEnabled: false, ...inOrder });
  const ground: Layer[] = [
    flat('land', [[[[x - E, y - E], [x + E, y - E], [x + E, y + E], [x - E, y + E]]]], c.land),
    ...(['green', 'wood', 'hard', 'water'] as const).map((kind) => flat(kind, map.ground[kind], c[kind])),
    new PathLayer<CampusMap['roads'][number]>({
      id: 'roads', data: map.roads, getPath: (d) => d.p, getWidth: (d) => d.w, getColor: c.road, widthMinPixels: 1, capRounded: true, jointRounded: true, shadowEnabled: false, ...inOrder,
    }),
  ];

  const crown = (index: number) => 4 + ((index * 7) % 4);
  const standing = (up: number): Layer[] => {
    const grown = { extruded: true, elevationScale: Math.max(0.01, up), material };
    return [
      new SolidPolygonLayer<CampusMap['buildings'][number]>({
        id: 'buildings', data: map.buildings, getPolygon: (d) => d.p, getElevation: (d) => d.h * (d.u ? 1.35 : 1), getFillColor: (d) => (d.u ? c.uni : c.other), ...grown,
      }),
      new ColumnLayer<Point>({ id: 'trees', data: map.trees, getPosition: (d) => d, diskResolution: 7, radius: 3, getElevation: (_, { index }) => crown(index), getFillColor: c.tree, ...grown }),
      new ColumnLayer<Point>({
        id: 'treetops', data: map.trees, getPosition: (d, { index }) => [...d, crown(index) * up], diskResolution: 7, radius: 1.7, getElevation: 3, getFillColor: c.tree, updateTriggers: { getPosition: up }, ...grown,
      }),
    ];
  };

  const label = { background: true, backgroundPadding: [6, 2] as [number, number], fontFamily: font, fontWeight: 700, characterSet: 'auto' as const, getColor: c.text, shadowEnabled: false, ...onTop };
  const few = map.names.filter((d) => ['A-huset', 'B-huset', 'Key-huset', 'Studenthuset'].includes(d.n));
  const names = (opacity: number): Layer =>
    new TextLayer<CampusMap['names'][number]>({
      id: 'names', data: wide() ? map.names : few, getPosition: (d) => [...d.at, d.h * 1.35 + 9], getText: (d) => d.n, getSize: 14, getBackgroundColor: [...c.halo, 215], opacity, ...label,
    });

  const trail = (id: string, data: Walk[], color: Color, width: number, now: number, opacity: number): Layer =>
    new TripsLayer<Walk>({
      id, data, getPath: (d) => d.path, getTimestamps: (d) => d.times, getColor: color, currentTime: now, trailLength: TRAIL, getWidth: width, widthMinPixels: width, capRounded: true, jointRounded: true, opacity, shadowEnabled: false,
    });
  const dots = (id: string, data: Point[], color: Color, radius: number, opacity: number): Layer =>
    new ScatterplotLayer<Point>({
      id, data, getPosition: (d) => [...d, 2], getRadius: radius, radiusMinPixels: radius, radiusMaxPixels: radius + 3, stroked: true, getFillColor: color, getLineColor: c.edge, lineWidthMinPixels: 1.5, billboard: true, opacity, shadowEnabled: false, ...onTop,
    });

  // The last route is the student's own.
  const shared = map.routes.length - 1;
  const own = [walkOf(map.routes[shared] as Route, 0.4)];
  let walks: Walk[] = [];
  let you: string | undefined;
  let clock = options.paused ? 12 : 0;
  let paused = options.paused;
  let onScreen = true;
  let still: Layer[] | undefined;
  let frame = 0;
  let last = 0;

  const camera = (t: number): MapViewState => {
    const near = ease(t / 4);
    return {
      longitude: x + 0.0004,
      // The narrow map looks further north, so that the text over it leaves the student's own dot in sight.
      latitude: y + (wide() ? 0.0001 : 0.0018),
      zoom: Math.min(16.1, 15.05 + 0.69 * Math.log2(Math.max(width, 200) / 350)) - 1.7 * (1 - near),
      pitch: 8 + 48 * near,
      bearing: 22 - 38 * (1 - near) + (t > 4 ? 16 * Math.sin((t - 4) * 0.07) : 0),
    };
  };
  const layers = (t: number): Layer[] => {
    const settled = t >= SETTLED;
    const up = ease((t - 0.9) / 2.4);
    // Once they stand, the same layers are handed over in every frame, so nothing is worked out again.
    const fixed = settled ? (still ??= [...standing(1), names(1)]) : [...standing(up), names(ease((t - 3.2) / 0.8))];
    const on = ease((t - 2.8) / 1);
    const now = TRAIL + 1 + (t % ROUND);
    const places = own.map((w) => placeAt(w, now));
    return [
      ...ground,
      ...fixed.slice(0, -1),
      trail('trails', walks, c.dot, 3.4, now, 0.85 * on),
      dots('walkers', walks.map((w) => placeAt(w, now)), c.dot, 5, on),
      ...(you === undefined
        ? []
        : [
            trail('your-trail', own, c.you, 4.5, now, on),
            dots('you', places, c.you, 7, on),
            new TextLayer<Point>({ id: 'your-name', data: places, getPosition: (d) => d, getText: () => you ?? '', getSize: 15, getPixelOffset: [0, -20], getBackgroundColor: [...c.halo, 225], opacity: on, ...label }),
          ]),
      ...fixed.slice(-1),
    ];
  };

  const sized = new ResizeObserver(() => {
    const before = wide();
    width = view.clientWidth;
    if (wide() !== before) still = undefined;
    draw();
  });
  let over = false;
  const dispose = () => {
    over = true;
    cancelAnimationFrame(frame);
    seen.disconnect();
    sized.disconnect();
    deck.finalize();
  };
  const deck = new Deck({
    parent: view,
    // Shadows and thin roads look the same everywhere, and the island uses WebGL too.
    deviceProps: { type: 'webgl' },
    controller: false,
    touchAction: 'manipulation',
    useDevicePixels: Math.min(2, devicePixelRatio),
    effects: [light],
    viewState: camera(clock),
    layers: layers(clock),
    onError: () => {
      if (!over) onLost();
    },
  });
  const draw = () => deck.setProps({ viewState: camera(clock), layers: layers(clock) });
  const tick = (time: number) => {
    frame = requestAnimationFrame(tick);
    if (time - last < FRAME_MS - 2) return;
    clock += Math.min(0.1, (time - last) / 1000);
    last = time;
    draw();
  };
  const run = () => {
    cancelAnimationFrame(frame);
    if (paused || !onScreen || over) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };
  const seen = new IntersectionObserver(([entry]) => {
    onScreen = entry?.isIntersecting ?? true;
    run();
  });
  seen.observe(view);
  sized.observe(view);
  run();

  return {
    show(students, name) {
      walks = Array.from({ length: Math.min(students, MOST) }, (_, i) => walkOf(map.routes[i % shared] as Route, (i * 0.618) % 1));
      you = name;
      draw();
    },
    pause(value) {
      paused = value;
      if (value && clock < SETTLED) clock = SETTLED;
      draw();
      run();
    },
    dispose,
  };
}
