# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The people beside the road: twelve of Microsoft's Rocketbox avatars and the
library's own walks and idles, read into plain arrays, and the pictures they
wear made into three atlases -- #5034, ADR 0121.

Run by `process-assets.ts`, never by hand:

    Blender -b --factory-startup --python process_rocketbox.py -- \
        <rocketbox-dir> <arrays.json> <report.json> \
        <heads.png> <bodies.png> <normals.png>

the three pictures written beside the arrays, by those names

`rocketbox-people.ts` is the other half: it cuts the arrays down to three
levels of detail and packs them into the one file that ships. The two are
apart because the cutting is meshoptimizer's, which minds a picture's seams
where Blender's own decimation does not, and an eye or a lip is a seam.

What this does:

1. THE BODIES. Each person of PEOPLE as the library's FBX has them: every
   corner's place, normal and texture coordinate, and each vertex's share of
   the 28 bones of KEEP -- a finger's joints merged into the hand's few and a
   face's into the head -- in metres, y up, facing +z.
2. A CALM FACE (CALM): the library's own face bones, moved a millimetre or
   two, because its resting face reads as a frown at three metres.
3. THE MOVEMENTS. Each clip of CLIPS, every bone's turn and the pelvis'
   place, frame by frame.
4. THE PICTURES. A maker's mark is painted out first (MARKS), of the colour
   and of the normal map both; then what no face uses is filled with the
   nearest used colour, so no black comes in at a seam with distance; then
   each is averaged down, in linear light, into its tile (ATLASES).

ADR 0026 D-5: the inputs are pinned by `inputs.lock.json` and the tool by
`sources.ts` section PINNED_BLENDER; the one random number, the weave put
back over a painted-out mark, has its seed written here.
"""

import glob
import json
import os
import struct
import sys
import zlib

import bpy
import numpy as np

sys.dont_write_bytecode = True

ROOT, OUT, REPORT, HEADS_PNG, BODIES_PNG, NORMALS_PNG = sys.argv[sys.argv.index("--") + 1 :][:6]
STAGE = os.path.dirname(OUT)

# In the shipped order (`people.ts` section PEOPLE_BODIES), each with the
# prefix the library names their pictures by.
PEOPLE = [
    ("Female_Adult_04", "f004"),
    ("Female_Adult_06", "f202"),
    ("Female_Adult_14", "f017"),
    ("Female_Adult_15", "f018"),
    ("Female_Party_02", "f022"),
    ("Sports_Female_02", "f013"),
    ("Business_Female_02", "f015"),
    ("Male_Adult_05", "m009"),
    ("Male_Adult_12", "m007"),
    ("Male_Adult_18", "m023"),
    ("Sports_Male_04", "m026"),
    ("Business_Male_07", "m018"),
]
CLIPS = [
    "xy/f_walk_neutral", "xy/f_walk_neutral_01", "xy/f_walk_stroll_01", "xy/f_walk_slow_01",
    "xy/m_walk_neutral", "xy/m_walk_neutral_01", "xy/m_walk_slow_01",
    "static/f_idle_neutral_01", "static/m_idle_neutral_01",
]

# --- the skeleton ---------------------------------------------------------------
PREFIX = "Bip01 "
KEEP = ["Pelvis", "Spine", "Spine1", "Spine2", "Neck", "Head"]
for side in "LR":
    KEEP += [
        f"{side} {name}"
        for name in ("Clavicle", "UpperArm", "Forearm", "Hand", "Finger0", "Finger2", "Finger21", "Thigh", "Calf", "Foot", "Toe0")
    ]
# Blender is z up and these people face -y.
AXES = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)

# Metres up, and out from the middle, for whatever each face bone carries.
CALM_ALL = {"MouthCorner": (0.0022, 0.0008), "InnerEyebrow": (0.0010, 0), "MouthBottom": (0.0008, 0), "MBottomLip": (0.0008, 0)}
CALM = {
    "f018": {"EyeBlinkTop": (-0.0020, 0), "MouthCorner": (0.0032, 0.0012), "Cheek": (0.0010, 0), "MouthBottom": (0.0012, 0), "MBottomLip": (0.0012, 0)},
    "m007": {"EyeBlinkTop": (-0.0006, 0), "MouthCorner": (0.0024, 0.0008), "InnerEyebrow": (0.0014, 0), "MouthBottom": (0.0008, 0), "MBottomLip": (0.0008, 0)},
    "m009": {"MouthCorner": (0.0024, 0.0008), "InnerEyebrow": (0.0012, 0)},
}

report = {"people": {}, "clips": {}, "marks": {}, "pixels": {}, "marksPaintedOut": 0}


def kept(name):
    """The bone of KEEP that carries this one's vertices."""
    plain = name.removeprefix(PREFIX)
    if plain in KEEP:
        return plain
    side = plain[:2]
    if "Finger0" in plain:
        return side + "Finger0"
    if "Finger" in plain:
        return side + ("Finger21" if len(plain.split("Finger")[1]) == 2 else "Finger2")
    return "Head"


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=path)
    return next(each for each in bpy.data.objects if each.type == "ARMATURE")


