# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The field life's shapes: a cow and a sheep, each held still in two poses at
two levels of detail, and a round bale -- #3286, and since #4387 the cow and
the sheep MODELLED here from the numbers below, where until then they were
Quaternius's CC0 Farm Animal Pack cut to 560 triangles (#3384). The owner
judged the pack's animals unrealistic on 2026-12-14: folded paper, spike legs,
sheep like rocks. Every shape here is this repository's own work.

Run by `process-assets.ts`, never by hand:

    Blender -b --factory-startup --python process_field_life.py -- \
        <out.glb> <report.json> <shape> <shape> ...

and each <shape> is `name|kind|pose|coat|size|level|triangles`:

- `name` is the node the GLB names it by (`field-life.ts`' kind, coat, pose
  and level: `cow-holstein-grazing-near`);
- `kind` is `cow`, `sheep` or `bale`, an entry of ANIMALS or the bale;
- `pose` is `head-up`, the rest pose, or `grazing`, its neck turned down
  about its root until the muzzle is at the grass;
  `lying` for the bale, which lies on its side;
- `coat` names an entry of COATS: the colour of each region of the animal
  (`-` for the bale);
- `size` is the animal's length nose to rump in metres, head up (the bale's
  diameter);
- `level` is `near` or `far`: how many sides each part's rings have (SIDES);
- `triangles` is the most the shape may be, which `realistic-budget.ts`
  section REALISTIC_TRIANGLES holds the committed file to. A shape over it
  stops the run: nothing is decimated, so the count is the model's own.

The realistic world draws every piece of field life in ONE merged,
vertex-coloured mesh (`three-renderer.ts` section FieldLifeBelt), so a shape
carries its colour in its corners and the GLB carries no material and no
picture.

## How an animal is modelled

An animal is a set of PARTS, each a loft: a path of points down the part,
and at each point a ring of `sides` corners, a superellipse of a half-width
and a half-height across the path. The body is lofted rump to brisket, a leg
hip to hoof (a hind leg bent at the stifle and the hock), the neck withers to
poll, the head poll to muzzle; and the ears, the tail and the udder. The parts
overlap where they join, as a low-polygon model's parts do, and are shaded
smooth: an animal is round, which a flat-shaded model of so few triangles is
not.

1. Each part is lofted in the animal's frame, in metres: `s` forward along
   the animal (its nose is at +s), `x` to its left and `z` up, the hooves on
   z = 0. Blender's frame is `y = -s`, so the nose is along -y, which is
   glTF's +z, the way `field-life.ts`' heading points a piece.
2. Each triangle takes one colour of its coat, for where it is IN THE REST
   POSE, so a patch stays on the cow when its head goes down: a region (a
   hoof, the muzzle, a white leg) by where its ring segment is, so its edge
   follows a ring; a cow's patches by where the triangle itself is, a value
   noise seeded by PATCH_SEED and cut at PATCH_CUT (FAR_PATCH_CUT far), so
   their edges are ragged; a sheep's fleece its wool's colour a shade lighter
   or darker by the same noise, and its body's rings pushed in and out by
   WOOL_LUMPS, so the wool reads as tufts.
3. Posed: `grazing` turns the neck down about its root, and the head back up
   about the poll by HEAD_SHARE of that, so the muzzle leads down to the grass
   rather than curling under, by the least angle that brings the muzzle to
   MUZZLE_CLEAR above the grass, found by bisection. `head-up` is the rest
   pose.
4. Scaled evenly by what brings the level's REST pose to `size` nose to rump,
   so both poses of an animal are one animal's size (#3384's review: a
   grazing animal is shorter nose to rump). Its footprint centred at x = y = 0
   and its hooves on z = 0.
5. Shaded smooth and exported: one node a shape, each one primitive, with its
   corners' colour as COLOR_0 and its normals, no material, no texture
   coordinates, no picture.
6. Since #4388 an animal can be MOVED by the view (`field-life-motion.ts`):
   each corner's PART (PART_IDS: the body, the neck, the head, each ear, the
   tail, each leg) is COLOR_0's fourth channel, the part's number over
   PART_STEPS, which no drawing reads; and each near, head-up shape's node
   carries `extras.rig`, the points and the angle its parts turn about and by,
   in the shape's own exported frame (x to its left, y up, z to its nose).
   No shape moved: the positions, the normals and the colours are #4387's.

The far level is the same animal with fewer sides to each ring and the
smaller parts (the ears, the tail, the udder) left off, so it is a tenth of
the near level's triangles and still stands on four legs.

