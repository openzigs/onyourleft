# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The people beside the road: MakeHuman's CC0 base mesh as eight adults, each
dressed for a warm day and for a cold one in MakeHuman's own CC0 clothes, shoes
and hair and in what is made here, on MakeHuman's default skeleton, at three
levels of detail -- the owner's request of 2026-11-18 ("can we use a real model
for the pedestrian"), and #5034.

Run by `process-assets.ts`, never by hand:

    Blender -b --factory-startup --python process_people.py -- \
        <makehuman-dir> <out.glb> <report.json> \
        <atlas-pixels> <atlas.png> <system-assets-dir>

MakeHuman is not needed and not run, as for the rider (`process_rider.py`
says why the OBJ is parsed here and not imported). For each of PEOPLE below:

1. THE BUILD. Parse `base.obj` and apply MakeHuman's macro targets, by
   MakeHuman's own arithmetic, and the few shaping targets the rider's build
   already pins. The helper vertices move with the body, so the joints and
   every garment's fit do too. A build heavier than MakeHuman's average is its
   pinned lighter-to-average step carried further (`heavy`), because the
   heavier targets are not pinned. Then CURL EACH FINGER (FINGER_CURL): the
   skeleton keeps none, and a hand left as the base mesh holds it is flat.
2. THE JOINTS, from `default.mhskel`, reduced to KEEP -- the rider's own set,
   by the same names -- with every dropped bone's weights merged into its
   nearest kept ancestor.
3. THE CLOTHES. A garment of the pack is FITTED: its `.mhclo` gives every
   vertex as a weighted mean of three base vertices plus an offset scaled by
   the body's own size (MakeHuman's `shared/proxy.py`), and takes its skin
   weights from the same three. What the pack has not is MADE here: a short
   sleeve and a pair of shorts are a fitted garment CUT (`clipped`); a coat, a
   running top and leggings are MakeHuman's own `helper-tights` and
   `helper-skirt` surfaces let out and smoothed (`let_out`); a knitted hat is
   the head's own outline let out (`knitted_hat`); and a scarf is a ring round
   the collar (`scarf`).
4. GROUPS. What a person wears whatever the day is `always`; the rest is
   `warm` or `cold`, and the head is `bare` or has a `hat`, with its hair cut
   to what shows under one. The renderer draws `always`, one of the first pair
   and one of the second (`people-body.ts` section "What one person is").
5. REGIONS, the ones `people-body.ts` section PersonRegion names: a region is
   what takes one of a person's own colours. `own` takes none: an eye, and a
   suit's white shirt.
6. THE ATLAS. One picture for everybody. Each photograph is cropped to what
   its faces use, box-filtered down to its tile and DIVIDED by a colour of its
   own, so what is kept is the weave, the features and the strands, as a share
   of the part's colour; the renderer multiplies the two. A texel holds half
   the share, so one twice as bright as its part's colour is white. A tile is a
   photograph and not a person, so two people in one pair of jeans share it.
7. LEVELS. Each part is collapse-decimated to its row of TRIANGLES at each of
   three levels, and every vertex left takes the normal of the uncut surface
   nearest it: a face of a thousand triangles is lit as the whole one is.
8. Write one skinned GLB: a node a person, level and group, a primitive a
   region. Written here and not by Blender's exporter, for bytes that depend on
   nothing else and for its small attributes (KHR_mesh_quantization: a normal
   is three bytes and not twelve).

ADR 0026 D-5: every choice is an argument or a constant here, the inputs are
pinned by `inputs.lock.json` and the tool by `sources.ts` section
PINNED_BLENDER. Nothing here is random.

