// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A loaded tree with a distant picture, for the suites that build a tree of
 * their own — #5002: joined as a load joins one (`three-renderer.ts`
 * §`withImpostors`), of a strip that holds no texel.
 */

import { withImpostors, type DistantPicture, type RealisticShape } from './three-renderer';

type Texture = DistantPicture['strip'];

/** A strip as far as the join reads one: eight views wide, released when it is done with. */
export function aStrip(width = 2048, height = 512): Texture {
  return { image: { width, height }, dispose: () => undefined } as unknown as Texture;
}

/** `shapes` with a strip each, and with `bareTrees` where the trees may lose their leaves. */
export function pictured(
  shapes: readonly RealisticShape[],
  bareTrees?: Texture,
  pictureOf: (name: string) => DistantPicture = () => ({ strip: aStrip() }),
): readonly RealisticShape[] {
  return withImpostors(
    shapes,
    new Map(shapes.map(({ name }) => [name, pictureOf(name)])),
    bareTrees,
  );
}

/** One tree so. */
export function picturedTree(shape: RealisticShape, bareTrees?: Texture): RealisticShape {
  const [tree] = pictured([shape], bareTrees);
  if (tree === undefined) throw new Error(`${shape.name}: not returned`);
  return tree;
}