def turn_of(matrix):
    return AXES @ np.array(matrix.to_3x3().normalized()) @ AXES.T


def spot_of(vector):
    return AXES @ np.array(vector)


def one(pattern):
    found = glob.glob(os.path.join(ROOT, pattern))
    if len(found) != 1:
        raise SystemExit(f"{pattern}: {len(found)} files")
    return found[0]


def person(name, prefix):
    armature = load(one(f"Assets/Avatars/*/{name}/Export/{name}.fbx"))
    body = next(each for each in bpy.data.objects if each.type == "MESH")
    mesh = body.data
    mesh.calc_loop_triangles()
    world = np.array(body.matrix_world)
    turned = np.linalg.inv(world[:3, :3]).T
    place = np.array([vertex.co[:] for vertex in mesh.vertices]) @ world[:3, :3].T + world[:3, 3]
    place = place @ AXES.T
    names = [group.name for group in body.vertex_groups]
    bone = [KEEP.index(kept(each)) for each in names]
    calm = CALM.get(prefix, CALM_ALL)
    shares = np.zeros((len(place), len(KEEP)))
    lash = np.zeros(len(place))
    for vertex in mesh.vertices:
        for group in vertex.groups:
            shares[vertex.index, bone[group.group]] += group.weight
            for part, (up, out) in calm.items():
                if part in names[group.group]:
                    place[vertex.index] += np.array([np.sign(place[vertex.index][0]) * out, up, 0]) * group.weight
            if "EyeBlink" in names[group.group]:
                lash[vertex.index] += group.weight
    # Eight vertices of two people are given to no bone: each goes with the nearest that is.
    held = shares.sum(1) > 0
    for vertex in np.flatnonzero(~held):
        shares[vertex] = shares[held][np.linalg.norm(place[held] - place[vertex], axis=1).argmin()]
    shares /= shares.sum(1, keepdims=True)
    coordinates = np.array([each.uv[:] for each in mesh.uv_layers[0].data])
    loops = np.array([triangle.loops[:] for triangle in mesh.loop_triangles])
    corners = np.array([triangle.vertices[:] for triangle in mesh.loop_triangles])
    materials = [material.name.split("_", 1)[1] for material in mesh.materials]
    normals = np.array([mesh.corner_normals[each].vector[:] for each in loops.ravel()]) @ turned.T @ AXES.T
    # A triangle of no area has no normal: upright, it is not drawn.
    normals[np.linalg.norm(normals, axis=1) == 0] = [0, 1, 0]
    normals /= np.linalg.norm(normals, axis=1, keepdims=True)
    joints, parents = [], []
    for each in KEEP:
        rest = armature.data.bones[PREFIX + each]
        above = rest.parent
        while above is not None and above.name.removeprefix(PREFIX) not in KEEP:
            above = above.parent
        parents.append(KEEP.index(above.name.removeprefix(PREFIX)) if above else -1)
        joints.append(spot_of(armature.matrix_world @ rest.head_local))
    # A bone's rest turn: what a clip's is measured from.
    rests = [turn_of(armature.matrix_world @ armature.data.bones[PREFIX + each].matrix_local).tolist() for each in KEEP]
    made = {
        "name": name,
        "parents": parents,
        "joints": np.round(joints, 6).tolist(),
        "rest": rests,
        "materials": materials,
        "material": [int(triangle.material_index) for triangle in mesh.loop_triangles],
        "corner": corners.ravel().tolist(),
        "place": np.round(place, 6).tolist(),
        "shares": np.round(shares, 4).tolist(),
        "lash": np.round(lash, 3).tolist(),
        "normal": np.round(normals, 5).tolist(),
        "uv": np.round(coordinates[loops.ravel()], 6).tolist(),
    }
    report["people"][name] = {"triangles": len(corners), "vertices": len(place)}
    return made


