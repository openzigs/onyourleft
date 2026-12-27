// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `three-renderer.ts` §`SkyBackdrop` — #4750: the realistic sky drawn after
 * the world, and the hills on the horizon after the sky.
 *
 * What is held here is the ORDER, and what three is handed to draw the sky
 * with: the place of each mesh in three's opaque list, the depth state, the
 * shader, and what the scene's own background is left as. No GL context is
 * needed for any of it. That the two orders draw the same picture, and that
 * three's cube reaches the program, needs a GPU: `game.browser.spec.ts`
 * §"#4750" reads a frame back drawn both ways, nightly, and §"#4772" the
 * sky's first frame, before every merge.
 *
 * #4772: and what the backdrop does when three leaves it no cube, which is
 * to hand the sky back to three. That the frame is then three's own picture
 * is §"#4772" too.
 *
 * ⚠️ **No `three` is imported here**, for `three-seam.test.ts`: a scene, a
 * camera and a renderer are plain objects with the fields the code reads.
 */

import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  BACKDROP_RENDER_ORDER,
  compiledInTasks,
  FOLIAGE_RENDER_ORDER,
  HorizonRing,
  SkyBackdrop,
  SkyDome,
} from './three-renderer';

/** What this reads of the backdrop's material. */
interface BackdropMaterial {
  readonly name: string;
  readonly transparent: boolean;
  readonly depthTest: boolean;
  readonly depthWrite: boolean;
  readonly depthFunc: number;
  readonly side: number;
  readonly fog: boolean;
  readonly allowOverride: boolean;
  readonly alphaTest: number;
  toneMapped: boolean;
  readonly vertexShader: string;
  readonly fragmentShader: string;
  readonly envMap: unknown;
  readonly uniforms: {
    readonly envMap: { readonly value: unknown };
    readonly backgroundIntensity: { readonly value: number };
    readonly backgroundRotation: { readonly value: { readonly elements: readonly number[] } };
  };
}

/** What this reads of a mesh. */
interface BackdropMesh {
  readonly renderOrder: number;
  readonly frustumCulled: boolean;
  readonly material: BackdropMaterial;
  readonly matrixWorld: { readonly elements: readonly number[] };
  onBeforeRender(renderer: unknown, scene: unknown, camera: unknown): void;
  onAfterRender(renderer: unknown, scene: unknown, camera: unknown): void;
}

/** three's `LessEqualDepth` and `BackSide`, which this file may not import. */
const LESS_EQUAL_DEPTH = 3;
const BACK_SIDE = 1;

/** A sky as the backdrop reads one: its colour space, and nothing else. */
const skyOf = (colorSpace: string): never => ({ colorSpace, isTexture: true }) as never;
const PHOTOGRAPH = skyOf('srgb-linear');
const PLAIN = { isColor: true } as never;

/** A scene: what is in it, put in and taken out as three's own is, and walked as three's is. */
interface FakeScene {
  background: unknown;
  readonly children: unknown[];
  add(object: { parent: unknown }): void;
  remove(object: { parent: unknown }): void;
  traverse(callback: (object: unknown) => void): void;
}

function fakeScene(): FakeScene {
  const scene: FakeScene = {
    background: null,
    children: [],
    add(object) {
      scene.children.push(object);
      object.parent = scene;
    },
    remove(object) {
      scene.children.splice(scene.children.indexOf(object), 1);
      object.parent = null;
    },
    traverse(callback) {
      callback(scene);
      for (const child of scene.children) callback(child);
    },
  };
  return scene;
}

function built(): {
  backdrop: SkyBackdrop;
  hills: HorizonRing;
  sky: BackdropMesh;
  ring: { readonly renderOrder: number; readonly material: BackdropMaterial };
  scene: FakeScene;
} {
  const hills = new HorizonRing();
  const backdrop = new SkyBackdrop(hills);
  const scene = fakeScene();
  return {
    backdrop,
    hills,
    sky: backdrop.mesh as unknown as BackdropMesh,
    ring: hills.mesh as unknown as { renderOrder: number; material: BackdropMaterial },
    scene,
  };
}

