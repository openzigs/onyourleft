# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The ground cover's atlas: photoscanned grass seen as a rider sees it, a
little from above, weeds and wild flowers from the side, and fallen leaves and
small stones from straight above -- #4642.

Run by `process-assets.ts`, never by hand:

    Blender -b --factory-startup --python process_ground_cover.py -- \
        <first-scan.gltf> <out.png> <report.json> <columns> <tile-px-w> <tile-px-h> \
        <tile>=<metres-wide>x<metres-tall>x<cells> ... <raw-dir> ...

`src/game/ground-cover.ts` section COVER_TILES names the tiles, in the order
they lie in the atlas, section COVER_TILE_METRES how large each is on the
ground and section COVER_WIDE_TILES which are two cells wide: `sources.ts`
hands them over as arguments, so this file has no size of its own. A tile
named here and not there, or there and not here, stops the run.

## What a tile is

`LAYOUT` says, for each tile, which objects of which scans stand in it. The
objects are set down by a seeded generator (`random.Random`, the Mersenne
Twister, whose `random()` is the same on every machine): many SMALL plants
side by side, so one card reads as a patch of rough grass and not as one
plant. Each tile has one of these views, by an orthographic camera whose frame
is the tile's own width and height:

- `side`: from the side, its bottom edge on the ground.
- `sward`: from SWARD_DOWN above the level, over plants set down SWARD_DEPTH
  either way of the middle, their heights in waves (`tussock`). From the side
  a stand of grass is a hedge with a level foot; from the rider's eye it is
  clumps one behind another, and its nearest feet are as uneven as its tops.
  Its plants get shorter towards both ends (`tapered`), so a card is a rise in
  the grass and not a loaf with two cut ends.
- `frosted`: as a sward, half as deep, for what stands through snow: white to
  FROST above its foot, so it stands in the snow and is not laid on it.
- `heads`: the wild flowers, from HEADS_DOWN above the level, their HEADS
  ALONE (`HEADS`), at every height of the frame from HEADS_FROM up: the stems
  and the leaves are cut away, for the grass each card is drawn before is what
  they stand in. A tile of whole plants was brown stems with a dozen heads at
  the top of them, four fifths of it behind the grass.
- `top`: from straight above, everything inside the circle the frame holds
  (`ground-cover.ts` section "The circle, not the square").

The fallen leaves are ambientCG's photographs: each a flat card wearing one
cell of the set's four-by-four sheet, cut out by the set's own opacity map.
The stones are rocks of a Poly Haven set, scaled to a stone's size.

## How it is lit

By an even white sky and nothing else, with a ground under the plants that
the camera does not see: a tuft is its own photographed colour, a little
darker towards its foot where the blades shade one another, and carries no
sun of its own -- the frame's light is the renderer's to add
(`three-renderer.ts` section groundCoverMaterial).

## What is done to the pixels

1. **A grass tile is made grey** (`grey` in `LAYOUT`): each channel is divided
   by the tile's own mean, weighted by coverage, and multiplied by
   GREY_MEAN, in linear light. The renderer multiplies it by the route's
   own ground colour over that mean (`ground-cover.ts` section
   COVER_GRASS_MEAN), so a tuft is the colour of the ground it stands in and
   keeps the photograph's own light and dark, blade by blade.
2. **The alpha is raised** by ALPHA_GAIN, so a blade half a texel wide still
   passes the renderer's cut in the smaller mip levels. Not a flower's head,
   which is several texels wide: raised, a patch far off ran into one sheet.
3. **A tile of heads is given its flower's colour** (`HEADS`): each channel is
   divided by the tile's own mean and multiplied by that colour, in linear
   light. The scans were photographed in the shade, and their white was a grey
   no lighter than the grass.
4. **MARGIN texels at every edge of a tile are cleared**, so no tile's mip
   levels carry its neighbour's.
5. **A clear texel carries the colour of the nearest covered one**, so a
   filtered edge is never darkened by black.