The bale is made here too: a cylinder of BALE_SIDES sides, `size` across and
BALE_WIDTH wide, lying on its side with its axis along x, its rolled side
in two straws a side about and its ends a third, lighter one.

ADR 0026 D-5: every choice is an argument or a constant here, there is no
input but this file, and the tool is pinned by `sources.ts` section
PINNED_BLENDER.
"""

import json
import math
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True

args = sys.argv[sys.argv.index("--") + 1 :]
OUT_GLB, OUT_REPORT = args[:2]
SHAPES = [each.split("|") for each in args[2:]]

# How many corners each part's ring has, at each level. A far animal is drawn
# at most a few dozen pixels tall: its body is six-sided and its legs
# three-sided, and each part keeps only the rings its `far` list names.
SIDES = {
    "near": {"body": 14, "neck": 10, "head": 10, "leg": 7, "ear": 5, "tail": 5, "udder": 8},
    "far": {"body": 6, "neck": 4, "head": 4, "leg": 3},
}

# Step 3: the muzzle's lowest corner above the grass when grazing, metres
# before the scale, and the head's turn as a share of the neck's: negative, so
# the head turns back up by half as much as the neck goes down.
MUZZLE_CLEAR = 0.03
HEAD_SHARE = -0.5

# Step 6: the part each corner belongs to, as `field-life-motion.ts` section
# FIELD_ANIMAL_PARTS numbers them. A mirrored part's first copy (flip +1) is
# the animal's LEFT one. The udder moves with the body. A part's number is
# written as number / PART_STEPS in the colour's fourth channel, which the
# exporter stores as a 16-bit fraction: 65535 / 15 is whole, so it reads back
# exactly.
PART_IDS = {
    ("body", 1.0): 0,
    ("udder", 1.0): 0,
    ("neck", 1.0): 1,
    ("head", 1.0): 2,
    ("ear", 1.0): 3,
    ("ear", -1.0): 4,
    ("tail", 1.0): 5,
    ("front-leg", 1.0): 6,
    ("front-leg", -1.0): 7,
    ("hind-leg", 1.0): 8,
    ("hind-leg", -1.0): 9,
}
PART_STEPS = 15

# Step 2: the cow's patches. A value noise on a lattice of PATCH_CELL metres,
# seeded by PATCH_SEED, black where it is above PATCH_CUT.
PATCH_SEED = 4387
PATCH_CELL = 0.32
PATCH_CUT = 0.56
# The far level's cut: its few large triangles land in a patch less often, so
# it is lower, and a cow 100 m away is still black and white.
FAR_PATCH_CUT = 0.47
# A sheep's fleece: each ring corner of its body pushed out or in by up to
# WOOL_LUMPS of its radius, by the same noise on a lattice of WOOL_CELL metres.
WOOL_CELL = 0.09
WOOL_LUMPS = 0.07

# Each coat: the linear colour of each region an animal's faces are in.
COATS = {
    # Black and white, a white blaze down the face, white legs below the knee
    # and the tail's switch, a pink-grey muzzle and udder, dark hooves.
    "holstein": {
        "light": (0.78, 0.77, 0.74),
        "dark": (0.022, 0.021, 0.02),
        "muzzle": (0.42, 0.25, 0.25),
        "udder": (0.62, 0.36, 0.34),
        "hoof": (0.03, 0.028, 0.025),
        "eye": (0.01, 0.01, 0.01),
    },
    # The same patches in a red-brown, on a cream.
    "brown": {
        "light": (0.62, 0.53, 0.40),
        "dark": (0.17, 0.065, 0.028),
        "muzzle": (0.40, 0.24, 0.22),
        "udder": (0.60, 0.36, 0.32),
        "hoof": (0.03, 0.028, 0.025),
        "eye": (0.01, 0.01, 0.01),
    },
    # A cream fleece with a black face, ears and legs, as a Suffolk-cross ewe.
    "fleece": {
        "wool": (0.66, 0.62, 0.52),
        "dark": (0.035, 0.03, 0.027),
        "hoof": (0.015, 0.014, 0.012),
        "eye": (0.005, 0.005, 0.005),
    },
}

# The bale: how many sides its round has, and how wide it is along its axis,
# metres -- a 1.5 m bale is about 1.2 m wide.
BALE_SIDES = 14
BALE_WIDTH = 1.2
# Its straw, linear: the rolled side in two shades a side about, and its ends.
BALE_STRAW = ((0.5, 0.36, 0.11), (0.44, 0.31, 0.09))
BALE_ENDS = (0.6, 0.47, 0.19)


# ---------------------------------------------------------------------------
# The animals, in their rest pose, in metres. Each part is a path of points
# (s forward, z up; x across for an ear) with, at each point, a half-width and
# a half-height, and how square its ring is (2 is an ellipse, more is
# squarer). `chain` is what moves it when the animal grazes: `neck` turns
# about `neck_root`, `head` with the neck and then about the `poll`. `far`
# names the points the far level keeps; `near_only` parts it leaves off.
# ---------------------------------------------------------------------------

def part(name, points, far=None, chain=None, square=2.0, caps=(True, True), side=None, near_only=False, mirror=False, lumps=0.0):
    return {
        "lumps": lumps,
        "name": name,
        "points": points,
        "far": far,
        "chain": chain,
        "square": square,
        "caps": caps,
        "side": side,
        "near_only": near_only,
        "mirror": mirror,
    }


# A Holstein cow: about 2.4 m nose to rump, 1.45 m at the withers, her head
# held a little above her back when it is up.
COW = {
    "neck_root": (0.45, 1.05),
    "poll": (1.02, 1.44),
    "parts": [
        # The body, rump to brisket: (s, z, half-width, half-height).
        part("body", [
            (-0.93, 1.26, 0.05, 0.05),
            (-0.90, 1.24, 0.17, 0.19),
            (-0.82, 1.20, 0.25, 0.27),
            (-0.66, 1.13, 0.30, 0.34),
            (-0.45, 1.07, 0.33, 0.39),
            (-0.20, 1.03, 0.35, 0.43),
            (0.05, 1.03, 0.35, 0.43),
            (0.30, 1.06, 0.32, 0.41),
            (0.50, 1.07, 0.26, 0.38),
            (0.62, 1.02, 0.18, 0.28),
            (0.67, 0.99, 0.06, 0.10),
        ], far=[1, 4, 8, 10], square=2.6),
        # The neck, withers to poll, deep at its root where the dewlap hangs.
        part("neck", [
            (0.40, 1.16, 0.22, 0.30),
            (0.62, 1.22, 0.20, 0.28),
            (0.82, 1.32, 0.15, 0.21),
            (0.98, 1.38, 0.12, 0.15),
        ], far=[0, 3], chain="neck", square=2.2, caps=(False, False)),
        # The head, poll to muzzle, angled down: a broad brow, a long face,
        # a wide muzzle.
        part("head", [
            (0.96, 1.51, 0.078, 0.067),
            (1.01, 1.47, 0.134, 0.112),
            (1.09, 1.38, 0.134, 0.123),
            (1.17, 1.26, 0.112, 0.101),
            (1.23, 1.14, 0.095, 0.084),
            (1.29, 1.05, 0.101, 0.084),
            (1.32, 0.99, 0.095, 0.067),
            (1.33, 0.96, 0.056, 0.034),
        ], far=[1, 4, 7], chain="head", square=2.4, caps=(True, True)),
        # An ear, out from the side of the poll: (x, s, z, half-width, half-thickness).
        part("ear", [
            (0.10, 1.04, 1.45, 0.035, 0.02),
            (0.19, 1.05, 1.43, 0.075, 0.022),
            (0.29, 1.06, 1.40, 0.04, 0.015),
        ], chain="head", side="x", near_only=True, mirror=True),
        # A front leg: shoulder to hoof, a forearm, a knee, a cannon, a fetlock.
        part("front-leg", [
            (0.42, 0.98, 0.10, 0.15),
            (0.43, 0.70, 0.085, 0.10),
            (0.44, 0.48, 0.06, 0.065),
            (0.44, 0.40, 0.055, 0.06),
            (0.44, 0.17, 0.042, 0.045),
            (0.45, 0.09, 0.05, 0.055),
            (0.46, 0.0, 0.055, 0.065),
        ], far=[0, 2, 6], side="leg", caps=(False, True), mirror=True),
        # A hind leg: thigh, stifle, gaskin, hock, cannon, fetlock, hoof.
        part("hind-leg", [
            (-0.68, 1.05, 0.13, 0.22),
            (-0.60, 0.72, 0.10, 0.15),
            (-0.70, 0.50, 0.065, 0.075),
            (-0.75, 0.42, 0.055, 0.06),
            (-0.71, 0.17, 0.042, 0.045),
            (-0.69, 0.09, 0.05, 0.055),
            (-0.68, 0.0, 0.055, 0.065),
        ], far=[0, 2, 6], side="leg", caps=(False, True), mirror=True),
        # The udder, between the hind legs.
        part("udder", [
            (-0.62, 0.66, 0.03, 0.03),
            (-0.58, 0.54, 0.13, 0.10),
            (-0.44, 0.50, 0.14, 0.10),
            (-0.32, 0.56, 0.09, 0.07),
            (-0.28, 0.62, 0.03, 0.03),
        ], near_only=True),
        # The tail, hung from its head down the back of the thighs to a switch.
        part("tail", [
            (-0.90, 1.38, 0.035, 0.035),
            (-0.96, 1.22, 0.025, 0.025),
            (-0.97, 0.90, 0.02, 0.02),
            (-0.96, 0.66, 0.045, 0.045),
            (-0.95, 0.52, 0.02, 0.02),
        ], near_only=True),
    ],
}

# A ewe: about 1.3 m nose to rump, 0.75 m at the withers, deep in her fleece.
SHEEP = {
    "neck_root": (0.25, 0.55),
    "poll": (0.55, 0.82),
    "parts": [
        part("body", [
            (-0.50, 0.66, 0.06, 0.06),
            (-0.47, 0.64, 0.17, 0.18),
            (-0.38, 0.62, 0.24, 0.24),
            (-0.20, 0.60, 0.27, 0.26),
            (0.02, 0.60, 0.28, 0.26),
            (0.22, 0.62, 0.26, 0.25),
            (0.36, 0.64, 0.20, 0.21),
            (0.43, 0.65, 0.07, 0.09),
        ], far=[1, 3, 5, 7], square=2.3, lumps=WOOL_LUMPS),
        part("neck", [
            (0.30, 0.68, 0.14, 0.17),
            (0.42, 0.73, 0.13, 0.15),
            (0.53, 0.79, 0.09, 0.10),
        ], far=[0, 2], chain="neck", square=2.2, caps=(False, False), lumps=WOOL_LUMPS),
        # The head: a woolly poll, then a long, narrow, black face.
        part("head", [
            (0.50, 0.87, 0.05, 0.05),
            (0.54, 0.85, 0.075, 0.07),
            (0.59, 0.80, 0.065, 0.06),
            (0.64, 0.73, 0.052, 0.05),
            (0.68, 0.67, 0.042, 0.04),
            (0.70, 0.64, 0.03, 0.025),
        ], far=[1, 3, 5], chain="head", square=2.2),
        part("ear", [
            (0.05, 0.56, 0.82, 0.02, 0.01),
            (0.11, 0.56, 0.80, 0.035, 0.012),
            (0.17, 0.55, 0.78, 0.02, 0.01),
        ], chain="head", side="x", near_only=True, mirror=True),
        part("front-leg", [
            (0.24, 0.48, 0.045, 0.05),
            (0.25, 0.30, 0.03, 0.032),
            (0.25, 0.24, 0.032, 0.034),
            (0.25, 0.06, 0.022, 0.024),
            (0.26, 0.0, 0.026, 0.03),
        ], far=[0, 2, 4], side="leg", caps=(False, True), mirror=True),
        part("hind-leg", [
            (-0.34, 0.50, 0.05, 0.07),
            (-0.32, 0.36, 0.035, 0.04),
            (-0.38, 0.25, 0.03, 0.032),
            (-0.36, 0.06, 0.022, 0.024),
            (-0.35, 0.0, 0.026, 0.03),
        ], far=[0, 2, 4], side="leg", caps=(False, True), mirror=True),
        part("tail", [
            (-0.47, 0.70, 0.06, 0.05),
            (-0.53, 0.58, 0.05, 0.04),
            (-0.55, 0.48, 0.03, 0.03),
        ], near_only=True),
    ],
}

ANIMALS = {"cow": COW, "sheep": SHEEP}

# Where each foot stands across the animal: the cow's and the sheep's legs.
STANCE = {"cow": {"front-leg": 0.17, "hind-leg": 0.19}, "sheep": {"front-leg": 0.10, "hind-leg": 0.11}}


# ---------------------------------------------------------------------------
# Step 2's noise: a value noise on a lattice, from a hash of the lattice point
# and PATCH_SEED, smoothly interpolated. Arithmetic only, so the same numbers
# make the same coat on any machine.
# ---------------------------------------------------------------------------

def lattice(i, j, k):
    h = (i * 73856093) ^ (j * 19349663) ^ (k * 83492791) ^ (PATCH_SEED * 2654435761)
    h &= 0xFFFFFFFF
    h ^= h >> 13
    h = (h * 1274126177) & 0xFFFFFFFF
    h ^= h >> 16
    return h / 0xFFFFFFFF


def smooth(t):
    return t * t * (3 - 2 * t)


def noise(x, y, z, cell):
    gx, gy, gz = x / cell, y / cell, z / cell
    i, j, k = math.floor(gx), math.floor(gy), math.floor(gz)
    fx, fy, fz = smooth(gx - i), smooth(gy - j), smooth(gz - k)
    total = 0.0
    for di in (0, 1):
        for dj in (0, 1):
            for dk in (0, 1):
                w = (fx if di else 1 - fx) * (fy if dj else 1 - fy) * (fz if dk else 1 - fz)
                total += w * lattice(i + di, j + dj, k + dk)
    return total


def patches(s, x, z):
    """The cow's patch field: two octaves, so a patch's edge is ragged, not round."""
    return 0.65 * noise(s, x, z, PATCH_CELL) + 0.35 * noise(s + 7.1, x, z, PATCH_CELL * 0.4)


def shade(colour, by):
    return tuple(min(1.0, max(0.0, c * by)) for c in colour)


def cow_colour(coat, name, quad, tri, along, level):
    """Step 2: a cow's triangle's colour. A region (a hoof, the muzzle) is
    decided by where its ring segment's centre `quad` is, so its edge follows
    a ring; a patch by where the triangle's own centre `tri` is, so its edge is
    ragged. Each is (s, x, z) in the rest pose; `along` is how far down its part."""
    colours = COATS[coat]
    cut = PATCH_CUT if level == "near" else FAR_PATCH_CUT
    _, x, z = quad
    if name.endswith("leg") and z < 0.09:
        return colours["hoof"]
    if name == "udder":
        return colours["udder"]
    if name == "head":
        # The muzzle, the eyes, a white blaze down a dark face.
        if along > 0.80:
            return colours["muzzle"]
        if 0.25 < along < 0.40 and abs(x) > 0.08:
            return colours["eye"]
        if abs(x) < 0.05 and along < 0.75:
            return colours["light"]
        return colours["dark"] if patches(*tri) > cut - 0.15 else colours["light"]
    if name == "ear":
        return colours["dark"]
    if name == "tail":
        return colours["light"] if z < 0.70 else colours["dark"]
    if name.endswith("leg") and z < 0.42:
        return colours["light"]
    # The patches: mirrored across the spine only loosely, as a real coat is.
    ts, tx, tz = tri
    return colours["dark"] if patches(ts, tx * 0.8, tz) > cut else colours["light"]


def sheep_colour(coat, name, quad, tri, along, level):
    """Step 2: a sheep's triangle's colour, as `cow_colour` decides one: the
    wool a shade lighter or darker a triangle, so it reads as tufts."""
    colours = COATS[coat]
    _, x, z = quad
    wool = shade(colours["wool"], 0.86 + 0.28 * noise(*tri, 0.07))
    if name.endswith("leg"):
        # Dark up into the fleece: a leg's top is inside the body.
        return colours["hoof"] if z < 0.05 else colours["dark"]
    if name == "ear":
        return colours["dark"]
    if name == "head":
        if along < 0.18:
            return wool
        if 0.30 < along < 0.45 and abs(x) > 0.05:
            return colours["eye"]
        return colours["dark"]
    return wool


COLOURING = {"cow": cow_colour, "sheep": sheep_colour}


# ---------------------------------------------------------------------------
# The loft.
# ---------------------------------------------------------------------------

def to_world(s, x, z):
    """The animal's frame to Blender's: the nose along -y."""
    return Vector((x, -s, z))


def frame_of(tangent, across):
    """A ring's two axes: `across` made square to the path, and the one square to both."""
    side = (across - tangent * across.dot(tangent)).normalized()
    up = tangent.cross(side).normalized()
    return side, up


