# SPDX-License-Identifier: AGPL-3.0-or-later
"""
One photoscanned plant, cut down to what a phone can draw -- #430, #474.

Run by `process-assets.ts`, never by hand:

    Blender -b --factory-startup --python process_tree.py -- \
        <in.gltf> <out.glb> <report.json> <object> <target-tris> <impostor|none> <auto|all|solid> \
        [<maps|nomaps> [<occlusion-share> [<cut-out> [<rounded>]]]]

`impostor` also writes `<out>-impostor.png` beside the GLB (the `.glb` suffix
swapped for `-impostor.png`), and since #630 `<out>-impostor-normals.png`, the
same eight views' normals. `all` treats every face as foliage, for a shrub
whose leaves are its whole shape; `auto` splits wood from foliage by material.
`solid` (#4669) is for a scan whose leaves are MODELLED surfaces and not cards
-- a hundred triangles a leaf, stems and flowers in the same material: the
whole plant is welded and collapse-decimated, as the wood is, so every leaf
stays where it grew at a few triangles. Thinning such a plant by whole pieces
kept one leaf in thirty and grew each four times (measured on
the pack's `didelta_spinosa_medium`: 3.5 % kept), which is a handful of giant leaves.
`<occlusion-share>` (#4669) is how much of the occlusion step 6 bakes is kept:
1, and 1 when it is not given, which is every plant made before #4669. The
bake counts a leaf card as a whole sheet, so a card hides the whole of a ray
where its leaves hide a part of it. On an open plant that is a little too
dark (`shrub_02_a` bakes to a mean of 0.73); on a compact bush of a metre and
a half, wholly inside the bake's 1.5 m of itself, it is nearly black
(the pack's largest, `othonna_cerarioides_a`: a mean of 0.17, and half its
corners under 0.06).
A dense bush keeps a share of what the bake found, `1 - share * (1 - baked)`,
as `process_generated_tree.py` scales a card's occlusion by its sprig's cover.
`<cut-out>` (#4669) is the scan's own opacity map, a file beside its glTF,
for a scan whose glTF leaves it out: Poly Haven's `othonna_cerarioides`,
`didelta_spinosa` and `fern_02` each have an `Alpha` map that
their Blender, FBX and USD files include and their glTF does not, so the glTF's
leaf cards are whole sheets, drawn with the black their colour map has round
every leaf, or as a fern whose every frond is a strap. Step 6b writes the map into the colour map's alpha and gives the
plant ONE material that reads it, since every material of such a scan reads
the one atlas -- one draw call where the scan had two or three. AFTER the
bake: a card's corners are in what the map cuts away, and Cycles bakes a
transparent corner black (measured on `othonna_cerarioides_a`: a mean of 0.06
with the cut-out linked, and half its corners at 0). No plant made before
#4669 names either, and each is made as it was.
`rounded` (#4669), the word itself, rounds the plant's normals to its own
shape (step 5b), by the rule `grown-trees.ts` section GROWN_NORMAL_LEAN gives
a generated bush's cards: every corner's normal looks away from the plant's
axis, leaning no more than 0.4 up and 0.2 down as its rise over its run, and
every face is wound to agree with it. The runtime turns a normal over for
whoever looks at a face's back, and this world's light from below the horizon
is next to nothing: a rider looks up at the underside of every leaf that
rises towards them, so a bush of a few hundred scanned leaves was drawn half
black (measured in the product's renderer on each of #4669's bushes). Rounded,
a bush is lit as the one mass it is -- its sunny side bright, both sides of a
leaf in the horizon's light.
`nomaps` exports the materials with no image at all -- #617's middle level of
detail, which wears the near file's maps at runtime rather than carrying a
second copy of them (so it costs no texture memory); `maps`, the default, is
every other file.

## Why this is a script and not a pull request's worth of hand edits

ADR 0026 D-5: a derived asset is reproducible from a recorded input by a
committed script. Every choice below is either an argument on the command line
or a constant in this file, the input is pinned by `inputs.lock.json`, and the
Blender version by `sources.ts` section PINNED_BLENDER -- so a re-run is the same
run. The random thinning is seeded from the object's name, which is what makes
two runs keep the same cards.

## What it does, in order

1. Import the Poly Haven glTF, with the second copy of any triangle the scan
   holds twice dropped first (#696, #687: the importer's own choice between
   the two is not reproducible), and keep ONE object -- a pack like
   `fir_sapling_medium` holds three saplings, and each shipped variant is one
   of them. Stand it on the origin.
2. Render eight orthographic views round the FULL scan onto one transparent
   strip -- the far band's impostor -- and (#630) the same eight views'
   NORMALS onto a second strip, so the runtime can light the impostor by the
   world's own sun rather than by this script's. Before anything is thinned: the far band
   is a picture, so it may as well be a picture of every leaf (spike 0005,
   "What these taught #430", 3).
3. Split the geometry into WOOD and FOLIAGE. By material NAME first and blend
   mode second, because a trunk can be alpha-hashed too (spike 0005, 4).
4. THIN the foliage rather than decimating it: a collapse on a million leaf
   triangles melts them into a few blobs, so whole cards are deleted at random
   and each survivor is grown about its own centre to keep the canopy's
   coverage (spike 0005, 2).
5. Collapse-decimate the wood, whose silhouette survives it.
6. Bake ambient occlusion into a colour attribute with Cycles, so a canopy is
   dark inside for nothing at runtime.
7. Drop every roughness/metalness/occlusion map (the runtime uses a constant
   roughness, and the occlusion is now in the vertices) and downsize every
   remaining image to at most TEXTURE_PIXELS on a side -- ADR 0026 D-6's
   ceiling is 2048, and #457's device run put trees at 187 MiB of textures at
   1K, which is what this halves twice.
8. Export a GLB, with what the runtime needs to size the impostor recorded in
   the object's extras.

Everything measured goes into <report.json>.
"""