ADR 0026 D-5: every choice is an argument or a constant here, the inputs are
pinned by `inputs.lock.json` and the tool by `sources.ts` section
PINNED_BLENDER. Cycles on the CPU with a fixed seed and no denoiser, as
`impostor.py` renders.
"""

import json
import math
import os
import random
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

# The one glTF import, beside this file. No bytecode, as `process_rock.py`
# imports it: a `__pycache__` beside it is a binary `ASSET001` refuses.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gltf_import import import_scan  # noqa: E402

args = sys.argv[sys.argv.index("--") + 1 :]
FIRST_GLTF, OUT_PNG, OUT_REPORT = args[:3]
COLUMNS, TILE_W, TILE_H = int(args[3]), int(args[4]), int(args[5])
TILES = []
RAW = {os.path.basename(os.path.dirname(FIRST_GLTF)): os.path.dirname(FIRST_GLTF)}
for arg in args[6:]:
    if "=" in arg:
        name, size = arg.split("=")
        wide, tall, cells = size.split("x")
        TILES.append((name, float(wide), float(tall), int(cells)))
    else:
        RAW[os.path.basename(os.path.normpath(arg))] = arg

# Samples a pixel. The light is an even sky, so 96 leave no grain a byte shows.
SAMPLES = 96
# The seed of the renderer and of every tile's layout.
SEED = 4642
# What a grass tile's mean is made, in linear light: half, so a blade twice as
# bright as its tuft's mean is still inside a byte.
GREY_MEAN = 0.5
# How much a texel's coverage is raised to make its alpha.
ALPHA_GAIN = 1.5
# The texels cleared at each edge of a tile.
MARGIN = 4
# How far a standing tile's frame reaches below the ground, in metres: the
# margin's height is added to it, so a plant's foot is on the first texel
# above the margin.
FOOT = 0.004
# How far before or behind a standing tile's middle a plant is set down, in metres.
DEPTH = 0.1
# The same for a sward, and how far below the level its camera looks.
SWARD_DEPTH = 0.3
SWARD_DOWN = math.radians(20)
# How much of its height a sward's plant has at the very end of its tile, and
# the share of the tile, from either end, over which it comes to all of it.
TAPER = (0.45, 0.2)
# The wild flowers: how far below the level their camera looks, how far before
# or behind the middle a head is, and the share of the frame's height the
# lowest of them stands at.
HEADS_DOWN = math.radians(40)
HEADS_DEPTH = 0.05
HEADS_FROM = 0.2
# How far up a stalk the snow it stands in clings, in metres: white at its
# foot, and its own colour from here.
FROST = 0.09
# The snow's white, linear. `world.ts` section SNOW is what it stands on.
FROST_WHITE = (0.8, 0.82, 0.85)
# The fallen leaves' sheet: four cells by four, each a leaf with its stalk.
LEAF_CELLS = 4
# A leaf's card, in metres: its cell is twice as wide as tall, and the blade is the right-hand half of it.
LEAF_CARD = (0.2, 0.1)

# The share of a scan's radius its plant is set down by, where that is not all
# of it: the heliophila trails a few bare stems far past its flowers, and kept
# whole inside the frame every plant stood on the one spot in its middle. A
# trailing stem may end at the tile's margin.
CORE = {"flower_heliophila": 0.4}

# How far before or behind its tile's middle a plant is set down, by its view: DEPTH for one not here.
DEPTHS = {"sward": SWARD_DEPTH, "frosted": SWARD_DEPTH / 2, "heads": HEADS_DEPTH}
# How far below the level each view's camera looks; none for `side`.
DOWN = {"sward": SWARD_DOWN, "frosted": SWARD_DOWN, "heads": HEADS_DOWN}

LEAVES = "LeafSet028"
ROCKS = "rock_moss_set_02"

# name: (view, grey, dry, pieces). `pieces` is a list of
# (scan, object-name suffixes, how many, (least scale, most scale)); for a
# lying tile's leaves the scan is LEAVES and the suffixes are unused.
G1 = "grass_medium_01"
G2 = "grass_medium_02"
GB = "grass_bermuda_01"
SMALL = ["small_a_LOD0", "small_b_LOD0", "mid_b_LOD0", "mid_c_LOD0"]
TINY = ["tiny_a_LOD0", "tiny_b_LOD0", "tiny_c_LOD0", "tiny_d_LOD0", "tiny_e_LOD0", "tiny_f_LOD0"]
TALL = ["tall_a_LOD0", "tall_b_LOD0", "tall_c_LOD0"]
LAYOUT = {
    "sward": ("sward", True, False, [(G1, SMALL, 132, (1.2, 2.0)), (G1, TINY, 240, (1.3, 2.4)), (G1, ["mid_a_LOD0", "large_b_LOD0", "mid_c_LOD0"], 54, (0.9, 1.25)), (G1, TALL, 8, (0.6, 0.8))]),
    "sward-seeding": ("sward", True, False, [(G1, ["mid_a_LOD0", "large_b_LOD0", "mid_c_LOD0", "small_a_LOD0"], 118, (1.0, 1.4)), (G1, TALL, 40, (0.6, 0.9)), (G2, ["a", "b", "c", "d", "e"], 30, (0.55, 0.85)), (G1, TINY, 190, (1.3, 2.4))]),
    "sward-dry": ("sward", True, True, [(G1, SMALL, 116, (1.2, 2.0)), (G1, TALL, 32, (0.6, 0.9)), (G1, ["mid_a_LOD0", "mid_b_LOD0"], 56, (0.95, 1.3)), (G1, TINY, 200, (1.3, 2.4))]),
    "fringe": ("side", True, False, [(G1, TINY, 170, (1.0, 1.7)), (G1, SMALL, 44, (0.5, 0.75)), (GB, ["seedling_a", "seedling_b", "seedling_c", "seedling_d"], 14, (0.7, 1.0))]),
    "weeds": ("side", False, False, [("dandelion_01", ["c_LOD0", "d_LOD0", "e_LOD0"], 4, (0.8, 1.0))]),
    "clover": ("side", False, False, [("celandine_01", ["a_LOD0", "b_LOD0", "e_LOD0"], 4, (0.6, 0.85))]),
    "flowers-white": ("heads", False, False, [("flower_heliophila", ["small"], 18, (1.4, 1.9))]),
    "flowers-yellow": ("heads", False, False, [("dandelion_01", ["a_LOD0", "b_LOD0"], 31, (1.1, 1.6)), ("celandine_01", ["c_LOD0", "d_LOD0"], 15, (1.3, 1.8))]),
    "flowers-violet": ("heads", False, False, [("periwinkle_plant", ["04_LOD0", "05_LOD0", "06_LOD0"], 34, (1.3, 1.9))]),
    "leaves": ("top", False, False, [(LEAVES, [], 18, (0.55, 0.85))]),
    "stalks": ("frosted", False, True, [(G1, TALL, 10, (0.65, 1.0)), (G1, ["mid_a_LOD0", "small_a_LOD0"], 4, (0.6, 0.9)), (G1, TINY, 10, (0.8, 1.6))]),
    "stones": ("top", False, False, [(ROCKS, ["rock07", "rock08", "rock09", "rock12", "rock13"], 7, (0.022, 0.05))]),
    "grit": ("top", False, False, [(ROCKS, ["rock07", "rock08", "rock09", "rock12", "rock13"], 46, (0.006, 0.014))]),
}

# A tile of heads: which of its texels are a flower, by the scan's own colour
# (linear, a channel each), and the colour the flower is made.
HEADS = {
    "flowers-white": (lambda r, g, b: (b > 0.88 * g) & (r > 0.8 * g) & (g > 0.06), (0.72, 0.72, 0.68)),
    "flowers-yellow": (lambda r, g, b: (r > 0.92 * g) & (b < 0.45 * g) & (g > 0.1), (0.8, 0.52, 0.03)),
    "flowers-violet": (lambda r, g, b: (r > 1.15 * g) & (b > 0.95 * g) & (r > 0.06), (0.5, 0.13, 0.42)),
}

if sorted(name for name, _, _, _ in TILES) != sorted(LAYOUT):
    raise SystemExit(f"the tiles asked for are {[name for name, _, _, _ in TILES]}; this script lays out {sorted(LAYOUT)}")
ROWS = math.ceil(sum(cells for _, _, _, cells in TILES) / COLUMNS)


def cut_out_of(scan):
    """The scan's cut-out map beside its glTF, by either name Poly Haven gives it, or None."""
    for word in ("alpha", "opacity"):
        path = os.path.join(RAW[scan], f"{scan}_{word}_1k.jpg")
        if os.path.exists(path):
            return path
    return None