Nobody here wears a mark. The pack's `male_casualsuit02`, `male_casualsuit04`,
`female_casualsuit01` and `female_casualsuit02` print MakeHuman's own on the
chest and are not taken (ADR 0049 D-6), PAINT_OVER takes it off the T-shirt,
and `shoes05` and `shoes06` are drawn after a maker's trainers and are not
taken either.
"""

import json
import os
import struct
import sys
import zlib

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

sys.dont_write_bytecode = True

args = sys.argv[sys.argv.index("--") + 1 :]
MH_DIR, OUT_GLB, OUT_REPORT = args[:3]
ATLAS = int(args[3])
# The atlas is written beside the GLB, for `encode-ktx2.ts`.
ATLAS_PNG = os.path.join(os.path.dirname(OUT_GLB), args[4])
SYSTEM_DIR = args[5]
# MakeHuman's unit is the decimetre.
UNIT = 0.1

# The rider's own kept bones (`process_rider.py` section KEEP), by the same
# names: `three-renderer.ts` seats a scenery cyclist by them.
KEEP = [
    "root",
    "spine05", "spine04", "spine03", "spine02", "spine01",
    "neck01", "head",
    "clavicle.L", "upperarm01.L", "lowerarm01.L", "wrist.L",
    "clavicle.R", "upperarm01.R", "lowerarm01.R", "wrist.R",
    "pelvis.L", "upperleg01.L", "lowerleg01.L", "foot.L",
    "pelvis.R", "upperleg01.R", "lowerleg01.R", "foot.R",
]
ETHNIC = ("african", "asian", "caucasian")

# The people. `gender`, `muscle` and `weight` are MakeHuman's macro sliders, 0
# to 1; `ethnic` how much of each of its three face-and-frame targets; `heavy`
# how far past the average weight, in steps of MakeHuman's own from its least
# to its average; `shape` the pinned shaping targets, by how much (a negative
# weight is the same target the other way). The skins are photographs of people
# of three ages: what the pinned targets cannot say -- they are all of a young
# adult -- the photograph and the hair do.
#
# Each garment is a directory of the system assets pack and the name its files
# share. `sleeve` is where a long sleeve is cut for the summer, as a share of
# the upper arm.
#
# ⚠️ The FIRST is the rider's own build (`process_rider.py` section BUILD), to
# the digit: a scenery cyclist is this person seated by the realistic rider's
# skeleton (`three-renderer.ts` section PeopleBelt), which only fits a body
# whose joints are where the rider's are.
EVEN = (1 / 3, 1 / 3, 1 / 3)
PEOPLE = [
    {
        "name": "person-a",
        "build": {"gender": 0.5, "muscle": 0.85, "weight": 0.25, "ethnic": EVEN},
        "skin": "young_caucasian_male", "picture": "young_lightskinned_male_diffuse", "eyes": "blue",
        "hair": "short02", "shoes": "shoes02",
        "warm": {"top": "male_casualsuit06", "bottoms": "male_casualsuit06", "shorts": 0.3},
        "cold": {"top": "male_casualsuit05", "bottoms": "male_casualsuit06"},
        "hat": "knitted",
    },
    {
        "name": "person-b",
        "build": {"gender": 0.0, "muscle": 0.5, "weight": 0.5, "ethnic": (0.0, 0.0, 1.0)},
        "skin": "young_caucasian_female", "picture": "young_lightskinned_female_diffuse", "eyes": "blue",
        "hair": "ponytail01", "shoes": "shoes01",
        "warm": {"top": "female_elegantsuit01", "sleeve": 0.55, "bottoms": "female_elegantsuit01"},
        "cold": {"coat": "wool", "hem": 0.0, "bottoms": "tights", "scarf": True},
        "hat": "knitted",
    },
    {
        "name": "person-c",
        "build": {"gender": 1.0, "muscle": 0.5, "weight": 0.5, "ethnic": (0.0, 0.0, 1.0), "heavy": 0.9,
                  "shape": {"stomach/stomach-pregnant-decr": -0.35, "neck/neck-scale-horiz-decr": -0.6}},
        "skin": "middleage_caucasian_male", "picture": "middleage_lightskinned_male_diffuse", "eyes": "brown",
        "hair": "short04", "shoes": "shoes04",
        "warm": {"top": "male_casualsuit01", "sleeve": 0.62, "bottoms": "male_casualsuit01"},
        "cold": {"coat": "padded", "hem": 0.55, "bottoms": "male_casualsuit01"},
        "hat": "knitted",
    },
    {
        "name": "person-d",
        "build": {"gender": 0.0, "muscle": 0.5, "weight": 0.5, "ethnic": (0.0, 1.0, 0.0), "heavy": 0.45,
                  "shape": {"torso/torso-scale-horiz-decr": -0.4}},
        "skin": "old_asian_female", "picture": "old_lightskinned_female_diffuse2", "eyes": "brown",
        "hair": "bob02", "shoes": "shoes04",
        "warm": {"top": "male_casualsuit06", "bottoms": "male_casualsuit01"},
        "cold": {"coat": "wool", "hem": 0.3, "bottoms": "male_casualsuit01", "scarf": True},
        "hat": "knitted",
    },
    {
        "name": "person-e",
        "build": {"gender": 1.0, "muscle": 0.5, "weight": 0.35, "ethnic": (1.0, 0.0, 0.0)},
        "skin": "old_african_male", "picture": "old_darkskinned_male_diffuse", "eyes": "brown",
        "hair": "short01", "shoes": "shoes01",
        "warm": {"top": "male_casualsuit03", "sleeve": 0.62, "bottoms": "male_elegantsuit01"},
        "cold": {"top": "male_elegantsuit01", "bottoms": "male_elegantsuit01", "scarf": True},
        "hat": "fedora01",
    },
    {
        "name": "person-f",
        "build": {"gender": 0.0, "muscle": 0.6, "weight": 0.45, "ethnic": (1.0, 0.0, 0.0)},
        "skin": "young_african_female", "picture": "young_darkskinned_female_diffuse", "eyes": "brown",
        "hair": "afro01", "shoes": "shoes02",
        "warm": {"top": "male_casualsuit06", "bottoms": "male_casualsuit06"},
        "cold": {"coat": "padded", "hem": 0.4, "bottoms": "male_casualsuit06", "scarf": True},
        "hat": "knitted",
    },
    {
        "name": "person-g",
        "build": {"gender": 0.0, "muscle": 0.8, "weight": 0.35, "ethnic": (0.0, 0.3, 0.7)},
        "skin": "middleage_caucasian_female", "picture": "middleage_lightskinned_female_diffuse", "eyes": "blue",
        "hair": "braid01", "shoes": "shoes02",
        "warm": {"top": "male_casualsuit06", "bottoms": "female_sportsuit01"},
        "cold": {"coat": "running", "bottoms": "female_sportsuit01"},
        "hat": "knitted",
    },
    {
        "name": "person-h",
        "build": {"gender": 1.0, "muscle": 0.7, "weight": 0.4, "ethnic": (0.0, 1.0, 0.0)},
        "skin": "young_asian_male", "picture": "young_lightskinned_male_diffuse3", "eyes": "brown",
        "hair": "short03", "shoes": "shoes02",
        "warm": {"top": "male_casualsuit06", "bottoms": "male_casualsuit06", "shorts": 0.45},
        "cold": {"coat": "running", "bottoms": "tights"},
        "hat": "knitted",
    },
]

# The levels a person is cut to, nearest first, and what each part of one may
# be, in triangles. `people-body.ts` section "Levels" says where each is drawn
# and holds the totals, in whole chunks of 32, which these fill; a part a row
# gives none is not in that level.
LEVELS = ("near", "middle", "far")
TRIANGLES = {
    "head": (900, 230, 32), "eyes": (96, 16, 0), "brows": (24, 0, 0), "hands": (370, 84, 10),
    "arms": (150, 56, 10), "legs": (170, 56, 10), "ankles": (40, 0, 0), "shoes": (230, 84, 14),
    "bottoms": (340, 162, 36), "shorts": (200, 104, 24), "top": (470, 200, 40), "coat": (680, 272, 60),
    "scarf": (130, 48, 0), "hair": (560, 192, 32), "hat": (240, 84, 18), "hat hair": (210, 76, 14),
}
# The region each part takes its colour from (`people-body.ts` section
# PersonRegion, by name).
REGION = {
    "head": "skin", "hands": "skin", "arms": "skin", "legs": "skin", "ankles": "skin", "eyes": "own",
    "top": "top", "coat": "top", "bottoms": "bottoms", "shorts": "bottoms", "shoes": "shoes",
    "hair": "hair", "hat hair": "hair", "brows": "hair", "hat": "hat", "scarf": "hat",
}
REGIONS = ("skin", "top", "bottoms", "shoes", "hair", "hat", "own")

# The side of each kind of tile, in sixty-fourths of the atlas's side: a face
# is what a rider looks at.
TILE_SIDE = {
    "face": 14, "limbs": 6, "top": 8, "bottoms": 8, "hair": 8, "shoes": 5, "brows": 2, "hat": 5,
    "eyes": 2, "scalp": 1, "knit": 5, "wool": 9, "padded": 9, "running": 6, "tights": 2, "scarf": 4, "own": 4,
}
# The tiles whose photograph's opacity is kept: hair and brows are cards.
CUT_OUT = ("hair", "brows")
# Texels of a tile's edge its faces stay clear of, so a mip level never
# reaches the next tile.
TILE_PAD = 4
# The one flat tone the scalp is, as a share of the hair's colour.
SCALP_SHARE = 0.7
# The scalp, in shares of how far the crown is above the eyes: how near a
# hair vertex the head must be, and where a forehead ends and a head's back begins.
SCALP_REACH = 0.22
SCALP_ABOVE_EYES = 0.5
SCALP_BEHIND_EYES = 0.75
# Texels round a part's faces the atlas keeps of its photograph.
COVER_MARGIN = 4
# What is painted out of a photograph before anything reads it, as
# (u0, v0, u1, v1) of the picture: `male_casualsuit06` prints MakeHuman's own
# wordmark on its chest, its back and a sleeve, and nobody here wears a mark
# (ADR 0049 D-6). Each rectangle becomes the mean of the texels just outside
# it -- the shirt is one plain cloth there.
PAINT_OVER = {
    "male_casualsuit06": [(0.18, 0.825, 0.31, 0.90), (0.42, 0.78, 0.645, 0.895), (0.71, 0.81, 0.77, 0.865)],
}
# How far past a picture's edge a texture coordinate may reach and be held to
# the edge; further is refused.
UV_SLACK = 0.01
# THE SKIN's tiles are each divided by their photograph's TYPICAL skin: the
# median, a channel at a time, of the texels the tile's faces cover. Each used
# to be divided by its MEAN, and a mean is dragged down by the little that is
# dark and red -- the lips, the nostrils -- in green and blue most of all: the
# pale, grey, waxy skin and the white hands the owner saw on PR #2844.
SKIN_TILES = ("face", "limbs")
# THE BOTTOMS keep their photograph's light and shade and none of its dye:
# faded blue denim's cream fades are, as a share of its mean blue, a strong
# orange -- skin-coloured blotches on a brown pair. Their share is the
# luminance's, over the median's, raised to this.
PLAIN_CLOTH = ("bottoms",)
# Nor do hair, brows and the tops named here: red hair's photograph divided by
# its own mean is pink and green, and so are a striped shirt's stripes.
SHADE_ONLY = ("hair", "brows")
SHADE_ONLY_TOPS = ("male_casualsuit03", "female_elegantsuit01", "male_elegantsuit01")
CLOTH_SOFTEN = 0.4
# The darkest a strand is of its hair's own colour.
HAIR_DARKEST = 0.55
LUMINANCE = np.array([0.2126, 0.7152, 0.0722])
# A garment's photograph draws a dark or a pale line round each of its pieces,
# and a decimated seam reaches it. This many texels in from the edge of what a
# tile's faces cover are not read: they, and the margin round them, take the
# cloth's colour just inside.
EDGE_TRIM = {"top": 3, "bottoms": 3, "shoes": 2, "hat": 2}
# Nor is a garment's PAINTED SHADOW read: `male_casualsuit05`'s photograph is
# black inside the jacket's front and its collar, which a jacket cut to a few
# hundred triangles wears on its chest as a blotch. A texel under this share of
# the cloth's typical light, in a patch that survives this many texels taken
# off its edge (a stripe and a seam do not), takes the cloth beside it, spread
# this far.
SHADOW_SHARE = 0.3
SHADOW_TEXELS = 2
SHADOW_REACH = 24
# A SKIN photograph was lit when it was taken: its cheeks, nose and forehead
# are up to a third brighter than its plain skin in blue and a tenth in red --
# a pale, cool shine painted on, which the renderer's own light then lit again.
# Where a channel is over the skin's typical, its excess is raised to this.
# What is under -- the lips, the brows' shade, the nostrils -- is kept whole.
SKIN_SHINE = 0.35
# And of a photograph whose plain skin is darker than this, where the same
# light is a larger share of it.
DARK_SKIN = 0.15
SKIN_SHINE_DARK = 0.18
# A piece of a garment at least this light, against a dark one, is the shirt
# under a suit's jacket: it keeps its photograph's own colour.
SHIRT_LIGHT = 0.3
# THE HANDS. Each finger is curled HERE, in the rest mesh, by MakeHuman's own
# finger bones and weights, before those bones are dropped: degrees at the
# knuckle, the middle joint and the last, a relaxed hand's -- more toward the
# little finger -- with the thumb barely turned in.
FINGER_CURL = {
    "finger1": (6.0, 10.0, 14.0),
    "finger2": (24.0, 40.0, 24.0),
    "finger3": (30.0, 46.0, 26.0),
    "finger4": (36.0, 52.0, 28.0),
    "finger5": (40.0, 56.0, 30.0),
}
# How far a made garment stands off MakeHuman's tights, in decimetres, how
# many times it is smoothed (a coat hangs from the shoulders and shows no
# chest), and which tile it wears.
MADE = {
    "wool": {"out": 0.2, "smooth": 10, "tile": "wool"},
    "padded": {"out": 0.34, "smooth": 8, "tile": "padded"},
    "running": {"out": 0.07, "smooth": 2, "tile": "running"},
}
# How far a cut sleeve's or leg's end stands off the skin, in decimetres.
HEM_FLARE = 0.05
# How far under the hips a running top ends, in decimetres.
RUNNING_HEM = 0.45
# How far up inside a hem the bare leg goes, and how far up a trouser leg the
# ankle under it does, in decimetres.
HEM_TUCK = 0.5
# How far up a trouser leg its cuff is let out, and by how much at the hem, in
# decimetres: a cut cuff keeps its shoe and its ankle inside it.
CUFF = 1.8
CUFF_OUT = 0.13
# The same of a shirt's tail over the trousers of another suit, and of a
# running top's over leggings.
TAIL = 3.0
TAIL_OUT = 0.25
RUNNING_OUT = 0.12
# The same of a coat's body, over what hangs from its waist.
WAIST = 2.9
WAIST_OUT = 0.3
# How far over the ankle's joint leggings end, in decimetres.
LEGGINGS_HEM = 0.3
# How far a knitted hat stands off the head, and its turned-up brim off that.
HAT_OUT = 0.09
BRIM_OUT = 0.07
# The hat's edge, in shares of how far the crown is above the eyes: at the
# forehead and at the nape.
HAT_FRONT = 0.62
HAT_BACK = -0.1

HEAD_BONES = ("head", "neck01", "spine", "clavicle", "root")
ARM_BONES = ("upperarm", "lowerarm")
LEG_BONES = ("upperleg", "lowerleg", "foot", "pelvis")


def mh(path):
    return os.path.join(MH_DIR, path)


def system(*path):
    return os.path.join(SYSTEM_DIR, *path)


def macro_targets(build):
    """(file, weight) for every macro target -- `process_rider.py`'s own arithmetic."""
    gender = {"female": 1 - build["gender"], "male": build["gender"]}
    muscle, weight = build["muscle"], build["weight"]
    if muscle < 0.5 or weight > 0.5:
        raise RuntimeError("only the average-to-max muscle and min-to-average weight targets are pinned")
    muscles = {
        "averagemuscle": 1 - max(0.0, (muscle - 0.5) * 2),
        "maxmuscle": max(0.0, (muscle - 0.5) * 2),
    }
    weights = {
        "averageweight": 1 - max(0.0, 1 - weight * 2),
        "minweight": max(0.0, 1 - weight * 2),
    }
    out = []
    for sex, g in gender.items():
        for m, mv in muscles.items():
            for w, wv in weights.items():
                out.append((f"universal-{sex}-young-{m}-{w}.target", g * mv * wv))
        for ethnic, share in zip(ETHNIC, build["ethnic"]):
            out.append((f"{ethnic}-{sex}-young.target", g * share))
    return [(name, value) for name, value in out if value > 0]


def linear_of(values):
    return np.where(values <= 0.04045, values / 12.92, ((values + 0.055) / 1.055) ** 2.4)


def srgb_of(values):
    return np.where(values <= 0.0031308, values * 12.92, 1.055 * np.maximum(values, 0) ** (1 / 2.4) - 0.055)


def read_image(path):
    """A picture's stored values, bottom row first: (height, width, 4)."""
    image = bpy.data.images.load(path)
    image.colorspace_settings.name = "Non-Color"
    width, height = image.size
    values = np.empty(width * height * 4, dtype=np.float32)
    image.pixels.foreach_get(values)
    bpy.data.images.remove(image)
    return values.reshape(height, width, 4).astype(np.float64)