def ring(centre, side, up, half_w, half_h, sides, square, lumps=0.0):
    """A ring of `sides` corners; with `lumps`, each corner pushed out or in by up to that share, as wool is."""
    corners = []
    e = 2.0 / square
    for k in range(sides):
        a = 2 * math.pi * (k + 0.5) / sides
        c, s = math.cos(a), math.sin(a)
        c = math.copysign(abs(c) ** e, c)
        s = math.copysign(abs(s) ** e, s)
        out = side * (half_w * c) + up * (half_h * s)
        if lumps:
            at = centre + out
            out = out * (1.0 + lumps * (2.0 * noise(at.x, at.y, at.z, WOOL_CELL) - 1.0))
        corners.append(centre + out)
    return corners


def loft(spec, sides, flip_x, level):
    """One part as triangles wound outward: each its three corners, its ring segment's centre, and how far down the part that segment is (0 to 1)."""
    points = spec["points"]
    if level == "far" and spec["far"] is not None:
        points = [points[i] for i in spec["far"]]
    if spec["side"] == "x":
        # An ear: (x, s, z, half-width along s, half-thickness).
        path = [to_world(p[1], p[0] * flip_x, p[2]) for p in points]
        sizes = [(p[3], p[4]) for p in points]
        across = Vector((0.0, -1.0, 0.0))
    else:
        offset = 0.0
        if spec["side"] == "leg":
            offset = spec["stance"] * flip_x
        path = [to_world(p[0], offset, p[1]) for p in points]
        sizes = [(p[2], p[3]) for p in points]
        across = Vector((1.0, 0.0, 0.0))
    rings = []
    for i, centre in enumerate(path):
        before = path[max(i - 1, 0)]
        after = path[min(i + 1, len(path) - 1)]
        tangent = (after - before).normalized()
        side, up = frame_of(tangent, across)
        rings.append(ring(centre, side, up, sizes[i][0], sizes[i][1], sides, spec["square"], spec["lumps"]))
    count = len(rings)
    along = [i / (count - 1) for i in range(count)]
    # Each triangle with its ring segment's centre and how far down the part
    # that segment is: two triangles a segment, and a cap's fan.
    triangles_ = []
    for i in range(count - 1):
        for k in range(sides):
            n = (k + 1) % sides
            a, b, c, d = rings[i][k], rings[i][n], rings[i + 1][n], rings[i + 1][k]
            quad = (a + b + c + d) / 4
            along = (i + 0.5) / (count - 1)
            triangles_.append(((a, b, c), quad, along))
            triangles_.append(((a, c, d), quad, along))
    if spec["caps"][0]:
        tip = path[0] - (path[1] - path[0]).normalized() * min(sizes[0]) * 0.6
        for k in range(sides):
            a, b = rings[0][(k + 1) % sides], rings[0][k]
            triangles_.append(((a, b, tip), (a + b + tip) / 3, 0.0))
    if spec["caps"][1]:
        tangent = (path[-1] - path[-2]).normalized()
        flat = spec["side"] == "leg"
        tip = path[-1] + (Vector((0, 0, 0)) if flat else tangent * min(sizes[-1]) * 0.6)
        for k in range(sides):
            a, b = rings[-1][k], rings[-1][(k + 1) % sides]
            triangles_.append(((a, b, tip), (a + b + tip) / 3, 1.0))
    # Wind the part outward. Its triangles share one winding by construction
    # (each ring the same way round, each cap opposite its tube's edge), so the
    # part turns as a whole, by how most of its triangles face: away from the
    # path's nearest point or towards it. One triangle at a bend may look
    # inward by that test and is not turned on its own.
    triangles_ = [each for each in triangles_ if (each[0][1] - each[0][0]).cross(each[0][2] - each[0][0]).length > 0]
    outward = 0
    for co, _, _ in triangles_:
        centre = (co[0] + co[1] + co[2]) / 3
        nearest = min(path, key=lambda p: (p - centre).length)
        outward += 1 if (co[1] - co[0]).cross(co[2] - co[0]).dot(centre - nearest) >= 0 else -1
    if outward >= 0:
        return triangles_
    return [(tuple(reversed(co)), quad, along) for co, quad, along in triangles_]


