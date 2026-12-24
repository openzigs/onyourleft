// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic world loaded in Node for its SHAPES alone — #4641: the
 * renderer's own loader on the committed models, with no picture in them. How
 * wide and how tall a tree is drawn is a bounding box of its mesh, worked out
 * by `three-renderer.ts`; a second table of sizes here would be one more to
 * keep in step.
 *
 * `three` is named by one file of this repository (`three-seam.test.ts`), so
 * a texture here is the plain object the renderer reads of one.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  compressedRealisticLoaders,
  loadRealisticWorld,
  type RealisticLoaders,
} from '../../src/game/three-renderer';

const ORIGIN = 'http://light.invalid';
const GLB_JSON = 0x4e4f534a;

/** The glTF keys that name a texture, on a material and on its extensions. */
const TEXTURE_KEY = /texture$/i;

/** `value` with every texture taken off it. */
function untextured(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(untextured);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !TEXTURE_KEY.test(key))
      .map(([key, each]) => [key, untextured(each)]),
  );
}

/** A GLB with its pictures and every mention of them taken out of its JSON; its geometry untouched. */
export function withoutPictures(glb: Uint8Array): Uint8Array<ArrayBuffer> {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const length = view.getUint32(12, true);
  if (view.getUint32(16, true) !== GLB_JSON) throw new Error('light: a model is not a GLB');
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))) as Record<
    string,
    unknown
  >;
  delete json.images;
  delete json.textures;
  delete json.samplers;
  json.materials = untextured(json.materials);
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    const named = json[key];
    if (Array.isArray(named)) json[key] = named.filter((each) => !/texture/i.test(String(each)));
  }
  const text = new TextEncoder().encode(JSON.stringify(json));
  const padded = Math.ceil(text.length / 4) * 4;
  const rest = glb.subarray(20 + length);
  const out = new Uint8Array(20 + padded + rest.length);
  out.set(glb.subarray(0, 12));
  out.fill(0x20, 20, 20 + padded);
  out.set(text, 20);
  out.set(rest, 20 + padded);
  const wrote = new DataView(out.buffer);
  wrote.setUint32(8, out.length, true);
  wrote.setUint32(12, padded, true);
  wrote.setUint32(16, GLB_JSON, true);
  return out;
}

/** A texture as the renderer reads one where nothing is drawn. */
function picture(data?: Float32Array): unknown {
  return {
    matrix: { elements: [1, 0, 0, 0, 1, 0, 0, 0, 1], identity: () => undefined },
    image: { width: 16, height: 8, ...(data === undefined ? {} : { data }) },
    colorSpace: 'srgb-linear',
    channel: 0,
    addEventListener: () => undefined,
    dispose: () => undefined,
    clone: () => picture(data),
  };
}

/** The product's loaders, every picture left out. */
function shapeLoaders(): RealisticLoaders {
  const committed = compressedRealisticLoaders({ has: () => false, get: () => null });
  // A sky of one radiance with a sun in it: the loader looks for the brightest texel.
  const sky = new Float32Array(16 * 8 * 4).fill(1);
  sky[(1 * 16 + 5) * 4] = 50;
  return {
    model: async (url) => {
      const scene = await committed.model(`${ORIGIN}${url}`);
      scene.traverse((node) => {
        const material = (node as { material?: { map?: unknown; normalMap?: unknown } }).material;
        if (material === undefined) return;
        material.map = picture();
        material.normalMap = picture();
      });
      return scene;
    },
    texture: () => Promise.resolve(picture() as never),
    sky: () => Promise.resolve(picture(sky) as never),
    dispose: committed.dispose,
  };
}

/** Loads the realistic world's shapes from the committed files under `directory`, or throws. */
export async function loadShapes(directory: string): Promise<void> {
  const scope = globalThis as Record<string, unknown>;
  const kept = { fetch: scope.fetch, ProgressEvent: scope.ProgressEvent, self: scope.self };
  scope.fetch = (input: Request | string) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith(ORIGIN)) return Promise.reject(new Error('light: a model asked for a URL'));
    return Promise.resolve(
      new Response(withoutPictures(readFileSync(join(directory, url.slice(ORIGIN.length))))),
    );
  };
  // Two names three's loaders read that Node has not.
  scope.ProgressEvent ??= Event;
  scope.self ??= globalThis;
  try {
    const outcome = await loadRealisticWorld(shapeLoaders());
    if (!outcome.loaded) throw new Error(`light: the models did not load (${outcome.detail})`);
  } finally {
    for (const [key, value] of Object.entries(kept)) {
      if (value === undefined) delete scope[key];
      else scope[key] = value;
    }
  }
}