import hashlib
import json
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector

# The one glTF import, beside this file. ⚠️ No bytecode, as `process_rider.py`
# imports its kit: a `__pycache__` beside it is a binary `ASSET001` refuses.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gltf_import import import_scan  # noqa: E402
from impostor import IMPOSTOR_FRAMES, render_impostor  # noqa: E402

args = sys.argv[sys.argv.index("--") + 1 :]
IN_GLTF, OUT_GLB, OUT_REPORT, OBJECT = args[:4]
TARGET_TRIS = int(args[4])
WANT_IMPOSTOR = args[5] == "impostor"
# #4669: `solid` is every face foliage too, so nothing is split off as wood;
# what differs is step 3b, which collapses the plant before step 4 thins it.
SOLID = args[6] == "solid"
ALL_FOLIAGE = args[6] == "all" or SOLID
if args[6] not in ("auto", "all", "solid"):
    raise SystemExit(f"auto|all|solid expected, not {args[6]}")
# #617: a middle level borrows the near file's maps, so it ships none.
WANT_MAPS = len(args) < 8 or args[7] == "maps"
if len(args) >= 8 and args[7] not in ("maps", "nomaps"):
    raise SystemExit(f"maps|nomaps expected, not {args[7]}")
# #4669: how much of the baked occlusion is kept; all of it for every plant that does not say.
AO_SHARE = float(args[8]) if len(args) >= 9 else 1.0
if not 0.0 < AO_SHARE <= 1.0:
    raise SystemExit(f"an occlusion share over 0 and at most 1 expected, not {args[8]}")
# #4669: the scan's own opacity map, where its glTF leaves it out; none for every plant that does not say.
CUT_OUT = os.path.join(os.path.dirname(IN_GLTF), args[9]) if len(args) >= 10 else None
if CUT_OUT is not None and not os.path.isfile(CUT_OUT):
    raise SystemExit(f"the cut-out {args[9]} is not beside {IN_GLTF}")
# #4669: normals rounded to the plant's shape; the scan's own for every plant that does not say.
ROUNDED = len(args) >= 11
if ROUNDED and args[10] != "rounded":
    raise SystemExit(f"rounded expected, not {args[10]}")