def animal_faces(kind, coat, level):
    """Every triangle of an animal in its rest pose: (corners, each corner's colour, chain, part)."""
    model = ANIMALS[kind]
    colouring = COLOURING[kind]
    out = []
    for spec in model["parts"]:
        if spec["near_only"] and level != "near":
            continue
        sides = SIDES[level]["leg" if spec["name"].endswith("leg") else spec["name"]]
        for flip in ((1.0, -1.0) if spec["mirror"] else (1.0,)):
            each = dict(spec)
            if each["side"] == "leg":
                each["stance"] = STANCE[kind][each["name"]]
            for co, quad, along in loft(each, sides, flip, level):
                centre = (co[0] + co[1] + co[2]) / 3
                colour = colouring(
                    coat, each["name"], (-quad.y, quad.x, quad.z), (-centre.y, centre.x, centre.z), along, level
                )
                out.append((list(co), [colour] * 3, each["chain"], PART_IDS[(each["name"], flip)]))
    return out


def turned(model, faces, angle):
    """Step 3: the neck turned down `angle` about its root, and the head HEAD_SHARE more about the poll."""
    rs, rz = model["neck_root"]
    ps, pz = model["poll"]
    root = to_world(rs, 0.0, rz)
    poll = to_world(ps, 0.0, pz)
    # Down about the animal's left-right axis: Blender's x, the nose along -y.
    neck = Matrix.Translation(root) @ Matrix.Rotation(angle, 4, "X") @ Matrix.Translation(-root)
    poll_after = neck @ poll
    head = Matrix.Translation(poll_after) @ Matrix.Rotation(angle * HEAD_SHARE, 4, "X") @ Matrix.Translation(-poll_after) @ neck
    moves = {"neck": neck, "head": head}
    return [
        ([moves[chain] @ c for c in corners] if chain else corners, colours, chain, part_)
        for corners, colours, chain, part_ in faces
    ]