/** One draw of the sky's mesh as three makes it: told before, and told after. */
function drawnBy(sky: BackdropMesh, record: object): void {
  const renderer = { properties: { get: () => record } };
  const scene = {
    isScene: true,
    backgroundIntensity: 1,
    backgroundRotation: { x: 0, y: 0, z: 0, order: 'XYZ' },
  };
  const camera = { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } };
  sky.onBeforeRender(renderer, scene, camera);
  sky.onAfterRender(renderer, scene, camera);
}

describe('the realistic sky is drawn last, and the hills after it — #4750', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has a place after the opaque world and every level of the foliage, and the hills one after that', () => {
    const { backdrop, sky, ring, scene } = built();
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    const foliage = Object.values(FOLIAGE_RENDER_ORDER);
    // Non-vacuity: the foliage has levels, all after the opaque world's 0.
    expect(foliage.length).toBe(3);
    expect(Math.min(...foliage)).toBeGreaterThan(0);
    expect(sky.renderOrder).toBe(BACKDROP_RENDER_ORDER.sky);
    expect(sky.renderOrder).toBeGreaterThan(Math.max(...foliage));
    // The hills write no depth, so a sky drawn after them would cover them.
    expect(ring.material.depthWrite).toBe(false);
    expect(ring.renderOrder).toBe(BACKDROP_RENDER_ORDER.hills);
    expect(ring.renderOrder).toBeGreaterThan(sky.renderOrder);
    // One mesh of the scene's, and never culled: it is everywhere.
    expect(scene.children).toEqual([backdrop.mesh]);
    // And still one, on every frame after the first.
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    expect(scene.children).toHaveLength(1);
    expect(sky.frustumCulled).toBe(false);
  });

  it('is in three’s opaque list, so everything transparent is still drawn over it', () => {
    const { sky, ring } = built();
    // three draws its whole opaque list before its transparent one, whatever
    // their places: a backdrop that turned transparent would be sorted in
    // with the shadows, the ground's blobs and the rain.
    expect(sky.material.transparent).toBe(false);
    expect(ring.material.transparent).toBe(false);
    // And it never discards, so a hidden fragment is rejected before it is shaded.
    expect(sky.material.alphaTest).toBe(0);
    expect(sky.material.fragmentShader).not.toContain('discard');
  });

  it('draws only where nothing else wrote depth: at the far plane, tested, and writing none', () => {
    const { sky } = built();
    expect(sky.material.depthTest).toBe(true);
    expect(sky.material.depthFunc).toBe(LESS_EQUAL_DEPTH);
    expect(sky.material.depthWrite).toBe(false);
    // three's own background shader, which puts every vertex on the far plane.
    expect(sky.material.vertexShader).toContain('gl_Position.z = gl_Position.w');
    expect(sky.material.fragmentShader).toContain('uniform float backgroundIntensity');
    expect(sky.material.fragmentShader).toContain('uniform mat3 backgroundRotation');
    expect(sky.material.fragmentShader).toContain('#include <tonemapping_fragment>');
    // Seen from inside its box, unfogged, and its own material in every pass.
    expect(sky.material.side).toBe(BACK_SIDE);
    expect(sky.material.fog).toBe(false);
    expect(sky.material.allowOverride).toBe(false);
  });

  it('leaves three no sky of its own to draw first', () => {
    const { backdrop, sky, scene } = built();
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    // A colour: three clears to it, as it clears anyway, and draws nothing.
    expect(scene.background).toBe(PLAIN);
    expect(scene.children).toEqual([sky]);
    // The photograph is the material's `envMap`, which is how three is asked for its cube.
    expect(sky.material.envMap).toBe(PHOTOGRAPH);
  });

  it('draws the sky first again on the control: three’s own background, and the hills straight after it', () => {
    const { backdrop, sky, ring, scene } = built();
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    backdrop.setDrawnLast(false);
    // Read by the next frame, not before it.
    expect(scene.children).toEqual([sky]);
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    expect(scene.background).toBe(PHOTOGRAPH);
    expect(scene.children).toEqual([]);
    expect(sky.material.envMap).toBeNull();
    // Ahead of everything at 0, as before #4750.
    expect(ring.renderOrder).toBeLessThan(0);
    // And back.
    backdrop.setDrawnLast(true);
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    expect(scene.background).toBe(PLAIN);
    expect(scene.children).toEqual([sky]);
    expect(ring.renderOrder).toBe(BACKDROP_RENDER_ORDER.hills);
  });

  it('draws nothing in the stylised world, whose hills stay first behind its own sky', () => {
    const { backdrop, sky, ring, scene } = built();
    // Before any frame: no sky in the scene, the hills first.
    expect(scene.children).toEqual([]);
    expect(ring.renderOrder).toBeLessThan(0);
    // A realistic frame, then the step down to the stylised world.
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    backdrop.draw(scene as never, undefined, PLAIN);
    expect(scene.background).toBe(PLAIN);
    expect(scene.children).toEqual([]);
    expect(sky.material.envMap).toBeNull();
    expect(ring.renderOrder).toBeLessThan(0);
    // The stylised sky is a mesh of its own, drawn before those hills.
    const dome = new SkyDome().mesh as unknown as { readonly renderOrder: number };
    expect(dome.renderOrder).toBeLessThan(ring.renderOrder);
  });

  it('is handed to three’s compile only while it draws a sky: with none, its program would not compile', async () => {
    const { backdrop, scene } = built();
    /** The backdrop's `envMap` each time `prepare`'s compile is handed it: hidden objects are, too. */
    const compiled = async (): Promise<unknown[]> => {
      const handed: unknown[] = [];
      const compile = (slice: { traverse(callback: (object: unknown) => void): void }): void => {
        slice.traverse((object) => {
          if (object === backdrop.mesh) handed.push((object as BackdropMesh).material.envMap);
        });
      };
      await compiledInTasks({ compile } as never, scene as never, {} as never, () => false);
      return handed;
    };
    // The stylised world: three would build the shader with no cube declared.
    backdrop.draw(scene as never, undefined, PLAIN);
    expect(await compiled()).toEqual([]);
    // The realistic world arriving: built once, and with the photograph.
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    expect(await compiled()).toEqual([PHOTOGRAPH]);
    // The control, and the step down.
    backdrop.setDrawnLast(false);
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    expect(await compiled()).toEqual([]);
    backdrop.draw(scene as never, undefined, PLAIN);
    expect(await compiled()).toEqual([]);
  });

  it('tones the photograph as three tones a background: unless it is display values already', () => {
    const { backdrop, sky, scene } = built();
    backdrop.draw(scene as never, skyOf('srgb'), PLAIN);
    expect(sky.material.toneMapped).toBe(false);
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    expect(sky.material.toneMapped).toBe(true);
  });

  it('is fed as three feeds its own background box, as it is drawn', () => {
    const { backdrop, sky, scene } = built();
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    const uniforms = sky.material.uniforms;
    // Before a renderer has drawn it there is no cube to read.
    expect(uniforms.envMap.value).toBeNull();
    const cube = { isCubeTexture: true };
    const asked: unknown[] = [];
    const renderer = {
      properties: {
        get(material: unknown): { envMap: unknown } {
          asked.push(material);
          return { envMap: cube };
        },
      },
    };
    const eye = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 30, 2, -40, 1];
    const turn = 0.7;
    sky.onBeforeRender(
      renderer,
      {
        isScene: true,
        backgroundIntensity: 0.6,
        backgroundRotation: { x: 0, y: turn, z: 0, order: 'XYZ' },
      },
      { matrixWorld: { elements: eye } },
    );
    // Round the eye, wherever it is.
    expect(sky.matrixWorld.elements.slice(12, 15)).toEqual([30, 2, -40]);
    // The cube three resolved THIS material's `envMap` to.
    expect(uniforms.envMap.value).toBe(cube);
    expect(asked).toEqual([sky.material]);
    expect(uniforms.backgroundIntensity.value).toBe(0.6);
    // The scene's turn about the vertical, transposed, as `WebGLBackground.js`
    // hands it for a cube that is a render target's: column-major, so the
    // third element is +sin where the rotation itself has -sin.
    const rotation = uniforms.backgroundRotation.value.elements;
    expect(rotation[0]).toBeCloseTo(Math.cos(turn), 12);
    expect(rotation[2]).toBeCloseTo(Math.sin(turn), 12);
    expect(rotation[6]).toBeCloseTo(-Math.sin(turn), 12);
    expect(rotation[4]).toBe(1);
  });

  it('is the one place the view hands three a background from, on every realistic frame', () => {
    // Read as text, as `quality-rungs.test.ts` reads the renderer: a view on a
    // loaded realistic world is the nightly suites' (`realistic-textures.test.ts`),
    // and a frame that set the photograph as the scene's background itself
    // would draw the sky twice, first and last, with every case above green.
    const source = readFileSync(new URL('./three-renderer.ts', import.meta.url), 'utf8');
    expect(source.match(/\bscene\.background = [^;]+;/g)).toEqual([
      // `SkyBackdrop.draw`, and the colour a new view starts with.
      'scene.background = sky === undefined || last ? plain : sky;',
      // `FilmSun`'s, the capture build's alone (#4962): none while the sun's own
      // map is drawn, and then the one it found (`film-sun.test.ts`).
      'scene.background = null;',
      'scene.background = background;',
      'scene.background = this.#sky;',
    ]);
    // The view's two frames that know the sky: the world applied, and each frame after.
    expect(source.match(/this\.#drawSky\([^)]*\)/g)).toEqual([
      'this.#drawSky(drawing === undefined || loaded === undefined ? undefined : loaded.sky.texture)',
      'this.#drawSky(sky.texture)',
    ]);
    expect(source).toContain('this.#skyBackdrop.draw(this.#scene, sky, this.#sky);');
    expect(source).toContain('this.#skyBackdrop.setDrawnLast(on);');
  });

  it.each([
    ['holds no such property', {}],
    ['holds nothing in it', { envMap: null }],
  ])('hands the sky back to three when three’s record of its material %s — #4772', (_, record) => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { backdrop, sky, ring, scene } = built();
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    expect(warned).not.toHaveBeenCalled();
    drawnBy(sky, record);
    // A frame can draw the mesh more than once. #4783: and it is said once.
    drawnBy(sky, record);
    expect(warned.mock.calls).toEqual([[expect.stringContaining('three left no cube for it')]]);
    // That frame is drawn already, and black. Every frame after it is three's own…
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    expect(scene.background).toBe(PHOTOGRAPH);
    expect(scene.children).toEqual([]);
    expect(sky.material.envMap).toBeNull();
    // …with the hills straight after it, as on the control.
    expect(ring.renderOrder).toBeLessThan(0);
    // And it stays three's: the mesh is not tried again, whatever is asked.
    backdrop.setDrawnLast(true);
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    expect(scene.background).toBe(PHOTOGRAPH);
    expect(scene.children).toEqual([]);
    // The stylised world is the plain colour still.
    backdrop.draw(scene as never, undefined, PLAIN);
    expect(scene.background).toBe(PLAIN);
    // #4783: and a ride that steps back up out of it is still three's, on its
    // first frame, or every such step would be one more black frame.
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    expect(scene.background).toBe(PHOTOGRAPH);
    expect(scene.children).toEqual([]);
    expect(warned).toHaveBeenCalledTimes(1);
  });

  it('goes on drawing the sky last while three leaves the cube there, and says nothing — #4772', () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { backdrop, sky, ring, scene } = built();
    for (let frame = 0; frame < 3; frame += 1) {
      backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
      drawnBy(sky, { envMap: { isCubeTexture: true } });
    }
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    // Three is handed no sky to draw first: #4750's saving is kept.
    expect(scene.background).toBe(PLAIN);
    expect(scene.children).toEqual([sky]);
    expect(sky.material.envMap).toBe(PHOTOGRAPH);
    expect(ring.renderOrder).toBe(BACKDROP_RENDER_ORDER.hills);
    expect(warned).not.toHaveBeenCalled();
  });

  it('reads nothing off an object drawn with no scene, and still follows the eye', () => {
    const { backdrop, sky, scene } = built();
    backdrop.draw(scene as never, PHOTOGRAPH, PLAIN);
    const before = sky.material.uniforms.backgroundIntensity.value;
    const eye = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1];
    sky.onBeforeRender(
      { properties: { get: () => ({}) } },
      { isMesh: true },
      { matrixWorld: { elements: eye } },
    );
    expect(sky.matrixWorld.elements.slice(12, 15)).toEqual([5, 6, 7]);
    expect(sky.material.uniforms.backgroundIntensity.value).toBe(before);
    expect(sky.material.uniforms.envMap.value).toBeNull();
  });
});