def matte(name, colour_image, alpha_image, frosted=False):
    """A material that is `colour_image` under an even light, cut out by `alpha_image`; `frosted`, white with snow up to FROST."""
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes, links = material.node_tree.nodes, material.node_tree.links
    for node in list(nodes):
        nodes.remove(node)
    out = nodes.new("ShaderNodeOutputMaterial")
    diffuse = nodes.new("ShaderNodeBsdfDiffuse")
    colour = nodes.new("ShaderNodeTexImage")
    colour.image = colour_image
    if frosted:
        up = nodes.new("ShaderNodeSeparateXYZ")
        links.new(nodes.new("ShaderNodeNewGeometry").outputs["Position"], up.inputs["Vector"])
        share = nodes.new("ShaderNodeMapRange")
        share.interpolation_type = "SMOOTHSTEP"
        share.inputs["From Max"].default_value = FROST
        links.new(up.outputs["Z"], share.inputs["Value"])
        snow = nodes.new("ShaderNodeMixRGB")
        snow.inputs["Color1"].default_value = (*FROST_WHITE, 1.0)
        links.new(share.outputs["Result"], snow.inputs["Fac"])
        links.new(colour.outputs["Color"], snow.inputs["Color2"])
        links.new(snow.outputs["Color"], diffuse.inputs["Color"])
    else:
        links.new(colour.outputs["Color"], diffuse.inputs["Color"])
    if alpha_image is None:
        links.new(diffuse.outputs["BSDF"], out.inputs["Surface"])
        return material
    alpha = nodes.new("ShaderNodeTexImage")
    alpha.image = alpha_image
    clear = nodes.new("ShaderNodeBsdfTransparent")
    mix = nodes.new("ShaderNodeMixShader")
    links.new(alpha.outputs["Color"], mix.inputs["Fac"])
    links.new(clear.outputs["BSDF"], mix.inputs[1])
    links.new(diffuse.outputs["BSDF"], mix.inputs[2])
    links.new(mix.outputs["Shader"], out.inputs["Surface"])
    return material