def grazing_angle(model, faces):
    """Step 3's bisection: the least turn that brings the muzzle to MUZZLE_CLEAR above the grass."""
    def lowest(angle):
        return min(c.z for corners, _, chain, _ in turned(model, faces, angle) if chain == "head" for c in corners)

    low, high = 0.0, math.radians(120)
    if lowest(high) > MUZZLE_CLEAR:
        raise SystemExit("the head never reaches the grass")
    for _ in range(40):
        mid = (low + high) / 2
        if lowest(mid) > MUZZLE_CLEAR:
            low = mid
        else:
            high = mid
    return high


def length_of(faces):
    ys = [c.y for corners, _, _, _ in faces for c in corners]
    return max(ys) - min(ys)


def build_mesh(name, faces):
    """Triangles into one smooth-shaded mesh, a colour a corner and its part in the colour's fourth channel. A corner shared by two parts is not welded."""
    mesh = bpy.data.meshes.new(name)
    built = bmesh.new()
    index = {}
    colours = []
    for corners, shades, chain, part_ in faces:
        verts = []
        for c in corners:
            key = (id(chain), round(c.x, 6), round(c.y, 6), round(c.z, 6))
            if key not in index:
                index[key] = built.verts.new(c)
            verts.append(index[key])
        if len(set(verts)) < 3:
            continue
        try:
            built.faces.new(verts)
        except ValueError:
            continue
        colours.append((shades, part_ / PART_STEPS))
    built.to_mesh(mesh)
    built.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    attribute = mesh.color_attributes.new("colour", "FLOAT_COLOR", "CORNER")
    for polygon, (shades, fourth) in zip(mesh.polygons, colours):
        for loop, (r, g, b) in zip(polygon.loop_indices, shades):
            attribute.data[loop].color = (r, g, b, fourth)
        polygon.use_smooth = True
    mesh.color_attributes.active_color = attribute
    return obj