def box_resize(values, side):
    """`values` box-filtered to `side` by `side`: each texel the mean of its own block."""
    height, width = values.shape[:2]
    ys = (np.arange(side + 1) * height) // side
    xs = (np.arange(side + 1) * width) // side
    if height < side or width < side:
        # Enlarged: nearest, which a crop smaller than its tile is.
        return values[np.minimum((np.arange(side) * height) // side, height - 1)][
            :, np.minimum((np.arange(side) * width) // side, width - 1)
        ]
    summed = np.add.reduceat(np.add.reduceat(values, ys[:-1], axis=0), xs[:-1], axis=1)
    counts = (ys[1:] - ys[:-1])[:, None] * (xs[1:] - xs[:-1])[None, :]
    return summed / counts[:, :, None]


def write_png(path, values):
    """8-bit RGBA PNG, written here so no colour management touches the bytes. Row 0 is v = 0."""
    data = np.clip(np.round(values[::-1] * 255), 0, 255).astype(np.uint8)
    height_px, width_px = data.shape[:2]
    rows = b"".join(b"\x00" + data[row].tobytes() for row in range(height_px))

    def chunk(kind, body_bytes):
        payload = kind + body_bytes
        return struct.pack(">I", len(body_bytes)) + payload + struct.pack(">I", zlib.crc32(payload) & 0xFFFFFFFF)

    with open(path, "wb") as handle:
        handle.write(b"\x89PNG\r\n\x1a\n")
        handle.write(chunk(b"IHDR", struct.pack(">IIBBBBB", width_px, height_px, 8, 6, 0, 0, 0)))
        handle.write(chunk(b"IDAT", zlib.compress(rows, 9)))
        handle.write(chunk(b"IEND", b""))


def triangle_mask(a, b, c, side):
    """The texels of a `side`-square tile whose middle is inside triangle abc, and its bounding edge."""
    mask = np.zeros((side, side), dtype=bool)
    left = max(0, int(np.floor(min(a[0], b[0], c[0]))))
    right = min(side, int(np.ceil(max(a[0], b[0], c[0]))) + 1)
    bottom = max(0, int(np.floor(min(a[1], b[1], c[1]))))
    top = min(side, int(np.ceil(max(a[1], b[1], c[1]))) + 1)
    if right <= left or top <= bottom:
        return mask
    xs = np.arange(left, right)[None, :] + 0.5
    ys = np.arange(bottom, top)[:, None] + 0.5
    area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if abs(area) < 1e-12:
        return mask
    w0 = ((b[0] - xs) * (c[1] - ys) - (b[1] - ys) * (c[0] - xs)) / area
    w1 = ((c[0] - xs) * (a[1] - ys) - (c[1] - ys) * (a[0] - xs)) / area
    w2 = 1 - w0 - w1
    # Half a texel of slack, so a sliver thinner than a texel is still covered.
    slack = -0.5 / max(1.0, abs(area) ** 0.5)
    mask[bottom:top, left:right] = (w0 >= slack) & (w1 >= slack) & (w2 >= slack)
    return mask


def grown(mask, texels):
    """`mask` grown by `texels` in every direction."""
    out = mask.copy()
    for _ in range(texels):
        wider = out.copy()
        wider[1:, :] |= out[:-1, :]
        wider[:-1, :] |= out[1:, :]
        wider[:, 1:] |= out[:, :-1]
        wider[:, :-1] |= out[:, 1:]
        out = wider
    return out


def read_obj(path, wanted=None):
    """An OBJ's vertices, texture coordinates and faces ([(vertex, uv)] a face), by group."""
    vertices, uvs, faces = [], [], []
    group = None
    with open(path) as handle:
        for line in handle:
            if line.startswith("v "):
                vertices.append([float(value) for value in line.split()[1:4]])
            elif line.startswith("vt "):
                uvs.append(tuple(float(value) for value in line.split()[1:3]))
            elif line.startswith("g "):
                group = line.split()[1]
            elif line.startswith("f ") and (wanted is None or group in wanted):
                corners = [corner.split("/") for corner in line.split()[1:]]
                faces.append(
                    (group, [(int(c[0]) - 1, int(c[1]) - 1 if len(c) > 1 and c[1] else None) for c in corners])
                )
    return vertices, uvs, faces


def read_fit(path):
    """A `.mhclo`: each vertex's three base vertices, weights and offset, its scales and what it hides."""
    fit, hidden, scales = [], set(), {}
    section = None
    with open(path) as handle:
        for line in handle:
            parts = line.split()
            if not parts or parts[0].startswith("#"):
                continue
            if parts[0] in ("x_scale", "y_scale", "z_scale"):
                scales[parts[0][0]] = (int(parts[1]), int(parts[2]), float(parts[3]))
            elif parts[0] == "verts":
                section = "verts"
            elif parts[0] == "delete_verts":
                section = "delete"
            elif section == "verts" and len(parts) == 9:
                fit.append(([int(v) for v in parts[:3]], [float(w) for w in parts[3:6]], [float(d) for d in parts[6:9]]))
            elif section == "verts" and len(parts) == 1:
                fit.append(([int(parts[0])] * 3, [1.0, 0.0, 0.0], [0.0, 0.0, 0.0]))
            elif section == "delete":
                at = 0
                while at < len(parts):
                    if at + 2 < len(parts) and parts[at + 1] == "-":
                        hidden.update(range(int(parts[at]), int(parts[at + 2]) + 1))
                        at += 3
                    else:
                        hidden.add(int(parts[at]))
                        at += 1
    return fit, hidden, scales


# --- the base mesh, once ------------------------------------------------------
BASE, BASE_UV, BASE_FACES = read_obj(
    mh("base.obj"), {"body", "helper-l-eye", "helper-r-eye", "helper-tights", "helper-skirt"}
)
FACES_OF = {}
for face_group, face in BASE_FACES:
    FACES_OF.setdefault("eyes" if face_group.endswith("eye") else face_group, []).append(face)
SKELETON = json.load(open(mh("default.mhskel")))
BONES = SKELETON["bones"]


def kept_ancestor(name):
    while name is not None and name not in KEEP:
        name = BONES[name]["parent"]
    return name


# Each base vertex's weights, by kept bone.
VERTEX_WEIGHTS = {}
RAW_WEIGHTS = json.load(open(mh("default_weights.mhw")))["weights"]
for bone_name, pairs in RAW_WEIGHTS.items():
    target = kept_ancestor(bone_name) or "root"
    for vertex, weight in pairs:
        table = VERTEX_WEIGHTS.setdefault(vertex, {})
        table[target] = table.get(target, 0.0) + weight

# The finger bones' own weights, before they are merged away: [(vertex, weight)].
FINGER_WEIGHTS = {name: pairs for name, pairs in RAW_WEIGHTS.items() if name.split("-")[0] in FINGER_CURL}
BODY_VERTICES = {vertex for face in FACES_OF["body"] for vertex, _ in face}

def turn_about(origin, axis, degrees):
    """The 4 by 4 matrix of a turn about `axis` through `origin` (Rodrigues)."""
    angle = np.radians(degrees)
    x, y, z = axis / np.linalg.norm(axis)
    skew = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    turn = np.eye(3) + np.sin(angle) * skew + (1 - np.cos(angle)) * (skew @ skew)
    matrix = np.eye(4)
    matrix[:3, :3] = turn
    matrix[:3, 3] = origin - turn @ origin
    return matrix


def curled_hands(points):
    """`points` with every finger curled by FINGER_CURL, and how many vertices that moved."""

    def joint_of(name):
        return np.mean([points[i] for i in SKELETON["joints"][name]], axis=0)

    moved = np.zeros_like(points)
    touched = set()
    for side in ("L", "R"):
        wrist = joint_of(BONES[f"wrist.{side}"]["head"])
        index = joint_of(BONES[f"finger2-1.{side}"]["head"])
        little = joint_of(BONES[f"finger5-1.{side}"]["head"])
        # Out of the palm: the rest pose holds both palms toward the ground.
        palm = np.cross(index - wrist, little - wrist)
        if palm[1] > 0:
            palm = -palm
        for finger, curl in FINGER_CURL.items():
            matrix = np.eye(4)
            for at, degrees in enumerate(curl):
                bone = BONES[f"{finger}-{at + 1}.{side}"]
                head, tail = joint_of(bone["head"]), joint_of(bone["tail"])
                # About the axis that turns the finger's own length toward the palm.
                matrix = matrix @ turn_about(head, np.cross(tail - head, palm), degrees)
                for vertex, weight in FINGER_WEIGHTS[f"{finger}-{at + 1}.{side}"]:
                    if vertex not in BODY_VERTICES:
                        continue
                    place = np.append(points[vertex], 1.0)
                    moved[vertex] += weight * ((matrix @ place)[:3] - points[vertex])
                    touched.add(vertex)
    return points + moved, len(touched)


def shrunk(mask, texels):
    """`mask` less `texels` in from its edge."""
    return ~grown(~mask, texels)


def spread(values, known, texels):
    """`values` with each texel not `known` given the mean of its known neighbours, `texels` times over."""
    values = values.copy()
    known = known.copy()
    for _ in range(texels):
        total = np.zeros_like(values)
        count = np.zeros(known.shape)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            there = np.roll(known, (dy, dx), axis=(0, 1))
            # `np.roll` wraps: a tile's edge has no neighbour beyond it.
            if dy == 1:
                there[0, :] = False
            elif dy == -1:
                there[-1, :] = False
            elif dx == 1:
                there[:, 0] = False
            else:
                there[:, -1] = False
            total += np.where(there[:, :, None], np.roll(values, (dy, dx), axis=(0, 1)), 0.0)
            count += there
        fresh = ~known & (count > 0)
        values[fresh] = total[fresh] / count[fresh][:, None]
        known |= fresh
    return values, known


# --- pieces -------------------------------------------------------------------
class Piece:
    """Some faces over some points, the bones that move them, and the tile each face reads."""

    def __init__(self, part, points, weights, faces, tiles, regions=None):
        self.part = part
        self.points = points
        self.weights = weights
        # [[vertex, (u, v)], ...] a face, `(u, v)` in the tile's own picture until the atlas is made.
        self.faces = faces
        self.tiles = tiles if isinstance(tiles, list) else [tiles] * len(faces)
        self.regions = regions or [REGION[part]] * len(faces)


def dominant(weights, vertex):
    table = weights.get(vertex, {})
    return max(sorted(table), key=lambda bone: table[bone]) if table else "root"


def mixed(tables):
    """The weights of a point that is a mean of others: [(table, share)]."""
    out = {}
    for table, share in tables:
        for bone, weight in table.items():
            out[bone] = out.get(bone, 0.0) + share * weight
    return out


def clipped(piece, value, limit):
    """`piece` less what is over `limit` of `value(vertex)`, its faces cut straight along it; and the cut's vertices."""
    points, weights = dict(items_of(piece.points)), dict(piece.weights)
    values, made, edge = {}, {}, []

    def of(vertex):
        if vertex not in values:
            values[vertex] = value(vertex)
        return values[vertex]

    faces, tiles, regions = [], [], []
    for face, tile, region in zip(piece.faces, piece.tiles, piece.regions):
        kept = []
        for (a, a_uv), (b, b_uv) in zip(face, face[1:] + face[:1]):
            if of(a) <= limit:
                kept.append([a, a_uv])
            if (of(a) <= limit) != (of(b) <= limit):
                low, high = (a, b) if a < b else (b, a)
                key = ("cut", low, high)
                along = (limit - of(low)) / (of(high) - of(low))
                if key not in made:
                    made[key] = len(points) + len(made) + 10_000_000
                    points[made[key]] = points[low] + (points[high] - points[low]) * along
                    weights[made[key]] = mixed([(weights.get(low, {}), 1 - along), (weights.get(high, {}), along)])
                    values[made[key]] = limit
                    edge.append(made[key])
                share = along if low == a else 1 - along
                kept.append([made[key], tuple(p + (q - p) * share for p, q in zip(a_uv, b_uv))])
        if len(kept) >= 3:
            faces.append(kept)
            tiles.append(tile)
            regions.append(region)
    out = Piece(piece.part, points, weights, faces, tiles, regions)
    return out, edge


def items_of(points):
    return points.items() if isinstance(points, dict) else enumerate(points)


def triangles_of(faces):
    return [(face[0], face[at], face[at + 1]) for face in faces for at in range(1, len(face) - 1)]


def normals_of(points, faces):
    """Each used vertex's normal: the mean of its faces', by their area."""
    out = {}
    for a, b, c in triangles_of(faces):
        pa, pb, pc = points[a[0]], points[b[0]], points[c[0]]
        normal = np.cross(pb - pa, pc - pa)
        for corner in (a, b, c):
            out[corner[0]] = out.get(corner[0], 0.0) + normal
    return {vertex: normal / (np.linalg.norm(normal) or 1.0) for vertex, normal in out.items()}


def let_out(points, faces, out, smooth):
    """The faces' points moved out along their normals and smoothed: cloth over a body, not a skin on it."""
    normals = normals_of(points, faces)
    moved = {vertex: points[vertex] + normals[vertex] * out for vertex in normals}
    beside, open_edges = {}, {}
    for face in faces:
        for (a, _), (b, _) in zip(face, face[1:] + face[:1]):
            beside.setdefault(a, set()).add(b)
            beside.setdefault(b, set()).add(a)
            key = (min(a, b), max(a, b))
            open_edges[key] = open_edges.get(key, 0) + 1
    border = {vertex for key, count in open_edges.items() if count == 1 for vertex in key}
    for _ in range(smooth):
        step = {}
        for vertex, near in beside.items():
            if vertex in border:
                step[vertex] = moved[vertex]
                continue
            step[vertex] = moved[vertex] * 0.5 + np.mean([moved[each] for each in sorted(near)], axis=0) * 0.5
        # Smoothing draws a round thing in: never under what it is worn over.
        for vertex in step:
            under = float(np.dot(step[vertex] - points[vertex], normals[vertex]))
            if under < out * 0.7:
                step[vertex] = step[vertex] + normals[vertex] * (out * 0.7 - under)
        moved = step
    return moved


# --- what is drawn here and not photographed ------------------------------------
def weave(side, across, up, deep):
    """A woven cloth's light and shade: `across` threads by `up`."""
    y, x = np.mgrid[0:side, 0:side] / side
    return 1 + deep * np.sin(2 * np.pi * across * x) * np.sin(2 * np.pi * up * y)


def slow_noise(side, cells, seed):
    """Smooth noise in [-1, 1], from a fixed table: folds and wear."""
    table = np.array([((at * 1103515245 + seed * 12345 + 7919 * (at % 97)) % 2147483648) / 2147483648 for at in range((cells + 1) ** 2)])
    table = table.reshape(cells + 1, cells + 1) * 2 - 1
    at = np.linspace(0, cells, side, endpoint=False)
    low = at.astype(int)
    t = at - low
    t = t * t * (3 - 2 * t)
    rows = table[low] * (1 - t)[:, None] + table[low + 1] * t[:, None]
    return rows[:, low] * (1 - t)[None, :] + rows[:, low + 1] * t[None, :]


def drawn_tile(name, side):
    """One of the tiles this script draws, as the share of its part's colour each texel is, from the bottom row up."""
    y, x = np.mgrid[0:side, 0:side] / side
    if name == "knit":
        ribs = 0.82 + 0.3 * np.abs(np.sin(np.pi * 26 * x))
        rows = 0.94 + 0.08 * np.abs(np.sin(np.pi * 22 * y + np.pi * 26 * x))
        # The turned-up brim's edge, and the shadow under it.
        brim = 1 - 0.45 * np.exp(-(((y - 0.3) / 0.018) ** 2))
        return ribs * rows * brim
    if name in ("tights",):
        return weave(side, 24, 24, 0.05)
    if name == "scarf":
        return 1 + 0.1 * np.sin(2 * np.pi * 20 * x)
    # A coat's front fills the left of the lower three quarters, its back the
    # right, and its sleeves the top quarter: `coat_uv` lays them so.
    folds = slow_noise(side, 7, 3) * 0.08 + slow_noise(side, 17, 5) * 0.05
    front = (x < 0.5) & (y < 0.75)
    body = y < 0.75
    middle = np.abs(x - 0.25)
    if name == "padded":
        # Baffles: each a soft roll, dark in the stitching and light on its top.
        roll = np.abs(np.sin(np.pi * 13 * np.where(body, y / 0.75, x * 2.2)))
        share = 0.62 + 0.5 * roll**0.6 + folds
        share = np.where(front & (middle < 0.006), 0.45, share)
        share = np.where(front & (middle >= 0.006) & (middle < 0.012), 1.1, share)
        return share
    if name == "wool":
        share = 0.98 + folds * 1.2 + slow_noise(side, 90, 11) * 0.05
        # The front's edge, its shadow, two rows of nothing and one of buttons.
        share = np.where(front & (x > 0.268) & (x < 0.276), 0.6, share)
        for up in (0.38, 0.45, 0.52, 0.59, 0.66):
            button = np.hypot((x - 0.252), (y - up)) < 0.0075
            share = np.where(front & button, 0.35, share)
        # Two pockets' flaps, a yoke and a belt's seam.
        for at in (0.135, 0.365):
            flap = (np.abs(x - at) < 0.045) & (np.abs(y - 0.40) < 0.016)
            line = flap & ~((np.abs(x - at) < 0.041) & (np.abs(y - 0.40) < 0.012))
            share = np.where(front & line, 0.62, share)
        share = np.where(body & (np.abs(x - 0.75) < 0.0025), 0.75, share)
        return share
    # The running top: a plain knit, a zip to the breastbone and two seams.
    share = weave(side, 60, 60, 0.03) + folds * 0.5
    share = np.where(front & (middle < 0.004) & (y > 0.55), 0.5, share)
    share = np.where(front & (np.abs(middle - 0.15) < 0.003), 0.8, share)
    return share


def eye_tile(colour, side):
    """An eye looking straight out: its white, its iris and its pupil, shaded by the lid over it."""
    y, x = (np.mgrid[0:side, 0:side] + 0.5) / side * 2 - 1
    from_middle = np.hypot(x, y)
    white = np.array([0.62, 0.58, 0.55])
    iris = {"blue": np.array([0.16, 0.24, 0.3]), "brown": np.array([0.09, 0.045, 0.022])}[colour]
    out = np.repeat(white[None, None, :], side, axis=0).repeat(side, axis=1)
    out[from_middle < 0.52] = iris
    out[(from_middle < 0.52) & (from_middle > 0.44)] = iris * 0.4
    out[from_middle < 0.24] = 0.006
    # The lid's shade falls on the top third.
    out *= np.clip(1.15 - 0.9 * np.clip(y, 0, 1), 0.2, 1)[:, :, None]
    return out


# --- one person's pieces --------------------------------------------------------
report = {"atlasPixels": ATLAS, "people": [], "fingerVerticesCurled": 0}


def built(build):
    """The base mesh in a person's build, every helper with it."""
    points = np.array(BASE, dtype=np.float64)

    def add(name, value):
        with open(mh(os.path.join("targets", name))) as handle:
            for line in handle:
                if line.startswith("#") or not line.strip():
                    continue
                index, dx, dy, dz = line.split()
                points[int(index)] += value * np.array([float(dx), float(dy), float(dz)])

    applied = macro_targets(build)
    for sex, share in (("female", 1 - build["gender"]), ("male", build["gender"])):
        if build.get("heavy") and share > 0:
            # MakeHuman's own step from its lightest to its average, taken again.
            step = build["heavy"] * share
            applied.append((f"universal-{sex}-young-averagemuscle-averageweight.target", step))
            applied.append((f"universal-{sex}-young-averagemuscle-minweight.target", -step))
    applied += [(f"{name}.target", value) for name, value in build.get("shape", {}).items()]
    for name, value in applied:
        add(name, value)
    return points, [[name, round(value, 6)] for name, value in applied]


def fitted(points, directory, stem):
    """A garment of the pack on this body: its points, weights, faces, and the base vertices it hides."""
    fit, hides, scales = read_fit(system(directory, f"{stem}.mhclo"))
    obj = "fedora.obj" if stem == "fedora01" else f"{stem}.obj"
    vertices, uvs, faces = read_obj(system(directory, obj))
    if len(fit) != len(vertices):
        raise RuntimeError(f"{stem}: {len(fit)} fitted vertices for {len(vertices)} in its OBJ")
    scale = np.array(
        [abs(points[scales[axis][0]][at] - points[scales[axis][1]][at]) / scales[axis][2] for at, axis in enumerate("xyz")]
    )
    placed, weights = {}, {}
    for at, (base, share, offset) in enumerate(fit):
        placed[at] = sum(points[v] * w for v, w in zip(base, share)) + np.array(offset) * scale
        table = mixed([(VERTEX_WEIGHTS.get(v, {}), w) for v, w in zip(base, share)])
        weights[at] = {bone: weight for bone, weight in table.items() if weight > 0}
    return placed, weights, [[[v, uvs[uv]] for v, uv in face] for _, face in faces], hides


def pieces_of(faces):
    """A garment's pieces as its photograph lays them out, each a list of its faces: a one-piece suit's shirt and trousers share vertices and no cloth."""
    parent = {}

    def find(vertex):
        parent.setdefault(vertex, vertex)
        while parent[vertex] != vertex:
            parent[vertex] = parent[parent[vertex]]
            vertex = parent[vertex]
        return vertex

    for face in faces:
        first = find((face[0][0], face[0][1]))
        for vertex, uv in face[1:]:
            parent[find((vertex, uv))] = first
    out = {}
    for face in faces:
        out.setdefault(find((face[0][0], face[0][1])), []).append(face)
    return list(out.values())


SPLIT = {}
LIGHT = {}


def light_of(picture, faces):
    """How light a piece of a garment is in its photograph: the mean of the texels under its faces' middles."""
    if picture not in LIGHT:
        LIGHT[picture] = linear_of(read_image(picture)[:, :, :3]) @ LUMINANCE
    values = LIGHT[picture]
    height, width = values.shape
    total = 0.0
    for face in faces:
        u = np.mean([uv[0] for _, uv in face])
        v = np.mean([uv[1] for _, uv in face])
        total += values[min(height - 1, max(0, int(v * height))), min(width - 1, max(0, int(u * width)))]
    return total / len(faces)


def dressed(person):
    """A person's pieces, by group; their joints; and what the report says of them."""
    points, applied = built(person["build"])
    # The joints are the UNCURLED body's: the first person's must stay the rider's own.
    straight = points.copy()
    points, curled = curled_hands(points)
    report["fingerVerticesCurled"] += curled

    def joint(name):
        return np.mean([straight[i] for i in SKELETON["joints"][name]], axis=0)

    joints = {bone: joint(BONES[bone]["head"]) for bone in KEEP}
    hips = joints["root"][1]
    knees = joints["lowerleg01.L"][1]
    body = FACES_OF["body"]
    eye = np.mean([points[vertex] for face in FACES_OF["eyes"] for vertex, _ in face], axis=0)
    crown = max(points[vertex][1] for face in body for vertex, _ in face)
    rise = crown - eye[1]
    groups = {"always": [], "warm": [], "cold": [], "bare": [], "hat": []}
    skin_picture = system("skins", person["skin"], f"{person['picture']}.png")
    limbs_tile, face_tile = ("limbs", skin_picture), ("face", skin_picture)

    def along(kind, vertex, positions, weights):
        """How far down the upper arm a vertex is, in arms: past 1 is the forearm; -1 is no arm's."""
        if kind == ARM_BONES and dominant(weights, vertex).startswith("wrist"):
            return 9.0
        if not dominant(weights, vertex).startswith(kind):
            return -1.0
        side = "L" if positions[vertex][0] > 0 else "R"
        start, end = joints[f"upperarm01.{side}"], joints[f"lowerarm01.{side}"]
        return float(np.dot(positions[vertex] - start, end - start) / np.dot(end - start, end - start))

    def halves(stem):
        """A suit of the pack in two: its bottoms, and the rest."""
        if (person["name"], stem) not in SPLIT:
            placed, weights, faces, hides = fitted(points, f"clothes/{stem}", stem)
            top, bottoms = [], []
            for piece in pieces_of(faces):
                heights = [placed[vertex][1] for face in piece for vertex, _ in face]
                # A trouser leg reaches below the knee; a skirt hangs from
                # below the hips for more than a shirt's tail does.
                low = min(heights) < knees or (np.mean(heights) < hips and max(heights) - min(heights) > 2.0)
                (bottoms if low else top).append(piece)
            SPLIT[(person["name"], stem)] = (placed, weights, top, bottoms, hides)
        return SPLIT[(person["name"], stem)]

    def flared(piece, edge, out):
        """A cut end stood a little off the skin."""
        normals = normals_of(piece.points, piece.faces)
        for vertex in edge:
            if vertex in normals:
                piece.points[vertex] = piece.points[vertex] + normals[vertex] * out
        return piece

    def cuffed(piece):
        """A long leg with its lowest part stood off the shoe inside it."""
        low = min(piece.points[vertex][1] for face in piece.faces for vertex, _ in face)
        for vertex in sorted({vertex for face in piece.faces for vertex, _ in face}):
            point = piece.points[vertex]
            share = 1 - (point[1] - low) / CUFF
            if share <= 0:
                continue
            side = "L" if point[0] > 0 else "R"
            knee, foot = joints[f"lowerleg01.{side}"], joints[f"foot.{side}"]
            middle = foot + (knee - foot) * (point[1] - foot[1]) / (knee[1] - foot[1])
            way = (point - middle) * np.array([1.0, 0.0, 1.0])
            piece.points[vertex] = point + way / (np.linalg.norm(way) or 1.0) * CUFF_OUT * min(1.0, share * 2)
        return piece

    def trunk_of(piece):
        """The vertices of a garment that hang from the body and from no arm."""
        return sorted({v for face in piece.faces for v, _ in face if not dominant(piece.weights, v).startswith(ARM_BONES)})

    def hung_clear(places, vertices, up, out):
        """The lowest `up` of what hangs from the body, stood `out` off what is worn under it."""
        low = min(places[vertex][1] for vertex in vertices)
        for vertex in vertices:
            share = 1 - (places[vertex][1] - low) / up
            if share > 0:
                way = (places[vertex] - joints["root"]) * np.array([1.0, 0.0, 1.0])
                places[vertex] = places[vertex] + way / (np.linalg.norm(way) or 1.0) * out * min(1.0, share * 2)

    # What each day's clothes leave bare, read as they are put on.
    hidden = {"warm": set(), "cold": set()}
    sleeve_at = {}
    hem_at, bare_leg = {}, {}

    def pack_top(day, stem, sleeve, over):
        placed, weights, top, _, hides = halves(stem)
        picture = system("clothes", stem, f"{stem}_diffuse.png")
        faces, tiles, regions = [], [], []
        lights = [light_of(picture, piece) for piece in top]
        for piece, light in zip(top, lights):
            shirt = light > SHIRT_LIGHT and min(lights) < SHIRT_LIGHT / 3
            for face in piece:
                faces.append(face)
                tiles.append(("own" if shirt else "top", picture))
                regions.append("own" if shirt else "top")
        made = Piece("top", placed, weights, faces, tiles, regions)
        reach = max((along(ARM_BONES, vertex, placed, weights) for face in faces for vertex, _ in face), default=0)
        if sleeve is not None:
            made, edge = clipped(made, lambda vertex: along(ARM_BONES, vertex, made.points, weights), sleeve)
            made = flared(made, edge, HEM_FLARE)
            reach = sleeve
        if over != stem:
            # Over another suit's trousers: its tail hangs clear of them.
            made.points = dict(items_of(made.points))
            hung_clear(made.points, trunk_of(made), TAIL, TAIL_OUT)
        sleeve_at[day] = reach
        hidden[day] |= hides
        groups[day].append(made)

    def pack_bottoms(day, stem, shorts):
        placed, weights, _, bottoms, hides = halves(stem)
        picture = system("clothes", stem, f"{stem}_diffuse.png")
        faces = [face for piece in bottoms for face in piece]
        made = Piece("bottoms", placed, weights, faces, ("bottoms", picture))
        if shorts is not None:
            thigh = joints["upperleg01.L"][1]
            hem = knees + (thigh - knees) * shorts
            made, edge = clipped(made, lambda vertex: -made.points[vertex][1], -hem)
            made.part = "shorts"
            made = flared(made, edge, HEM_FLARE * 2)
        lowest = min(made.points[vertex][1] for face in made.faces for vertex, _ in face)
        if lowest <= knees - 1.0:
            made.points = dict(items_of(made.points))
            made = cuffed(made)
        # A hem above the shins leaves the leg under it bare, from a finger inside.
        bare_leg[day] = lowest > knees - 1.0
        hem_at[day] = lowest
        hidden[day] |= hides
        groups[day].append(made)
        return stem

    def let_out_tights(wanted, out, smooth):
        faces = [face for face in FACES_OF["helper-tights"] if all(wanted(vertex) for vertex, _ in face)]
        return faces, let_out(points, faces, out, smooth)

    def coat_uv(places, vertex, facing, sleeve, box):
        """Where a coat's vertex is in its tile: `drawn_tile` draws the front, the back and the sleeves so."""
        x, y, z = places[vertex]
        if sleeve:
            reach = np.clip(abs(x) / box["reach"], 0, 1)
            return (float(reach), float(0.77 + 0.21 * np.clip((y - box["low arm"]) / (box["high"] - box["low arm"]), 0, 1)))
        across = np.clip(0.5 + x / (2 * box["wide"]), 0.01, 0.99) * 0.5
        up = 0.01 + 0.73 * np.clip((y - box["low"]) / (box["high"] - box["low"]), 0, 1)
        return (float(across if facing else 0.5 + across), float(up))

    def made_coat(day, kind, hem):
        """A coat, or a running top: the tights' body and arms let out, and the skirt's top for what hangs."""
        spec = MADE[kind]
        tights = {vertex for face in FACES_OF["helper-tights"] for vertex, _ in face}
        skirt = {vertex for face in FACES_OF["helper-skirt"] for vertex, _ in face}
        waist = max(points[vertex][1] for vertex in skirt)
        floor = waist - 1.3 if hem is not None else hips - 1.1
        worn = {v for v in tights if points[v][1] > floor and not dominant(VERTEX_WEIGHTS, v).startswith(("lowerleg", "foot"))}
        faces, places = let_out_tights(lambda vertex: vertex in worn, spec["out"], spec["smooth"])
        if hem is not None:
            hang = let_out(points, FACES_OF["helper-skirt"], spec["out"] * 1.7, 2)
            # The two meet at the waist, the coat's body over what hangs from
            # it and both over a belt: neither's edge is seen into.
            hung_clear(places, [v for v in worn if not dominant(VERTEX_WEIGHTS, v).startswith(ARM_BONES)], WAIST, WAIST_OUT)
            places = {**places, **hang}
            faces = faces + FACES_OF["helper-skirt"]
        low = hips - RUNNING_HEM if hem is None else knees + (hips - knees) * hem
        flat = [[[vertex, (0.0, 0.0)] for vertex, _ in face] for face in faces]
        made = Piece("coat", places, VERTEX_WEIGHTS, flat, (spec["tile"], None))
        made, _ = clipped(made, lambda vertex: -made.points[vertex][1], -low)
        used = {vertex for face in made.faces for vertex, _ in face}
        trunk = trunk_of(made)
        if hem is None:
            hung_clear(made.points, trunk, TAIL, RUNNING_OUT)
        box = {
            "wide": max(abs(made.points[v][0]) for v in trunk) + 0.02,
            "low": min(made.points[v][1] for v in trunk),
            "high": max(made.points[v][1] for v in used),
            "low arm": min(made.points[v][1] for v in used if v not in trunk),
            "reach": max(abs(made.points[v][0]) for v in used),
        }
        normals = normals_of(made.points, made.faces)
        for face in made.faces:
            sleeve = sum(dominant(made.weights, v).startswith(ARM_BONES) for v, _ in face) * 2 > len(face)
            facing = sum(normals[v][2] for v, _ in face) >= 0
            for corner in face:
                corner[1] = coat_uv(made.points, corner[0], facing, sleeve, box)
        sleeve_at[day] = 9.0
        # Under a closed coat there is no neck or chest to see but at the collar.
        hidden[day] |= {v for v in BODY_VERTICES if points[v][1] < box["high"] - 0.35}
        groups[day].append(made)
        return made

    def made_tights(day):
        """Leggings: the tights' own legs, a little out."""
        worn = {v for face in FACES_OF["helper-tights"] for v, _ in face if dominant(VERTEX_WEIGHTS, v).startswith(LEG_BONES + ("root", "spine05"))}
        faces, places = let_out_tights(lambda vertex: vertex in worn, 0.03, 1)
        flat = [[[v, (0.5 + 0.4 * float(np.clip(places[v][0] / 3, -1, 1)), 0.1 + 0.8 * float(np.clip(places[v][1] / 20 + 0.5, 0, 1)))] for v, _ in face] for face in faces]
        # They end over the shoe, with the ankle inside them.
        hem = joints["foot.L"][1] + LEGGINGS_HEM
        made = Piece("bottoms", places, VERTEX_WEIGHTS, flat, ("tights", None))
        made, _ = clipped(made, lambda vertex: -made.points[vertex][1], -hem)
        groups[day].append(made)
        hidden[day] |= {v for v in BODY_VERTICES if dominant(VERTEX_WEIGHTS, v).startswith(("upperleg", "lowerleg", "pelvis", "root"))}
        bare_leg[day], hem_at[day] = False, hem

    # --- the day's clothes ---
    shared = person["warm"]["bottoms"] == person["cold"]["bottoms"] and "shorts" not in person["warm"]
    for day in ("warm", "cold"):
        wears = person[day]
        if "coat" in wears:
            made_coat(day, wears["coat"], wears.get("hem"))
        else:
            pack_top(day, wears["top"], wears.get("sleeve"), wears["bottoms"])
        if wears["bottoms"] == "tights":
            made_tights(day)
        else:
            pack_bottoms(day, wears["bottoms"], wears.get("shorts"))
    if shared:
        # One pair of trousers for both days.
        groups["always"] += [piece for piece in groups["warm"] if piece.part == "bottoms"]
        for day in ("warm", "cold"):
            groups[day] = [piece for piece in groups[day] if piece.part != "bottoms"]
    placed, weights, faces, shod = fitted(points, f"clothes/{person['shoes']}", person["shoes"])
    groups["always"].append(
        Piece("shoes", placed, weights, faces, ("shoes", system("clothes", person["shoes"], f"{person['shoes']}_diffuse.png")))
    )

    # --- the body, where it shows ---
    def bare(part, wanted):
        """The skin's faces all of whose vertices are `wanted`."""
        out = []
        for face in body:
            if not all(wanted(vertex) for vertex, _ in face):
                continue
            out.append([[vertex, BASE_UV[uv]] for vertex, uv in face])
        return Piece(part, points, VERTEX_WEIGHTS, out, limbs_tile)

    bones = {vertex: dominant(VERTEX_WEIGHTS, vertex) for vertex in BODY_VERTICES}
    reach = {vertex: along(ARM_BONES, vertex, points, VERTEX_WEIGHTS) for vertex in BODY_VERTICES}
    wrist = {}
    for side in ("L", "R"):
        elbow, end = joints[f"lowerarm01.{side}"], joints[f"wrist.{side}"]
        for vertex in BODY_VERTICES:
            if bones[vertex] == f"lowerarm01.{side}":
                wrist[vertex] = float(np.dot(points[vertex] - elbow, end - elbow) / np.dot(end - elbow, end - elbow))
    # The hand, and enough of the forearm to be inside a long sleeve.
    groups["always"].append(bare("hands", lambda v: bones[v].startswith("wrist") or wrist.get(v, 0) > 0.8))
    for day in ("warm", "cold"):
        if sleeve_at[day] < 1.6:
            cut = sleeve_at[day] - 0.14
            groups[day].append(
                bare("arms", lambda v, cut=cut: reach[v] > cut and bones[v].startswith(ARM_BONES) and wrist.get(v, 0) < 0.92)
            )
        top = hem_at[day] + HEM_TUCK
        part = "legs" if bare_leg[day] else "ankles"
        leg = bare(part, lambda v, top=top: bones[v].startswith(LEG_BONES) and points[v][1] < top and v not in shod)
        if leg.faces:
            groups[day].append(leg)
    if shared:
        # And what one pair of trousers shows, once.
        shown = [piece for piece in groups["warm"] if piece.part in ("legs", "ankles")]
        groups["always"] += shown
        for day in ("warm", "cold"):
            groups[day] = [piece for piece in groups[day] if piece.part not in ("legs", "ankles")]

    # THE HEAD: the face, the neck and what the lightest collar leaves of the
    # chest, in one piece so no seam opens at the throat.
    head_faces = []
    for face in body:
        votes = [bones[vertex].startswith(HEAD_BONES) for vertex, _ in face]
        if sum(votes) * 2 <= len(votes) or any(vertex in hidden["warm"] for vertex, _ in face):
            continue
        if min(points[vertex][1] for vertex, _ in face) < joints["neck01"][1] - 2.4:
            continue
        head_faces.append(face)
    # The FACE is the largest piece of the head in the skin's own layout, and
    # has a tile to itself; the ears' backs and the mouth's inside do not.
    island = {}

    def island_of(uv):
        island.setdefault(uv, uv)
        while island[uv] != uv:
            island[uv] = island[island[uv]]
            uv = island[uv]
        return uv

    for face in head_faces:
        first = island_of(face[0][1])
        for _, uv in face[1:]:
            island[island_of(uv)] = first
    sizes = {}
    for face in head_faces:
        corners = [BASE_UV[uv] for _, uv in face]
        size = 0.0
        for at in range(1, len(corners) - 1):
            ax, ay = corners[at][0] - corners[0][0], corners[at][1] - corners[0][1]
            bx, by = corners[at + 1][0] - corners[0][0], corners[at + 1][1] - corners[0][1]
            size += abs(ax * by - ay * bx) / 2
        sizes[island_of(face[0][1])] = sizes.get(island_of(face[0][1]), 0.0) + size
    face_island = max(sorted(sizes), key=lambda each: sizes[each])
    hair_points, hair_weights, hair_faces, _ = fitted(points, f"hair/{person['hair']}", person["hair"])
    hair_picture = system("hair", person["hair"], f"{'afro' if person['hair'] == 'afro01' else person['hair']}_diffuse.png")
    # THE SCALP: hair is cards, and between two cards is the head. Where the
    # head lies under the hair -- within SCALP_REACH of one of its vertices,
    # and above the forehead or behind the ears, so a fringe darkens no brow
    # -- it is drawn as hair, in one flat tone.
    hair_tree = KDTree(len(hair_points))
    for at, point in hair_points.items():
        hair_tree.insert(Vector(point), at)
    hair_tree.balance()

    def under_hair(vertex):
        point = points[vertex]
        if point[1] < eye[1] + SCALP_ABOVE_EYES * rise and point[2] > eye[2] - SCALP_BEHIND_EYES * rise:
            return False
        return hair_tree.find(Vector(point))[2] < SCALP_REACH * rise

    faces, tiles, regions = [], [], []
    for face in head_faces:
        faces.append([[vertex, BASE_UV[uv]] for vertex, uv in face])
        scalp = all(under_hair(vertex) for vertex, _ in face)
        tiles.append(("scalp", None) if scalp else face_tile if island_of(face[0][1]) == face_island else limbs_tile)
        regions.append("hair" if scalp else "skin")
    groups["always"].append(Piece("head", points, VERTEX_WEIGHTS, faces, tiles, regions))
    eyes = []
    for face in FACES_OF["eyes"]:
        side = [points[v] for f in FACES_OF["eyes"] for v, _ in f if (points[v][0] > 0) == (points[face[0][0]][0] > 0)]
        middle, ball = np.mean(side, axis=0), max(np.ptp([p[0] for p in side]), 1e-6) / 2
        # Seen from the front, an iris three fifths of the ball's half across.
        eyes.append([[v, tuple(0.5 + 0.5 * np.clip((points[v][:2] - middle[:2]) / ball / 0.82, -0.97, 0.97))] for v, _ in face])
    groups["always"].append(Piece("eyes", points, VERTEX_WEIGHTS, eyes, ("eyes", person["eyes"])))
    placed, weights, faces, _ = fitted(points, "eyebrows/eyebrow001", "eyebrow001")
    groups["always"].append(Piece("brows", placed, weights, faces, ("brows", system("eyebrows", "eyebrow001", "eyebrow001.png"))))
    hair = Piece("hair", hair_points, hair_weights, hair_faces, ("hair", hair_picture))
    groups["bare"].append(hair)

    # --- the hat, and the hair that shows under it ---
    skull = [points[v] for face in body for v, _ in face if bones[v] == "head"]
    centre = np.array([0.0, eye[1] + 0.45 * rise, (max(p[2] for p in skull) + min(p[2] for p in skull)) / 2])
    front = max(p[2] for p in skull if p[1] > eye[1] + 0.4 * rise)
    slope = (HAT_FRONT - HAT_BACK) * rise / (2 * (front - centre[2]))
    level = eye[1] + (HAT_FRONT + HAT_BACK) / 2 * rise

    def over_brim(point):
        """How far above the hat's edge a point is."""
        return point[1] - level - slope * (point[2] - centre[2])

    if person["hat"] == "knitted":
        groups["hat"].append(knitted_hat(points, body, centre, over_brim))
    else:
        stem = person["hat"]
        placed, weights, faces, _ = fitted(points, f"clothes/{stem}", stem)
        groups["hat"].append(Piece("hat", placed, weights, faces, ("hat", system("clothes", stem, "fedora_diffuse.png"))))
    # A knitted brim is turned up over the hair's end; a fedora sits higher and stands off.
    under, edge = clipped(hair, lambda vertex: over_brim(hair.points[vertex]), 0.12 if person["hat"] == "knitted" else -0.1)
    # What is left at the edge lies under the brim.
    for vertex in edge:
        out = under.points[vertex] - centre
        under.points[vertex] = centre + out * np.array([0.94, 1.0, 0.94])
    under.part = "hat hair"
    if under.faces:
        groups["hat"].append(under)
    for day in ("warm", "cold"):
        if person[day].get("scarf"):
            groups[day].append(scarf(points, joints, groups[day]))
    return groups, joints, applied, hair_points


def tree_of(points, faces):
    used = sorted({vertex for face in faces for vertex, _ in face})
    local = {vertex: at for at, vertex in enumerate(used)}
    return BVHTree.FromPolygons([Vector(points[v]) for v in used], [[local[v] for v, _ in face] for face in faces])


def grid_faces(columns, rows, first=0):
    """A sheet of quads closed round its columns: [[(vertex, (u, v))]] over `columns` by `rows` + 1 points."""
    faces = []
    for row in range(rows):
        for column in range(columns):
            after = (column + 1) % columns
            corners = [(column, row), (after, row), (after, row + 1), (column, row + 1)]
            faces.append(
                [[first + r * columns + c, ((column + (1 if at in (1, 2) else 0)) / columns, r / rows)] for at, (c, r) in enumerate(corners)]
            )
    return faces


def knitted_hat(points, body, centre, over_brim):
    """A knitted hat: the head's own outline from outside, let out, smoothed, and its brim turned up."""
    around, up = 36, 12
    head = tree_of(points, [face for face in body if all(dominant(VERTEX_WEIGHTS, v) == "head" for v, _ in face)])
    radius = np.zeros((up + 1, around))
    way = np.zeros((up + 1, around, 3))
    for column in range(around):
        turn = 2 * np.pi * column / around
        flat = np.array([np.sin(turn), 0.0, np.cos(turn)])
        # The brim's own place under this direction, on the slope of `over_brim`.
        low = -20.0
        for step in range(200):
            rise = np.radians(-60 + step * 0.6)
            probe = flat * np.cos(rise) + np.array([0.0, np.sin(rise), 0.0])
            hit = head.ray_cast(Vector(centre + probe * 6), Vector(-probe))[0]
            if hit is not None and over_brim(np.array(hit)) >= 0:
                low = np.degrees(rise)
                break
        for row in range(up + 1):
            rise = np.radians(low + (90 - low) * (row / up) ** 1.15)
            probe = flat * np.cos(rise) + np.array([0.0, np.sin(rise), 0.0])
            hit = head.ray_cast(Vector(centre + probe * 6), Vector(-probe))[0]
            way[row, column] = probe
            radius[row, column] = np.linalg.norm(np.array(hit) - centre) if hit is not None else 1.0
    radius[up] = radius[up].mean()
    smooth = radius.copy()
    for _ in range(6):
        wide = np.roll(smooth, 1, axis=1) + np.roll(smooth, -1, axis=1)
        tall = np.vstack([smooth[1:], smooth[-1:]]) + np.vstack([smooth[:1], smooth[:-1]])
        smooth = np.maximum(smooth * 0.4 + (wide + tall) * 0.15, radius)
    # A little slack at the top, as a hat has, and the brim's extra thickness.
    slack = np.linspace(0, 1, up + 1)[:, None] ** 3 * 0.12
    brim = np.where(np.arange(up + 1) <= 3, BRIM_OUT, 0.0)[:, None]
    smooth = smooth + HAT_OUT + slack + brim
    placed = {row * around + column: centre + way[row, column] * smooth[row, column] for row in range(up + 1) for column in range(around)}
    weights = {vertex: {"head": 1.0} for vertex in placed}
    return Piece("hat", placed, weights, grid_faces(around, up), ("knit", None))


def scarf(points, joints, worn):
    """A scarf: a soft ring over the collar, and one end hanging down the front."""
    around, across = 24, 8
    coat = [piece for piece in worn if piece.part in ("coat", "top")][0]
    neck = tree_of(points, [f for f in FACES_OF["body"] if all(dominant(VERTEX_WEIGHTS, v) in ("neck01", "head") for v, _ in f)])
    over = tree_of(coat.points, coat.faces)
    base = joints["neck01"] + np.array([0.0, 0.25, 0.12])
    placed = {}
    for column in range(around):
        turn = 2 * np.pi * column / around
        flat = np.array([np.sin(turn), 0.0, np.cos(turn)])
        origin = base + np.array([0.0, 0.18 * -np.cos(turn), 0.0])
        found = [0.55]
        for lift in (-0.25, 0.0, 0.3):
            hit = neck.ray_cast(Vector(origin + flat * 6 + np.array([0, lift, 0])), Vector(-flat))[0]
            if hit is not None:
                found.append(np.linalg.norm((np.array(hit) - origin) * np.array([1, 0, 1])))
        inner = max(found)
        for row in range(across):
            swing = 2 * np.pi * row / across
            thick, tall = 0.3 + 0.05 * np.sin(3 * turn), 0.42 + 0.07 * np.sin(2 * turn + 1)
            placed[row * around + column] = origin + flat * (inner + 0.2 + thick * np.cos(swing)) + np.array([0.0, tall * np.sin(swing), 0.0])
    faces = grid_faces(around, across - 1)
    # Close the ring's section: its last row to its first.
    for column in range(around):
        after = (column + 1) % around
        last = (across - 1) * around
        faces.append([[last + column, (column / around, 0.9)], [last + after, ((column + 1) / around, 0.9)], [after, ((column + 1) / around, 1.0)], [column, (column / around, 1.0)]])
    for face in faces:
        for corner in face:
            corner[1] = (corner[1][0], 0.02 + 0.6 * corner[1][1])
    # The hanging end, laid on the coat's front.
    first = len(placed)
    rows, columns, wide = 9, 4, 0.75
    for row in range(rows):
        for column in range(columns):
            x = 0.25 + (column / (columns - 1) - 0.5) * wide + 0.12 * row / rows
            y = base[1] - 0.05 - row * 0.36
            hit = over.ray_cast(Vector((x, y, 6.0)), Vector((0, 0, -1)))[0]
            z = hit[2] if hit is not None else base[2] + 0.9
            placed[first + row * columns + column] = np.array([x, y, z + 0.13 + 0.05 * (column in (1, 2))])
    for row in range(rows - 1):
        for column in range(columns - 1):
            corners = [(row + 1, column), (row + 1, column + 1), (row, column + 1), (row, column)]
            faces.append([[first + r * columns + c, (c / (columns - 1), 0.65 + 0.33 * r / (rows - 1))] for r, c in corners])
    weights = {}
    for vertex, point in placed.items():
        if vertex < first:
            weights[vertex] = {"neck01": 0.4, "spine01": 0.6}
        else:
            low = np.clip((base[1] - point[1]) / 3.0, 0, 1)
            weights[vertex] = {"spine01": 1 - low, "spine03": low}
    return Piece("scarf", placed, weights, faces, ("scarf", None))


# --- the atlas --------------------------------------------------------------------
def painted_out(source, picture):
    """A photograph less what PAINT_OVER takes off it."""
    height, width = source.shape[:2]
    for u_from, v_from, u_to, v_to in PAINT_OVER.get(os.path.basename(picture).replace("_diffuse.png", ""), []):
        left, right = int(u_from * width), int(u_to * width)
        bottom, top = int(v_from * height), int(v_to * height)
        ring = np.concatenate(
            [
                source[bottom - 4 : bottom, left:right].reshape(-1, 4),
                source[top : top + 4, left:right].reshape(-1, 4),
                source[bottom:top, left - 4 : left].reshape(-1, 4),
                source[bottom:top, right : right + 4].reshape(-1, 4),
            ]
        )
        source[bottom:top, left:right] = ring.mean(axis=0)
    return source


def photographed(kind, picture, faces, side):
    """A photograph's tile: its colours as stored, its opacity, and where a texture coordinate lands in it."""
    source = painted_out(read_image(picture), picture)
    height, width = source.shape[:2]
    us = [uv[0] for face in faces for _, uv in face]
    vs = [uv[1] for face in faces for _, uv in face]
    if min(us) < -UV_SLACK or max(us) > 1 + UV_SLACK or min(vs) < -UV_SLACK or max(vs) > 1 + UV_SLACK:
        raise RuntimeError(f"{os.path.basename(picture)}: texture coordinates outside the picture")

    def held(value):
        # The pack's `short04` reaches v = 1.0031: held to the picture's edge.
        return min(1.0, max(0.0, value))

    # What the faces use of the picture, and the same again round it for the
    # tile's padding.
    inner = side - 2 * TILE_PAD
    u0, u1, v0, v1 = held(min(us)), held(max(us)), held(min(vs)), held(max(vs))
    pad_u, pad_v = (u1 - u0) * TILE_PAD / inner, (v1 - v0) * TILE_PAD / inner
    left, right = max(0, int(np.floor((u0 - pad_u) * width))), min(width, int(np.ceil((u1 + pad_u) * width)))
    bottom, top = max(0, int(np.floor((v0 - pad_v) * height))), min(height, int(np.ceil((v1 + pad_v) * height)))
    tile = box_resize(source[bottom:top, left:right], side)

    def into_tile(uv):
        return (
            (held(uv[0]) * width - left) / (right - left) * side,
            (held(uv[1]) * height - bottom) / (top - bottom) * side,
        )

    colour = linear_of(tile[:, :, :3])
    cut_out = kind in CUT_OUT
    opacity = tile[:, :, 3] if cut_out else np.ones((side, side))
    # Which texels the tile's faces cover, and COVER_MARGIN texels round them.
    # Only those are kept: the rest of a photograph is not this part's, and its
    # corner carries its publisher's address.
    covered = np.zeros((side, side), dtype=bool)
    for face in faces:
        corners = [into_tile(uv) for _, uv in face]
        for at in range(1, len(corners) - 1):
            covered |= triangle_mask(corners[0], corners[at], corners[at + 1], side)
    if not covered.any():
        raise RuntimeError(f"{kind} of {os.path.basename(picture)}: its faces cover no texel")
    light = colour @ LUMINANCE
    # A garment's painted shadow: darker than SHADOW_SHARE of the cloth, and a
    # patch wider than a stripe or a seam.
    shadow = np.zeros((side, side), dtype=bool)
    if kind in EDGE_TRIM:
        dark = light < SHADOW_SHARE * np.median(light[covered])
        shadow = grown(shrunk(dark, SHADOW_TEXELS), SHADOW_TEXELS + 1) & dark
    if kind == "own":
        # Its photograph's own colour: a region that takes none of a person's.
        mean = np.ones(3)
        share = np.clip(colour / 2, 0, 1)
    elif kind in SKIN_TILES:
        mean = np.median(colour[covered], axis=0)
        ratio = colour / mean
        # The photograph's own shine, where a channel is over the skin's, kept in part.
        shine = SKIN_SHINE if mean @ LUMINANCE > DARK_SKIN else SKIN_SHINE_DARK
        share = np.clip(np.where(ratio > 1, ratio**shine, ratio) / 2, 0, 1)
        if kind == "limbs":
            # Half of what a knee is redder than the leg: all of it is a burn on a darker tone.
            share = (share + (share @ LUMINANCE)[:, :, None]) / 2
    elif kind in SHADE_ONLY or (kind == "top" and os.path.basename(os.path.dirname(picture)) in SHADE_ONLY_TOPS):
        weight = covered * opacity * ~shadow
        typical = float((light * weight).sum() / weight.sum())
        mean = np.array([typical] * 3)
        share = light / typical
        if cut_out:
            # Dark hair's own shadows, on fair hair or grey, are black patches.
            share = np.maximum(share**CLOTH_SOFTEN, HAIR_DARKEST)
        share = np.repeat(np.clip(share / 2, 0, 1)[:, :, None], 3, axis=2)
    elif kind in PLAIN_CLOTH:
        typical = float(np.median(light[covered & ~shadow]))
        mean = np.array([typical] * 3)
        share = np.repeat(np.clip((light / typical) ** CLOTH_SOFTEN / 2, 0, 1)[:, :, None], 3, axis=2)
    else:
        # The tile's mean colour, over what its faces cover, by opacity.
        weight = covered * opacity * ~shadow
        mean = (colour * weight[:, :, None]).sum(axis=(0, 1)) / weight.sum()
        share = np.clip(colour / mean / 2, 0, 1)
    kept = grown(covered, COVER_MARGIN)
    if kind in EDGE_TRIM:
        # Neither the line round each piece nor a painted shadow is read: the
        # cloth beside it is spread over it, and over the margin.
        share, _ = spread(share, shrunk(covered, EDGE_TRIM[kind]) & ~shadow, SHADOW_REACH)
    # Outside, and under hair that is cut away, the mean: no stray picture, and
    # no dark fringe in a mip level.
    share[~kept] = 0.5
    if cut_out:
        # What stands under a strand's edge is the hair beside it.
        share, _ = spread(share, kept & (opacity > 0.7), SHADOW_REACH)
    share[opacity < 0.05] = 0.5
    opacity = np.where(kept, opacity, 0.0 if cut_out else 1.0)
    return share, opacity, into_tile, mean


def drawn(kind, detail, side):
    """A tile this script draws, in the same four answers."""
    if kind == "scalp":
        share = np.full((side, side), SCALP_SHARE / 2)
    elif kind == "eyes":
        share = eye_tile(detail, side) / 2
    else:
        share = np.clip(drawn_tile(kind, side) / 2, 0, 1)
    if share.ndim == 2:
        share = np.repeat(share[:, :, None], 3, axis=2)

    def into_tile(uv):
        if kind == "scalp":
            return (side / 2, side / 2)
        inner = side - 2 * TILE_PAD
        return (TILE_PAD + min(1.0, max(0.0, uv[0])) * inner, TILE_PAD + min(1.0, max(0.0, uv[1])) * inner)

    return share, np.ones((side, side)), into_tile, np.ones(3)


def packed(sides):
    """Where each square of `sides` goes in a sheet of 64 by 64, the largest first: the lowest free place, leftmost."""
    taken = np.zeros((64, 64), dtype=bool)
    out = {}
    for key, side in sorted(sides.items(), key=lambda item: (-item[1], item[0])):
        found = next(
            (
                (x, y)
                for y in range(65 - side)
                for x in range(65 - side)
                if not taken[y : y + side, x : x + side].any()
            ),
            None,
        )
        if found is None:
            raise RuntimeError(f"no room in the atlas for {key}")
        out[key] = found
        taken[found[1] : found[1] + side, found[0] : found[0] + side] = True
    return out, int(taken.sum())


# --- the levels ---------------------------------------------------------------------
def nearest_normals(piece, centre):
    """For a point of a cut piece, the normal of the uncut surface nearest it."""
    used = sorted({vertex for face in piece.faces for vertex, _ in face})
    local = {vertex: at for at, vertex in enumerate(used)}
    normals = normals_of(piece.points, piece.faces)
    triangles = [tuple(local[corner[0]] for corner in each) for each in triangles_of(piece.faces)]
    tree = BVHTree.FromPolygons([Vector(piece.points[v]) for v in used], triangles)

    def of(point):
        if piece.part in ("hair", "hat hair", "brows"):
            # Hair is cards that face every way; it is lit as the round thing it
            # is, and what hangs beside the face as the side of it: no sky
            # lights an underside, and a brow would be a black one.
            normal = point - centre
            normal[1] = max(normal[1], 0.15 * np.linalg.norm(normal))
            return normal / np.linalg.norm(normal)
        hit, _, at, _ = tree.find_nearest(Vector(point))
        a, b, c = (used[v] for v in triangles[at])
        pa, pb, pc = (piece.points[v] for v in (a, b, c))
        area = np.cross(pb - pa, pc - pa)
        whole = float(area @ area) or 1.0
        hit = np.array(hit)
        wa = np.clip(np.cross(pb - hit, pc - hit) @ area / whole, 0, 1)
        wb = np.clip(np.cross(pc - hit, pa - hit) @ area / whole, 0, 1)
        normal = wa * normals[a] + wb * normals[b] + max(0.0, 1 - wa - wb) * normals[c]
        length = np.linalg.norm(normal)
        return normal / length if length > 1e-9 else area / (np.linalg.norm(area) or 1.0)

    return of


def cut_to(name, piece, uvs, target):
    """A piece as at most `target` triangles: [(region, [(point, uv, weights), three])]."""
    used = sorted({vertex for face in piece.faces for vertex, _ in face})
    local = {vertex: at for at, vertex in enumerate(used)}
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(float(x) for x in piece.points[v]) for v in used], [], [[local[v] for v, _ in face] for face in piece.faces])
    if len(mesh.polygons) != len(piece.faces):
        raise RuntimeError(f"{name}: {len(mesh.polygons)} faces of {len(piece.faces)} were kept")
    layer = mesh.uv_layers.new(name="uv")
    for polygon, coordinates, region in zip(mesh.polygons, uvs, piece.regions):
        polygon.material_index = REGIONS.index(region)
        for loop, uv in zip(polygon.loop_indices, coordinates):
            layer.data[loop].uv = uv
    for region in REGIONS:
        mesh.materials.append(bpy.data.materials.get(region) or bpy.data.materials.new(region))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    held = {bone: obj.vertex_groups.new(name=bone) for bone in KEEP}
    for vertex in used:
        for bone, weight in sorted(piece.weights.get(vertex, {"root": 1.0}).items()):
            held[bone].add([local[vertex]], float(weight), "REPLACE")
    count = sum(len(face) - 2 for face in piece.faces)
    if count > target:
        modifier = obj.modifiers.new("collapse", "DECIMATE")
        modifier.ratio = target / count
        modifier.use_collapse_triangulate = True
    cut = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    out = []
    coordinates = cut.uv_layers[0].data
    for polygon in cut.polygons:
        loops = list(polygon.loop_indices)
        for at in range(1, len(loops) - 1):
            corners = []
            for loop in (loops[0], loops[at], loops[at + 1]):
                vertex = cut.vertices[cut.loops[loop].vertex_index]
                table = sorted(((group.weight, KEEP[group.group]) for group in vertex.groups if group.weight > 0), key=lambda each: (-each[0], each[1]))
                corners.append((np.array(vertex.co), tuple(coordinates[loop].uv), table[:3]))
            sides = np.cross(corners[1][0] - corners[0][0], corners[2][0] - corners[0][0])
            if np.linalg.norm(sides) > 1e-9:
                out.append((REGIONS[polygon.material_index], corners))
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(mesh)
    return out