def clip(path):
    armature = load(one(f"Assets/Animations/all_animations_max_motextr_{path}.max.fbx"))
    first, last = (int(each) for each in armature.animation_data.action.frame_range)
    frames = []
    for frame in range(first, last + 1):
        bpy.context.scene.frame_set(frame)
        pose = armature.pose.bones
        frames.append({
            "turn": [np.round(turn_of(armature.matrix_world @ pose[PREFIX + each].matrix), 6).tolist() for each in KEEP],
            "pelvis": np.round(spot_of(armature.matrix_world @ pose[PREFIX + "Pelvis"].head), 6).tolist(),
        })
    name = path.split("/")[1]
    report["clips"][name] = len(frames)
    return {"name": name, "fps": bpy.context.scene.render.fps, "frames": frames}


# --- the pictures ---------------------------------------------------------------
# A side of a colour tile, and of a normal map's.
TILE = 512
NORMAL_TILE = 256
ACROSS = 4


def read_tga(path):
    """An uncompressed TGA as (height, width, channels) in 0..1, its top row first."""
    raw = open(path, "rb").read()
    skip, _, kind = raw[0], raw[1], raw[2]
    width, height, depth, flags = struct.unpack("<HHBB", raw[12:18])
    if kind != 2 or depth not in (24, 32):
        raise SystemExit(f"{path}: not an uncompressed colour TGA")
    channels = depth // 8
    data = np.frombuffer(raw, np.uint8, width * height * channels, 18 + skip).reshape(height, width, channels)
    if not flags & 0x20:
        data = data[::-1]
    order = [2, 1, 0] + ([3] if channels == 4 else [])
    return data[:, :, order].astype(np.float64) / 255


def write_png(path, values):
    """8-bit RGB or RGBA from (height, width, channels) in 0..1, its top row first."""
    data = np.clip(np.round(values * 255), 0, 255).astype(np.uint8)
    height, width, channels = data.shape
    rows = b"".join(b"\x00" + data[row].tobytes() for row in range(height))

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))

    header = struct.pack(">IIBBBBB", width, height, 8, 6 if channels == 4 else 2, 0, 0, 0)
    with open(path, "wb") as handle:
        handle.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows, 6)) + chunk(b"IEND", b""))


def linear(values):
    return np.where(values <= 0.04045, values / 12.92, ((values + 0.055) / 1.055) ** 2.4)


def stored(values):
    values = np.clip(values, 0, 1)
    return np.where(values <= 0.0031308, values * 12.92, 1.055 * values ** (1 / 2.4) - 0.055)


def halved(values):
    height, width = values.shape[0] // 2, values.shape[1] // 2
    return values.reshape(height, 2, width, 2, -1).mean((1, 3))