def stand(obj, scale):
    """Step 4: scaled evenly by `scale`, the footprint centred and the hooves on z = 0. Returns the shift it took off before the scale."""
    co = [v.co.copy() for v in obj.data.vertices]
    low = Vector((min(c.x for c in co), min(c.y for c in co), min(c.z for c in co)))
    high = Vector((max(c.x for c in co), max(c.y for c in co), max(c.z for c in co)))
    shift = Vector(((low.x + high.x) / 2, (low.y + high.y) / 2, low.z))
    for vertex in obj.data.vertices:
        vertex.co = (vertex.co - shift) * scale
    obj.data.update()
    return shift


def rig_of(kind, rest, shift, scale):
    """Step 6: where a near, head-up animal's parts turn, in the frame its
    shape is exported in (x to its left, y up, z to its nose), and the turn
    that brings its muzzle to the grass."""
    model = ANIMALS[kind]

    def exported(s, x, z):
        at = (to_world(s, x, z) - shift) * scale
        return [round(at.x, 6), round(at.z, 6), round(-at.y, 6)]

    def top(name, flip):
        spec = next(each for each in model["parts"] if each["name"] == name)
        first = spec["points"][0]
        if spec["side"] == "x":
            return exported(first[1], first[0] * flip, first[2])
        across = STANCE[kind][name] * flip if spec["side"] == "leg" else 0.0
        return exported(first[0], across, first[1])

    return {
        "neckRoot": exported(model["neck_root"][0], 0.0, model["neck_root"][1]),
        "poll": exported(model["poll"][0], 0.0, model["poll"][1]),
        "grazeRadians": round(grazing_angle(model, rest), 6),
        "headShare": HEAD_SHARE,
        "earLeft": top("ear", 1.0),
        "earRight": top("ear", -1.0),
        "tail": top("tail", 1.0),
        "frontLeft": top("front-leg", 1.0),
        "frontRight": top("front-leg", -1.0),
        "hindLeft": top("hind-leg", 1.0),
        "hindRight": top("hind-leg", -1.0),
    }


