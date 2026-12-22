// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike #4618 only, never merged: the steps `realistic.html?town=central-park
 * &spike=…` adds over the product's renderer, each through three's own API.
 *
 * | step | what |
 * |---|---|
 * | `light` | S1: light worked out in advance — the sun's shadow and the shade under the canopy, baked for the stretch into two textures the ground, the road and the footways read |
 * | `air` | S2: the sun, the sky's share, the fog and a colour grade inside AgX |
 * | `surfaces` | S3: the road's and the ground's colour, tone variation and worn verge |
 * | `planting` | S4: the composed planting of `planting.ts` |
 * | `models` | S5: the near-road models of `models.ts` |
 * | `rest` | S6: 4× multisampling through a render target, and 16× anisotropy |
 *
 * Nothing here changes a default of the product's renderer: with no `spike=`
 * the page draws what it drew.
 */

import {
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  NoColorSpace,
  NoToneMapping,
  type Object3D,
  OrthographicCamera,
  PlaneGeometry,
  Quaternion,
  RedFormat,
  RGBAFormat,
  RGFormat,
  Scene,
  ShaderChunk,
  ShaderMaterial,
  type Texture,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  type WebGLProgramParametersWithUniforms,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';

import type { GameView, SceneFrame } from '../../src/game/port';
import {
  footwayMeshOf,
  FurnitureBelt,
  GantryBelt,
  MappedBuildingBelt,
  PavementBelt,
  RealisticStructureBelts,
  ScatterBelt,
  sideRoadMeshOf,
  spikeInternalsOf,
  VillageHouseBelt,
} from '../../src/game/three-renderer';

export const SPIKE_STEPS = ['light', 'air', 'surfaces', 'planting', 'models', 'rest'] as const;
export type SpikeStep = (typeof SPIKE_STEPS)[number];

/** How the page gets S1's light: baked in the page at load, or read from the files a bake wrote. */
export type SpikeLightSource = 'bake' | 'file' | 'small';

export interface SpikeConfig {
  readonly steps: readonly SpikeStep[];
  readonly light: SpikeLightSource;
  /** Where a moving ride starts, metres along the stretch. */
  readonly from: number;
  /** The built-in route ridden, by its id: its map data is `public/spike-4618/<id>.bin`. */
  readonly route: string;
}

/**
 * Take the spike's own parameters out of a query, so that `config.ts`, which
 * refuses what it does not know, reads the rest unchanged.
 */
export function takeSpikeConfig(search: string): { search: string; spike: SpikeConfig } {
  const params = new URLSearchParams(search);
  const asked = params.get('spike');
  const steps: SpikeStep[] = [];
  if (asked !== null && asked !== '') {
    for (const name of asked.split(',')) {
      const step = SPIKE_STEPS.find((each) => each === name);
      if (step === undefined) {
        throw new Error(`spike-4618: spike is a list of ${SPIKE_STEPS.join(', ')}, not "${name}"`);
      }
      if (!steps.includes(step)) steps.push(step);
    }
  }
  const light = params.get('spikelight') ?? 'bake';
  if (light !== 'bake' && light !== 'file' && light !== 'small') {
    throw new Error(`spike-4618: spikelight is bake, file or small, not "${light}"`);
  }
  const route = params.get('spikeroute') ?? 'central-park';
  if (!/^[a-z0-9-]+$/.test(route)) throw new Error('spike-4618: spikeroute is a route id');
  if (route !== 'central-park' && (steps.includes('planting') || steps.includes('models'))) {
    // The rows and the furniture are set by eye for one route; they are not a build step.
    throw new Error('spike-4618: planting and models are composed for central-park only');
  }
  const from = Number(params.get('spikefrom') ?? '0');
  if (!Number.isFinite(from) || from < 0) throw new Error('spike-4618: spikefrom is metres');
  params.delete('spike');
  params.delete('spikelight');
  params.delete('spikefrom');
  params.delete('spikeroute');
  const rest = params.toString();
  return { search: rest === '' ? '' : `?${rest}`, spike: { steps, light, from, route } };
}

// --- S2: the grade, inside AgX ------------------------------------------------------------

/**
 * S2's colour grade: an ASC CDL look at the place three's AgX leaves for one
 * (`// Apply AgX look`), so it costs a handful of instructions in programs that
 * already tone-map and no pass of its own. Applied to the shader chunk before
 * any program is compiled.
 */
export function installAgxLook(): void {
  const marker = 'color = agxDefaultContrastApprox( color );';
  if (!ShaderChunk.tonemapping_pars_fragment.includes(marker)) {
    throw new Error('spike-4618: three’s AgX has moved; the look has nowhere to go');
  }
  ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace(
    marker,
    `${marker}
	{
		// Spike #4618: slope, power and saturation, as AgX's own looks are written.
		color = pow( max( color * vec3( 1.012, 1.0, 0.982 ), vec3( 0.0 ) ), vec3( 1.2 ) );
		float oylLuma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
		color = oylLuma + 1.18 * ( color - oylLuma );
	}`,
  );
}

// --- The scene's parts, by the belt that added them ---------------------------------------

type Part = 'occluder' | 'path';
const PART_OF_BELT: readonly (readonly [{ prototype: object }, Part])[] = [
  [RealisticStructureBelts, 'occluder'],
  [MappedBuildingBelt, 'occluder'],
  [VillageHouseBelt, 'occluder'],
  [ScatterBelt, 'occluder'],
  [FurnitureBelt, 'occluder'],
  [GantryBelt, 'occluder'],
  [PavementBelt, 'path'],
];