def spread(values, known):
    """`values` where `known`, and the nearest known ones, averaged, everywhere else."""
    levels = [(values * known[..., None], known.astype(float))]
    while min(levels[-1][1].shape) > 1:
        total, weight = levels[-1]
        height, width = weight.shape[0] // 2, weight.shape[1] // 2
        total = total.reshape(height, 2, width, 2, -1).sum((1, 3))
        weight = weight.reshape(height, 2, width, 2).sum((1, 3))
        share = np.minimum(weight, 1)
        levels.append((total / np.maximum(weight, 1e-9)[..., None] * share[..., None], share))
    total, weight = levels[-1]
    made = total / np.maximum(weight, 1e-9)[..., None]
    for total, weight in reversed(levels[:-1]):
        made = total + made.repeat(2, 0).repeat(2, 1) * (1 - weight[..., None])
    return made


def blurred(values, reach):
    """Three box means of `reach` texels either way: near enough a Gaussian."""
    size = 2 * reach + 1
    for _ in range(3):
        for axis in (0, 1):
            pad = [(0, 0)] * values.ndim
            pad[axis] = (reach + 1, reach)
            total = np.cumsum(np.pad(values, pad, mode="edge"), axis=axis)
            low = np.take(total, range(0, total.shape[axis] - size), axis=axis)
            high = np.take(total, range(size, total.shape[axis]), axis=axis)
            values = (high - low) / size
    return values


# A maker's marks, and a tattoo, as boxes (x0, y0, x1, y1) of the library's own
# 2048-texel pictures. `line` is stitching or ink over a cloth or a skin that
# is to stay: what is darker than its neighbourhood goes. `red` is a red
# drawing on a pale shoe. `soft` is a faint print on a plain shirt. `flat` is a
# whole patch. Every other picture of the twelve was looked at, whole, on
# 2026-12-28; the pull request lists what was seen.
MARKS = {
    # The stitching across the back pockets of the jeans, and the shirt's print.
    "m007_body": [("line", (134, 118, 262, 222)), ("line", (1808, 118, 1940, 222)), ("soft", (760, 40, 1030, 124))],
    # The lettering under the soles, the label on the tongue, and the stitched
    # shape on each side of the shoe.
    "m023_body": [
        ("flat", (494, 1484, 616, 1756)), ("flat", (1432, 1484, 1554, 1756)),
        ("flat", (560, 1998, 634, 2030)), ("flat", (1414, 1998, 1488, 2030)),
        ("flat", (530, 1862, 586, 1960)), ("flat", (646, 1862, 702, 1960)),
        ("flat", (1346, 1862, 1402, 1960)), ("flat", (1462, 1862, 1518, 1960)),
    ],
    "m018_body": [("line", (140, 128, 254, 262)), ("line", (1814, 128, 1950, 262))],
    "f022_body": [("line", (540, 616, 646, 690))],
    # The flame on each side of the running shoes.
    "m026_body": [
        ("red", (516, 1864, 566, 1966)), ("red", (650, 1864, 706, 1966)),
        ("red", (1342, 1864, 1398, 1966)), ("red", (1482, 1864, 1532, 1966)),
    ],
}
# The weave put back over a mark, a standard deviation either way.
GRAIN = {"line": 0.022, "red": 0.008, "soft": 0.004, "flat": 0.008}