OUT_IMPOSTOR = OUT_GLB[: -len(".glb")] + "-impostor.png"
OUT_IMPOSTOR_NORMALS = OUT_GLB[: -len(".glb")] + "-impostor-normals.png"
# The strip: eight views, each FRAME_W x FRAME_H. The far band starts where a
# 9 m tree is about 250 px tall on the tablet, so 512 px frames are twice what
# the nearest impostor needs.
FRAME_W, FRAME_H = 256, 512
# The largest side any shipped texture may have. ADR 0026 D-6 caps it at 2048;
# `realistic-budget.ts` holds the shipped files to this lower figure.
TEXTURE_PIXELS = 512
# #4669, step 6b: how far a cut-out colour map's colour is bled past each leaf,
# in the texels of the map as it was downloaded. 32 of 1024 is 16 of the 512 it
# ships at, which is the leaf's own colour beside it down to its fifth level.
CUT_OUT_BLEED = 32
# #4669, step 5b: how far a rounded normal may lean off level, as its rise
# over its run, up and down: `grown-trees.ts` section GROWN_NORMAL_LEAN's own,
# and the height up the plant's axis, as a share of its height, a normal
# leans from -- its middle.
ROUND_LEAN_UP, ROUND_LEAN_DOWN = 0.4, 0.2
ROUND_CENTRE = 0.5
# The share of the triangle budget the foliage may spend when wood is kept --
# the wood is collapsed toward the rest, and the foliage then gets what is left.
FOLIAGE_SHARE = 0.75

# Seeded from the object's own name, so a re-run keeps the same cards and two
# variants of one pack do not keep the same pattern.
random.seed(int(hashlib.sha256(OBJECT.encode()).hexdigest()[:8], 16))


