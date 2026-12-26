// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ground's photographs laid in pieces, so that none reads as a tile
 * repeated to the hills — #4740.
 *
 * Each photograph is one patch, 3 or 4 m across, laid edge to edge. On a hill
 * that faces the rider the same clump came round every 4 m in rows, a faint
 * grid on grass; and on a bank steep enough to be rock (`ground-blend.ts`
 * §`ROCK_SLOPE_DEGREES`) the crag's one ledge came round every 3 m, which
 * under snow was a quilt. ⚠️ **The quilt was the rock's photograph and not
 * the grass's**: taking the grass's colour or its normal map out left it as
 * it was, and taking the stone out took it away.
 *
 * So the ground is cut into pieces a few metres across, along the contours
 * of one slow noise ({@link GROUND_PIECE_METRES}, off #4688's table), and each
 * piece reads the photograph at a place of its own ({@link groundPiece}). It
 * is the photograph's own detail at its own sharpness, near and far, and the
 * pieces lie still on the ground: nothing fades with distance and nothing
 * moves as the rider does.
 *
 * - **Grass** is cut and not blended: one read, as before, at another place. A
 *   blade that ends at a cut is a blade ending among blades. Blending the cut
 *   needs a second read of the colour and of the normal map, and on a desktop
 *   cost 8 to 13 % of a frame, where the pieces of grass and stone together
 *   cost 0.3 to 2.2 %: the most, 2.24 %, where snow lies in patches.
 * - **Stone** has ledges a cut would slice, so it is blended across a fifth of
 *   each piece ({@link STONE_SEAM}) and turned ({@link groundPiece}), without
 *   which its ledges all lean one way and still stand in rows. The second
 *   read is made in the seam alone.
 * - **Snow on grass is left alone.** What stays of the grain under snow is
 *   large soft patches (`realistic-look.ts` §`snowedTexel`), in which a cut is
 *   a line, and it has faded to the mean before a repeat could be seen.
 *
 * Bending the coordinates by the noise instead costs nothing and was tried: it
 * drew the rows as wavy lines, and near the rider the grass as long streaks.
 *
 * Pure: no three, no DOM. `three-renderer.ts` §`photographicGroundMaterial`
 * draws it.
 */

/** The width of one cell of the noise the pieces follow, in metres. */
export const GROUND_PIECE_METRES = 12;

/**
 * How many contours the noise is cut at, for the grass and for the stone: a
 * line across the ground meets a cut every 3.5 m on grass and every 2.3 m on
 * stone, on average, so a piece is hardly ever wide enough to show its own
 * photograph, 4 m and 3 m wide, twice over.
 */
export const GRASS_PIECES = 12;
export const STONE_PIECES = 18;

/** Where between two pieces of stone the blend from one to the next begins and ends. */
export const STONE_SEAM: readonly [number, number] = [0.4, 0.6];

/**
 * How far along the photograph and across it each piece is read from the one
 * before, in photographs: the plastic number's powers, which spread any few
 * pieces about evenly over it.
 */
const PIECE_STEP: readonly [number, number] = [0.7548777, 0.5698403];

/** Where piece number `piece` lies on the photograph, and which way it is turned there. */
interface GroundPiece {
  /** How far along the photograph and across it the piece is read from, 0 to 1. */
  readonly moved: readonly [number, number];
  /**
   * The cosine and the sine of the angle a piece of stone is turned by: the
   * way from the photograph's middle to {@link moved}, which is spread round
   * the compass as that is over the photograph and wants no sine worked out.
   */
  readonly turn: readonly [number, number];
}

/**
 * Where a piece lies. @see GroundPiece
 *
 * @test-facing the shader's arithmetic written again, so `ground-pieces.test.ts` holds {@link GROUND_PIECES_GLSL} to it; the product runs the GLSL.
 */
export function groundPiece(piece: number): GroundPiece {
  const part = (step: number): number => piece * step - Math.floor(piece * step);
  const [x, y] = [part(PIECE_STEP[0]), part(PIECE_STEP[1])];
  const from = Math.hypot(x - 0.5, y - 0.5);
  return { moved: [x, y], turn: [(x - 0.5) / from, (y - 0.5) / from] };
}

/**
 * {@link groundPiece} in GLSL, and stone's read in pieces.
 *
 * `dx` and `dy` are the coordinate's own derivatives: a derivative of the
 * MOVED coordinate is wild at a cut, and would draw every cut as a line. A
 * normal map turned by an angle leans its normals by that angle (`leans`), so
 * what is read off one is turned back.
 *
 * `at` is which piece, and how far across it. The piece the fragment is
 * nearer the middle of is read everywhere and its neighbour in the seam alone.
 */
export const GROUND_PIECES_GLSL = /* glsl */ `
vec2 oylGroundPiece( float piece ) {
  return vec2( fract( piece * ${String(PIECE_STEP[0])} ), fract( piece * ${String(PIECE_STEP[1])} ) );
}
vec2 oylTurned( vec2 v, vec2 turn ) {
  return vec2( v.x * turn.x - v.y * turn.y, v.x * turn.y + v.y * turn.x );
}
vec3 oylStonePiece( sampler2D photograph, vec2 uv, vec2 dx, vec2 dy, float piece, bool leans ) {
  vec2 moved = oylGroundPiece( piece );
  vec2 turn = normalize( moved - 0.5 );
  vec3 texel = textureGrad( photograph, oylTurned( uv, turn ) + moved, oylTurned( dx, turn ), oylTurned( dy, turn ) ).xyz;
  return leans ? vec3( oylTurned( texel.xy - 0.5, vec2( turn.x, -turn.y ) ) + 0.5, texel.z ) : texel;
}
vec3 oylStone( sampler2D photograph, vec2 uv, vec2 dx, vec2 dy, float at, bool leans ) {
  float piece = floor( at );
  float next = smoothstep( ${String(STONE_SEAM[0])}, ${String(STONE_SEAM[1])}, at - piece );
  float nearer = step( 0.5, next );
  float seam = 0.5 - abs( next - 0.5 );
  vec3 texel = oylStonePiece( photograph, uv, dx, dy, piece + nearer, leans );
  if ( seam > 0.0 ) {
    texel = mix( texel, oylStonePiece( photograph, uv, dx, dy, piece + 1.0 - nearer, leans ), seam );
  }
  return texel;
}
`;