/** Which scene children each belt added, noted as `layers.ts` notes them. */
function watchBelts(): Map<Object3D, Part> {
  const parts = new Map<Object3D, Part>();
  for (const [belt, part] of PART_OF_BELT) {
    const prototype = belt.prototype as { addTo: (scene: Scene) => void };
    const original = prototype.addTo;
    prototype.addTo = function wrapped(this: never, to: Scene): void {
      const before = new Set(to.children);
      original.call(this, to);
      for (const child of to.children) if (!before.has(child)) parts.set(child, part);
    };
  }
  return parts;
}

// --- S1 and S3: the receivers' shader ------------------------------------------------------

interface LightUniforms {
  readonly oylSpikeSun: { value: Texture | null };
  readonly oylSpikeSky: { value: Texture | null };
  readonly oylSpikeSunU: { value: Vector3 };
  readonly oylSpikeSunV: { value: Vector3 };
  readonly oylSpikeSunFrame: { value: Vector4 };
  readonly oylSpikeSkyU: { value: Vector3 };
  readonly oylSpikeSkyV: { value: Vector3 };
  readonly oylSpikeSkyFrame: { value: Vector4 };
  readonly oylSpikeBounce: { value: Color };
}

const RECEIVER_PARS = `
varying vec3 vOylSpikeWorld;
uniform sampler2D oylSpikeSun;
uniform sampler2D oylSpikeSky;
uniform vec3 oylSpikeSunU;
uniform vec3 oylSpikeSunV;
uniform vec4 oylSpikeSunFrame;
uniform vec3 oylSpikeSkyU;
uniform vec3 oylSpikeSkyV;
uniform vec4 oylSpikeSkyFrame;
uniform vec3 oylSpikeBounce;
float oylSpikeHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float oylSpikeNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( oylSpikeHash( i ), oylSpikeHash( i + vec2( 1.0, 0.0 ) ), f.x ),
		mix( oylSpikeHash( i + vec2( 0.0, 1.0 ) ), oylSpikeHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
`;

/** The two baked samples, taken once, before the surface's roughness is read. */
const RECEIVER_SAMPLES = `
	vec2 oylSpikeSunUv = ( vec2( dot( vOylSpikeWorld, oylSpikeSunU ), dot( vOylSpikeWorld, oylSpikeSunV ) ) - oylSpikeSunFrame.xy ) * oylSpikeSunFrame.zw;
	vec2 oylSpikeSkyUv = ( vec2( dot( vOylSpikeWorld, oylSpikeSkyU ), dot( vOylSpikeWorld, oylSpikeSkyV ) ) - oylSpikeSkyFrame.xy ) * oylSpikeSkyFrame.zw;
	float oylSpikeShade = texture2D( oylSpikeSun, oylSpikeSunUv ).r;
	// A canopy lets flecks of sun through: the shade is broken up where it is not deep.
	oylSpikeShade *= 0.8 + 0.35 * oylSpikeNoise( vOylSpikeWorld.xz * 1.1 ) * ( 1.0 - oylSpikeShade );
	float oylSpikeLit = 1.0 - min( oylSpikeShade, 0.94 );
	vec4 oylSpikeBaked = texture2D( oylSpikeSky, oylSpikeSkyUv );
`;

const GROUND_SURFACE = `
	{
		vec2 oylW = vOylSpikeWorld.xz;
		float oylMacro = oylSpikeNoise( oylW * 0.045 ) * 0.6 + oylSpikeNoise( oylW * 0.013 + 7.3 ) * 0.4;
		diffuseColor.rgb *= mix( vec3( 0.66, 0.76, 0.58 ), vec3( 0.96, 1.0, 0.84 ), oylMacro );
		// The worn verge: beside the road and the paths the grass thins to dry earth.
		float oylWorn = smoothstep( 0.18, 0.75, oylSpikeBaked.g ) * ( 0.55 + 0.45 * oylSpikeNoise( oylW * 0.9 ) );
		diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.05, 0.9, 0.62 ) + vec3( 0.03, 0.022, 0.012 ), oylWorn * 0.55 );
	}
`;

const ROAD_SURFACE = `
	{
		vec2 oylW = vOylSpikeWorld.xz;
		float oylGrey = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
		// The photograph's blue cast taken out, and the patchwork of a road that has been mended.
		float oylPatch = mix( 0.86, 1.04, oylSpikeNoise( oylW * 0.11 ) ) * mix( 0.93, 1.03, oylSpikeNoise( oylW * 1.7 ) );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( oylGrey ) * vec3( 1.02, 1.0, 0.96 ), 0.8 ) * 0.82 * oylPatch;
	}
`;

const PATH_SURFACE = `
	{
		diffuseColor.rgb *= mix( 0.84, 1.02, oylSpikeNoise( vOylSpikeWorld.xz * 0.35 ) ) * vec3( 0.93, 0.9, 0.86 );
	}
`;

const RECEIVER_LIGHT = `
	reflectedLight.directDiffuse *= oylSpikeLit;
	reflectedLight.directSpecular *= oylSpikeLit;
	reflectedLight.indirectDiffuse *= mix( vec3( 1.0 ), oylSpikeBounce, oylSpikeBaked.r );
	reflectedLight.indirectSpecular *= 1.0 - 0.6 * oylSpikeBaked.r;
`;

type Surface = 'ground' | 'road' | 'path';