def painted(picture, marks, normal):
    """`picture` with each of `marks` gone, and the cloth's own grain put back over it."""
    side = 512
    for at, (how, (x0, y0, x1, y1)) in enumerate(marks):
        # The mark with its surroundings, a power of two across for `spread`.
        left = min(max(0, (x0 + x1 - side) // 2), picture.shape[1] - side)
        top = min(max(0, (y0 + y1 - side) // 2), picture.shape[0] - side)
        around = picture[top : top + side, left : left + side].copy()
        inside = np.zeros((side, side))
        inside[y0 - top : y1 - top, x0 - left : x1 - left] = 1
        used = around.max(2) > 0.02
        light = around.mean(2)
        if normal or how in ("flat", "soft"):
            mark = np.clip(blurred(inside, 3) * 1.6 - 0.3, 0, 1) * inside
        else:
            found = blurred(light, 9) - light > 0.035 if how == "line" else around[..., 0] - around[..., 1:].mean(2) > 0.05
            mark = np.minimum(1, blurred(found * inside, 1) * 4) * inside
        if how == "soft" and not normal:
            fresh = blurred(around, 14)
        else:
            # What the mark covers, from what is round it, by diffusion.
            keep = ((mark < 0.05) & used).astype(float)[..., None]
            near = blurred(keep, 8)
            fresh = np.where(near > 0.02, blurred(around * keep, 8) / np.maximum(near, 0.02), blurred(spread(around, keep[..., 0] > 0), 8))
        if not normal:
            fresh = fresh + np.random.default_rng(5034 + at).normal(0, GRAIN[how], (side, side))[..., None]
        mark = (mark * used)[..., None]
        picture[top : top + side, left : left + side] = around * (1 - mark) + fresh * mark
    return picture


def picture_of(prefix, part, normal=False):
    found = glob.glob(os.path.join(ROOT, f"Assets/Avatars/*/*/Textures/{prefix}_{part}.tga"))
    if not found:
        return None
    made = read_tga(found[0])
    key = f"{prefix}_{part.split('_')[0]}"
    if key in MARKS and made.shape[2] == 3:
        made = painted(made, MARKS[key], normal)
        report["marks"][f"{prefix}_{part}"] = len(MARKS[key])
        report["marksPaintedOut"] += len(MARKS[key])
    return made


def opaque_tile(prefix, part, used):
    """A head's or a body's picture as a tile: nothing but what its faces use, spread to the edges."""
    made = linear(picture_of(prefix, f"{part}_color"))
    made = spread(made, used)
    while made.shape[0] > TILE:
        made = halved(made)
    return np.dstack([stored(made), np.ones((TILE, TILE))])


# A headscarf's fringe, hemmed: its threads are a texel and a half apart in a
# tile, and what is left of them there is a torn edge. Each box is a strip of
# the picture, as columns and rows: the woven band at its top is made whole and
# what hangs under it is taken away.
HEMS = {"f202": [(0, 1290, 3, 58, 232), (0, 1790, 238, 293, 512)]}


def card_tile(prefix):
    """The hair's cards, their colour spread under all that is see-through."""
    made = picture_of(prefix, "opacity_color")
    if made is None:
        return None
    colour, opacity = linear(made[..., :3]), made[..., 3].copy()
    for left, right, top, hem, end in HEMS.get(prefix, []):
        opacity[top:hem, left:right] = 1
        opacity[hem:end, left:right] = 0
    # The library leaves plain black where a card is hidden under another.
    colour = spread(colour, (opacity > 0.6) & (made[..., :3].max(2) > 6 / 255))
    while colour.shape[1] > TILE:
        if colour.shape[0] > TILE:
            colour, opacity = halved(colour), halved(opacity[..., None])[..., 0]
        else:
            # A picture wider than it is tall is only narrowed.
            colour = colour.reshape(colour.shape[0], -1, 2, 3).mean(2)
            opacity = opacity.reshape(opacity.shape[0], -1, 2).mean(2)
    return np.dstack([stored(colour), opacity])


def normal_tile(prefix, part, used):
    made = picture_of(prefix, f"{part}_normal", normal=True) * 2 - 1
    made = spread(made, used)
    while made.shape[0] > NORMAL_TILE:
        made = halved(made)
    made /= np.maximum(np.linalg.norm(made, axis=2, keepdims=True), 1e-6)
    return (made + 1) / 2


def coverage(made, part):
    """Which texels of a 2048-texel picture a person's faces use, a texel over each edge."""
    side = 2048
    used = np.zeros((side, side), bool)
    at = made["materials"].index(part)
    coordinates = np.array(made["uv"]).reshape(-1, 3, 2)[np.array(made["material"]) == at]
    for triangle in coordinates:
        points = np.column_stack([triangle[:, 0], 1 - triangle[:, 1]]) * side - 0.5
        low = np.maximum(np.floor(points.min(0)).astype(int) - 1, 0)
        high = np.minimum(np.ceil(points.max(0)).astype(int) + 2, side)
        if (high <= low).any():
            continue
        x, y = np.meshgrid(np.arange(low[0], high[0]), np.arange(low[1], high[1]))
        a, b, c = points
        area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(area) < 1e-9:
            continue
        inside = np.ones(x.shape, bool)
        for p, q in ((a, b), (b, c), (c, a)):
            edge = ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) * np.sign(area)
            inside &= edge >= -np.hypot(q[0] - p[0], q[1] - p[1])
        used[low[1] : high[1], low[0] : high[0]] |= inside
    return used


# Where Business_Female_02's glasses go: the one picture that is not a head, a
# body or its cards. In her own body's tile, where no face of hers is.
GLASSES = {"prefix": "f015", "box": (0.34, 0.9, 0.62, 0.98)}


def main():
    people = [person(name, prefix) for name, prefix in PEOPLE]
    clips = [clip(path) for path in CLIPS]
    heads = np.zeros((TILE * ACROSS, TILE * ACROSS, 4))
    bodies = np.zeros((TILE * ACROSS, TILE * ACROSS, 4))
    normals = np.zeros((NORMAL_TILE * 3, NORMAL_TILE * ACROSS * 2, 3)) + np.array([0.5, 0.5, 1])

    def put(atlas, at, side, tile, shift=0):
        row, column = divmod(at, ACROSS)
        atlas[row * side : (row + 1) * side, column * side + shift : (column + 1) * side + shift] = tile

    cards = 0
    for at, (made, (name, prefix)) in enumerate(zip(people, PEOPLE)):
        faces, cloth = coverage(made, "head"), coverage(made, "body")
        put(heads, at, TILE, opaque_tile(prefix, "head", faces))
        tile = opaque_tile(prefix, "body", cloth)
        if prefix == GLASSES["prefix"]:
            x0, y0, x1, y1 = (round(each * TILE) for each in GLASSES["box"])
            if halved(halved(cloth[..., None].astype(float)))[y0:y1, x0:x1].max() > 0:
                raise SystemExit("the glasses' box is not free")
            frame = picture_of(prefix, "glasses_opacity_color")
            rows = (np.arange(y1 - y0) + 0.5) / (y1 - y0) * frame.shape[0]
            columns = (np.arange(x1 - x0) + 0.5) / (x1 - x0) * frame.shape[1]
            tile[y0:y1, x0:x1] = frame[rows.astype(int)][:, columns.astype(int)]
            made["glasses"] = GLASSES["box"]
        put(bodies, at, TILE, tile)
        put(normals, at, NORMAL_TILE, normal_tile(prefix, "head", faces))
        put(normals, at, NORMAL_TILE, normal_tile(prefix, "body", cloth), NORMAL_TILE * ACROSS)
        hair = card_tile(prefix)
        made["tile"] = at
        if hair is not None:
            # The last row of each atlas: the heads' first, then the bodies'.
            made["cards"] = cards
            put(heads if cards < ACROSS else bodies, 3 * ACROSS + cards % ACROSS, TILE, hair)
            cards += 1
        report["pixels"][name] = {"head": int(faces.sum()), "body": int(cloth.sum())}
    write_png(os.path.join(STAGE, HEADS_PNG), heads)
    write_png(os.path.join(STAGE, BODIES_PNG), bodies)
    write_png(os.path.join(STAGE, NORMALS_PNG), normals)
    with open(OUT, "w") as handle:
        json.dump({"bones": KEEP, "people": people, "clips": clips}, handle)
    with open(REPORT, "w") as handle:
        json.dump(report, handle, indent=2, sort_keys=True)
        handle.write("\n")


main()