def quantised(table):
    """Three bones and their weights in 255ths that sum to 255."""
    table = table or [(1.0, "root")]
    whole = sum(weight for weight, _ in table)
    shares = [int(round(weight / whole * 255)) for weight, _ in table]
    shares[0] += 255 - sum(shares)
    bones = [KEEP.index(bone) for _, bone in table]
    return tuple(bones + [0] * (4 - len(bones))), tuple(shares + [0] * (4 - len(shares)))


# --- the file ------------------------------------------------------------------------
class Glb:
    """A GLB written here: its JSON and one buffer."""

    def __init__(self):
        self.binary = b""
        self.json = {
            "asset": {"version": "2.0", "generator": "process_people.py"},
            "extensionsUsed": ["KHR_mesh_quantization"],
            "extensionsRequired": ["KHR_mesh_quantization"],
            "scene": 0,
            "scenes": [{"nodes": []}],
            "nodes": [],
            "meshes": [],
            "skins": [],
            "accessors": [],
            "bufferViews": [],
            "materials": [{"name": region} for region in REGIONS],
        }

    def accessor(self, values, component, kind, target=None, normalized=False, bounds=False):
        view = {"buffer": 0, "byteOffset": len(self.binary), "byteLength": values.nbytes}
        if target is not None:
            view["target"] = target
            if target == 34962:
                view["byteStride"] = values.nbytes // len(values)
        self.binary += values.tobytes()
        self.binary += b"\x00" * (-len(self.binary) % 4)
        self.json["bufferViews"].append(view)
        entry = {"bufferView": len(self.json["bufferViews"]) - 1, "componentType": component, "count": len(values), "type": kind}
        if normalized:
            entry["normalized"] = True
        if bounds:
            entry["min"] = [float(value) for value in values.min(axis=0)]
            entry["max"] = [float(value) for value in values.max(axis=0)]
        self.json["accessors"].append(entry)
        return len(self.json["accessors"]) - 1

    def node(self, **fields):
        self.json["nodes"].append(fields)
        return len(self.json["nodes"]) - 1

    def write(self, path):
        self.json["buffers"] = [{"byteLength": len(self.binary)}]
        text = json.dumps(self.json, separators=(",", ":"), sort_keys=True).encode()
        text += b" " * (-len(text) % 4)
        with open(path, "wb") as handle:
            handle.write(struct.pack("<III", 0x46546C67, 2, 28 + len(text) + len(self.binary)))
            handle.write(struct.pack("<II", len(text), 0x4E4F534A) + text)
            handle.write(struct.pack("<II", len(self.binary), 0x004E4942) + self.binary)