def load(path, data=False):
    image = bpy.data.images.load(path, check_existing=True)
    if data:
        image.colorspace_settings.name = "Non-Color"
    return image


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# --- 1. Every scan, once: its objects kept aside, in two materials -----------
# (the photographed colour, and for a grass with a dry colouring, that).
library = bpy.data.collections.new("library")
objects = {}
materials = {}
repeated = 0


def without_custom_normals(mesh):
    """Drops `mesh`'s custom normals, so it is shaded by its own geometry's.
    With the heliophila's kept, a handful of texels of its tile differed by a
    few levels between two renders in most pairs of runs, measured on
    2026-12-24 (and not with a flat material, which reads no normal: it is the
    normals, not the rays); with them dropped, six runs in six were the same
    file. Every scan's are dropped, not that one's: under an even sky a
    normal moves a texel very little, and one rule for every scan is a rule
    the next scan added is held to as well."""
    if "custom_normal" in mesh.attributes:
        mesh.attributes.remove(mesh.attributes["custom_normal"])
        mesh.update()


scans = sorted({piece[0] for _, _, _, pieces in LAYOUT.values() for piece in pieces} - {LEAVES})
for scan in scans:
    before = set(bpy.data.objects)
    repeated += import_scan(os.path.join(RAW[scan], f"{scan}_1k.gltf"))
    cut = cut_out_of(scan)
    alpha = None if cut is None else load(cut, data=True)
    base = load(os.path.join(RAW[scan], "textures", f"{scan}_diff_1k.jpg"))
    materials[(scan, False)] = matte(scan, base, alpha)
    dry = os.path.join(RAW[scan], f"{scan}_dry_diff_1k.jpg")
    if os.path.exists(dry):
        materials[(scan, True)] = matte(f"{scan}-dry", load(dry), alpha)
        materials[(scan, "frosted")] = matte(f"{scan}-frosted", load(dry), alpha, frosted=True)
    for made in sorted(set(bpy.data.objects) - before, key=lambda each: each.name):
        for collection in list(made.users_collection):
            collection.objects.unlink(made)
        if made.type != "MESH":
            bpy.data.objects.remove(made)
            continue
        library.objects.link(made)
        without_custom_normals(made.data)
        # Each stands on the origin: its own place in the pack's row is taken off.
        box = [made.matrix_world @ Vector(corner) for corner in made.bound_box]
        middle_x = (min(v.x for v in box) + max(v.x for v in box)) / 2
        middle_y = (min(v.y for v in box) + max(v.y for v in box)) / 2
        made.data.transform(Matrix.Translation((-middle_x, -middle_y, 0)) @ made.matrix_world)
        made.matrix_world = Matrix.Identity(4)
        box = [Vector(corner) for corner in made.bound_box]
        made["radius"] = max(max(abs(v.x), abs(v.y)) for v in box)
        made["height"] = max(v.z for v in box)
        objects[(scan, made.name[len(scan) + 1 :])] = made