def triangles(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def animal(name, kind, how, coat, length, level, most):
    model = ANIMALS.get(kind)
    if model is None:
        raise SystemExit(f"no animal {kind}")
    if coat not in COATS:
        raise SystemExit(f"no coat {coat}")
    if level not in SIDES:
        raise SystemExit(f"no level {level}")
    rest = animal_faces(kind, coat, level)
    # Step 4's scale, from the rest pose.
    scale = length / length_of(rest)
    if how == "grazing":
        faces = turned(model, rest, grazing_angle(model, rest))
    elif how == "head-up":
        faces = rest
    else:
        raise SystemExit(f"no pose {how}")
    obj = build_mesh(name, faces)
    shift = stand(obj, scale)
    if how == "head-up" and level == "near":
        obj["rig"] = rig_of(kind, rest, shift, scale)
    if triangles(obj) > most:
        raise SystemExit(f"{name}: {triangles(obj)} triangles, more than {most}")
    return obj


def bale(name, diameter, most):
    """The bale, made: BALE_SIDES sides about an axis along x, lying on its round."""
    mesh = bpy.data.meshes.new(name)
    built = bmesh.new()
    radius = diameter / 2
    half = BALE_WIDTH / 2
    rings = []
    for side in (-half, half):
        ring_ = []
        for step in range(BALE_SIDES):
            turn = 2 * math.pi * (step + 0.5) / BALE_SIDES
            ring_.append(built.verts.new((side, radius * math.cos(turn), radius + radius * math.sin(turn))))
        rings.append(ring_)
    faces = []
    for step in range(BALE_SIDES):
        nxt = (step + 1) % BALE_SIDES
        faces.append((built.faces.new((rings[0][step], rings[0][nxt], rings[1][nxt], rings[1][step])), BALE_STRAW[step % 2]))
    faces.append((built.faces.new(list(reversed(rings[0]))), BALE_ENDS))
    faces.append((built.faces.new(rings[1]), BALE_ENDS))
    built.normal_update()
    bmesh.ops.recalc_face_normals(built, faces=[f for f, _ in faces])
    built.faces.index_update()
    shade_ = {f.index: c for f, c in faces}
    built.to_mesh(mesh)
    built.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    attribute = mesh.color_attributes.new("colour", "FLOAT_COLOR", "CORNER")
    for polygon in mesh.polygons:
        r, g, b = shade_[polygon.index]
        for loop in polygon.loop_indices:
            attribute.data[loop].color = (r, g, b, 1.0)
    mesh.color_attributes.active_color = attribute
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.object.mode_set(mode="OBJECT")
    # The bale is flat, as it was: its round is BALE_SIDES flat staves of straw.
    for polygon in mesh.polygons:
        polygon.use_smooth = False
    if triangles(obj) > most:
        raise SystemExit(f"{name}: {triangles(obj)} triangles, more than {most}")
    return obj


bpy.ops.wm.read_factory_settings(use_empty=True)
made = []
shapes_report = {}
for name, kind, how, coat, size, level, most in SHAPES:
    if kind == "bale":
        obj = bale(name, float(size), int(most))
    else:
        obj = animal(name, kind, how, coat, float(size), level, int(most))
    made.append(obj)
    co = [v.co for v in obj.data.vertices]
    extent = [max(c[axis] for c in co) - min(c[axis] for c in co) for axis in range(3)]
    shapes_report[name] = {
        "triangles": triangles(obj),
        "lengthMetres": round(extent[1], 4),
        "widthMetres": round(extent[0], 4),
        "heightMetres": round(extent[2], 4),
    }

bpy.ops.object.select_all(action="DESELECT")
for obj in made:
    obj.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format="GLB",
    use_selection=True,
    export_vertex_color="ACTIVE",
    export_all_vertex_colors=False,
    export_materials="NONE",
    export_texcoords=False,
    export_normals=True,
    export_animations=False,
    export_skins=False,
    export_extras=True,
    export_yup=True,
)
report = {
    "shapes": len(made),
    "triangles": sum(each["triangles"] for each in shapes_report.values()),
    "each": shapes_report,
}
with open(OUT_REPORT, "w") as handle:
    json.dump(report, handle, indent=2, sort_keys=True)
print("REPORT", json.dumps(report, sort_keys=True))