def mesh_of(glb, name, triangles):
    """A mesh, a primitive a region, of triangles whose corners are (point, uv, normal, weights)."""
    primitives = []
    for region in REGIONS:
        seen, rows, index = {}, [], []
        for each, corners in triangles:
            if each != region:
                continue
            for point, uv, normal, table in corners:
                bones, shares = quantised(table)
                row = (
                    tuple(np.round(point * UNIT, 5)),
                    # To a quarter of a texel: a corner's two sides differ by less after a collapse, and are one.
                    tuple(int(np.clip(round(value * ATLAS * 4) * 65536 // (ATLAS * 4), 0, 65535)) for value in uv),
                    tuple(int(np.clip(round(value * 127), -127, 127)) for value in normal),
                    bones,
                    shares,
                )
                if row not in seen:
                    seen[row] = len(rows)
                    rows.append(row)
                index.append(seen[row])
        if not rows:
            continue
        if len(rows) > 65535:
            raise RuntimeError(f"{name}: {len(rows)} vertices in one primitive")
        normals = np.array([row[2] + (0,) for row in rows], dtype=np.int8)
        primitives.append(
            {
                "attributes": {
                    "POSITION": glb.accessor(np.array([row[0] for row in rows], dtype="<f4"), 5126, "VEC3", 34962, bounds=True),
                    "NORMAL": glb.accessor(normals, 5120, "VEC3", 34962, normalized=True),
                    "TEXCOORD_0": glb.accessor(np.array([row[1] for row in rows], dtype="<u2"), 5123, "VEC2", 34962, normalized=True),
                    "JOINTS_0": glb.accessor(np.array([row[3] for row in rows], dtype=np.uint8), 5121, "VEC4", 34962),
                    "WEIGHTS_0": glb.accessor(np.array([row[4] for row in rows], dtype=np.uint8), 5121, "VEC4", 34962, normalized=True),
                },
                "indices": glb.accessor(np.array(index, dtype="<u2"), 5123, "SCALAR", 34963),
                "material": REGIONS.index(region),
            }
        )
    glb.json["meshes"].append({"name": name, "primitives": primitives})
    return len(glb.json["meshes"]) - 1, sum(glb.json["accessors"][p["indices"]]["count"] for p in primitives) // 3


# --- everybody ---------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
everybody = [(person, *dressed(person)) for person in PEOPLE]

# Each tile's faces, whoever wears them.
used_by = {}
for _, groups, _, _, _ in everybody:
    for pieces in groups.values():
        for piece in pieces:
            for face, (kind, detail) in zip(piece.faces, piece.tiles):
                used_by.setdefault((kind, detail or ""), []).append(face)
places, taken = packed({key: TILE_SIDE[key[0]] for key in used_by})
atlas = np.zeros((ATLAS, ATLAS, 4))
atlas[:, :, :3] = srgb_of(np.array(0.5))
atlas[:, :, 3] = 1.0
into, report["tiles"] = {}, []
for key in sorted(places):
    kind, detail = key
    cells, (column, row) = TILE_SIDE[kind], places[key]
    side, x0, y0 = cells * ATLAS // 64, column * ATLAS // 64, row * ATLAS // 64
    if detail and kind != "eyes":
        share, opacity, into_tile, mean = photographed(kind, detail, used_by[key], side)
    else:
        share, opacity, into_tile, mean = drawn(kind, detail, side)
    atlas[y0 : y0 + side, x0 : x0 + side, :3] = srgb_of(share)
    atlas[y0 : y0 + side, x0 : x0 + side, 3] = opacity
    into[key] = (x0, y0, into_tile)
    report["tiles"].append(
        {"kind": kind, "of": os.path.basename(detail), "at": [x0, y0, side], "meanLinear": [round(float(v), 6) for v in mean]}
    )
report["atlasShareUsed"] = round(taken / 4096, 4)


def in_atlas(key, uv):
    x0, y0, into_tile = into[key]
    x, y = into_tile(uv)
    # glTF counts `v` from the top of the picture, and everything here from the bottom.
    return ((x0 + x) / ATLAS, 1 - (y0 + y) / ATLAS)


glb = Glb()
report["triangles"] = 0
for person, groups, joints, applied, _ in everybody:
    name = person["name"]
    # A joint is a place and no turn, so a bone's matrix is its own turn about it.
    nodes = {bone: glb.node(name=bone) for bone in KEEP}
    for bone, node in nodes.items():
        above = kept_ancestor(BONES[bone]["parent"])
        at = joints[bone] - (joints[above] if above is not None else 0.0)
        glb.json["nodes"][node]["translation"] = [round(float(value) * UNIT, 6) for value in at]
        if above is not None:
            glb.json["nodes"][nodes[above]].setdefault("children", []).append(node)
    inverse = np.repeat(np.eye(4)[None], len(KEEP), axis=0)
    for at, bone in enumerate(KEEP):
        inverse[at, 3, :3] = -joints[bone] * UNIT
    glb.json["skins"].append(
        {
            "name": name,
            "skeleton": nodes["root"],
            "joints": [nodes[bone] for bone in KEEP],
            "inverseBindMatrices": glb.accessor(inverse.reshape(-1, 16).astype("<f4"), 5126, "MAT4"),
        }
    )
    skin = len(glb.json["skins"]) - 1
    inside = [nodes["root"]]
    centre = joints["head"] + np.array([0.0, 0.7, 0.2])
    figures = {}
    for at, level in enumerate(LEVELS):
        for group, pieces in groups.items():
            triangles = []
            for piece in pieces:
                target = TRIANGLES[piece.part][at]
                if target == 0:
                    continue
                uvs = [[in_atlas((kind, detail or ""), uv) for _, uv in face] for face, (kind, detail) in zip(piece.faces, piece.tiles)]
                normal_at = nearest_normals(piece, centre)
                for region, corners in cut_to(f"{name}-{piece.part}", piece, uvs, target):
                    triangles.append((region, [(point, uv, normal_at(point), table) for point, uv, table in corners]))
            if not triangles:
                raise RuntimeError(f"{name} has nothing to draw {level} for {group}")
            mesh, count = mesh_of(glb, f"{name}-{level}-{group}", triangles)
            inside.append(glb.node(name=f"{name}-{level}-{group}", mesh=mesh, skin=skin))
            figures[f"{level}-{group}"] = count
            report["triangles"] += count
    glb.json["scenes"][0]["nodes"].append(glb.node(name=name, children=inside))
    heights = [vertex[1] for piece in groups["always"] for vertex in (piece.points[v] for f in piece.faces for v, _ in f)]
    report["people"].append(
        {
            "name": name,
            "build": person["build"],
            "targets": applied,
            "skin": person["skin"],
            "triangles": figures,
            "parts": {group: [piece.part for piece in pieces] for group, pieces in groups.items()},
            "heightMetres": round((max(heights) - min(heights)) * UNIT, 4),
        }
    )
report |= {
    "vertices": sum(
        glb.json["accessors"][primitive["attributes"]["POSITION"]]["count"] for mesh in glb.json["meshes"] for primitive in mesh["primitives"]
    )
}
write_png(ATLAS_PNG, atlas)
glb.write(OUT_GLB)
with open(OUT_REPORT, "w") as handle:
    json.dump(report, handle, indent=2, sort_keys=True)
    handle.write("\n")