# The fallen leaves: one flat card a cell of the sheet.
leaf_material = matte(
    LEAVES,
    load(os.path.join(RAW[LEAVES], f"{LEAVES}_1K-JPG_Color.jpg")),
    load(os.path.join(RAW[LEAVES], f"{LEAVES}_1K-JPG_Opacity.jpg"), data=True),
)
leaf_meshes = []
for cell in range(LEAF_CELLS * LEAF_CELLS):
    column, row = cell % LEAF_CELLS, cell // LEAF_CELLS
    mesh = bpy.data.meshes.new(f"leaf-{cell}")
    half_w, half_h = LEAF_CARD[0] / 2, LEAF_CARD[1] / 2
    mesh.from_pydata(
        [(-half_w, -half_h, 0), (half_w, -half_h, 0), (half_w, half_h, 0), (-half_w, half_h, 0)],
        [],
        [(0, 1, 2, 3)],
    )
    layer = mesh.uv_layers.new(name="UVMap")
    u0, v0 = column / LEAF_CELLS, row / LEAF_CELLS
    u1, v1 = u0 + 1 / LEAF_CELLS, v0 + 1 / LEAF_CELLS
    for loop, uv in zip(layer.data, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
        loop.uv = uv
    mesh.materials.append(leaf_material)
    leaf_meshes.append(mesh)

# --- 2. The light, and the ground the camera does not see ---------------------
scene.world = bpy.data.worlds.new("sky")
scene.world.use_nodes = True
background = scene.world.node_tree.nodes.get("Background")
background.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
background.inputs["Strength"].default_value = 1.0
ground_mesh = bpy.data.meshes.new("ground")
ground_mesh.from_pydata([(-4, -4, 0), (4, -4, 0), (4, 4, 0), (-4, 4, 0)], [], [(0, 1, 2, 3)])
ground_material = bpy.data.materials.new("ground")
ground_material.use_nodes = True
ground_material.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.18, 0.2, 0.1, 1.0)
ground_material.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 1.0
ground_mesh.materials.append(ground_material)
ground = bpy.data.objects.new("ground", ground_mesh)
scene.collection.objects.link(ground)
ground.visible_camera = False

camera_data = bpy.data.cameras.new("tile")
camera_data.type = "ORTHO"
camera_data.sensor_fit = "HORIZONTAL"
camera = bpy.data.objects.new("tile", camera_data)
scene.collection.objects.link(camera)
scene.camera = camera
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = SAMPLES
scene.cycles.seed = SEED
scene.cycles.use_denoising = False
scene.cycles.use_adaptive_sampling = False
scene.cycles.max_bounces = 4
scene.cycles.transparent_max_bounces = 32
scene.render.film_transparent = True
scene.render.resolution_x = TILE_W
scene.render.resolution_y = TILE_H
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "Standard"

# --- 3. Each tile: set down, rendered, and its pixels kept --------------------
atlas = np.zeros((ROWS * TILE_H, COLUMNS * TILE_W, 4), dtype=np.float32)
report_tiles = {}