def triangles(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def is_foliage(material):
    """Leaves, twigs and needles. By name first: a trunk can be alpha-hashed."""
    if ALL_FOLIAGE:
        return True
    if material is None:
        return False
    name = material.name.lower()
    if any(word in name for word in ("leaf", "leaves", "twig", "needle", "foliage")):
        return True
    return material.blend_method == "BLEND"


def drop_repeated_faces(obj):
    """#4669: deletes the second of any two faces that stand on the same
    vertices, in face-index order, and says how many went.

    A collapse can leave two faces back to back on the same three vertices --
    the wood of `searsia_lucida_c`, a scan tried for #4669 and not shipped, came
    out of it with 24 such pairs. Each is the
    other's occluder at no distance at all, and which of the two an occlusion
    ray meets first is not the same from run to run: that plant's bake
    differed on about one run in three, on exactly those faces and on no
    other, and `--check` failed with it. One of each pair draws the same wood.
    """
    # ⚠️ Counted on the mesh itself first, and the mesh is rewritten only when
    # there is one to drop: a mesh read into a bmesh and written back is not
    # byte for byte the mesh it was, and a plant with no such face must come
    # out of this exactly as it went in.
    seen, repeated = set(), set()
    for polygon in obj.data.polygons:
        key = tuple(sorted(polygon.vertices))
        if key in seen:
            repeated.add(polygon.index)
        else:
            seen.add(key)
    if not repeated:
        return 0
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    doomed = [face for face in bm.faces if face.index in repeated]
    bmesh.ops.delete(bm, geom=doomed, context="FACES_ONLY")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()
    return len(doomed)


bpy.ops.wm.read_factory_settings(use_empty=True)
# ⚠️ Through `gltf_import.py`, never `bpy.ops.import_scene.gltf` itself: a
# triangle the scan holds TWICE is dropped there by a stable rule before
# Blender sees it (#696, #687 -- `island_tree_02`'s wood has one, and which of
# the two `mesh.validate()` keeps is not reproducible), and an import that
# dropped anything else stops the run.
repeated_triangles = import_scan(IN_GLTF)
meshes = [o for o in bpy.data.objects if o.type == "MESH"]
keep = [o for o in meshes if o.name == OBJECT or o.name.startswith(OBJECT + "_LOD")]
if len(keep) != 1:
    raise SystemExit(f"expected one object named {OBJECT}: {[o.name for o in meshes]}")
for obj in bpy.data.objects:
    if obj not in keep:
        bpy.data.objects.remove(obj, do_unlink=True)
plant = keep[0]
bpy.context.view_layer.objects.active = plant
plant.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
source_tris = triangles(plant)

# --- 1. stand it on the origin ------------------------------------------------
corners = [plant.matrix_world @ Vector(c) for c in plant.bound_box]
low_z = min(c.z for c in corners)
mid_x = sum(c.x for c in corners) / 8
mid_y = sum(c.y for c in corners) / 8
for vertex in plant.data.vertices:
    vertex.co -= Vector((mid_x, mid_y, low_z))
plant.data.update()

scene = bpy.context.scene
# ⚠️ ONE thread, and no adaptive sampling. A first run on eight threads made a
# different impostor and a different occlusion bake every time -- Cycles sums
# samples in whatever order its threads finish -- so two of four impostors and
# every tree's vertex colours failed `--check`. On one thread the order is
# fixed and so are the bytes; the cost is about a minute a tree, once.
scene.render.threads_mode = "FIXED"
scene.render.threads = 1
scene.cycles.use_adaptive_sampling = False
dims = plant.dimensions.copy()
height = dims.z
width = max(dims.x, dims.y)
report = {
    "sourceTriangles": source_tris,
    "heightMetres": height,
    "widthMetres": width,
    "repeatedTrianglesDropped": repeated_triangles,
}
# The FULL scan's size, recorded in the file: the thinned cards are grown about
# their own centres and can reach past it, so the runtime sizes a plant by
# these rather than by the shipped mesh's bounding box -- which is also what
# makes the near mesh and the impostor, rendered from the full scan, the same
# size on screen.
plant["oyl_scan_height"] = height
plant["oyl_scan_width"] = width

# --- 2. the impostor strip, from the FULL scan --------------------------------
if WANT_IMPOSTOR:
    # `impostor.py`, since #1283: the strip and (#630) the same eight views'
    # NORMALS, so the runtime can light the far band by the world's own sun.
    ortho = render_impostor(scene, height, width, OUT_IMPOSTOR, OUT_IMPOSTOR_NORMALS, FRAME_W, FRAME_H)
    report.update(
        {
            "impostorFrames": IMPOSTOR_FRAMES,
            "impostorFramePixels": [FRAME_W, FRAME_H],
            "impostorOrthoScale": ortho,
        }
    )
    # What the runtime needs to stand the impostor where the tree stands,
    # carried in the file rather than typed into a table beside it.
    plant["oyl_impostor_scale"] = ortho
    plant["oyl_impostor_frames"] = IMPOSTOR_FRAMES

# --- 3. split by material, and collapse the wood FIRST ------------------------
# The wood goes first because a collapse does not always reach the ratio it is
# given -- a welded mesh with open borders keeps more than asked, and a first
# run that thinned the foliage to a fixed share and then collapsed the wood
# shipped `tree_small_02` at 33 182 triangles against 28 000, which
# `realistic-budget.test.ts` caught. So whatever the wood actually came to, the
# foliage is then thinned to exactly what is left.
foliage_slots = {i for i, slot in enumerate(plant.material_slots) if is_foliage(slot.material)}
source_wood = sum(len(p.vertices) - 2 for p in plant.data.polygons if p.material_index not in foliage_slots)
source_leaves = triangles(plant) - source_wood
wood = None
if 0 < len(foliage_slots) < len(plant.material_slots) and source_wood > 0:
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bpy.ops.object.mode_set(mode="OBJECT")
    for poly in plant.data.polygons:
        poly.select = poly.material_index not in foliage_slots
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    wood = next(o for o in bpy.context.selected_objects if o is not plant)
    # Weld first, for `process_rock.py`'s reason: glTF splits a vertex at every
    # texture seam, and a collapse cannot merge across a split.
    bpy.ops.object.select_all(action="DESELECT")
    wood.select_set(True)
    bpy.context.view_layer.objects.active = wood
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.object.mode_set(mode="OBJECT")
    wood_budget = max(200, int(TARGET_TRIS * (1 - FOLIAGE_SHARE)))
    for _attempt in range(5):
        if triangles(wood) <= wood_budget:
            break
        modifier = wood.modifiers.new("collapse", "DECIMATE")
        modifier.ratio = 0.97 * wood_budget / triangles(wood)
        bpy.ops.object.modifier_apply(modifier="collapse")
    # #4669: none in any tree made before it, so their bytes did not move.
    repeated_faces = drop_repeated_faces(wood)
    if repeated_faces > 0:
        report["repeatedFacesDropped"] = repeated_faces

# If the collapse stalls with the wood holding more than half the budget, the
# foliage would be starved, so the wood is THINNED by whole pieces instead,
# the largest kept first -- the trunk and the main limbs -- while they fit its
# share. #617: `tree_small_02`'s branches stall at about 7 800 triangles, which
# is more than its whole 6 000-triangle middle level. No near file reaches this
# (their wood is at most a third of 24 000 or 28 000), so their bytes do not
# move.
def islands_of(bm, faces):
    """Connected pieces of `faces` by shared vertices, in face-index order."""
    parent = {}

    def root(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for face in faces:
        parent.setdefault(face.index, face.index)
    owner = {}
    for face in faces:
        for vert in face.verts:
            other = owner.get(vert.index)
            if other is None:
                owner[vert.index] = face.index
            else:
                a, b = root(face.index), root(other)
                if a != b:
                    parent[a] = b
    pieces = {}
    for face in faces:
        pieces.setdefault(root(face.index), []).append(face)
    return pieces


if wood is not None and triangles(wood) > TARGET_TRIS // 2:
    wood_bm = bmesh.new()
    wood_bm.from_mesh(wood.data)
    wood_bm.faces.ensure_lookup_table()
    pieces = islands_of(wood_bm, list(wood_bm.faces))
    by_size = sorted(pieces, key=lambda key: (-sum(len(f.verts) - 2 for f in pieces[key]), key))
    kept_wood, dropped = 0, []
    for key in by_size:
        size = sum(len(f.verts) - 2 for f in pieces[key])
        if kept_wood + size <= wood_budget:
            kept_wood += size
        else:
            dropped.extend(pieces[key])
    bmesh.ops.delete(wood_bm, geom=dropped, context="FACES_ONLY")
    bmesh.ops.delete(wood_bm, geom=[v for v in wood_bm.verts if not v.link_faces], context="VERTS")
    wood_bm.to_mesh(wood.data)
    wood_bm.free()
    report["woodThinnedByPieces"] = True
wood_tris = triangles(wood) if wood is not None else 0

# --- 3b. a SOLID plant: weld and collapse the whole of it (#4669) -----------------
# Modelled leaves survive a collapse as the wood does: each keeps its place and
# its outline at a few triangles. Welded first, for the wood's reason. A
# collapse does not always reach its ratio, so it is asked for a little under
# and asked again, as the wood is; step 4 then finds every piece inside the
# budget and deletes none, and step 5 stops the run if it is still over.
if SOLID:
    bpy.ops.object.select_all(action="DESELECT")
    plant.select_set(True)
    bpy.context.view_layer.objects.active = plant
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.modifier_add(type="TRIANGULATE")
    bpy.ops.object.modifier_apply(modifier=plant.modifiers[-1].name)
    for _attempt in range(5):
        if triangles(plant) <= TARGET_TRIS:
            break
        modifier = plant.modifiers.new("collapse", "DECIMATE")
        modifier.ratio = 0.97 * TARGET_TRIS / triangles(plant)
        bpy.ops.object.modifier_apply(modifier="collapse")
    report["collapsedWhole"] = True
    repeated_faces = drop_repeated_faces(plant)
    if repeated_faces > 0:
        report["repeatedFacesDropped"] = repeated_faces

# --- 4. thin the foliage to exactly what is left: whole cards, seeded -----------
# A card is a connected island of faces: union-find over shared vertices, in
# face-index order so the islands come out the same every run. The islands are
# shuffled with the seeded generator and kept in that order while they fit, so
# the total can never pass the budget -- a random keep-share could, by chance.
leaf_budget = max(0, TARGET_TRIS - wood_tris)
bm = bmesh.new()
bm.from_mesh(plant.data)
bm.faces.ensure_lookup_table()
leaf_faces = [f for f in bm.faces if f.material_index in foliage_slots]
leaf_tris = sum(len(f.verts) - 2 for f in leaf_faces)
parent = {}


def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x


for face in leaf_faces:
    parent.setdefault(face.index, face.index)
owner = {}
for face in leaf_faces:
    for vert in face.verts:
        other = owner.get(vert.index)
        if other is None:
            owner[vert.index] = face.index
        else:
            a, b = find(face.index), find(other)
            if a != b:
                parent[a] = b
islands = {}
for face in leaf_faces:
    islands.setdefault(find(face.index), []).append(face)
order = sorted(islands)
random.shuffle(order)
kept, survivors, doomed = 0, [], []
for key in order:
    faces = islands[key]
    size = sum(len(f.verts) - 2 for f in faces)
    if kept + size <= leaf_budget:
        survivors.append(faces)
        kept += size
    else:
        doomed.append(faces)
bmesh.ops.delete(bm, geom=[f for faces in doomed for f in faces], context="FACES_ONLY")
keep_share = kept / max(1, leaf_tris)
grow = min(4.0, 1.0 / math.sqrt(max(keep_share, 1e-6)))
for faces in survivors:
    # An ordered de-duplication, not a set: a set of vertices iterates in
    # memory-address order, which moves between runs, and a float sum in a
    # different order is a different centre in the last bit -- enough to fail
    # `--check` on a shrub whose every other step was deterministic.
    verts = list(dict.fromkeys(v for f in faces for v in f.verts))
    centre = sum((v.co for v in verts), Vector()) / len(verts)
    for v in verts:
        v.co = centre + (v.co - centre) * grow
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
bm.to_mesh(plant.data)
bm.free()

# --- 5. join the wood back ---------------------------------------------------------
bpy.ops.object.select_all(action="DESELECT")
plant.select_set(True)
bpy.context.view_layer.objects.active = plant
if wood is not None:
    wood.select_set(True)
    bpy.ops.object.join()
plant = bpy.context.view_layer.objects.active
plant.name = OBJECT
report["triangles"] = triangles(plant)
if report["triangles"] > TARGET_TRIS:
    raise SystemExit(f"{OBJECT}: {report['triangles']} triangles, over the {TARGET_TRIS} asked for")
report["sourceWoodTriangles"] = source_wood
report["sourceFoliageTriangles"] = source_leaves
report["foliageCardsKeptShare"] = keep_share
report["foliageCardGrowth"] = grow

# --- 5b. normals rounded to the plant's own shape (#4669) ---------------------------
def rounded_normal(point):
    """Away from the plant's axis at `point`, leaning no further off level than
    ROUND_LEAN_UP and ROUND_LEAN_DOWN. On the axis itself, straight along x."""
    level = math.hypot(point.x, point.y)
    if level < 1e-6:
        return Vector((1.0, 0.0, 0.0))
    rise = (point.z - height * ROUND_CENTRE) / level
    lean = min(ROUND_LEAN_UP, max(-ROUND_LEAN_DOWN, rise))
    return Vector((point.x / level, point.y / level, lean)).normalized()


if ROUNDED:
    bm = bmesh.new()
    bm.from_mesh(plant.data)
    turned = 0
    for face in bm.faces:
        if face.normal.dot(rounded_normal(face.calc_center_median())) < 0:
            face.normal_flip()
            turned += 1
    bm.to_mesh(plant.data)
    bm.free()
    plant.data.normals_split_custom_set_from_vertices(
        [rounded_normal(vertex.co) for vertex in plant.data.vertices]
    )
    report["facesTurnedOutwards"] = turned

# --- 6. bake ambient occlusion into a colour attribute ---------------------------
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 64
scene.cycles.seed = 430
if scene.world is None:
    scene.world = bpy.data.worlds.new("world")
scene.world.light_settings.distance = 1.5
attribute = plant.data.color_attributes.new("ao", "BYTE_COLOR", "CORNER")
plant.data.color_attributes.active_color = attribute
scene.render.bake.target = "VERTEX_COLORS"
bpy.ops.object.select_all(action="DESELECT")
plant.select_set(True)
bpy.context.view_layer.objects.active = plant
bpy.ops.object.bake(type="AO")
ao = np.empty(len(attribute.data) * 4, dtype=np.float32)
attribute.data.foreach_get("color", ao)
if AO_SHARE < 1.0:
    # #4669: a dense bush keeps a share of what the bake found. ⚠️ Only where a
    # share is asked for: a plant made before it is written exactly as baked.
    report["meanBakedOcclusion"] = float(ao.reshape(-1, 4)[:, 0].mean()) if len(ao) else 1.0
    kept = ao.reshape(-1, 4)
    kept[:, :3] = 1.0 - AO_SHARE * (1.0 - kept[:, :3])
    attribute.data.foreach_set("color", kept.ravel())
    plant.data.update()
    ao = kept.ravel()
report["meanAmbientOcclusion"] = float(ao.reshape(-1, 4)[:, 0].mean()) if len(ao) else 1.0

# --- 6b. the scan's own cut-out, and one material to read it (#4669) ---------------
if CUT_OUT is not None:
    readers = []
    for slot in plant.material_slots:
        shader = next(n for n in slot.material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        base = shader.inputs["Base Color"].links
        node = base[0].from_node if base else None
        if node is None or node.type != "TEX_IMAGE" or node.image is None:
            raise SystemExit(f"{OBJECT}: {slot.material.name} reads no colour map to cut out")
        readers.append((slot.material, shader, node))
    atlases = sorted({bpy.path.abspath(node.image.filepath) for _, _, node in readers})
    if len(atlases) != 1:
        raise SystemExit(f"{OBJECT}: one cut-out, and its materials read {atlases}")
    material, shader, node = readers[0]
    whole = node.image
    atlas_name = whole.name
    width, height = whole.size
    opacity = bpy.data.images.load(CUT_OUT)
    if tuple(opacity.size) != (width, height):
        raise SystemExit(f"{OBJECT}: the cut-out is {tuple(opacity.size)} and the colour map {(width, height)}")
    rgba = np.empty(width * height * 4, dtype=np.float32)
    whole.pixels.foreach_get(rgba)
    mask = np.empty(width * height * 4, dtype=np.float32)
    opacity.pixels.foreach_get(mask)
    rgba = rgba.reshape(height, width, 4)
    rgba[:, :, 3] = mask.reshape(height, width, 4)[:, :, 0]
    solid = rgba[:, :, 3] >= 0.5
    report["cutOutOpaqueShare"] = float(solid.mean())
    # What the map cuts away is BLACK in the colour map, and a smaller mip
    # level averages a leaf's edge with it: a bush forty metres off was drawn
    # with a black rim round every leaf. So the colour is bled outwards from
    # each leaf, CUT_OUT_BLEED texels of it, and what is further than that from
    # any leaf takes the mean colour of what is kept.
    colour = rgba[:, :, :3]
    kept_mean = colour[solid].mean(axis=0)
    for _ in range(CUT_OUT_BLEED):
        total = np.zeros_like(colour)
        count = np.zeros(solid.shape, dtype=np.float32)
        for step, axis in ((1, 0), (-1, 0), (1, 1), (-1, 1)):
            total += np.roll(colour * solid[:, :, None], step, axis=axis)
            count += np.roll(solid, step, axis=axis)
        grown = ~solid & (count > 0)
        colour[grown] = total[grown] / count[grown][:, None]
        solid = solid | grown
    colour[~solid] = kept_mean
    # The whole polygons, one material: every material read the one atlas.
    for polygon in plant.data.polygons:
        polygon.material_index = 0
    for index in range(len(plant.material_slots) - 1, 0, -1):
        plant.data.materials.pop(index=index)
    for other, _, _ in readers[1:]:
        bpy.data.materials.remove(other)
    for image in [i for i in bpy.data.images if bpy.path.abspath(i.filepath) == atlases[0]]:
        if image != whole:
            bpy.data.images.remove(image)
    whole.name = atlas_name + "_whole"
    cut = bpy.data.images.new(atlas_name, width, height, alpha=True)
    cut.alpha_mode = "STRAIGHT"
    cut.pixels.foreach_set(rgba.ravel())
    # A file, as `process_generated_tree.py` writes its atlas.
    cut.filepath_raw = os.path.join(os.path.dirname(OUT_REPORT), f"{OBJECT}-{atlas_name}.png")
    cut.file_format = "PNG"
    cut.save()
    node.image = cut
    bpy.data.images.remove(whole)
    bpy.data.images.remove(opacity)
    material.node_tree.links.new(node.outputs["Alpha"], shader.inputs["Alpha"])
    material.blend_method = "BLEND"

# --- 7. materials: drop the packed maps, wire the occlusion in, shrink images ---
def prune_material(material):
    """Removes the occlusion link the importer makes, then every node nothing
    reads, until none is left -- so the roughness/metalness/occlusion image is
    not exported and the report counts only what ships."""
    nodes, links = material.node_tree.nodes, material.node_tree.links
    for node in nodes:
        for socket in node.inputs:
            if socket.name == "Occlusion":
                for link in list(socket.links):
                    links.remove(link)
    changed = True
    while changed:
        changed = False
        for node in list(nodes):
            if node.type in ("OUTPUT_MATERIAL", "BSDF_PRINCIPLED"):
                continue
            if not any(output.links for output in node.outputs):
                nodes.remove(node)
                changed = True


for slot in plant.material_slots:
    material = slot.material
    if material is None or not material.use_nodes:
        continue
    nodes, links = material.node_tree.nodes, material.node_tree.links
    shader = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    if shader is None:
        continue
    for name in ("Roughness", "Metallic"):
        for link in list(shader.inputs[name].links):
            links.remove(link)
    shader.inputs["Roughness"].default_value = 0.85
    shader.inputs["Metallic"].default_value = 0.0
    # glTF carries COLOR_0 into the material only when a node reads it.
    colour = nodes.new("ShaderNodeVertexColor")
    colour.layer_name = "ao"
    multiply = nodes.new("ShaderNodeMix")
    multiply.data_type = "RGBA"
    multiply.blend_type = "MULTIPLY"
    multiply.inputs["Factor"].default_value = 1.0
    base = shader.inputs["Base Color"]
    if base.links:
        links.new(base.links[0].from_socket, multiply.inputs["A"])
    else:
        multiply.inputs["A"].default_value = base.default_value
    links.new(colour.outputs["Color"], multiply.inputs["B"])
    links.new(multiply.outputs["Result"], base)
    prune_material(material)

shipped_images = []
for image in bpy.data.images:
    if image.users == 0 or image.size[0] == 0:
        continue
    side = max(image.size[0], image.size[1])
    if side > TEXTURE_PIXELS:
        factor = TEXTURE_PIXELS / side
        image.scale(max(1, round(image.size[0] * factor)), max(1, round(image.size[1] * factor)))
    shipped_images.append([image.name, image.size[0], image.size[1]])
report["images"] = sorted(shipped_images) if WANT_MAPS else []
report["materials"] = len(plant.material_slots)

# --- 8. export -------------------------------------------------------------------
bpy.ops.object.select_all(action="DESELECT")
plant.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format="GLB",
    use_selection=True,
    export_vertex_color="ACTIVE",
    export_all_vertex_colors=False,
    # "NONE" keeps each material, its name, factors and texture coordinates,
    # and writes no image: the runtime pairs a middle part with the near
    # file's part of the same material name and wears its maps (#617).
    export_image_format="AUTO" if WANT_MAPS else "NONE",
    export_jpeg_quality=85,
    export_extras=True,
    export_yup=True,
)

with open(OUT_REPORT, "w") as handle:
    json.dump(report, handle, indent=2, sort_keys=True)
print("REPORT", json.dumps(report, sort_keys=True))
