// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A model whose triangles are in the order its chunks are drawn in — #5034:
 * the scenery cyclist, whom `three-renderer.ts` §`cyclistVertices` reads out of
 * a GLB, a primitive a part, and draws in chunks that run across its parts.
 * `arrange-triangles.ts` puts all of them in order together, and each part
 * keeps its own of them in that order. The indices are written over where they
 * are: no vertex, no length and no other byte changes.
 *
 * Pure: bytes in, bytes out.
 */

import { arrangedTriangles } from './arrange-triangles';
import { readGlbBytes } from './encode-ktx2';

const UNSIGNED_SHORT = 5123;

interface Accessor {
  readonly bufferView: number;
  readonly byteOffset?: number;
  readonly componentType: number;
  readonly count: number;
}

/** `bytes`' triangles, in the order {@link arrangedTriangles} gives. Refuses indices that are not 16-bit. */
export function arrangedModel(bytes: Uint8Array): Uint8Array {
  const made = Uint8Array.from(bytes);
  const { json, binary } = readGlbBytes(made);
  const accessors = json['accessors'] as readonly Accessor[];
  const meshes = json['meshes'] as readonly {
    readonly primitives: readonly {
      readonly attributes: { readonly POSITION: number };
      readonly indices: number;
    }[];
  }[];
  const view = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  let base = 0;
  const parts = meshes
    .flatMap(({ primitives }) => primitives)
    .map(({ attributes, indices }) => {
      const accessor = accessors[indices] as Accessor;
      if (accessor.componentType !== UNSIGNED_SHORT) throw new Error('indices that are not 16-bit');
      const start =
        (json.bufferViews?.[accessor.bufferView]?.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
      const first = base;
      base += (accessors[attributes.POSITION] as Accessor).count;
      return { start, count: accessor.count, first, end: base };
    });
  const arranged = arrangedTriangles(
    parts.flatMap(({ start, count, first }) =>
      Array.from({ length: count }, (_, at) => first + view.getUint16(start + at * 2, true)),
    ),
  );
  for (const { start, first, end } of parts) {
    arranged
      .filter((vertex) => vertex >= first && vertex < end)
      .forEach((vertex, at) => {
        view.setUint16(start + at * 2, vertex - first, true);
      });
  }
  return made;
}