def tussock(along, waves):
    """How tall the sward is `along` its tile, against its plants' own height."""
    roll = math.sin(along * math.tau * 2 + waves[0]) + math.sin(along * math.tau * 3 + waves[1]) + 0.7 * math.sin(along * math.tau * 7 + waves[2])
    return 0.8 + 0.12 * roll


def tapered(along):
    """How tall a sward's plant is `along` its tile for the tile's ends' sake: TAPER."""
    t = min(1.0, min(along, 1 - along) / TAPER[1])
    return TAPER[0] + (1 - TAPER[0]) * t * t * (3 - 2 * t)


def to_linear(srgb):
    return np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


def to_srgb(linear):
    linear = np.clip(linear, 0.0, 1.0)
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)


def carried(pixels):
    """`pixels` with every clear texel given the colour of covered ones near it, and of the tile's mean beyond."""
    colour = pixels[:, :, :3].copy()
    known = pixels[:, :, 3] > 0
    weight = pixels[:, :, 3:4]
    total = float(weight.sum())
    mean = (colour * weight).sum(axis=(0, 1)) / total if total > 0 else np.zeros(3, dtype=np.float32)
    for _ in range(12):
        if known.all():
            break
        summed = np.zeros_like(colour)
        counted = np.zeros(known.shape, dtype=np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            shifted_known = np.roll(known, (dy, dx), axis=(0, 1))
            shifted = np.roll(colour, (dy, dx), axis=(0, 1))
            # A roll wraps: a texel is not its opposite edge's neighbour.
            if dy == 1:
                shifted_known[0, :] = False
            if dy == -1:
                shifted_known[-1, :] = False
            if dx == 1:
                shifted_known[:, 0] = False
            if dx == -1:
                shifted_known[:, -1] = False
            summed += shifted * shifted_known[:, :, None]
            counted += shifted_known
        grown = (~known) & (counted > 0)
        colour[grown] = summed[grown] / counted[grown][:, None]
        known = known | grown
    colour[~known] = mean
    out = pixels.copy()
    out[:, :, :3] = colour
    return out


cell = 0
for index, (name, wide, tall, cells) in enumerate(TILES):
    tile_w = cells * TILE_W
    scene.render.resolution_x = tile_w
    view, grey, dry, pieces = LAYOUT[name]
    numbers = random.Random(SEED * 1000 + index)
    placed = []
    waves = [numbers.random() * math.tau for _ in range(3)]
    # The share of the frame the margin takes, each way.
    inset_x = wide * MARGIN / tile_w
    inset_y = tall * MARGIN / TILE_H
    for scan, suffixes, count, (least, most) in pieces:
        for each in range(count):
            scale = least + (most - least) * numbers.random()
            turn = numbers.random() * math.tau
            along = (each + numbers.random()) / count
            if view == "sward":
                scale *= tussock(along, waves) * tapered(along)
            if scan == LEAVES:
                source_mesh = leaf_meshes[int(numbers.random() * len(leaf_meshes))]
                radius = math.hypot(LEAF_CARD[0], LEAF_CARD[1]) / 2 * scale
                item = bpy.data.objects.new(f"{name}-leaf-{each}", source_mesh)
                lift = 0.002 + 0.0015 * len(placed)
            else:
                source = objects[(scan, suffixes[int(numbers.random() * len(suffixes))])]
                radius = source["radius"] * scale * CORE.get(scan, 1.0)
                item = bpy.data.objects.new(f"{name}-{each}", source.data)
                item.data.materials[0] = materials[(scan, "frosted" if view == "frosted" else dry and (scan, True) in materials)]
                lift = 0.0
                if view == "heads":
                    # Its head, which is its top, anywhere in the frame above HEADS_FROM.
                    lift = tall * (HEADS_FROM + (0.94 - HEADS_FROM) * numbers.random()) - source["height"] * scale
            if view != "top":
                # Along the frame, the whole plant inside it; and a little
                # before or behind, so the plants overlap as a patch's do.
                reach = max(0.0, wide / 2 - inset_x - radius)
                x = (along * 2 - 1) * reach
                y = (numbers.random() * 2 - 1) * DEPTHS.get(view, DEPTH)
            else:
                # Anywhere in the circle the frame holds, the whole of it inside.
                reach = max(0.0, min(wide, tall) / 2 - max(inset_x, inset_y) - radius)
                away = reach * math.sqrt(numbers.random())
                around = numbers.random() * math.tau
                x, y = away * math.cos(around), away * math.sin(around)
            item.location = (x, y, lift)
            item.rotation_euler = (0, 0, turn)
            item.scale = (scale, scale, scale)
            scene.collection.objects.link(item)
            placed.append(item)
    camera_data.ortho_scale = wide
    # The frame is `wide` across; its height is set by the pixels' shape.
    square = wide * TILE_H / tile_w
    scene.render.pixel_aspect_x = max(1.0, square / tall)
    scene.render.pixel_aspect_y = max(1.0, tall / square)
    if view in DOWN:
        # The nearest plants' feet are on the first texel above the margin.
        down = DOWN[view]
        up = tall / 2 - FOOT - inset_y - DEPTHS[view] * math.sin(down)
        camera.location = (0, -5 * math.cos(down) + up * math.sin(down), 5 * math.sin(down) + up * math.cos(down))
        camera.rotation_euler = (math.pi / 2 - down, 0, 0)
    elif view == "side":
        foot = FOOT + inset_y
        camera.location = (0, -5, tall / 2 - foot)
        camera.rotation_euler = (math.pi / 2, 0, 0)
    else:
        camera.location = (0, 0, 5)
        camera.rotation_euler = (0, 0, 0)
    path = f"{OUT_PNG}.{name}.png"
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(path)
    pixels = np.array(image.pixels[:], dtype=np.float32).reshape(TILE_H, tile_w, 4)
    bpy.data.images.remove(image)
    for item in placed:
        bpy.data.objects.remove(item)
    # The margin, cleared.
    pixels[:MARGIN, :, 3] = 0
    pixels[-MARGIN:, :, 3] = 0
    pixels[:, :MARGIN, 3] = 0
    pixels[:, -MARGIN:, 3] = 0
    if name in HEADS:
        is_flower, flower = HEADS[name]
        linear = to_linear(pixels[:, :, :3])
        pixels[:, :, 3] *= is_flower(linear[:, :, 0], linear[:, :, 1], linear[:, :, 2])
        weight = pixels[:, :, 3:4]
        mean = (linear * weight).sum(axis=(0, 1)) / max(float(weight.sum()), 1e-6)
        pixels[:, :, :3] = to_srgb(linear / np.maximum(mean, 1e-4) * np.array(flower, dtype=np.float32))
    coverage = float(pixels[:, :, 3].mean())
    if grey:
        linear = to_linear(pixels[:, :, :3])
        weight = pixels[:, :, 3:4]
        mean = (linear * weight).sum(axis=(0, 1)) / max(float(weight.sum()), 1e-6)
        pixels[:, :, :3] = to_srgb(linear / np.maximum(mean, 1e-4) * GREY_MEAN)
    pixels[:, :, 3] = np.clip(pixels[:, :, 3] * (1.0 if name in HEADS else ALPHA_GAIN), 0.0, 1.0)
    pixels = carried(pixels)
    column, row = cell % COLUMNS, cell // COLUMNS
    if column + cells > COLUMNS:
        raise SystemExit(f"{name} would run over the end of a row of the atlas")
    atlas[row * TILE_H : (row + 1) * TILE_H, column * TILE_W : column * TILE_W + tile_w, :] = pixels
    cell += cells
    report_tiles[name] = round(coverage * 1000)

out = bpy.data.images.new("ground-cover", COLUMNS * TILE_W, ROWS * TILE_H, alpha=True)
out.alpha_mode = "STRAIGHT"
out.pixels.foreach_set(atlas.ravel())
out.filepath_raw = OUT_PNG
out.file_format = "PNG"
out.save()

with open(OUT_REPORT, "w", encoding="utf-8") as handle:
    json.dump(
        {
            "tiles": len(TILES),
            "width": COLUMNS * TILE_W,
            "height": ROWS * TILE_H,
            "repeatedTrianglesDropped": repeated,
            # Each tile's coverage before the alpha is raised, in thousandths.
            "coverage": report_tiles,
        },
        handle,
    )