function patchReceiver(
  material: MeshStandardMaterial,
  surface: Surface,
  uniforms: LightUniforms,
  steps: readonly SpikeStep[],
): void {
  const light = steps.includes('light');
  const surfaces = steps.includes('surfaces');
  const previous = material.onBeforeCompile.bind(material);
  const previousKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer): void => {
    previous(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    const vertex = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOylSpikeWorld;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvOylSpikeWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
      );
    const surfaceCode =
      surface === 'ground' ? GROUND_SURFACE : surface === 'road' ? ROAD_SURFACE : PATH_SURFACE;
    const fragment = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${RECEIVER_PARS}`)
      .replace(
        '#include <roughnessmap_fragment>',
        `${RECEIVER_SAMPLES}${surfaces ? surfaceCode : ''}\n#include <roughnessmap_fragment>`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>\n${light ? RECEIVER_LIGHT : ''}`,
      );
    if (vertex === shader.vertexShader || fragment === shader.fragmentShader) {
      throw new Error(`spike-4618: the ${surface}'s shader has no place for the baked light`);
    }
    shader.vertexShader = vertex;
    shader.fragmentShader = fragment;
  };
  material.customProgramCacheKey = (): string =>
    `${previousKey()}|spike-4618:${surface}:${String(light)}:${String(surfaces)}`;
  material.needsUpdate = true;
}

// --- S1: the bake ---------------------------------------------------------------------------

/** A projection of the world onto a texture: `uv = ((p·U, p·V) − frame.xy) · frame.zw`. */
interface Projection {
  readonly u: Vector3;
  readonly v: Vector3;
  /** Toward the light: the sun, or straight up. */
  readonly toward: Vector3;
  readonly frame: Vector4;
  readonly width: number;
  readonly height: number;
  readonly texelMetres: number;
}

/** What a bake came to, as numbers a page and a file can both carry. */
export interface BakedLight {
  readonly sun: Projection;
  readonly sky: Projection;
  readonly stations: number;
  readonly bakeMs: number;
}

const SUN_TEXEL_METRES = 0.4;
const SKY_TEXEL_METRES = 1;
const MARGIN_METRES = 70;
const STATION_METRES = 40;
/** How far past the stretch's end the light is worked out: what a frame at the end still sees. */
const AHEAD_METRES = 440;

function projection(
  toward: Vector3,
  along: Vector3,
  corners: readonly Vector3[],
  texel: number,
  longest: number,
): Projection {
  const s = toward.clone().normalize();
  const u = along
    .clone()
    .sub(s.clone().multiplyScalar(along.dot(s)))
    .normalize();
  const v = new Vector3().crossVectors(s, u);
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const corner of corners) {
    uMin = Math.min(uMin, corner.dot(u));
    uMax = Math.max(uMax, corner.dot(u));
    vMin = Math.min(vMin, corner.dot(v));
    vMax = Math.max(vMax, corner.dot(v));
  }
  const size = Math.max(uMax - uMin, vMax - vMin);
  const metres = Math.max(texel, size / longest);
  const width = Math.ceil((uMax - uMin) / metres);
  const height = Math.ceil((vMax - vMin) / metres);
  return {
    u,
    v,
    toward: s,
    frame: new Vector4(uMin, vMin, 1 / (width * metres), 1 / (height * metres)),
    width,
    height,
    texelMetres: metres,
  };
}

