import {
  DataTexture,
  DepthTexture,
  Mesh,
  MeshBasicMaterial,
  MeshToonMaterial,
  NearestFilter,
  NoBlending,
  PlaneGeometry,
  RedFormat,
  ShaderMaterial,
  WebGLRenderTarget,
  type Camera,
  type Material,
  type Scene,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three';

/** What the small pixels of a surface show. */
export const PATTERN = { plain: 0, water: 1, sea: 2, ground: 3, stone: 4, wood: 5, leaves: 6, shingles: 7 } as const;
export type Pattern = keyof typeof PATTERN;

/** IDs of the terrain. Objects have higher ones, up to `LAST_ID`; 0 is the sky, 255 is without an outline. */
export const TERRAIN = { sea: 1, shore: 2, ground: 3 } as const;
export const LAST_ID = 254;
const NO_OUTLINE = 255;

const PATTERNS = /* glsl */ `
varying vec4 vPattern;
varying float vUp;
float qmHash(vec2 p) { return fract(sin(dot(floor(p), vec2(127.1, 311.7))) * 43758.5453); }
float qmTone(vec2 p, int kind) {
  if (kind == 1 || (kind == 2 && vUp > 0.5)) {
    float row = floor(p.y / 0.12);
    float h = qmHash(vec2(p.x / 0.6 + qmHash(vec2(row, 3.0)) * 7.0, row));
    return h > 0.9 ? 1.22 : h < 0.12 ? 0.8 : 1.0;
  }
  if (kind == 2) {
    // The cut side of the sea: a bright rim, columns, some cracks and a ragged lower edge.
    float column = qmHash(vec2(p.x / 0.17, 5.0));
    if (p.y < -0.55 + column * 0.2) discard;
    float bend = (qmHash(vec2(p.y / 0.16, 9.0)) - 0.5) * 0.16;
    float slab = (p.x + bend) / 1.5;
    if (abs(fract(slab) - 0.2 - 0.6 * qmHash(vec2(slab, 2.0))) < 0.028) return 0.3;
    if (p.y > 0.46) return 1.35;
    if (fract(p.x / 0.17) < 0.3 && column > 0.45 && p.y < 0.5 - column * 0.5) return 0.62;
    return p.y < -0.1 - column * 0.2 ? 0.62 : 0.9;
  }
  if (kind == 3) {
    float h = qmHash(p / 0.12);
    return h > 0.94 ? 1.2 : h < 0.07 ? 0.82 : 1.0;
  }
  if (kind == 4) {
    float row = floor(p.y / 0.19);
    vec2 brick = vec2(p.x / 0.32 + 0.5 * mod(row, 2.0), row);
    if (fract(p.y / 0.19) < 0.26 || fract(brick.x) < 0.17) return 0.7;
    return qmHash(brick) > 0.7 ? 1.18 : 1.0;
  }
  if (kind == 5) {
    float plank = p.x / 0.17;
    if (fract(plank) < 0.3) return 0.66;
    return qmHash(vec2(plank, p.y / 0.4)) > 0.6 ? 1.18 : 1.0;
  }
  if (kind == 6) {
    float h = qmHash(p / 0.09);
    return h > 0.78 ? 1.3 : h < 0.2 ? 0.72 : 1.0;
  }
  if (kind == 7) {
    float row = floor(p.y / 0.15);
    if (fract(p.y / 0.15) < 0.34) return 0.74;
    return qmHash(vec2(p.x / 0.2 + 0.5 * mod(row, 2.0), row)) > 0.72 ? 1.2 : 1.0;
  }
  return 1.0;
}`;

/** Adds the pattern to the colour, and writes display colours with the ID of the object as alpha. */
function drawPatterns(shader: WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 pattern;\nvarying vec4 vPattern;\nvarying float vUp;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPattern = pattern;\nvUp = normal.y;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${PATTERNS}`)
    .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= qmTone(vPattern.xy, int(vPattern.z + 0.5));')
    .replace('#include <dithering_fragment>', 'gl_FragColor = vec4(sRGBTransferOETF(vec4(clamp(gl_FragColor.rgb, 0.0, 1.0), 1.0)).rgb, vPattern.w / 255.0);');
}

/** The materials of one scene. Colours and patterns are in the vertices, so all shapes with the same glow are one draw call. */
export class Materials {
  private readonly glows = new Map<number, Material>();
  /** Shade, middle and light. */
  private readonly steps = new DataTexture(new Uint8Array([70, 70, 160, 255]), 4, 1, RedFormat);
  /** Every second pixel. */
  readonly beam = new MeshBasicMaterial({ color: 0xffe2a0 });

  constructor() {
    this.steps.magFilter = this.steps.minFilter = NearestFilter;
    this.steps.needsUpdate = true;
    this.beam.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <color_fragment>', 'if (mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) < 0.5) discard;')
        .replace('#include <dithering_fragment>', `gl_FragColor.a = ${NO_OUTLINE}.0 / 255.0;`);
    };
  }

  glow(emissive: number): Material {
    let found = this.glows.get(emissive);
    if (!found) {
      found = new MeshToonMaterial({ vertexColors: true, emissive, gradientMap: this.steps });
      found.onBeforeCompile = drawPatterns;
      this.glows.set(emissive, found);
    }
    return found;
  }

  dispose() {
    for (const m of [...this.glows.values(), this.steps, this.beam]) m.dispose();
  }
}

/** Draws the scene small, then puts a dark line one pixel wide round every object, along the shore and round the tile. */
export class PixelPass {
  private readonly target = new WebGLRenderTarget(1, 1, { minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: new DepthTexture(1, 1) });
  private readonly quad = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
      uniforms: { picture: { value: this.target.texture }, depths: { value: this.target.depthTexture } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D picture;
        uniform highp sampler2D depths;
        void main() {
          ivec2 here = ivec2(gl_FragCoord.xy);
          ivec2 last = textureSize(picture, 0) - 1;
          vec4 own = texelFetch(picture, here, 0);
          float id = floor(own.a * 255.0 + 0.5);
          float nearest = texelFetch(depths, here, 0).r;
          gl_FragColor = id > 0.5 ? vec4(own.rgb, 1.0) : vec4(0.0);
          if (id == ${NO_OUTLINE}.0) return;
          for (int i = 0; i < 4; i++) {
            ivec2 there = clamp(here + ivec2(i == 0 ? 1 : i == 1 ? -1 : 0, i == 2 ? 1 : i == 3 ? -1 : 0), ivec2(0), last);
            vec4 other = texelFetch(picture, there, 0);
            float otherId = floor(other.a * 255.0 + 0.5);
            if (otherId == id || otherId < 0.5 || otherId == ${NO_OUTLINE}.0) continue;
            float depth = texelFetch(depths, there, 0).r;
            // Objects stand on the terrain, and each layer of terrain on the one below. Between objects the nearer one has the line.
            bool terrain = id <= ${TERRAIN.ground}.0 || otherId <= ${TERRAIN.ground}.0;
            if (terrain ? otherId > id : depth < nearest) {
              nearest = depth;
              gl_FragColor = vec4(other.rgb * (otherId <= ${TERRAIN.ground}.0 && id > 0.5 ? 0.62 : 0.34), 1.0);
            }
          }
        }`,
    }),
  );

  constructor(private readonly renderer: WebGLRenderer) {
    this.quad.frustumCulled = false;
  }

  setSize(width: number, height: number) {
    this.target.setSize(width, height);
  }

  render(scene: Scene, camera: Camera) {
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quad, camera);
  }

  dispose() {
    this.target.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
  }
}