function cameraOf(p: Projection): OrthographicCamera {
  const du = 1 / p.frame.z;
  const dv = 1 / p.frame.w;
  const camera = new OrthographicCamera(-du / 2, du / 2, dv / 2, -dv / 2, 1, 6000);
  const centre = p.u
    .clone()
    .multiplyScalar(p.frame.x + du / 2)
    .add(p.v.clone().multiplyScalar(p.frame.y + dv / 2));
  camera.position.copy(centre).add(p.toward.clone().multiplyScalar(3000));
  camera.up.copy(p.v);
  camera.lookAt(centre);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

/** What every occluder and path is drawn as while the light is worked out. */
const SOLID = new MeshBasicMaterial({ color: 0xffffff, side: DoubleSide, fog: false });

/**
 * What stands in for a plant while the light is worked out: a clump of five
 * lumps in a unit crown. The renderer draws only the nearest few trees as
 * meshes and the rest as cards turned to the ride's camera, so a bake that
 * drew the scene from the sun would catch a handful of trees a station. The
 * bake knows where every plant stands and how big it is, and casts this
 * instead, at that place and size.
 */
function crownGeometry(): BufferGeometry {
  const lumps: readonly (readonly [number, number, number, number])[] = [
    [0, 0, 0, 0.72],
    [0.42, 0.12, 0.1, 0.5],
    [-0.38, 0.05, 0.22, 0.52],
    [0.05, 0.1, -0.44, 0.5],
    [-0.08, 0.42, 0.02, 0.5],
  ];
  const positions: number[] = [];
  for (const [x, y, z, radius] of lumps) {
    const lump = new IcosahedronGeometry(radius, 1).toNonIndexed();
    const at = lump.getAttribute('position');
    for (let index = 0; index < at.count; index += 1) {
      positions.push(at.getX(index) + x, at.getY(index) + y, at.getZ(index) + z);
    }
    lump.dispose();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  return geometry;
}

/** A plant's crown as the bake casts it: its radius, how tall the crown is, and where its middle is, in metres at scale 1. */
const CROWNS: Readonly<Record<string, readonly [number, number, number]>> = {
  'tree-broadleaf': [2.7, 2.4, 3.6],
  'tree-conifer': [1.9, 3.3, 3.8],
  shrub: [0.9, 0.8, 0.8],
};

function crownsOf(items: readonly SceneFrame['scatter'][number][]): InstancedMesh {
  const mesh = new InstancedMesh(crownGeometry(), SOLID, items.length);
  const matrix = new Matrix4();
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  items.forEach((item, index) => {
    const [radius, tall, middle] = CROWNS[item.kind] ?? [1, 1, 1];
    turn.setFromAxisAngle(up, item.rotation);
    matrix.compose(
      new Vector3(item.x, item.y + middle * item.scale, item.z),
      turn,
      new Vector3(radius * item.scale * 1.25, tall * item.scale * 1.25, radius * item.scale * 1.25),
    );
    mesh.setMatrixAt(index, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return mesh;
}

const QUAD = new PlaneGeometry(2, 2);
const QUAD_CAMERA = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** One full-screen pass of `fragment` from `source` into `target`. */
function pass(
  renderer: WebGLRenderer,
  target: WebGLRenderTarget | null,
  fragment: string,
  uniforms: Record<string, { value: unknown }>,
  toneMapped = false,
): void {
  const material = new ShaderMaterial({
    uniforms,
    vertexShader:
      'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
    fragmentShader: fragment,
    depthTest: false,
    depthWrite: false,
    toneMapped,
  });
  const scene = new Scene();
  scene.add(new Mesh(QUAD, material));
  renderer.setRenderTarget(target);
  renderer.render(scene, QUAD_CAMERA);
  material.dispose();
}

const BLUR = `
varying vec2 vUv;
uniform sampler2D source;
uniform vec2 step;
uniform vec4 pick;
void main() {
	float sum = 0.0;
	sum += dot( texture2D( source, vUv - 4.0 * step ), pick ) * 0.0162;
	sum += dot( texture2D( source, vUv - 3.0 * step ), pick ) * 0.0540;
	sum += dot( texture2D( source, vUv - 2.0 * step ), pick ) * 0.1216;
	sum += dot( texture2D( source, vUv - 1.0 * step ), pick ) * 0.1945;
	sum += dot( texture2D( source, vUv ), pick ) * 0.2270;
	sum += dot( texture2D( source, vUv + 1.0 * step ), pick ) * 0.1945;
	sum += dot( texture2D( source, vUv + 2.0 * step ), pick ) * 0.1216;
	sum += dot( texture2D( source, vUv + 3.0 * step ), pick ) * 0.0540;
	sum += dot( texture2D( source, vUv + 4.0 * step ), pick ) * 0.0162;
	gl_FragColor = vec4( sum, sum, sum, 1.0 );
}`;

const JOIN = `
varying vec2 vUv;
uniform sampler2D cover;
uniform sampler2D paths;
void main() {
	gl_FragColor = vec4( texture2D( cover, vUv ).r, texture2D( paths, vUv ).r, 0.0, 1.0 );
}`;

function target(width: number, height: number, depth: boolean): WebGLRenderTarget {
  const made = new WebGLRenderTarget(width, height, {
    depthBuffer: depth,
    format: RGBAFormat,
    type: UnsignedByteType,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    colorSpace: NoColorSpace,
    generateMipmaps: false,
  });
  made.texture.wrapS = ClampToEdgeWrapping;
  made.texture.wrapT = ClampToEdgeWrapping;
  return made;
}

/** Blur `source`'s `pick` channel by a Gaussian of about `texels` radius, into a new target. */
function blurred(
  renderer: WebGLRenderer,
  source: WebGLRenderTarget,
  pick: Vector4,
  texels: number,
  rounds: number,
): WebGLRenderTarget {
  let from = source;
  let picked = pick;
  const spread = texels / 4;
  for (let round = 0; round < rounds; round += 1) {
    const across = target(source.width, source.height, false);
    pass(renderer, across, BLUR, {
      source: { value: from.texture },
      step: { value: [spread / source.width, 0] },
      pick: { value: picked },
    });
    const down = target(source.width, source.height, false);
    pass(renderer, down, BLUR, {
      source: { value: across.texture },
      step: { value: [0, spread / source.height] },
      pick: { value: new Vector4(1, 0, 0, 0) },
    });
    across.dispose();
    if (from !== source) from.dispose();
    from = down;
    picked = new Vector4(1, 0, 0, 0);
  }
  return from;
}

/** A render target's first channel(s) as an 8-bit PNG data URL, the top row first. */
function pngOf(renderer: WebGLRenderer, from: WebGLRenderTarget, channels: 1 | 2): string {
  const pixels = new Uint8Array(from.width * from.height * 4);
  renderer.readRenderTargetPixels(from, 0, 0, from.width, from.height, pixels);
  const canvas = document.createElement('canvas');
  canvas.width = from.width;
  canvas.height = from.height;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('spike-4618: no 2D canvas to write the light with');
  const image = context.createImageData(from.width, from.height);
  for (let y = 0; y < from.height; y += 1) {
    const row = (from.height - 1 - y) * from.width * 4;
    for (let x = 0; x < from.width; x += 1) {
      const at = row + x * 4;
      const to = (y * from.width + x) * 4;
      const r = pixels[at] ?? 0;
      image.data[to] = r;
      image.data[to + 1] = channels === 2 ? (pixels[at + 1] ?? 0) : r;
      image.data[to + 2] = channels === 2 ? 0 : r;
      image.data[to + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

// --- The installed spike --------------------------------------------------------------------

export interface SpikeReading {
  readonly steps: readonly SpikeStep[];
  readonly light?: BakedLight & { readonly source: SpikeLightSource };
  readonly lightBytes?: { readonly sunGpu: number; readonly skyGpu: number };
  readonly planted?: number;
  /** How many plants' crowns the bake cast. */
  readonly crownsCast?: number;
  readonly models?: number;
}

/** One composed plant: where along the route it stands, and the item the frame carries. */
export interface Planted {
  readonly along: number;
  readonly item: SceneFrame['scatter'][number];
}

export interface InstalledSpike {
  /** Hook the view's scene: called once the view exists. */
  attach(view: GameView): void;
  /** S4: the composed planting, if that step is on. */
  plant(items: readonly Planted[]): void;
  /** The frame the view is handed: the page's own, with the composed planting in reach added. */
  frame(frame: SceneFrame, distance: number): SceneFrame;
  /**
   * Work S1's light out, or read it: called once, before the first frame that
   * counts. `frameAt` is the page's own frame at a distance; `stretch` is where
   * the road stands, every few metres, in the scene's own frame.
   */
  prepare(
    frameAt: (distance: number) => SceneFrame,
    render: (frame: SceneFrame) => void,
    road: readonly { readonly x: number; readonly y: number; readonly z: number }[],
    sunToward: { readonly x: number; readonly y: number; readonly z: number },
    untilMetres: number,
  ): Promise<void>;
  /** The baked textures as PNG data URLs, for the capture script to write. */
  lightFiles(): { sun: string; sky: string; frames: string } | undefined;
  reading(): SpikeReading;
}

function serialise(p: Projection): unknown {
  return {
    u: p.u.toArray(),
    v: p.v.toArray(),
    toward: p.toward.toArray(),
    frame: p.frame.toArray(),
    width: p.width,
    height: p.height,
    texelMetres: p.texelMetres,
  };
}

function revive(raw: unknown): Projection {
  const p = raw as {
    u: [number, number, number];
    v: [number, number, number];
    toward: [number, number, number];
    frame: [number, number, number, number];
    width: number;
    height: number;
    texelMetres: number;
  };
  return {
    u: new Vector3(...p.u),
    v: new Vector3(...p.v),
    toward: new Vector3(...p.toward),
    frame: new Vector4(...p.frame),
    width: p.width,
    height: p.height,
    texelMetres: p.texelMetres,
  };
}

async function imageTexture(url: string, channels: 1 | 2): Promise<Texture> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`spike-4618: ${url} is not there; bake the light first`);
  const bitmap = await createImageBitmap(await response.blob(), { imageOrientation: 'flipY' });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('spike-4618: no 2D canvas to read the light with');
  context.drawImage(bitmap, 0, 0);
  const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  // Held at a byte a channel the shader reads: the sun's shadow is one, the cover and the
  // paths are two. The picture file carries four.
  const kept = new Uint8Array(bitmap.width * bitmap.height * channels);
  for (let texel = 0; texel < bitmap.width * bitmap.height; texel += 1) {
    kept[texel * channels] = data[texel * 4] ?? 0;
    if (channels === 2) kept[texel * 2 + 1] = data[texel * 4 + 1] ?? 0;
  }
  const texture = new DataTexture(
    kept,
    bitmap.width,
    bitmap.height,
    channels === 1 ? RedFormat : RGFormat,
    UnsignedByteType,
  );
  texture.unpackAlignment = 1;
  texture.colorSpace = NoColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** One-by-one textures that read "lit, open sky, no path": what a receiver reads before the bake. */
function blank(): Texture {
  const texture = new DataTexture(
    new Uint8Array([0, 0, 0, 255]),
    1,
    1,
    RGBAFormat,
    UnsignedByteType,
  );
  texture.needsUpdate = true;
  return texture;
}

export function createSpike(config: SpikeConfig): InstalledSpike {
  const { steps } = config;
  const parts = watchBelts();
  if (steps.includes('air')) installAgxLook();
  let attached: GameView | undefined;
  const internalsOf = (): ReturnType<typeof spikeInternalsOf> =>
    attached === undefined ? undefined : spikeInternalsOf(attached);
  const planted = steps.includes('planting') ? { items: [] as readonly Planted[] } : undefined;
  const uniforms: LightUniforms = {
    oylSpikeSun: { value: blank() },
    oylSpikeSky: { value: blank() },
    oylSpikeSunU: { value: new Vector3(1, 0, 0) },
    oylSpikeSunV: { value: new Vector3(0, 0, 1) },
    oylSpikeSunFrame: { value: new Vector4(0, 0, 1, 1) },
    oylSpikeSkyU: { value: new Vector3(1, 0, 0) },
    oylSpikeSkyV: { value: new Vector3(0, 0, 1) },
    oylSpikeSkyFrame: { value: new Vector4(0, 0, 1, 1) },
    // What reaches the ground under a canopy: less of the sky, and greener.
    oylSpikeBounce: { value: new Color(0.42, 0.52, 0.34) },
  };
  const patched = new WeakSet<object>();
  /** A value this module scaled, and what it wrote, so a value the view did not rewrite is not scaled twice. */
  const wrote = new Map<string, number>();
  const scaled = (key: string, read: () => number, write: (value: number) => void, by: number) => {
    const now = read();
    if (wrote.get(key) === now) return;
    const next = now * by;
    write(next);
    wrote.set(key, next);
  };
  let joined:
    { from: SceneFrame['scatter']; window: number; scatter: SceneFrame['scatter'] } | undefined;
  let baking = false;
  let cast = 0;
  let baked: (BakedLight & { source: SpikeLightSource }) | undefined;
  let files: { sun: string; sky: string; frames: string } | undefined;
  let msaa: WebGLRenderTarget | undefined;
  let hooked = false;

  const receivers = (): void => {
    if (!steps.includes('light') && !steps.includes('surfaces')) return;
    const internals = internalsOf();
    if (internals?.surfaces === undefined) return;
    const wear = (material: unknown, surface: Surface): void => {
      const standard = material as MeshStandardMaterial | undefined;
      if (standard === undefined || standard.isMeshStandardMaterial !== true) return;
      if (patched.has(standard)) return;
      patched.add(standard);
      patchReceiver(standard, surface, uniforms, steps);
    };
    wear(internals.surfaces.ground, 'ground');
    wear(internals.surfaces.road, 'road');
    wear(
      (attached === undefined ? undefined : sideRoadMeshOf(attached))?.sideRoads.material,
      'road',
    );
    wear((attached === undefined ? undefined : footwayMeshOf(attached))?.material, 'path');
    for (const [object, part] of parts) {
      if (part !== 'path') continue;
      object.traverse((node) => {
        wear((node as Partial<Mesh>).material, 'path');
      });
    }
  };

  const air = (): void => {
    const internals = internalsOf();
    if (internals === undefined) return;
    const { scene, renderer, foliage } = internals;
    // A stronger, warmer sun against a weaker sky: the contrast a clear day has.
    scene.traverse((node) => {
      const lamp = node as Partial<{
        isDirectionalLight: boolean;
        intensity: number;
        color: Color;
      }>;
      if (lamp.isDirectionalLight !== true || lamp.color === undefined) return;
      scaled(
        'sun',
        () => lamp.intensity ?? 0,
        (value) => (lamp.intensity = value),
        1.5,
      );
      lamp.color.setRGB(1, 0.972, 0.925);
    });
    scaled(
      'env',
      () => scene.environmentIntensity,
      (value) => (scene.environmentIntensity = value),
      0.78,
    );
    scaled(
      'leafSun',
      () => foliage.oylSunDirect.value,
      (value) => (foliage.oylSunDirect.value = value),
      1.35,
    );
    scaled(
      'leafSky',
      () => foliage.oylSunAmbient.value,
      (value) => (foliage.oylSunAmbient.value = value),
      0.8,
    );
    const fog = scene.fog as { density?: number } | null;
    if (fog?.density !== undefined) {
      scaled(
        'fog',
        () => fog.density ?? 0,
        (value) => (fog.density = value),
        0.62,
      );
    }
    scaled(
      'exposure',
      () => renderer.toneMappingExposure,
      (value) => (renderer.toneMappingExposure = value),
      1.06,
    );
  };

  const sharpen = (): void => {
    const internals = internalsOf();
    if (internals === undefined) return;
    const most = internals.renderer.capabilities.getMaxAnisotropy();
    const sharp = (material: MeshStandardMaterial | undefined): void => {
      for (const map of [material?.map, material?.normalMap]) {
        if (map == null || map.anisotropy === Math.min(16, most)) continue;
        map.anisotropy = Math.min(16, most);
        map.needsUpdate = true;
      }
    };
    sharp(internals.surfaces?.road);
    sharp(internals.surfaces?.ground);
  };

  /** S6: draw the scene into a 4× multisampled half-float target, then tone-map it to the canvas. */
  const multisample = (renderer: WebGLRenderer, scene: Scene): void => {
    const draw = renderer.render.bind(renderer);
    renderer.render = (drawn, camera): void => {
      if (drawn !== scene || baking || renderer.getRenderTarget() !== null) {
        draw(drawn, camera);
        return;
      }
      const size = renderer.getDrawingBufferSize(new Vector2());
      if (msaa === undefined || msaa.width !== size.x || msaa.height !== size.y) {
        msaa?.dispose();
        msaa = new WebGLRenderTarget(size.x, size.y, {
          samples: 4,
          type: HalfFloatType,
          depthBuffer: true,
          minFilter: LinearFilter,
          magFilter: LinearFilter,
        });
      }
      renderer.setRenderTarget(msaa);
      draw(drawn, camera);
      pass(
        renderer,
        null,
        `varying vec2 vUv;
uniform sampler2D source;
void main() {
	gl_FragColor = texture2D( source, vUv );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
        { source: { value: msaa.texture } },
        true,
      );
    };
  };

  const hook = (): void => {
    if (hooked) return;
    const internals = internalsOf();
    if (internals === undefined) return;
    hooked = true;
    const { scene, renderer } = internals;
    const previous = scene.onBeforeRender.bind(scene);
    scene.onBeforeRender = (...args): void => {
      previous(...args);
      if (baking) return;
      receivers();
      if (steps.includes('air')) air();
      if (steps.includes('rest')) sharpen();
    };
    if (steps.includes('rest')) multisample(renderer, scene);
  };

  const bake = (
    frameAt: (distance: number) => SceneFrame,
    render: (frame: SceneFrame) => void,
    road: readonly { readonly x: number; readonly y: number; readonly z: number }[],
    sunToward: { readonly x: number; readonly y: number; readonly z: number },
    untilMetres: number,
  ): void => {
    const internals = internalsOf();
    if (internals === undefined) throw new Error('spike-4618: no renderer to bake with');
    const { renderer, scene } = internals;
    const started = performance.now();
    const first = road[0];
    const last = road.at(-1);
    if (first === undefined || last === undefined) throw new Error('spike-4618: no road to bake');
    const along = new Vector3(last.x - first.x, 0, last.z - first.z).normalize();
    const across = new Vector3().crossVectors(new Vector3(0, 1, 0), along);
    let aMin = Infinity;
    let aMax = -Infinity;
    let bMin = Infinity;
    let bMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const point of road) {
      const p = new Vector3(point.x, 0, point.z);
      aMin = Math.min(aMin, p.dot(along));
      aMax = Math.max(aMax, p.dot(along));
      bMin = Math.min(bMin, p.dot(across));
      bMax = Math.max(bMax, p.dot(across));
      yMin = Math.min(yMin, point.y);
      yMax = Math.max(yMax, point.y);
    }
    const corners: Vector3[] = [];
    for (const a of [aMin - MARGIN_METRES, aMax + MARGIN_METRES]) {
      for (const b of [bMin - MARGIN_METRES, bMax + MARGIN_METRES]) {
        for (const y of [yMin - 5, yMax + 5]) {
          corners.push(
            along.clone().multiplyScalar(a).add(across.clone().multiplyScalar(b)).setY(y),
          );
        }
      }
    }
    const most = Math.min(8192, renderer.capabilities.maxTextureSize);
    const sun = projection(
      new Vector3(sunToward.x, sunToward.y, sunToward.z),
      along,
      corners,
      SUN_TEXEL_METRES,
      most,
    );
    const sky = projection(new Vector3(0, 1, 0), along, corners, SKY_TEXEL_METRES, most);
    const sunCamera = cameraOf(sun);
    const skyCamera = cameraOf(sky);
    const sunRaw = target(sun.width, sun.height, true);
    const coverRaw = target(sky.width, sky.height, true);
    const pathRaw = target(sky.width, sky.height, true);

    const background = scene.background;
    const clearColour = renderer.getClearColor(new Color());
    const clearAlpha = renderer.getClearAlpha();
    const autoClear = renderer.autoClear;
    const toneMapping = renderer.toneMapping;
    baking = true;
    renderer.setClearColor(0x000000, 0);
    for (const raw of [sunRaw, coverRaw, pathRaw]) {
      renderer.setRenderTarget(raw);
      renderer.clear();
    }
    renderer.setRenderTarget(null);
    const roadMeshes = attached === undefined ? undefined : sideRoadMeshOf(attached);
    const footway = attached === undefined ? undefined : footwayMeshOf(attached);
    // Every plant of the stretch, once: the frames' own and the composed planting's.
    const plants = new Map<string, SceneFrame['scatter'][number]>();
    for (let distance = 0; distance <= untilMetres; distance += STATION_METRES) {
      for (const item of frameAt(distance).scatter) {
        if (CROWNS[item.kind] === undefined) continue;
        plants.set(`${item.x.toFixed(1)}/${item.z.toFixed(1)}`, item);
      }
    }
    const crowns = crownsOf([...plants.values()]);
    scene.add(crowns);
    parts.set(crowns, 'occluder');
    let stations = 0;
    for (let distance = -STATION_METRES; distance <= untilMetres; distance += STATION_METRES) {
      const frame = frameAt(Math.max(0, distance));
      // Twice: a belt that refills over frames has refilled.
      render(frame);
      render(frame);
      stations += 1;
      const pathSet = new Set<Object3D>();
      if (roadMeshes !== undefined) pathSet.add(roadMeshes.road).add(roadMeshes.sideRoads);
      if (footway !== undefined) pathSet.add(footway);
      for (const [object, part] of parts) if (part === 'path') pathSet.add(object);
      const shown = new Map<Object3D, boolean>();
      const hide = (object: Object3D, visible: boolean): void => {
        if (!shown.has(object)) shown.set(object, object.visible);
        object.visible = visible && object.visible;
      };
      const culled = new Map<Object3D, boolean>();
      const show = (which: 'occluder' | 'path'): void => {
        for (const child of scene.children) {
          const part = pathSet.has(child) ? 'path' : parts.get(child);
          const lamp = (child as Partial<{ isLight: boolean }>).isLight === true;
          hide(child, lamp || part === which);
          if (part !== which) continue;
          child.traverse((node) => {
            if (!culled.has(node)) culled.set(node, node.frustumCulled);
            node.frustumCulled = false;
            // A far tree is a card turned to the ride's camera: it is no occluder from the sun.
            const material = (node as Partial<Mesh>).material as
              { isShaderMaterial?: boolean } | undefined;
            if (which === 'occluder' && material?.isShaderMaterial === true) hide(node, false);
          });
        }
      };
      const restore = (): void => {
        for (const [object, visible] of shown) object.visible = visible;
        shown.clear();
      };
      scene.background = null;
      renderer.autoClear = false;
      renderer.toneMapping = NoToneMapping;
      show('occluder');
      // Every occluder as one flat material: coverage is all the bake reads.
      scene.overrideMaterial = SOLID;
      renderer.setRenderTarget(sunRaw);
      renderer.render(scene, sunCamera);
      renderer.setRenderTarget(coverRaw);
      renderer.render(scene, skyCamera);
      restore();
      show('path');
      renderer.setRenderTarget(pathRaw);
      renderer.render(scene, skyCamera);
      scene.overrideMaterial = null;
      restore();
      for (const [node, was] of culled) node.frustumCulled = was;
      scene.background = background;
      renderer.autoClear = autoClear;
      renderer.toneMapping = toneMapping;
      renderer.setRenderTarget(null);
    }
    scene.remove(crowns);
    parts.delete(crowns);
    crowns.geometry.dispose();
    crowns.dispose();
    cast = plants.size;
    // The sun's shadow: softened by a metre and a half, as a canopy's edge is.
    const alpha = new Vector4(0, 0, 0, 1);
    const sunSoft = blurred(renderer, sunRaw, alpha, 1.6 / sun.texelMetres, 2);
    // The shade under the canopy and the wear beside a path: wide and soft.
    const coverSoft = blurred(renderer, coverRaw, alpha, 5 / sky.texelMetres, 2);
    const pathSoft = blurred(renderer, pathRaw, alpha, 2.2 / sky.texelMetres, 2);
    const joined = target(sky.width, sky.height, false);
    pass(renderer, joined, JOIN, {
      cover: { value: coverSoft.texture },
      paths: { value: pathSoft.texture },
    });
    files = {
      sun: pngOf(renderer, sunSoft, 1),
      sky: pngOf(renderer, joined, 2),
      frames: JSON.stringify({ sun: serialise(sun), sky: serialise(sky) }),
    };
    for (const spent of [sunRaw, coverRaw, pathRaw, coverSoft, pathSoft]) spent.dispose();
    renderer.setRenderTarget(null);
    renderer.setClearColor(clearColour, clearAlpha);
    baking = false;
    apply(sun, sky, sunSoft.texture, joined.texture);
    baked = { sun, sky, stations, bakeMs: performance.now() - started, source: 'bake' };
  };

  const apply = (sun: Projection, sky: Projection, sunTexture: Texture, skyTexture: Texture) => {
    uniforms.oylSpikeSun.value = sunTexture;
    uniforms.oylSpikeSky.value = skyTexture;
    uniforms.oylSpikeSunU.value.copy(sun.u);
    uniforms.oylSpikeSunV.value.copy(sun.v);
    uniforms.oylSpikeSunFrame.value.copy(sun.frame);
    uniforms.oylSpikeSkyU.value.copy(sky.u);
    uniforms.oylSpikeSkyV.value.copy(sky.v);
    uniforms.oylSpikeSkyFrame.value.copy(sky.frame);
  };

  return {
    attach(view) {
      attached = view;
      hook();
    },
    plant(items) {
      if (planted !== undefined) planted.items = items;
    },
    frame(frame, distance) {
      const posts = steps.includes('models');
      if (!posts && (planted === undefined || planted.items.length === 0)) return frame;
      // Made again only when the frame's own list changes or the rider has gone 10 m: a
      // list a frame would be a cost of the harness, not of the planting.
      const window = Math.floor(distance / 10);
      if (joined === undefined || joined.from !== frame.scatter || joined.window !== window) {
        // S5: the scatter's plain posts go where lamp posts are stood.
        const own = posts ? frame.scatter.filter((item) => item.kind !== 'post') : frame.scatter;
        const at = window * 10;
        const near =
          planted === undefined
            ? []
            : planted.items.filter((each) => each.along > at - 70 && each.along < at + 440);
        joined = {
          from: frame.scatter,
          window,
          scatter: [...own, ...near.map((each) => each.item)],
        };
      }
      return { ...frame, scatter: joined.scatter };
    },
    async prepare(frameAt, render, road, sunToward, untilMetres) {
      hook();
      if (!steps.includes('light') && !steps.includes('surfaces')) return;
      if (config.light !== 'bake') {
        const started = performance.now();
        const name = config.light === 'small' ? 'light-small' : 'light';
        const frames = (await (await fetch(`/spike-4618/${config.route}.${name}.json`)).json()) as {
          sun: unknown;
          sky: unknown;
          sunFile: string;
          skyFile: string;
        };
        const sun = revive(frames.sun);
        const sky = revive(frames.sky);
        const [sunTexture, skyTexture] = await Promise.all([
          imageTexture(`/spike-4618/${frames.sunFile}`, 1),
          imageTexture(`/spike-4618/${frames.skyFile}`, 2),
        ]);
        apply(sun, sky, sunTexture, skyTexture);
        baked = {
          sun,
          sky,
          stations: 0,
          bakeMs: performance.now() - started,
          source: config.light,
        };
        return;
      }
      bake(frameAt, render, road, sunToward, untilMetres + AHEAD_METRES);
    },
    lightFiles: () => files,
    reading: () => ({
      steps,
      ...(planted === undefined ? {} : { planted: planted.items.length }),
      crownsCast: cast,
      ...(baked === undefined
        ? {}
        : {
            light: baked,
            // What the two textures hold on the GPU, worked out from their size and format
            // and not read from the driver: read from files they are one byte and two a
            // texel with a mip chain; baked in the page they are render targets of four.
            lightBytes:
              baked.source === 'bake'
                ? {
                    sunGpu: baked.sun.width * baked.sun.height * 4,
                    skyGpu: baked.sky.width * baked.sky.height * 4,
                  }
                : {
                    sunGpu: Math.round((baked.sun.width * baked.sun.height * 4) / 3),
                    skyGpu: Math.round((baked.sky.width * baked.sky.height * 2 * 4) / 3),
                  },
          }),
    }),
  };
}
