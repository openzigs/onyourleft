# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The realistic rider: MakeHuman's CC0 base mesh in an athletic build, rigged
with its own default skeleton and weights, dressed in the On Your Left house
kit, under a helmet and glasses, cut down for a phone -- #369, #430, #623.

Run by `process-assets.ts`, never by hand:

    Blender -b --factory-startup --python process_rider.py -- \
        <makehuman-dir> <out.glb> <report.json> <target-tris> <texture-pixels> \
        <colour.png> <normal.png> <orm.png> <system-assets-dir> <mark.png> <crash.json>

or, for the FEMALE rider (#2839), the same run with the body's name before
the triangles -- `... <report.json> female <target-tris> ...`. A run with no
name builds the rider every run before #2839 built, to the byte:

or, for the pack's rider (#2485, the bake half of #681):

    Blender -b --factory-startup --python process_rider.py -- \
        <makehuman-dir> <out.glb> <report.json> lod <target-tris> <vat.bin> <pose.json>

MakeHuman is not needed and not run: the files it ships its assets in are
plain text -- `base.obj` (the mesh, with its helper geometry), the skeleton
`default.mhskel` (JSON; a joint is the mean of a list of helper vertices), the
weights `default_weights.mhw` (JSON; bone -> [[vertex, weight]]) and each
`.target` (a vertex index and an offset a line) -- and all of them index the
SAME vertex list, which is why the OBJ is parsed here rather than imported:
Blender's importer renumbers vertices.

What it does:

1. Parse the OBJ: every vertex, and the faces of the `body` group only (the
   `helper-*` and `joint-*` groups are scaffolding).
2. BUILD (#623): apply MakeHuman's own macro targets, weighted by MakeHuman's
   own macro arithmetic, for BUILD below -- an athletic, lean build. The
   helper vertices move with the body, so the joints do too.
3. Build the joints from `default.mhskel`, and REDUCE the skeleton from 163
   bones (fingers, toes, face, twist bones) to the KEEP set a pedalling rider
   needs. A dropped bone's weights go to its nearest kept ancestor, so no
   vertex loses its influence. Draw each bare foot out into a shoe (#2504).
4. Keep the full-resolution body (HIGH) for the bakes; decimate a copy (LOW)
   to what is left of <target-tris> once the helmet and glasses are paid for.
   ⚠️ Smooth-shaded: until #623 every face was flat, which drew a faceted body
   and split every vertex three ways (26 986 vertices for 8 998 triangles).
5. Build the helmet and glasses (#623) round the head's own vertices, and an
   eyeball in each socket (#2495) -- one mesh, one draw call among three
   riders, as the sphere cap was.
6. Bake, with Cycles on ONE thread (`process_tree.py` says why), from HIGH onto
   LOW's texture coordinates: a tangent-space NORMAL map, and AMBIENT
   OCCLUSION with the helmet in the scene.
7. Draw the house kit onto LOW's texture coordinates from `rider_kit.py`'s
   numbers: a colour map, and an occlusion/roughness/kit map (three's own
   channel order: occlusion R, roughness G, and in B how much of the kit's
   main colour a texel is -- premultiplied, with the colour map black there). The skin
   is MakeHuman's CC0 skin's detail on the tone the rider already had; the
   brows are MakeHuman's CC0 eyebrow, laid onto the skin through its own
   `.mhclo` fit. The skin round each eye stays flat: the eyes are balls in the
   helmet's mesh (#2495), not paint.
8. Add the kit's relief and the riding pose's creases (seams, the zip, the
   straps, the pockets, the chamois, the folds at hip, knee, elbow and
   shoulder) to the baked normal map, and write the three maps as PNGs for
   `encode-ktx2.ts`.
9. Close the hands round the hoods (#2839, section `grip`) -- after the bakes,
   so the maps are the open hand's -- and export a skinned GLB in MakeHuman's
   rest pose, the helmet beside the body, the body naming its fingertips in
   its `extras`. The female body (#2839) also has her figure's targets in
   step 2 and her hair in step 5's mesh.
10. THE CRASH CLIP (#2493): read the GLB back, pose its skeleton at each of
   `rider_crash.py`'s moments -- since #3022 the fall AND the get-back-on --
   from the riding joints and #2475's timeline in
   <crash.json> (`rider-crash.ts`), exactly as the pack's phases are posed, and
   write the poses into it as one animation, `crash` -- each kept bone's
   rotation and the root's position, in the file's own node frames.

THE PACK (#2485): with `lod`, steps 1 to 5 run as above with a cheaper helmet
and the body cut to what it leaves of <target-tris>; there is no bake and no
kit drawn -- the pack wears the rider's three maps at its own MakeHuman texture
coordinates. Then the body and the helmet (skinned wholly to the head) are
exported, read back out of the GLB, and posed at every crank angle
<pose.json> holds -- the joints `rider-pack.ts` reads off `bicycle.ts`, aimed
at as `three-renderer.ts` section RealisticRiderBelt aims them -- into the
vertex-animation texture `rider-pack.ts` states the layout of.

The rider itself is NOT posed onto the bicycle here. That is done at runtime by
`src/game/three-renderer.ts` section RealisticRiderBelt, which aims each kept
bone at the joint positions `src/game/bicycle.ts` section `riderJoints`
derives -- the hips on the saddle, the hands on the hoods, and each knee and
foot from `legBones(crankAngle)`. One source for where a leg is, rather than a
pose baked here that `bicycle.ts` could drift from; and the legs therefore turn
exactly when the HUD shows a cadence, which is #349's rule.
The crash clip (step 10) is the one pose made here, for a Delivery crash only,
and it is made FROM those joints: it starts on the riding pose, and since
#3022's get-back-on ends on it half a turn of the cranks on, where a bicycle
that fell to the right holds them.

ADR 0026 D-5: the inputs are pinned by `inputs.lock.json` (MakeHuman at one
commit, MakeHuman's CC0 system assets pack by its archive's digest) and the
tool by `sources.ts` section PINNED_BLENDER.
"""

import json
import math
import os
import struct
import sys
import zlib

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

# The kit's numbers, beside this file. ⚠️ No bytecode: Python would otherwise
# leave a `__pycache__` beside them, a binary `ASSET001` rightly refuses.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rider_kit as KIT  # noqa: E402
import rider_crash as CRASH_KIT  # noqa: E402

args = sys.argv[sys.argv.index("--") + 1 :]
MH_DIR, OUT_GLB, OUT_REPORT = args[:3]
# #2839: which body this run builds -- an optional word before everything
# else. Absent, it is the rider every run before #2839 built, so the recipes
# that name none reproduce their committed bytes.
BODY = "male"
if args[3] in ("female", "male"):
    BODY = args.pop(3)
# #2485: the pack's rider, and its vertex-animation texture.
LOD = args[3] == "lod"
if LOD:
    TARGET_TRIS = int(args[4])
    VAT_OUT = os.path.join(os.path.dirname(OUT_GLB), args[5])
    POSE_JSON = args[6]
else:
    TARGET_TRIS = int(args[3])
    PIXELS = int(args[4])
    COLOUR_PNG, NORMAL_PNG, ORM_PNG = (os.path.join(os.path.dirname(OUT_GLB), name) for name in args[5:8])
    SYSTEM_DIR = args[8]
    MARK_PNG = args[9]
    # #2493: the riding pose and #2475's timeline the crash clip is made on.
    CRASH_JSON = args[10]
# MakeHuman's unit is the decimetre.
UNIT = 0.1

# The bones a rider on a bicycle is posed with, and their parents in the
# reduced skeleton. Everything else merges into its nearest kept ancestor.
KEEP = [
    "root",
    "spine05", "spine04", "spine03", "spine02", "spine01",
    "neck01", "head",
    "clavicle.L", "upperarm01.L", "lowerarm01.L", "wrist.L",
    "clavicle.R", "upperarm01.R", "lowerarm01.R", "wrist.R",
    "pelvis.L", "upperleg01.L", "lowerleg01.L", "foot.L",
    "pelvis.R", "upperleg01.R", "lowerleg01.R", "foot.R",
]

# --- 2's numbers: the build ---------------------------------------------------
# MakeHuman's macro sliders, 0 to 1. Gender, age and the three ethnic mixes are
# MakeHuman's OWN defaults (50 %, 25 years, a third each), unchanged: they are
# who the rider is, which is the owner's to rule on, and #623 rules only on the
# build. Muscle is raised from MakeHuman's 50 % and weight lowered from its
# 50 %: an athletic, lean build.
#
# #2839, the owner's ruling of 2026-11-18: a rider may choose a FEMALE body.
# `male` is the build above, unchanged to the last digit -- it is the rider
# everybody had, the issue records that it reads as male, and "keep today's
# look until they choose" is kept exactly by not moving it. `female` is
# MakeHuman's gender slider at its female end (0 %), with the same age and
# ethnic mix, athletic and lean: muscle above MakeHuman's 50 % and weight
# below it, each a little nearer the middle than the male build's, which at
# the female end of the slider reads as a bodybuilder rather than a cyclist.
# Both use only the targets `sources.ts` section RIDER_BUILD_TARGETS fetches.
#
# #2839's second round (screenshots of 2026-11-19: she "reads as a slimmer
# version of the same rider, not as a woman"): the female body also takes
# MakeHuman's breast sliders and a few of its shape targets, `rider_kit.py`'s
# FIGURE numbers -- see `macro_targets`. The male build takes none of them.
BUILDS = {
    "male": {"gender": 0.5, "muscle": 0.85, "weight": 0.25},
    "female": {"gender": 0.0, "muscle": 0.7, "weight": 0.3},
}
BUILD = BUILDS[BODY]
ETHNIC = ("african", "asian", "caucasian")


def macro_targets():
    """(file, weight) for every macro target, by MakeHuman's own arithmetic.

    `apps/humanmodifier.py` at the pinned commit: a universal target's weight
    is the product of its gender, age, muscle and weight values; an ethnic
    target's is its ethnic share times its gender and age values. Age 25 is
    MakeHuman's "young" at a value of 1, and a slider at 50 % is "average" at
    a value of 1.
    """
    gender = {"female": 1 - BUILD["gender"], "male": BUILD["gender"]}
    muscle = BUILD["muscle"]
    weight = BUILD["weight"]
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
        for ethnic in ETHNIC:
            out.append((f"{ethnic}-{sex}-young.target", g / len(ETHNIC)))
    if BODY == "female":
        # #2839's second round: her figure (`rider_kit.py`). A breast target's
        # weight is its gender, age, muscle and weight values, as above, times
        # its cup's and its firmness's -- `apps/human.py` §`_setBreastSizeVals`
        # and §`_setBreastFirmnessVals`; the average cup at the average
        # firmness is the base mesh, and MakeHuman has no file for it.
        for m, mv in muscles.items():
            for w, wv in weights.items():
                for cup, cv in slider_levels(KIT.BREAST_SIZE, "cup").items():
                    for firm, fv in slider_levels(KIT.BREAST_FIRMNESS, "firmness").items():
                        if (cup, firm) != ("averagecup", "averagefirmness"):
                            out.append((
                                f"breast/female-young-{m}-{w}-{cup}-{firm}.target",
                                gender["female"] * mv * wv * cv * fv,
                            ))
        out.extend((f"{name}.target", share) for name, share in KIT.FIGURE_TARGETS)
    return [(name, value) for name, value in out if value > 0]


def slider_levels(value, unit):
    """A MakeHuman breast slider's three levels, by its own arithmetic."""
    high = max(0.0, value * 2 - 1)
    low = max(0.0, 1 - value * 2)
    return {f"min{unit}": low, f"average{unit}": 1 - max(high, low), f"max{unit}": high}


# The helmet's shell: rings from the crown to the rim, segments round it. The
# pack's (#2485) is coarser, with no vents, straps or frame: 64 triangles of
# its 2 000, seen from metres away.
HELMET_RINGS, HELMET_SEGMENTS = (3, 10) if LOD else (7, 22)
# How much further the shell's back comes down below its widest ring, as a
# share of how far it came down before -- twice as far (the owner's ruling of 2026-11-12).
DROP = 1.0


def mh(path):
    return os.path.join(MH_DIR, path)


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# --- 1. parse the OBJ ---------------------------------------------------------
raw, uvs, faces, groups = [], [], [], {}
group = None
with open(mh("base.obj")) as handle:
    for line in handle:
        if line.startswith("v "):
            raw.append([float(value) for value in line.split()[1:4]])
        elif line.startswith("vt "):
            uvs.append(tuple(float(v) for v in line.split()[1:3]))
        elif line.startswith("g "):
            group = line.split()[1]
        elif line.startswith("f "):
            corners = [c.split("/") for c in line.split()[1:]]
            vertices = [int(c[0]) - 1 for c in corners]
            groups.setdefault(group, set()).update(vertices)
            if group == "body":
                faces.append(
                    (vertices, [int(c[1]) - 1 if len(c) > 1 and c[1] else None for c in corners])
                )

# --- 2. the build -------------------------------------------------------------
applied = []
for name, value in macro_targets():
    with open(mh(os.path.join("targets", name))) as handle:
        for line in handle:
            if line.startswith("#") or not line.strip():
                continue
            index, dx, dy, dz = line.split()
            point = raw[int(index)]
            point[0] += value * float(dx)
            point[1] += value * float(dy)
            point[2] += value * float(dz)
    applied.append([name, round(value, 6)])

# MakeHuman is Y-up, facing +Z; Blender is Z-up. (x, y, z) -> (x, -z, y).
positions = [Vector((x * UNIT, -z * UNIT, y * UNIT)) for x, y, z in raw]


def centre_of(vertices):
    return sum((positions[i] for i in vertices), Vector()) / len(vertices)


# The texture coordinates each vertex of the body has.
vertex_uv = {}
for vertices, uv_indices in faces:
    for vertex, uv_index in zip(vertices, uv_indices):
        if uv_index is not None:
            vertex_uv.setdefault(vertex, set()).add(uvs[uv_index])

# --- 3. the skeleton, reduced -------------------------------------------------
skeleton = json.load(open(mh("default.mhskel")))
bones = skeleton["bones"]


def joint(name):
    indices = skeleton["joints"][name]
    return sum((positions[i] for i in indices), Vector()) / len(indices)


def kept_ancestor(name):
    while name is not None and name not in KEEP:
        name = bones[name]["parent"]
    return name


# --- 3 (continued). shoes, not toes (#2504) -----------------------------------
# MakeHuman's foot is bare, and painting it dark drew five toes in black socks.
# A cycling shoe is one smooth last: the foot's vertices below the ankle are
# drawn out onto the convex hull of that foot -- which closes the gaps between
# the toes and fills the arch into a flat sole -- and stood off it by the
# upper's thickness, fading to nothing at the ankle (`rider_kit.py`). Each
# vertex is carried out to the hull along the line from the foot's own axis,
# heel to toes. Carried straight out, the two walls of a gap between toes land
# crossed over each other, which the decimated shoe drew as dark creases, so
# the toe box's vertices are then relaxed over the hull: each moved to its
# neighbours' middle and carried back out, until the gaps are spanned by an
# even skin. Before HIGH is copied, so the bakes see the shoe and not the
# toes; only the body's own vertices move, so no joint does.
neighbours = {}
for vertices, _ in faces:
    for at, vertex in enumerate(vertices):
        for other in (vertices[at - 1], vertices[(at + 1) % len(vertices)]):
            neighbours.setdefault(vertex, set()).add(other)
# The left shoe is made, and the right is its mirror image vertex for vertex:
# the body is symmetric, and two hulls made apart differ in their last bits,
# which the decimator turned into two feet cut differently.
body_vertices = sorted(groups["body"])
ankle_z = joint(bones["foot.L"]["head"]).z
foot = [i for i in body_vertices if positions[i].z < ankle_z and positions[i].x > 0]
at_position = {tuple(round(c, 6) for c in positions[i]): i for i in body_vertices}
twin = {i: at_position[(round(-positions[i].x, 6), round(positions[i].y, 6), round(positions[i].z, 6))] for i in foot}
if len(set(twin.values())) != sum(1 for i in body_vertices if positions[i].z < ankle_z and positions[i].x < 0):
    raise RuntimeError("the feet are not mirror images: no right shoe can mirror the left")
hull = bmesh.new()
for i in foot:
    hull.verts.new(positions[i])
bmesh.ops.convex_hull(hull, input=hull.verts[:])
tree = BVHTree.FromBMesh(hull)
toe_y = min(positions[i].y for i in foot)
heel_y = max(positions[i].y for i in foot)
heel = centre_of([i for i in foot if positions[i].y > heel_y - 0.03])
toes = centre_of([i for i in foot if positions[i].y < toe_y + 0.03])
axis = toes - heel


def out_to_hull(point):
    """Where the line from the foot's axis out through `point` leaves the hull, and its normal."""
    u = min(1.0, max(0.0, (point - heel).dot(axis) / axis.length_squared))
    inside = heel + axis * u
    on, normal, _, _ = tree.ray_cast(inside, point - inside)
    return (on, normal if normal.dot(on - inside) > 0 else -normal) if on is not None else (point, None)


on_hull = {i: out_to_hull(positions[i]) for i in foot}
toe_box = [i for i in foot if (positions[i] - heel).dot(axis) / axis.length_squared > KIT.SHOE_TOE_BOX]
for _ in range(KIT.SHOE_RELAX):
    on_hull.update({
        i: out_to_hull(sum((on_hull.get(j, (positions[j],))[0] for j in sorted(neighbours[i])), Vector())
                       / len(neighbours[i]))
        for i in toe_box
    })
for i in foot:
    on, normal = on_hull[i]
    if normal is None:
        continue
    t = min(1.0, (ankle_z - positions[i].z) / KIT.SHOE_BLEND)
    point = positions[i]
    positions[i] = point + (on + normal * KIT.SHOE_THICKNESS - point) * (t * t * (3 - 2 * t))
    positions[twin[i]] = Vector((-positions[i].x, positions[i].y, positions[i].z))
hull.free()


mesh = bpy.data.meshes.new("rider")
mesh.from_pydata([tuple(p) for p in positions], [], [f[0] for f in faces])
uv_layer = mesh.uv_layers.new(name="uv")
loop = 0
for _, uv_indices in faces:
    for index in uv_indices:
        if index is not None:
            uv_layer.data[loop].uv = uvs[index]
        loop += 1
for polygon in mesh.polygons:
    polygon.use_smooth = True
body = bpy.data.objects.new("rider", mesh)
scene.collection.objects.link(body)

armature_data = bpy.data.armatures.new("skeleton")
armature = bpy.data.objects.new("skeleton", armature_data)
scene.collection.objects.link(armature)
bpy.context.view_layer.objects.active = armature
bpy.ops.object.mode_set(mode="EDIT")
edit = {}
for name in KEEP:
    bone = armature_data.edit_bones.new(name)
    bone.head = joint(bones[name]["head"])
    bone.tail = joint(bones[name]["tail"])
    if (bone.tail - bone.head).length < 1e-4:
        bone.tail = bone.head + Vector((0, 0, 0.05))
    edit[name] = bone
for name in KEEP:
    parent = kept_ancestor(bones[name]["parent"])
    if parent is not None:
        edit[name].parent = edit[parent]
HEAD = {name: edit[name].head.copy() for name in KEEP}
bpy.ops.object.mode_set(mode="OBJECT")

# --- weights, merged into the kept set ---------------------------------------
weights = json.load(open(mh("default_weights.mhw")))["weights"]
merged = {}
for bone_name, pairs in weights.items():
    target = kept_ancestor(bone_name) or "root"
    table = merged.setdefault(target, {})
    for vertex, weight in pairs:
        table[vertex] = table.get(vertex, 0.0) + weight
dominant = {}
for bone_name in KEEP:
    vertex_group = body.vertex_groups.new(name=bone_name)
    for vertex, weight in sorted(merged.get(bone_name, {}).items()):
        vertex_group.add([vertex], min(1.0, weight), "REPLACE")
        if weight > dominant.get(vertex, ("", -1.0))[1]:
            dominant[vertex] = (bone_name, weight)

# --- 4. drop the helpers; HIGH for the bakes ----------------------------------
bm = bmesh.new()
bm.from_mesh(body.data)
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
bmesh.ops.triangulate(bm, faces=bm.faces[:])
bm.to_mesh(body.data)
bm.free()
source_tris = len(body.data.polygons)
high = body.copy()
high.data = body.data.copy()
high.name = "rider-high"
high.vertex_groups.clear()
scene.collection.objects.link(high)

# --- 5. the helmet and the glasses -------------------------------------------
# Built round the head's own vertices, in the rest pose, and exported as one
# mesh beside the body: the renderer carries it on the head bone.
head_vertices = [v for v in groups["body"] if dominant.get(v, ("",))[0] == "head"]
eye_l = centre_of(groups["helper-l-eye"])
eye_r = centre_of(groups["helper-r-eye"])
eye_mid = (eye_l + eye_r) / 2
eye_radius = max((positions[i] - eye_l).length for i in groups["helper-l-eye"])
top = max(positions[i].z for i in head_vertices)
skull = [positions[i] for i in head_vertices if positions[i].z > eye_mid.z - 0.01]
skull_front = min(p.y for p in skull)
skull_back = max(p.y for p in skull)
skull_half_width = max(abs(p.x) for p in skull)
# The shell: clear of the skull by CLEARANCE all round, its crown over the top
# of the head. #2504: seated SEAT lower than it was -- the crown closer to the
# head, and the rim lower at the sides and the back -- with the front of the
# rim where it was, over the brows.
CLEARANCE = 0.015
SEAT = 0.006
centre = Vector((0.0, (skull_front + skull_back) / 2 + 0.006, eye_mid.z + 0.022 - SEAT))
radius = Vector((
    skull_half_width + CLEARANCE,
    (skull_back - skull_front) / 2 + CLEARANCE,
    top - centre.z + CLEARANCE - SEAT,
))

SHELL = (0.86, 0.86, 0.86)
STRAP = (0.02, 0.02, 0.022)
# #2504: a smoked lens, blue-led so it reads as glass and not as a strap. The
# owner's ruling of 2026-11-12: (0.010, 0.016, 0.034) was a blue-black that
# read as flat black, lit under the helmet's brim and tone-mapped; a dark
# grey, its blue a little over its red, reads as smoked glass and still hides
# the eyes, the lens being opaque.
LENS = (0.074, 0.084, 0.114)
FRAME = (0.03, 0.03, 0.032)
# A vent's floor and walls: the helmet's inside, a mid grey.
VENT = (0.09, 0.09, 0.095)
helmet_vertices, helmet_faces, helmet_colours = [], [], []


def add_quad(corners, colour, facing=None):
    """One quad. With `facing`, its corners are put in the order whose front --
    the side three draws, back faces being culled -- turns towards `facing`
    (#2504: the lenses faced the eyes and were culled from the front)."""
    if facing is not None:
        a, b, c = (Vector(corner) for corner in corners[:3])
        if (b - a).cross(c - a).dot(facing) < 0:
            corners = corners[::-1]
    start = len(helmet_vertices)
    helmet_vertices.extend(tuple(c) for c in corners)
    helmet_colours.extend([colour] * 4)
    helmet_faces.append((start, start + 1, start + 2, start + 3))


def shell_point(ring, segment):
    """A point of the shell: `ring` from the crown, `segment` round from the front."""
    around = 2 * math.pi * segment / HELMET_SEGMENTS
    back = 0.5 - 0.5 * math.cos(around)  # 0 at the front, 1 at the back
    # The rim: over the brows at the front, down to the nape at the back.
    rim = math.radians(85 + 37 * back ** 1.4)
    down = rim * ring / HELMET_RINGS
    # A road helmet's tail: longer behind.
    stretch = 1 + 0.12 * back ** 2
    # The owner's ruling of 2026-11-12: the back rim stopped at the skull's
    # base, high above the nape. Below the shell's widest ring the back is
    # drawn down by DROP again, so the tail comes down over the top of the neck
    # with the outline seen from above unchanged; the front, where back is 0,
    # not at all.
    height = math.cos(down)
    if height < 0:
        height *= 1 + DROP * back ** 10
    return centre + Vector((
        radius.x * math.sin(down) * math.sin(around),
        -radius.y * stretch * math.sin(down) * math.cos(around),
        radius.z * height,
    ))


def is_vent(ring, segment):
    """Four rows of slots over the crown, running front to back, each row the
    mirror of the other side's (segment k's mirror is HELMET_SEGMENTS - 1 - k).

    The owner's ruling of 2026-11-12: the right side's rows were 17 and 20, a
    segment nearer the middle than the left's 2 and 5 mirrored, and 20's floor
    lay under the crown's highest point -- the scalp came up through it, a
    speck at the top centre seen from the front. That vent is closed and the
    rows mirrored."""
    return not LOD and ring in (1, 2, 4) and segment in (2, 5, 16, 19)


# #2504: a vent was a hole, and the scalp showed through it. Each is now a
# slot VENT_DEPTH deep, its floor and four walls the helmet's inside.
VENT_DEPTH = 0.006


def sunk(point):
    out = point - centre
    return centre + out * (1 - VENT_DEPTH / out.length)


for ring in range(HELMET_RINGS):
    for segment in range(HELMET_SEGMENTS):
        corners = (
            shell_point(ring, segment),
            shell_point(ring + 1, segment),
            shell_point(ring + 1, segment + 1),
            shell_point(ring, segment + 1),
        )
        if not is_vent(ring, segment):
            add_quad(corners, SHELL)
            continue
        floor = tuple(sunk(corner) for corner in corners)
        middle = sum(corners, Vector()) / 4
        add_quad(floor, VENT, facing=middle - centre)
        for at in range(4):
            a, b = corners[at], corners[(at + 1) % 4]
            add_quad((a, b, sunk(b), sunk(a)), VENT, facing=middle - (a + b) / 2)

# #2504: the straps and the glasses' arms lie ON the head. They were straight
# bars between points the skull's widest extent (the ears) placed, so they
# floated beside the jaw and the temple. Each is now a ribbon through points
# laid onto the full-resolution body's skin and stood off it by `lift`.
skin = BVHTree.FromObject(high, bpy.context.evaluated_depsgraph_get())


def on_skin(point, lift):
    """The skin's nearest point to `point`, stood off it by `lift`, and its normal."""
    on, normal, _, _ = skin.find_nearest(point)
    return on + normal * lift, normal


def ribbon(start, end, steps, half_width, lift, colour, keep_start=False):
    """A ribbon from `start` to `end` along the skin, `steps` quads, facing out of it.

    With `keep_start`, the first point stays where it is: a strap leaves the
    helmet's rim, which stands off the head."""
    points, normals = [], []
    for step in range(steps + 1):
        point = start.lerp(end, step / steps)
        if keep_start and step == 0:
            points.append(point)
            normals.append(on_skin(point, 0.0)[1])
        else:
            at, normal = on_skin(point, lift)
            points.append(at)
            normals.append(normal)
    across = []
    for at in range(steps + 1):
        along = points[min(at + 1, steps)] - points[max(at - 1, 0)]
        across.append(along.cross(normals[at]).normalized() * half_width)
    for at in range(steps):
        add_quad(
            (points[at] - across[at], points[at + 1] - across[at + 1],
             points[at + 1] + across[at + 1], points[at] + across[at]),
            colour,
            facing=normals[at] + normals[at + 1],
        )


# The ear: the head's vertices at the eyes' height that stand out past the
# cranium above it. A strap passes in front of it and behind it to meet under
# its lobe; the glasses' arm runs along the temple to its root.
cranium_half_width = max(abs(p.x) for p in skull if p.z > eye_mid.z + 0.02)
ear = [p for p in skull if abs(p.x) > cranium_half_width and abs(p.z - eye_mid.z) < 0.03]
ear_front = min(p.y for p in ear)
ear_back = max(p.y for p in ear)
STRAP_HALF_WIDTH, STRAP_LIFT, STRAP_STEPS = 0.005, 0.003, 6
ARM_HALF_WIDTH, ARM_LIFT, ARM_STEPS = 0.0028, 0.003, 5

# The straps: from the rim before and behind each ear, meeting under it, and
# on under the chin.
chin = Vector((0.0, skull_front + 0.02, eye_mid.z - 0.13))
for side in () if LOD else (1, -1):
    under_ear = on_skin(
        Vector((side * cranium_half_width, (ear_front + ear_back) / 2, eye_mid.z - 0.06)), 0.0
    )[0]
    for segment in ((4.0, 7.5) if side > 0 else (18.0, 14.5)):
        rim = shell_point(HELMET_RINGS, segment)
        ribbon(rim, under_ear, STRAP_STEPS, STRAP_HALF_WIDTH, STRAP_LIFT, STRAP, keep_start=True)
    ribbon(under_ear, chin, STRAP_STEPS, STRAP_HALF_WIDTH, STRAP_LIFT, STRAP)

# The glasses: a curved lens before each eye, a bridge, and an arm to each ear.
# #2504: every lens quad faces forward, so it is drawn from the front and not
# culled, and the eyes do not show through.
LENS_OUT = 0.019
FORWARD = Vector((0, -1, 0))
for side, eye in ((1, eye_l), (-1, eye_r)):
    front = eye + Vector((0, -eye_radius - LENS_OUT, 0))
    columns, rows = (1, 1) if LOD else (5, 3)
    width, lens_height = 0.05, 0.032
    grid = []
    for row in range(rows + 1):
        line = []
        for column in range(columns + 1):
            s = column / columns - 0.5
            t = row / rows - 0.5
            # Wrapped round the face: the outer edge swept back.
            x = front.x + side * s * width
            y = front.y + (s + 0.5) ** 2 * 0.022 + t * t * 0.006
            # An oval: the corners drawn in.
            z = front.z + t * lens_height * math.sqrt(max(0.0, 1 - (1.6 * s) ** 4))
            line.append(Vector((x, y, z)))
        grid.append(line)
    for row in range(rows):
        for column in range(columns):
            quad = (grid[row][column], grid[row + 1][column], grid[row + 1][column + 1], grid[row][column + 1])
            add_quad(quad, LENS, facing=FORWARD)
    if LOD:
        continue
    outer = grid[rows // 2][columns]
    root = Vector((side * cranium_half_width, ear_front, outer.z + 0.004))
    ribbon(outer, root, ARM_STEPS, ARM_HALF_WIDTH, ARM_LIFT, FRAME, keep_start=True)
if not LOD:
    bridge_l = eye_l + Vector((-0.026, -eye_radius - LENS_OUT, 0.008))
    bridge_r = eye_r + Vector((0.026, -eye_radius - LENS_OUT, 0.008))
    up = Vector((0, 0, 0.003))
    add_quad((bridge_r - up, bridge_l - up, bridge_l + up, bridge_r + up), FRAME, facing=FORWARD)

# The eyes (#2495): an eyeball in each socket, in this mesh, so they ride the
# head bone with the helmet and cost no draw call. Each is the front of a
# sphere at MakeHuman's own eye -- the centre and radius of its CC0 eye helper,
# looking along its own eye bone -- drawn in bands from `rider_kit.py`'s
# numbers: the pupil, the iris to its darker rim, and the white. A band's
# vertices are its own, so each edge between colours is crisp, and every normal
# is the sphere's own, so no edge shows in the shading. The pack (#2485) keeps
# the flat eyes: its rider is seen from metres away, behind dark lenses.
eye_normals = {}
eye_tris = 0
for side, eye_helper, eye_bone in (
    () if LOD else ((1, "helper-l-eye", "eye.L"), (-1, "helper-r-eye", "eye.R"))
):
    middle = centre_of(groups[eye_helper])
    ball = max((positions[i] - middle).length for i in groups[eye_helper])
    gaze = (joint(bones[eye_bone]["tail"]) - joint(bones[eye_bone]["head"])).normalized()
    # Two directions across the gaze, so a ring is drawn round it.
    across = gaze.cross(Vector((0, 0, 1))).normalized()
    upward = across.cross(gaze).normalized()

    def on_ball(angle, segment):
        """A point of the ball `angle` degrees off the gaze, `segment` round it."""
        polar = math.radians(angle)
        around = 2 * math.pi * segment / KIT.EYE_SEGMENTS
        return (
            gaze * math.cos(polar)
            + (across * math.cos(around) + upward * math.sin(around)) * math.sin(polar)
        )

    for inner, outer, inner_colour, outer_colour in KIT.EYE_BANDS:
        start = len(helmet_vertices)
        rings = []
        for angle, colour in ((inner, inner_colour), (outer, outer_colour)):
            ring = []
            for segment in range(1 if angle == 0 else KIT.EYE_SEGMENTS):
                direction = on_ball(angle, segment)
                ring.append(len(helmet_vertices))
                eye_normals[len(helmet_vertices)] = direction
                helmet_vertices.append(tuple(middle + direction * ball))
                helmet_colours.append(colour)
            rings.append(ring)
        near, far = rings
        for segment in range(KIT.EYE_SEGMENTS):
            following = (segment + 1) % KIT.EYE_SEGMENTS
            if len(near) == 1:
                # Wound outwards: `across`, `upward` and the gaze are left-handed.
                helmet_faces.append((near[0], far[following], far[segment]))
                eye_tris += 1
            else:
                helmet_faces.append((near[segment], near[following], far[following], far[segment]))
                eye_tris += 2

# #2839's second round: the female rider's HAIR -- a low ponytail out from
# under the back of the helmet, and a band of hair under its rim between the
# straps -- in this mesh, on the head bone, as the eyes are: no draw call. The
# ponytail is a tube laid down the back of the neck, its centre the skin's
# nearest point stood off by its own radius and a gap, so it lies ON the neck
# and the upper back rather than through them; it starts under the rim, so no
# part of it comes out through the shell. `rider-gear.test.ts` holds both.
hair_tris = 0
if BODY == "female" and not LOD:
    back = HELMET_SEGMENTS / 2
    # The band: under the rim, a segment of it a ribbon.
    first, last = KIT.HAIR_BAND_SEGMENTS
    for step in range(round(last - first)):
        ends = [shell_point(HELMET_RINGS, first + step + k) - Vector((0, 0, KIT.HAIR_BAND_BELOW_RIM)) for k in (0, 1)]
        ribbon(ends[0], ends[1], 2, KIT.HAIR_BAND_HALF_WIDTH, KIT.HAIR_BAND_LIFT, KIT.HAIR)
        hair_tris += 4
    rim_back = shell_point(HELMET_RINGS, back)
    tie = Vector((0.0, rim_back.y, rim_back.z - 0.004))
    profile = KIT.PONYTAIL_PROFILE

    def ponytail_radius(t):
        for (t0, r0), (t1, r1) in zip(profile, profile[1:]):
            if t <= t1:
                share = (t - t0) / (t1 - t0)
                return r0 + (r1 - r0) * (share * share * (3 - 2 * share))
        return profile[-1][1]

    centres, radii = [], []
    for ring in range(KIT.PONYTAIL_RINGS + 1):
        t = ring / KIT.PONYTAIL_RINGS
        on, normal = on_skin(tie + Vector((0, 0, -KIT.PONYTAIL_LENGTH * t)), 0.0)
        radius_here = ponytail_radius(t)
        centres.append(on + normal * (radius_here + KIT.PONYTAIL_STAND_OFF * min(1.0, 0.35 + t)))
        radii.append(radius_here)
    rings = []
    for ring, centre_here in enumerate(centres):
        along_tail = (centres[min(ring + 1, len(centres) - 1)] - centres[max(ring - 1, 0)]).normalized()
        side = Vector((1, 0, 0))
        side = (side - along_tail * side.dot(along_tail)).normalized()
        out = along_tail.cross(side)
        indices = []
        for segment in range(KIT.PONYTAIL_SEGMENTS):
            around = 2 * math.pi * segment / KIT.PONYTAIL_SEGMENTS
            indices.append(len(helmet_vertices))
            helmet_vertices.append(tuple(centre_here + (side * math.cos(around) + out * math.sin(around)) * radii[ring]))
            helmet_colours.append(KIT.HAIR)
        rings.append(indices)

    def outward_face(corners, outward):
        """A face wound so its front -- the side three draws -- turns towards `outward`."""
        a, b, c = (Vector(helmet_vertices[i]) for i in corners[:3])
        return tuple(corners) if (b - a).cross(c - a).dot(outward) >= 0 else tuple(corners[::-1])

    for ring in range(KIT.PONYTAIL_RINGS):
        for segment in range(KIT.PONYTAIL_SEGMENTS):
            following = (segment + 1) % KIT.PONYTAIL_SEGMENTS
            quad = (rings[ring][segment], rings[ring][following], rings[ring + 1][following], rings[ring + 1][segment])
            middle = sum((Vector(helmet_vertices[i]) for i in quad), Vector()) / 4
            helmet_faces.append(outward_face(quad, middle - (centres[ring] + centres[ring + 1]) / 2))
            hair_tris += 2
    # Each end closed: the tie, under the rim, and the tip.
    for ring, away in ((0, centres[0] - centres[1]), (KIT.PONYTAIL_RINGS, centres[-1] - centres[-2])):
        cap = len(helmet_vertices)
        helmet_vertices.append(tuple(centres[ring] + away.normalized() * radii[ring] * 0.5))
        helmet_colours.append(KIT.HAIR)
        for segment in range(KIT.PONYTAIL_SEGMENTS):
            following = (segment + 1) % KIT.PONYTAIL_SEGMENTS
            helmet_faces.append(outward_face((rings[ring][segment], rings[ring][following], cap), away))
            hair_tris += 1

helmet_mesh = bpy.data.meshes.new("helmet")
helmet_mesh.from_pydata(helmet_vertices, [], helmet_faces)
for polygon in helmet_mesh.polygons:
    polygon.use_smooth = True
helmet_paint = helmet_mesh.color_attributes.new("paint", "BYTE_COLOR", "POINT")
for index, colour in enumerate(helmet_colours):
    helmet_paint.data[index].color = (*colour, 1.0)
helmet_mesh.color_attributes.active_color = helmet_paint
bm = bmesh.new()
bm.from_mesh(helmet_mesh)
bmesh.ops.triangulate(bm, faces=bm.faces[:])
bm.to_mesh(helmet_mesh)
bm.free()
if eye_normals:
    # The eyes' normals are the ball's; the helmet's stay what they were.
    helmet_mesh.normals_split_custom_set_from_vertices(
        [eye_normals.get(index, normal.vector) for index, normal in enumerate(helmet_mesh.vertex_normals)]
    )
helmet = bpy.data.objects.new("helmet", helmet_mesh)
scene.collection.objects.link(helmet)
helmet_tris = len(helmet_mesh.polygons)

# --- 4 (continued). LOW: the body decimated to what the helmet leaves ---------
body_budget = TARGET_TRIS - helmet_tris
bpy.ops.object.select_all(action="DESELECT")
bpy.context.view_layer.objects.active = body
body.select_set(True)
if source_tris > body_budget:
    decimate = body.modifiers.new("collapse", "DECIMATE")
    decimate.ratio = body_budget / source_tris
    decimate.use_symmetry = True
    decimate.symmetry_axis = "X"
    bpy.ops.object.modifier_apply(modifier="collapse")
body_tris = len(body.data.polygons)
if body_tris + helmet_tris > TARGET_TRIS:
    raise RuntimeError(f"the rider is {body_tris} + {helmet_tris} triangles, over {TARGET_TRIS}")


# --- the grip (#2839, the owner's ruling of 2026-11-18) -----------------------
# The hands held the hoods with their fingers splayed open: MakeHuman's rest
# hand is open, and the reduced skeleton keeps no finger bone to close it. So
# the fingers are closed HERE, in the rest pose, by MakeHuman's own finger
# bones and weights: each finger turned towards its palm at its three joints by
# `rider_kit.py`'s GRIP numbers, the thumb by less, every vertex moved by its own
# weights (linear blend skinning, as a renderer would). The palm's side is the
# side the thumb's tip is on. It is done to the CUT body, after the bakes, so
# the three maps stay the bytes they were: each of its vertices takes the move
# of the full body's nearest vertex. The renderer then puts that hand's middle
# on the hood (`RealisticRiderBelt`), and `realistic-textures.test.ts` reads
# the fingertips back round the hood through the belt.
def grip(target):
    """Closes the hands of `target`'s mesh round the hoods; returns the furthest
    a vertex moved, and where each fingertip is: (side, finger, rest point)."""
    mh_weights = json.load(open(mh("default_weights.mhw")))["weights"]
    moves = {}
    for side in "LR":
        s = f".{side}"

        def head_of(name):
            return joint(bones[name + s]["head"])

        def tail_of(name):
            return joint(bones[name + s]["tail"])

        reach = sum((tail_of(f"finger{f}-1") - head_of(f"finger{f}-1") for f in range(2, 6)), Vector())
        across = head_of("finger2-1") - head_of("finger5-1")
        palm = reach.cross(across).normalized()
        if (tail_of("finger1-3") - head_of("finger2-1")).dot(palm) < 0:
            palm = -palm
        for finger in range(1, 6):
            angles = KIT.GRIP_THUMB if finger == 1 else KIT.GRIP_FINGER
            # About the axis that turns the finger's own line towards the palm.
            axis = (tail_of(f"finger{finger}-1") - head_of(f"finger{finger}-1")).cross(palm).normalized()
            chain = np.eye(4)
            for knuckle, angle in enumerate(angles, start=1):
                name = f"finger{finger}-{knuckle}"
                pivot = head_of(name)
                turn = np.array(
                    Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(angle), 4, axis) @ Matrix.Translation(-pivot)
                )
                chain = chain @ turn
                moves[name + s] = chain.copy()
    # Each vertex of the full body: its weights' blend of the finger bones'
    # moves, and of standing still for the rest of its weight.
    blended = {}
    for name, move in moves.items():
        for vertex, weight in mh_weights.get(name, []):
            blended.setdefault(vertex, np.zeros((4, 4)))
            blended[vertex] += weight * (move - np.eye(4))
    finder = KDTree(len(groups["body"]))
    for vertex in groups["body"]:
        finder.insert(positions[vertex], vertex)
    finder.balance()
    # Then each forearm turned about its own line, palm towards the hood: the
    # renderer aims a hand by the least turn from its rest pose, which leaves
    # MakeHuman's palm facing the bicycle's middle, and fingers closed towards
    # it closed on air. The turn grows from nothing at the elbow to all of it
    # at the wrist, as a forearm turns, and is shared by each vertex's weight
    # on the forearm and the wrist. The right arm is the left's mirror image.
    roll = math.radians(KIT.GRIP_ROLL)
    elbow_at, wrist_at = HEAD["lowerarm01.L"], HEAD["wrist.L"]
    forearm = (wrist_at - elbow_at).normalized()
    forearm_length = (wrist_at - elbow_at).length
    index_of = {group.name: group.index for group in target.vertex_groups}
    arm_groups = {
        side: {index_of[f"lowerarm01.{side}"], index_of[f"wrist.{side}"]} for side in "LR"
    }

    def rolled(point, share):
        mirror = 1 if point[0] > 0 else -1
        local = Vector((point[0] * mirror, point[1], point[2]))
        t = min(1.0, max(0.0, (local - elbow_at).dot(forearm) / forearm_length))
        turned = elbow_at + Matrix.Rotation(roll * share * t * t * (3 - 2 * t), 3, forearm) @ (local - elbow_at)
        return np.array([turned.x * mirror, turned.y, turned.z, 1.0])

    wrist_group = {side: index_of[f"wrist.{side}"] for side in "LR"}

    def hand_of(vertex):
        """The side whose wrist is this vertex's heaviest bone -- the renderer's hand -- or None."""
        if not vertex.groups:
            return None
        heaviest = max(vertex.groups, key=lambda element: element.weight).group
        return next((side for side, group in wrist_group.items() if group == heaviest), None)

    def middles(points):
        """Each hand's middle, as `RealisticRiderBelt` §`handMiddle` measures it."""
        found = {}
        for side in "LR":
            chosen = [points[v.index] for v in target.data.vertices if hand_of(v) == side]
            found[side] = sum(chosen, np.zeros(4)) / len(chosen)
        return found

    open_points = [np.array([*vertex.co, 1.0]) for vertex in target.data.vertices]
    closed = []
    nearest_of = []
    for vertex in target.data.vertices:
        _, nearest, _ = finder.find(vertex.co)
        nearest_of.append(nearest)
        change = blended.get(nearest)
        before = open_points[vertex.index]
        after = before if change is None else before + change @ before
        side = "L" if vertex.co.x > 0 else "R"
        share = sum(element.weight for element in vertex.groups if element.group in arm_groups[side])
        if share > 0:
            after = rolled(after, share)
        closed.append(after)
    # A closed hand's middle is nearer its wrist than an open one's, and the
    # renderer puts that middle on the grip and the wrist behind it by that
    # reach: at the hoods the arm is already nearly straight, and could not
    # reach the wrist that much further on -- the hand stopped 1 to 1.5 cm short
    # of its hood. So each hand is carried back to where its middle was: by all
    # of the difference for a vertex the wrist carries most, and by its wrist
    # weight's share for the forearm's vertices round it. The arm reaches as far
    # as it did before #2839, and the closed hand sits where the open one did.
    was, now = middles(open_points), middles(closed)
    furthest = 0.0
    for vertex in target.data.vertices:
        side = "L" if vertex.co.x > 0 else "R"
        carried = 1.0 if hand_of(vertex) == side else sum(
            element.weight for element in vertex.groups if element.group == wrist_group[side]
        )
        after = closed[vertex.index] + carried * (was[side] - now[side])
        furthest = max(furthest, float(np.linalg.norm(after - open_points[vertex.index])))
        vertex.co = Vector(after[:3])
    target.data.update()
    # Where each fingertip went -- MakeHuman's own fingertip joint (the end of
    # each finger's last bone), carried by the same moves, the roll and the
    # carry back that every vertex of its hand took -- as the cut body's
    # nearest vertex: what `realistic-textures.test.ts` holds to the hood.
    finder = KDTree(len(target.data.vertices))
    for vertex in target.data.vertices:
        finder.insert(vertex.co, vertex.index)
    finder.balance()
    tips = []
    for side in "LR":
        carry = (was[side] - now[side])[:3]
        for finger in range(1, 6):
            name = f"finger{finger}-3.{side}"
            tip = moves[name] @ np.array([*joint(bones[name]["tail"]), 1.0])
            at, _, _ = finder.find(Vector(rolled(tip, 1.0)[:3] + carry))
            tips.append((side, finger, at))
    # Review 5975483536: the tips were once named without the carry back, and
    # the "middle" and "ring" were one ring-finger point 3 mm apart. So each
    # named tip is held, here, to its finger's own end -- of the cut body's
    # vertices whose nearest full-body vertex MakeHuman weights heaviest to
    # that finger's bones, the one furthest from the wrist in the open rest
    # pose -- and each hand's five to being apart.
    heaviest = {}
    for name, pairs in mh_weights.items():
        for vertex, weight in pairs:
            if weight > heaviest.get(vertex, ("", 0.0))[1]:
                heaviest[vertex] = (name, weight)
    named = {(side, finger): Vector(at) for side, finger, at in tips}
    for side in "LR":
        wrist = Vector(joint(bones[f"wrist.{side}"]["head"]))
        for finger in range(1, 6):
            members = [
                index
                for index, nearest in enumerate(nearest_of)
                if heaviest.get(nearest, ("", 0.0))[0].startswith(f"finger{finger}-")
                and heaviest[nearest][0].endswith(f".{side}")
            ]
            if not members:
                raise RuntimeError(f"no vertex of the cut body is on finger {finger}.{side}")
            end = max(members, key=lambda index: (Vector(open_points[index][:3]) - wrist).length)
            off = (target.data.vertices[end].co - named[(side, finger)]).length
            if off > KIT.TIP_FROM_END:
                raise RuntimeError(
                    f"the named tip of finger {finger}.{side} is {off:.4f} m from its finger's end, "
                    f"over {KIT.TIP_FROM_END}"
                )
        for first in range(1, 6):
            for second in range(first + 1, 6):
                apart = (named[(side, first)] - named[(side, second)]).length
                if apart < KIT.TIPS_APART:
                    raise RuntimeError(
                        f"the named tips of fingers {first} and {second}.{side} are {apart:.4f} m apart, "
                        f"under {KIT.TIPS_APART}"
                    )
    return round(furthest, 4), tips

# --- reading an exported GLB back, and posing its skeleton -------------------
# Shared by THE PACK (#2485), which poses the body at every crank angle into
# its vertex-animation texture, and by the rider's crash clip (#2493, step 10),
# which poses it at each moment of a crash.

COMPONENTS = {5121: "<u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read_glb(path):
    """A GLB's JSON document and its binary chunk."""
    with open(path, "rb") as handle:
        glb = handle.read()
    document, binary, at = None, None, 12
    while at + 8 <= len(glb):
        length, kind = struct.unpack_from("<II", glb, at)
        chunk = glb[at + 8 : at + 8 + length]
        if kind == 0x4E4F534A:
            document = json.loads(chunk)
        elif kind == 0x004E4942:
            binary = chunk
        at += 8 + length + (-length % 4)
    return document, binary


def read_accessor(document, binary, index):
    accessor = document["accessors"][index]
    view = document["bufferViews"][accessor["bufferView"]]
    kind = np.dtype(COMPONENTS[accessor["componentType"]])
    width = WIDTH[accessor["type"]]
    if view.get("byteStride", kind.itemsize * width) != kind.itemsize * width:
        raise RuntimeError("the exporter interleaved an accessor")
    values = np.frombuffer(
        binary,
        dtype=kind,
        count=accessor["count"] * width,
        offset=view.get("byteOffset", 0) + accessor.get("byteOffset", 0),
    ).reshape(accessor["count"], width)
    values = values.astype(np.float64)
    if accessor.get("normalized"):
        values /= np.iinfo(kind).max
    return values


def skinned_vertices(document, binary, mesh_names):
    """Every vertex of the named meshes, primitive by primitive in the file's
    order: rest positions, normals, and each one's four bones (as `KEEP`
    indices) and weights."""
    rest_parts, normal_parts, joint_parts, weight_parts = [], [], [], []
    for mesh_index, gltf_mesh in enumerate(document["meshes"]):
        node = next(n for n in document["nodes"] if n.get("mesh") == mesh_index)
        if node["name"] not in mesh_names:
            continue
        names = [document["nodes"][j]["name"] for j in document["skins"][node["skin"]]["joints"]]
        bone_of = np.array([KEEP.index(name) for name in names])
        for primitive in gltf_mesh["primitives"]:
            attributes = primitive["attributes"]
            rest_parts.append(read_accessor(document, binary, attributes["POSITION"]))
            normal_parts.append(read_accessor(document, binary, attributes["NORMAL"]))
            joint_parts.append(bone_of[read_accessor(document, binary, attributes["JOINTS_0"]).astype(int)])
            weight_parts.append(read_accessor(document, binary, attributes["WEIGHTS_0"]))
    return (
        np.concatenate(rest_parts),
        np.concatenate(normal_parts),
        np.concatenate(joint_parts),
        np.concatenate(weight_parts),
    )


def rotation(axis, angle):
    """A turn by `angle` about `axis`, right-handed -- three's `setFromAxisAngle`."""
    x, y, z = axis / np.linalg.norm(axis)
    c, s, k = math.cos(angle), math.sin(angle), 1 - math.cos(angle)
    return np.array([
        [c + x * x * k, x * y * k - z * s, x * z * k + y * s],
        [y * x * k + z * s, c + y * y * k, y * z * k - x * s],
        [z * x * k - y * s, z * y * k + x * s, c + z * z * k],
    ])


def between(a, b):
    """The least turn taking direction `a` to `b` -- three's `setFromUnitVectors`."""
    a = a / np.linalg.norm(a)
    b = b / np.linalg.norm(b)
    cross = np.cross(a, b)
    sine = np.linalg.norm(cross)
    if sine < 1e-12:
        if a @ b > 0:
            return np.eye(3)
        raise RuntimeError("a bone asked to turn right round")
    return rotation(cross, math.atan2(sine, float(np.clip(a @ b, -1, 1))))


def two_bone_joint(root, target, upper, lower, pole):
    """`three-renderer.ts` section twoBoneJoint, line for line."""
    reach = target - root
    full = max(float(np.linalg.norm(reach)), 1e-6)
    distance = min(full, upper + lower - 1e-4)
    along = reach / full
    cosine = min(1.0, max(-1.0, (upper * upper + distance * distance - lower * lower) / (2 * upper * distance)))
    bend = pole - (pole @ along) * along
    bend_length = float(np.linalg.norm(bend))
    bend = np.array([0.0, 0.0, 1.0]) if bend_length < 1e-9 else bend / bend_length
    sine = math.sqrt(1 - cosine * cosine)
    return root + upper * (cosine * along + sine * bend)


def part_of(turn, share):
    """`share` of the way along a turn, about its own axis (#3022)."""
    angle = math.acos(min(1.0, max(-1.0, (np.trace(turn) - 1) / 2)))
    if angle < 1e-9:
        return np.eye(3)
    axis = np.array([turn[2, 1] - turn[1, 2], turn[0, 2] - turn[2, 0], turn[1, 0] - turn[0, 1]])
    if np.linalg.norm(axis) < 1e-9:
        raise RuntimeError("a foot asked to turn half way round")
    return rotation(axis, share * angle)


ACROSS = np.array([1.0, 0.0, 0.0])
FORWARD = np.array([0.0, 0.0, 1.0])


class Poser:
    """The kept skeleton in the GLB's frame (Blender's (x, y, z) is glTF's
    (x, z, -y)), scaled as `RealisticRiderBelt` scales the body -- its rest leg
    stretched to `leg`, `bicycle.ts`' thigh and shin -- and each bone's turn
    and shift from the rest pose, in the bicycle's frame."""

    def __init__(self, leg, rest, joints, weights):
        self.index = {name: index for index, name in enumerate(KEEP)}
        unscaled = np.array([(HEAD[name].x, HEAD[name].z, -HEAD[name].y) for name in KEEP])
        rest_leg = np.linalg.norm(
            unscaled[self.index["upperleg01.L"]] - unscaled[self.index["lowerleg01.L"]]
        ) + np.linalg.norm(unscaled[self.index["lowerleg01.L"]] - unscaled[self.index["foot.L"]])
        self.scale = leg / rest_leg
        self.J = unscaled * self.scale
        self.rest = rest * self.scale
        parent_of = {name: kept_ancestor(bones[name]["parent"]) for name in KEEP}

        def descends(name, ancestor):
            while name is not None:
                if name == ancestor:
                    return True
                name = parent_of[name]
            return False

        self.beneath = {name: [self.index[k] for k in KEEP if descends(k, name)] for name in KEEP}
        # Each hand, as `RealisticRiderBelt` measures it off the rest pose: the
        # middle of the vertices whose heaviest weight is the wrist, and which
        # way that is from the wrist.
        heaviest = joints[np.arange(len(self.rest)), np.argmax(weights, axis=1)]
        self.hand_reach, self.hand_along = [], []
        for side in "LR":
            wrist_index = self.index[f"wrist.{side}"]
            offset = self.rest[heaviest == wrist_index].mean(axis=0) - self.J[wrist_index]
            self.hand_reach.append(float(np.linalg.norm(offset)))
            self.hand_along.append(offset / np.linalg.norm(offset))
        self.turns = np.zeros((len(KEEP), 3, 3))
        self.shifts = np.zeros((len(KEEP), 3))

    def at(self, name):
        """Where a bone's head is now."""
        index = self.index[name]
        return self.turns[index] @ self.J[index] + self.shifts[index]

    def turn(self, name, by, pivot):
        """Turns a bone and everything under it about `pivot`."""
        for index in self.beneath[name]:
            self.turns[index] = by @ self.turns[index]
            self.shifts[index] = by @ (self.shifts[index] - pivot) + pivot

    def aim(self, name, child, direction):
        """`RealisticRiderBelt`'s aim: the bone turned so `child`'s head lies along `direction`."""
        head = self.at(name)
        self.turn(name, between(self.at(child) - head, direction), head)

    def span(self, a, b):
        return float(np.linalg.norm(self.at(a) - self.at(b)))

    def pose(
        self, hips, shoulders, grip, foot, stance, nod, elbows=None, knees=None, upright=0.0, planted=(0.0, 0.0),
        hands=(None, None), legs=(None, None),
    ):
        """Every bone posed onto the joints, as `RealisticRiderBelt` poses the
        rider: the hips on `hips`, the back at `shoulders`, the head turned by
        `nod` (half at the neck, half at the head), each hand's middle on its
        `grip` along its own line and each foot on its `foot` -- index 0 the
        `+X` (`.L`) side. Returns how far short of a foot the legs fell.

        #2505: a crash moment may name the way each elbow and each knee bends
        (`elbows`, `knees`), which the riding stance's would otherwise decide
        -- on a bicycle on its side, the stance's elbow bends into the road.

        #3022: a moment written above the road names how far the body is first
        stood back up from the bicycle's lean (`upright`, radians), about the
        bicycle's long axis at the hips, so that a body aimed upright or bent
        forward beside a bicycle on its side faces along the road and is not
        twisted round its spine by the shortest turn from lying on its side;
        and how far each foot is `planted` on the road (left then right, a
        share), turned that far towards flat on it as it stands in the rest
        pose -- a foot otherwise keeps its rest turn from its shin, and a bent
        knee points its toes into the road;
        and, for a hand that holds the bicycle somewhere other than a grip, the
        way it points from its wrist (`hands`, a direction or None for the
        stance's own, along the grip);
        and, for a leg that is not put on its foot, the way its thigh and its
        shin point (`legs`, two directions or None): the knee and the foot are
        where those put them, and `foot` is not read for it. A leg folded
        until its foot is beside its hip has no steady knee to solve for."""
        self.turns[:] = np.eye(3)
        self.shifts[:] = 0.0
        shortfall = 0.0
        # The whole body, moved so its hips sit on the saddle.
        self.shifts += hips - (self.at("upperleg01.L") + self.at("upperleg01.R")) / 2
        # #3022: stood back up from the bicycle's lean, about the hips.
        stood = rotation(FORWARD, -upright)
        if upright != 0:
            self.turn("root", stood, hips)
        # The back, from the hips towards the shoulders.
        self.aim("spine05", "neck01", shoulders - hips)
        # The head, turned: half at the neck, half at the head -- about the
        # body's own across, stood up with it.
        if nod != 0:
            for name in ("neck01", "head"):
                self.turn(name, rotation(stood @ ACROSS, nod), self.at(name))
        for index, side in enumerate("LR"):
            sign = 1 if index == 0 else -1
            # The arm: shoulder to the wrist behind the grip, on the hand's line.
            shoulder = self.at(f"upperarm01.{side}")
            upper = self.span(f"upperarm01.{side}", f"lowerarm01.{side}")
            fore = self.span(f"lowerarm01.{side}", f"wrist.{side}")
            along = np.array([0.0, -math.sin(stance["handDown"]), math.cos(stance["handDown"])])
            if hands[index] is not None:
                along = np.array(hands[index]) / np.linalg.norm(hands[index])
            wrist = grip[index] - along * self.hand_reach[index]
            out = stance["elbowOut"]
            pole = np.array([
                sign * math.sin(out),
                -math.cos(out) * math.cos(stance["elbowBack"]),
                -math.cos(out) * math.sin(stance["elbowBack"]),
            ]) if elbows is None else np.array(elbows[index])
            elbow = two_bone_joint(shoulder, wrist, upper, fore, pole)
            self.aim(f"upperarm01.{side}", f"lowerarm01.{side}", elbow - shoulder)
            self.aim(f"lowerarm01.{side}", f"wrist.{side}", wrist - elbow)
            hand_now = self.turns[self.index[f"wrist.{side}"]] @ self.hand_along[index]
            self.turn(f"wrist.{side}", between(hand_now, along), self.at(f"wrist.{side}"))
            # The leg: hip to the pedal, the knee forward.
            hip = self.at(f"upperleg01.{side}")
            thigh = self.span(f"upperleg01.{side}", f"lowerleg01.{side}")
            shin = self.span(f"lowerleg01.{side}", f"foot.{side}")
            if legs[index] is None:
                onto = foot[index]
                knee = two_bone_joint(hip, onto, thigh, shin, FORWARD if knees is None else np.array(knees[index]))
            else:
                knee = hip + thigh * legs[index][0]
                onto = knee + shin * legs[index][1]
            self.aim(f"upperleg01.{side}", f"lowerleg01.{side}", knee - hip)
            self.aim(f"lowerleg01.{side}", f"foot.{side}", onto - knee)
            shortfall = max(shortfall, float(np.linalg.norm(self.at(f"foot.{side}") - onto)))
            flat = planted[index]
            if flat > 0:
                ankle = self.at(f"foot.{side}")
                self.turn(f"foot.{side}", part_of(stood @ self.turns[self.index[f"foot.{side}"]].T, flat), ankle)
        return shortfall

    def legs(self):
        """The way each leg's thigh and shin point as posed, left then right."""
        ways = []
        for side in "LR":
            hip, knee, foot = (self.at(f"{name}.{side}") for name in ("upperleg01", "lowerleg01", "foot"))
            ways.append(((knee - hip) / np.linalg.norm(knee - hip), (foot - knee) / np.linalg.norm(foot - knee)))
        return ways


def point(joint):
    return np.array([joint["x"], joint["y"], joint["z"]])


# --- THE PACK (#2485): exported, read back, posed at every phase, baked ------
# The rest of this script is the rider's own bake; the pack wears its maps.
if LOD:
    POSE = json.load(open(POSE_JSON))
    bpy.data.objects.remove(high, do_unlink=True)
    # #2839: the pack's rider holds the hoods as the rider does.
    grip(body)
    # Both meshes skinned: the body by its own weights, the helmet wholly by
    # the head -- the bone `RealisticRiderBelt` carries the rider's helmet on.
    helmet.vertex_groups.new(name="head").add(list(range(len(helmet_mesh.vertices))), 1.0, "REPLACE")
    for skinned in (body, helmet):
        skinned.parent = armature
        skinned.modifiers.new("skin", "ARMATURE").object = armature
    bpy.ops.object.select_all(action="DESELECT")
    for chosen in (body, armature, helmet):
        chosen.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        use_selection=True,
        export_skins=True,
        export_animations=False,
        export_vertex_color="ACTIVE",
        export_tangents=False,
        export_image_format="NONE",
        export_yup=True,
    )

    # Read back what the exporter WROTE -- its vertex order, its four weights
    # a vertex -- because that is what a renderer draws and skins, and the
    # texture's columns have to be the file's vertices, not Blender's.
    document, binary = read_glb(OUT_GLB)
    rest, rest_normals, joints, weights = skinned_vertices(document, binary, ("rider", "helmet"))
    VERTICES = len(rest)
    if VERTICES >= 1 << 16:
        raise RuntimeError(f"{VERTICES} vertices: the moving list is uint16")

    poser = Poser(POSE["leg"], rest, joints, weights)
    scale = poser.scale
    rest = poser.rest
    stance = POSE["stance"]
    PHASES = len(POSE["phases"])
    samples = np.zeros((PHASES, VERTICES, 6))
    shortfall = 0.0
    for phase_index, phase in enumerate(POSE["phases"]):
        shortfall = max(shortfall, poser.pose(
            point(phase["hips"]),
            point(phase["shoulders"]),
            [point(each) for each in phase["grip"]],
            [point(each) for each in phase["foot"]],
            stance,
            stance["headPitch"] / 2,
        ))
        turns, shifts = poser.turns, poser.shifts
        # Skinned as a renderer skins: each vertex by its four weights.
        posed = np.zeros((VERTICES, 3))
        normals = np.zeros((VERTICES, 3))
        for slot in range(4):
            bone = joints[:, slot]
            weight = weights[:, slot : slot + 1]
            posed += weight * (np.einsum("vij,vj->vi", turns[bone], rest) + shifts[bone])
            normals += weight * np.einsum("vij,vj->vi", turns[bone], rest_normals)
        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
        samples[phase_index, :, :3] = posed
        samples[phase_index, :, 3:] = normals

    # Half floats; a vertex MOVES if any phase's bits differ from phase 0's.
    halves = samples.astype("<f2")
    bits = halves.view("<u2")
    moving = np.nonzero((bits != bits[0]).any(axis=(0, 2)))[0]
    with open(VAT_OUT, "wb") as handle:
        handle.write(b"OYLV" + struct.pack("<III", VERTICES, PHASES, len(moving)))
        handle.write(halves[0].tobytes())
        handle.write(moving.astype("<u2").tobytes())
        handle.write(np.ascontiguousarray(halves[:, moving]).tobytes())
    with open(OUT_REPORT, "w") as handle:
        json.dump(
            {
                "build": BUILD,
                "targets": applied,
                "bones": len(KEEP),
                "sourceTriangles": source_tris,
                "bodyTriangles": body_tris,
                "helmetTriangles": helmet_tris,
                "triangles": body_tris + helmet_tris,
                "vertices": VERTICES,
                "moving": int(len(moving)),
                "phases": PHASES,
                "scale": round(float(scale), 6),
                "ankleShortfallMetres": round(shortfall, 5),
                "vatBytes": os.path.getsize(VAT_OUT),
            },
            handle,
            indent=2,
        )
    print("REPORT", open(OUT_REPORT).read())
    # ⚠️ Blender ends here, with a clean exit: everything below is the rider's.
    sys.exit(0)

# --- 6. bake the normal map and the occlusion, HIGH onto LOW -----------------
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
# ⚠️ ONE thread, no adaptive sampling, a fixed seed: `process_tree.py` says why.
scene.render.threads_mode = "FIXED"
scene.render.threads = 1
scene.cycles.use_adaptive_sampling = False
scene.cycles.use_denoising = False
scene.cycles.seed = 623
scene.world = bpy.data.worlds.new("bake")
# How far the occlusion looks: a hand's breadth, so a crease reads and the far
# side of the body does not.
scene.world.light_settings.distance = 0.12


def bake_image(name):
    image = bpy.data.images.new(name, PIXELS, PIXELS, alpha=False, float_buffer=True)
    image.colorspace_settings.name = "Non-Color"
    return image


material = bpy.data.materials.new("rider")
material.use_nodes = True
body.data.materials.append(material)
target = material.node_tree.nodes.new("ShaderNodeTexImage")
material.node_tree.nodes.active = target
high.data.materials.clear()
high.data.materials.append(bpy.data.materials.new("rider-high"))

bpy.ops.object.select_all(action="DESELECT")
high.select_set(True)
body.select_set(True)
bpy.context.view_layer.objects.active = body
bake = scene.render.bake
bake.use_selected_to_active = True
bake.cage_extrusion = 0.012
bake.max_ray_distance = 0.03
bake.margin = 8
bake.margin_type = "EXTEND"
bake.target = "IMAGE_TEXTURES"

normal_image = bake_image("normal")
target.image = normal_image
scene.cycles.samples = 1
bake.normal_space = "TANGENT"
bpy.ops.object.bake(type="NORMAL")

occlusion_image = bake_image("occlusion")
target.image = occlusion_image
scene.cycles.samples = 64
bpy.ops.object.bake(type="AO")


def pixels_of(image):
    array = np.empty(PIXELS * PIXELS * 4, dtype=np.float32)
    image.pixels.foreach_get(array)
    return array.reshape(PIXELS, PIXELS, 4).astype(np.float64)


baked_normal = pixels_of(normal_image)[..., :3] * 2 - 1
baked_occlusion = pixels_of(occlusion_image)[..., 0]

# --- 7. rasterise LOW's texture coordinates ----------------------------------
# Row 0 is v = 0 -- Blender's own image order -- and flipped only when written.
low_mesh = body.data
low_mesh.calc_loop_triangles()
uv_data = low_mesh.uv_layers["uv"].data
LIMBS = {
    "head": ("head", "neck01"),
    "torso": ("root", "spine05", "spine04", "spine03", "spine02", "spine01",
              "pelvis.L", "pelvis.R", "clavicle.L", "clavicle.R"),
    "upperarm.L": ("upperarm01.L",), "upperarm.R": ("upperarm01.R",),
    "forearm.L": ("lowerarm01.L", "wrist.L"), "forearm.R": ("lowerarm01.R", "wrist.R"),
    "thigh.L": ("upperleg01.L",), "thigh.R": ("upperleg01.R",),
    "shin.L": ("lowerleg01.L",), "shin.R": ("lowerleg01.R",),
    "foot.L": ("foot.L",), "foot.R": ("foot.R",),
}
LIMB_NAMES = list(LIMBS)
group_names = {g.index: g.name for g in body.vertex_groups}
limb_of_bone = {bone: LIMB_NAMES.index(limb) for limb, owned in LIMBS.items() for bone in owned}
vertex_limb = np.zeros((len(low_mesh.vertices), len(LIMB_NAMES)))
for vertex in low_mesh.vertices:
    for element in vertex.groups:
        vertex_limb[vertex.index, limb_of_bone[group_names[element.group]]] += element.weight
vertex_position = np.array([tuple(v.co) for v in low_mesh.vertices])

covered = np.zeros((PIXELS, PIXELS), dtype=bool)
texel_position = np.zeros((PIXELS, PIXELS, 3))
texel_limb = np.zeros((PIXELS, PIXELS, len(LIMB_NAMES)))
# Metres per unit of texture coordinate along u and along v, and their
# directions in 3-D, per texel.
texel_scale = np.ones((PIXELS, PIXELS, 2))
texel_u_axis = np.zeros((PIXELS, PIXELS, 3))
texel_v_axis = np.zeros((PIXELS, PIXELS, 3))


def rasterise(corners):
    """The texels whose centres a triangle (in texel units) covers, and their weights."""
    low = np.floor(corners.min(axis=0)).astype(int)
    top_corner = np.ceil(corners.max(axis=0)).astype(int)
    xs = np.arange(max(low[0], 0), min(top_corner[0], PIXELS - 1) + 1)
    ys = np.arange(max(low[1], 0), min(top_corner[1], PIXELS - 1) + 1)
    if len(xs) == 0 or len(ys) == 0:
        return None
    gx, gy = np.meshgrid(xs, ys)
    a, b, c = corners
    det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
    if abs(det) < 1e-12:
        return None
    w0 = ((b[1] - c[1]) * (gx - c[0]) + (c[0] - b[0]) * (gy - c[1])) / det
    w1 = ((c[1] - a[1]) * (gx - c[0]) + (a[0] - c[0]) * (gy - c[1])) / det
    w2 = 1 - w0 - w1
    inside = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
    if not inside.any():
        return None
    return gy[inside], gx[inside], np.stack([w0[inside], w1[inside], w2[inside]], axis=1)


for triangle in low_mesh.loop_triangles:
    uv3 = np.array([tuple(uv_data[loop].uv) for loop in triangle.loops])
    found = rasterise(uv3 * PIXELS - 0.5)
    if found is None:
        continue
    rows, columns, weights3 = found
    points = vertex_position[list(triangle.vertices)]
    covered[rows, columns] = True
    texel_position[rows, columns] = weights3 @ points
    texel_limb[rows, columns] = weights3 @ vertex_limb[list(triangle.vertices)]
    duv = np.array([uv3[1] - uv3[0], uv3[2] - uv3[0]])
    dp = np.array([points[1] - points[0], points[2] - points[0]])
    try:
        jacobian = np.linalg.solve(duv, dp)  # rows: dP/du, dP/dv
    except np.linalg.LinAlgError:
        continue
    lengths = np.maximum(np.linalg.norm(jacobian, axis=1), 1e-9)
    texel_scale[rows, columns] = lengths
    texel_u_axis[rows, columns] = jacobian[0] / lengths[0]
    texel_v_axis[rows, columns] = jacobian[1] / lengths[1]

limb = np.argmax(texel_limb, axis=2)


def limb_is(*names):
    return np.isin(limb, [LIMB_NAMES.index(name) for name in names])


P = texel_position
X, Y, Z = P[..., 0], P[..., 1], P[..., 2]


def smooth(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0), 0, 1)
    return t * t * (3 - 2 * t)


def along(point, start, end):
    """How far along a segment a point is, 0 at `start`, 1 at `end`."""
    start, end = np.array(start), np.array(end)
    axis = end - start
    return ((point - start) @ axis) / (axis @ axis)


# The joints the kit is measured from.
hip = {s: HEAD[f"upperleg01.{s}"] for s in "LR"}
knee = {s: HEAD[f"lowerleg01.{s}"] for s in "LR"}
ankle = {s: HEAD[f"foot.{s}"] for s in "LR"}
shoulder = {s: HEAD[f"upperarm01.{s}"] for s in "LR"}
elbow = {s: HEAD[f"lowerarm01.{s}"] for s in "LR"}
wrist = {s: HEAD[f"wrist.{s}"] for s in "LR"}
hips_z = (hip["L"].z + hip["R"].z) / 2
neck_z = HEAD["neck01"].z
shoulders_z = (shoulder["L"].z + shoulder["R"].z) / 2
torso_y = float(np.mean([HEAD[name].y for name in ("spine05", "spine04", "spine03", "spine02", "spine01")]))
foot_floor = float(vertex_position[:, 2].min())


def per_side(point, values_l, values_r):
    return np.where(point[..., 0] > 0, values_l, values_r)


def hem_at(point):
    """The jersey's hem at a point: lower at the back."""
    round_here = np.degrees(np.arctan2(np.abs(point[..., 0]), -(point[..., 1] - torso_y)))
    return hips_z + KIT.HEM_ABOVE_HIPS - KIT.HEM_BACK_DROP * smooth(60, 150, round_here)


thigh_t = per_side(P, along(P, hip["L"], knee["L"]), along(P, hip["R"], knee["R"]))
upperarm_t = per_side(P, along(P, shoulder["L"], elbow["L"]), along(P, shoulder["R"], elbow["R"]))
ankle_z = per_side(P, ankle["L"].z, ankle["R"].z)
# Round the torso, in degrees from the front centre line.
round_torso = np.degrees(np.arctan2(np.abs(X), -(Y - torso_y)))
hem_z = hem_at(P)

# --- the garments ---------------------------------------------------------------
torso = limb_is("torso")
thigh = limb_is("thigh.L", "thigh.R")
shin = limb_is("shin.L", "shin.R")
foot = limb_is("foot.L", "foot.R")
upperarm = limb_is("upperarm.L", "upperarm.R")
head_or_neck = limb_is("head")
collar_top = neck_z + KIT.COLLAR_ABOVE_NECK

jersey = covered & (
    (torso & (Z >= hem_z))
    | (upperarm & (upperarm_t < KIT.SLEEVE_END))
    | (head_or_neck & (Z < collar_top))
)
bib = covered & ~jersey & ((torso & (Z < hem_z)) | (thigh & (thigh_t < KIT.LEG_CUFF)))
sock_top = ankle_z + KIT.SOCK_TOP
shoe = covered & foot & (Z < ankle_z + KIT.SHOE_COLLAR)
sock = covered & (foot | shin) & (Z < sock_top) & ~shoe
skin = covered & ~(jersey | bib | sock | shoe)

colour = np.zeros((PIXELS, PIXELS, 3))
shade = np.zeros((PIXELS, PIXELS))  # of the main colour, where the mask is 1
mask = np.zeros((PIXELS, PIXELS))
rough = np.full((PIXELS, PIXELS), KIT.ROUGHNESS["skin"])


def paint(where, rgb=None, shade_value=None, roughness=None):
    if rgb is not None:
        colour[where] = rgb
        mask[where] = 0
    if shade_value is not None:
        shade[where] = shade_value
        mask[where] = 1
    if roughness is not None:
        rough[where] = roughness


# The jersey, in the main colour; its side panels a darker cut of it.
paint(jersey, shade_value=KIT.MAIN, roughness=KIT.ROUGHNESS["jersey"])
side_panel = (
    jersey & torso & (round_torso > KIT.SIDE_PANEL[0]) & (round_torso < KIT.SIDE_PANEL[1])
    & (Z < shoulders_z - KIT.SIDE_PANEL_BELOW_SHOULDERS)
)
paint(side_panel, shade_value=KIT.SIDE_PANEL_SHADE)
# Sleeve cuffs and the collar band: white.
sleeve_cuff = jersey & upperarm & (upperarm_t > KIT.SLEEVE_END - KIT.SLEEVE_CUFF)
collar_band = jersey & head_or_neck & (Z > collar_top - KIT.COLLAR_BAND)
paint(sleeve_cuff | collar_band, rgb=KIT.WHITE, roughness=KIT.ROUGHNESS["cuff"])
# The zip, down the front centre line.
zip_line = jersey & (torso | head_or_neck) & (np.abs(X) < KIT.ZIP_HALF_WIDTH) & (Y < torso_y)
paint(zip_line, rgb=KIT.ZIP, roughness=KIT.ROUGHNESS["zip"])
# The rear pockets' elastic band, a darker cut of the main colour.
pockets = jersey & torso & (Y > torso_y) & (np.abs(X) < KIT.POCKETS_HALF_WIDTH) & (Z < hem_z + KIT.POCKET_DEPTH)
paint(pockets & (Z > hem_z + KIT.POCKET_DEPTH - KIT.POCKET_BAND), shade_value=KIT.POCKET_BAND_SHADE)

# The mark: the owner's shield, with the rider and the arrow (#968), square on
# the upper back in its own colours, printed on the main colour.
mark_image = bpy.data.images.load(MARK_PNG)
mark_image.colorspace_settings.name = "Non-Color"
mark_size = mark_image.size[0]
mark = np.empty(mark_size * mark_size * 4, dtype=np.float32)
mark_image.pixels.foreach_get(mark)
mark = mark.reshape(mark_size, mark_size, 4).astype(np.float64)
mark_z = float(hips_z + KIT.HEM_ABOVE_HIPS - KIT.HEM_BACK_DROP + KIT.MARK_HEIGHT_SHARE * (
    shoulders_z - (hips_z + KIT.HEM_ABOVE_HIPS - KIT.HEM_BACK_DROP)
))
# Seen from behind, the rider's left is the viewer's left, which is +X, and the
# icon's left is its u = 0: so u runs from +X to -X. Blender's picture rows run
# bottom-up, as v does here, and the icon is drawn top-down, so v is flipped.
mark_u = 0.5 - X / KIT.MARK_METRES
mark_v = 0.5 + (Z - mark_z) / KIT.MARK_METRES
on_back = jersey & torso & (Y > torso_y + 0.02)
inside_mark = on_back & (mark_u >= 0) & (mark_u < 1) & (mark_v >= 0) & (mark_v < 1)
# The picture is far finer than the texels it lands on, so it is box-filtered
# first, premultiplied and in linear light, by the power of two that leaves
# about one of its pixels a texel (the texels inside the square, square-rooted),
# then sampled bilinearly at each texel's centre.
mark_texels_across = max(1.0, float(np.sqrt(inside_mark.sum())))
mark_factor = 2 ** max(0, int(np.floor(np.log2(mark_size / mark_texels_across))))
mark_side = mark_size // mark_factor
mark_rgb = mark[..., :3]
mark_rgb = np.where(mark_rgb <= 0.04045, mark_rgb / 12.92, ((mark_rgb + 0.055) / 1.055) ** 2.4)
mark_alpha = mark[..., 3:4]
mark_small = (
    np.concatenate([mark_rgb * mark_alpha, mark_alpha], axis=-1)
    .reshape(mark_side, mark_factor, mark_side, mark_factor, 4)
    .mean(axis=(1, 3))
)
su = np.clip(mark_u[inside_mark] * mark_side - 0.5, 0, mark_side - 1)
sv = np.clip(mark_v[inside_mark] * mark_side - 0.5, 0, mark_side - 1)
u0 = np.minimum(np.floor(su).astype(int), mark_side - 2)
v0 = np.minimum(np.floor(sv).astype(int), mark_side - 2)
fu = (su - u0)[:, None]
fv = (sv - v0)[:, None]
sample = (
    mark_small[v0, u0] * (1 - fu) * (1 - fv)
    + mark_small[v0, u0 + 1] * fu * (1 - fv)
    + mark_small[v0 + 1, u0] * (1 - fu) * fv
    + mark_small[v0 + 1, u0 + 1] * fu * fv
)
mark_cover = np.zeros((PIXELS, PIXELS))
mark_cover[inside_mark] = sample[:, 3]
printed = mark_cover > 0
# Its own colour where it is, at the kit's white for its white, and the main
# colour's share cut by how much of the texel it covers: the composition below
# multiplies the colour by what is left, so an antialiased edge is a blend of
# the print and the main colour, never a halo.
colour[printed] = (
    sample[:, :3][mark_cover[inside_mark] > 0]
    / mark_cover[printed][:, None]
    * KIT.MARK_ALBEDO
)
mask[printed] = mask[printed] * (1 - mark_cover[printed])

# The bib shorts, the leg grippers in the main colour, and the chamois.
paint(bib, rgb=KIT.BIB, roughness=KIT.ROUGHNESS["bib"])
gripper = bib & thigh & (thigh_t > KIT.LEG_CUFF - KIT.LEG_GRIPPER)
paint(gripper, shade_value=KIT.MAIN, roughness=KIT.ROUGHNESS["cuff"])
chamois = bib & torso & (Z < hips_z - KIT.CHAMOIS_BELOW_HIPS) & (np.abs(X) < KIT.CHAMOIS_HALF_WIDTH)
paint(chamois, roughness=KIT.ROUGHNESS["chamois"])

# Socks, white with a main-colour cuff; shoes, dark, on a pale sole.
paint(sock, rgb=KIT.WHITE, roughness=KIT.ROUGHNESS["sock"])
paint(sock & (Z > sock_top - KIT.SOCK_CUFF), shade_value=KIT.MAIN)
paint(shoe, rgb=KIT.SHOE, roughness=KIT.ROUGHNESS["shoe"])
paint(shoe & (Z < foot_floor + KIT.SOLE_HEIGHT), rgb=KIT.SOLE, roughness=KIT.ROUGHNESS["sole"])

# --- the skin: the pack's detail on the rider's own tone ----------------------
skin_image = bpy.data.images.load(os.path.join(SYSTEM_DIR, *KIT.SKIN_PICTURE))
skin_image.colorspace_settings.name = "Non-Color"
sw, sh = skin_image.size
skin_pixels = np.empty(sw * sh * 4, dtype=np.float32)
skin_image.pixels.foreach_get(skin_pixels)
skin_pixels = skin_pixels.reshape(sh, sw, 4)[..., :3].astype(np.float64)
factor = sw // PIXELS
skin_texels = skin_pixels.reshape(PIXELS, factor, PIXELS, factor, 3).mean(axis=(1, 3))


def linear_of(values):
    return np.where(values <= 0.04045, values / 12.92, ((values + 0.055) / 1.055) ** 2.4)


skin_linear = linear_of(skin_texels)
skin_mean = skin_linear[skin].mean(axis=0)
detail = np.clip(skin_linear / skin_mean, *KIT.SKIN_DETAIL_RANGE)
# ⚠️ The pack PAINTS eyes into its sockets, and the eyes are the balls step 5
# puts in them (#2495), so the skin's detail fades out round each eye: the
# lids are the rider's flat tone, with no second eye drawn on them.
for eye in (eye_l, eye_r):
    distance = np.linalg.norm(P - np.array(eye), axis=2)
    keep = smooth(eye_radius + 0.004, eye_radius + 0.014, distance)[..., None]
    detail = detail * keep + (1 - keep)
colour[skin] = (np.array(KIT.SKIN_TONE) * detail)[skin]
paint(skin, roughness=KIT.ROUGHNESS["skin"])

# --- the brows: MakeHuman's eyebrow, laid onto the skin through its fit -------
brow_dir = os.path.join(SYSTEM_DIR, *KIT.BROW_DIRECTORY)
brow_name = KIT.BROW_DIRECTORY[-1]
brow_image = bpy.data.images.load(os.path.join(brow_dir, f"{brow_name}.png"))
brow_image.colorspace_settings.name = "Non-Color"
bw, bh = brow_image.size
brow = np.empty(bw * bh * 4, dtype=np.float32)
brow_image.pixels.foreach_get(brow)
brow = brow.reshape(bh, bw, 4).astype(np.float64)
fit = []
with open(os.path.join(brow_dir, f"{brow_name}.mhclo")) as handle:
    reading = False
    for line in handle:
        parts = line.split()
        if line.startswith("verts"):
            reading = True
            continue
        if reading and len(parts) == 9:
            fit.append(([int(v) for v in parts[:3]], [float(w) for w in parts[3:6]]))
        elif reading and parts:
            break
brow_uv, brow_faces = [], []
with open(os.path.join(brow_dir, f"{brow_name}.obj")) as handle:
    for line in handle:
        if line.startswith("vt "):
            brow_uv.append(tuple(float(v) for v in line.split()[1:3]))
        elif line.startswith("f "):
            brow_faces.append([tuple(int(i) - 1 for i in c.split("/")[:2]) for c in line.split()[1:]])


def body_uv_of(vertex):
    found = vertex_uv.get(vertex)
    if found is None or len(found) != 1:
        raise RuntimeError(f"the brow's fit names vertex {vertex}, which has {found} texture coordinates")
    return np.array(next(iter(found)))


brow_on_body = [sum(body_uv_of(v) * w for v, w in zip(vertices, fitted)) for vertices, fitted in fit]
brow_colour = np.zeros((PIXELS, PIXELS, 3))
brow_alpha = np.zeros((PIXELS, PIXELS))
# The brow picture is several times finer than a texel of the body's map, so
# each texel takes the mean of the picture's pixels round its sample.
span = max(1, bw // PIXELS * 2)
for face in brow_faces:
    for fan in range(1, len(face) - 1):
        tri = [face[0], face[fan], face[fan + 1]]
        found = rasterise(np.array([brow_on_body[v] for v, _ in tri]) * PIXELS - 0.5)
        if found is None:
            continue
        rows, columns, weights3 = found
        at = weights3 @ np.array([brow_uv[t] for _, t in tri])
        sx = np.clip((at[:, 0] * bw).astype(int) - span // 2, 0, bw - span)
        sy = np.clip((at[:, 1] * bh).astype(int) - span // 2, 0, bh - span)
        sample = np.zeros((len(sx), 4))
        for dy in range(span):
            for dx in range(span):
                sample += brow[sy + dy, sx + dx]
        sample /= span * span
        stronger = sample[:, 3] > brow_alpha[rows, columns]
        brow_alpha[rows[stronger], columns[stronger]] = sample[stronger, 3]
        brow_colour[rows[stronger], columns[stronger]] = sample[stronger, :3]
brow_alpha = np.where(skin, brow_alpha, 0)
colour = colour * (1 - brow_alpha[..., None]) + linear_of(brow_colour) * brow_alpha[..., None]
brow_texels = int((brow_alpha > 0.5).sum())

# ⚠️ PREMULTIPLIED, both maps: the colour map is black where the main colour
# is, and the blue channel of the occlusion/roughness map carries the main
# colour's SHADE there and 0 elsewhere, so the renderer's albedo is
# `colour + blue * main` and a filtered texel on a boundary blends two
# albedos. The first version stored the shade as white in the colour map and a
# 0/1 mask in blue, and multiplied them: half-way across a hem, half white times
# half the main colour drew a pale halo round every panel of the kit.
# Since #968 the mask is fractional under the mark's antialiased edge: the
# colour is the print's share of the texel, and the rest is the main colour's.
# Everywhere else it is 0 or 1, and this is exactly the zeroing it replaced.
colour = colour * (1 - mask)[..., None]
main_share = shade * mask

# --- 8. the relief and the creases -------------------------------------------
CREASE_JOINTS = {
    "hip": (hip, knee),
    "knee": (knee, ankle),
    "elbow": (elbow, wrist),
    "shoulder": (shoulder, elbow),
}


def creases(point, cloth, side_sign):
    """Rings of folds round a limb at each joint, on the side it bends to."""
    h = np.zeros(point.shape[:-1])
    for name, (side_of_bend, reach, spacing, cloth_depth, skin_depth, limb_radius) in KIT.CREASES.items():
        near, far = CREASE_JOINTS[name]
        for s in "LR":
            start = np.array(near[s])
            axis = np.array(far[s]) - start
            axis = axis / np.linalg.norm(axis)
            offset = point - start
            s_along = offset @ axis
            radial = offset - s_along[..., None] * axis
            radial_length = np.maximum(np.linalg.norm(radial, axis=-1), 1e-6)
            facing = (radial @ np.array(side_of_bend)) / radial_length
            # A little waviness round the limb, so the folds are not lathe-turned.
            around = np.arctan2(radial[..., 0], radial[..., 2] + 1e-9)
            phase = 0.9 * np.sin(3 * around) + 0.5 * np.sin(5 * around + 1.3)
            fold = np.cos(2 * np.pi * s_along / spacing + phase)
            reach_here = np.where(s_along >= 0, reach, reach / 4)
            envelope = (
                np.exp(-((s_along / reach_here) ** 2))
                * smooth(0.0, 0.6, facing)
                * smooth(limb_radius, limb_radius * 0.8, radial_length)
            )
            depth = np.where(cloth, cloth_depth, skin_depth)
            h += np.where(side_sign == (1 if s == "L" else -1), depth * fold * envelope, 0)
    return h


cuffs = sleeve_cuff | collar_band | gripper


def relief(point):
    """The kit's relief at a point, in metres -- for each texel's OWN garment."""
    x, y, z = point[..., 0], point[..., 1], point[..., 2]
    h = np.zeros(x.shape)
    round_here = np.degrees(np.arctan2(np.abs(x), -(y - torso_y)))
    hem_here = hem_at(point)
    radius_here = np.maximum(np.hypot(x, y - torso_y), 0.05)
    in_jersey = jersey & torso
    # A seam either side of each side panel: a groove, by the metre.
    below = z < shoulders_z - KIT.SIDE_PANEL_BELOW_SHOULDERS
    for edge in KIT.SIDE_PANEL:
        d = np.radians(round_here - edge) * radius_here
        h += np.where(in_jersey & below, KIT.SEAM_DEPTH * np.exp(-((d / KIT.SEAM_HALF_WIDTH) ** 2)), 0)
    # The zip's teeth.
    teeth = 0.75 + 0.25 * np.cos(2 * np.pi * z / KIT.ZIP_PITCH)
    h += np.where(jersey & (y < torso_y), KIT.ZIP_RIDGE * np.exp(-((x / KIT.ZIP_HALF_WIDTH) ** 2)) * teeth, 0)
    # The bib straps under the jersey, front and back.
    for offset in (KIT.STRAP_OFFSET, -KIT.STRAP_OFFSET):
        strap = smooth(KIT.STRAP_HALF_WIDTH + 0.003, KIT.STRAP_HALF_WIDTH - 0.003, np.abs(x - offset))
        h += np.where(in_jersey & (z < shoulders_z + 0.03), KIT.STRAP_RIDGE * strap, 0)
    # The pockets stand proud of the back, with seams between them and at the band.
    pocket = in_jersey & (y > torso_y) & (z < hem_here + KIT.POCKET_DEPTH)
    wide = smooth(KIT.POCKETS_HALF_WIDTH, KIT.POCKETS_HALF_WIDTH - 0.004, np.abs(x))
    h += np.where(pocket, KIT.POCKET_STEP * wide, 0)
    for divider in (-KIT.POCKETS_HALF_WIDTH / 3, KIT.POCKETS_HALF_WIDTH / 3):
        h += np.where(pocket, wide * KIT.SEAM_DEPTH * np.exp(-(((x - divider) / KIT.SEAM_HALF_WIDTH) ** 2)), 0)
    band = z - (hem_here + KIT.POCKET_DEPTH - KIT.POCKET_BAND)
    h += np.where(pocket, wide * KIT.SEAM_DEPTH * np.exp(-((band / KIT.SEAM_HALF_WIDTH) ** 2)), 0)
    # The cuffs, the collar and the grippers: a raised band.
    h += np.where(cuffs, KIT.CUFF_RIDGE, 0)
    # The chamois: a pad under the seat.
    pad = smooth(KIT.CHAMOIS_HALF_WIDTH, KIT.CHAMOIS_HALF_WIDTH - 0.02, np.abs(x)) * smooth(
        hips_z - KIT.CHAMOIS_BELOW_HIPS, hips_z - KIT.CHAMOIS_BELOW_HIPS - 0.03, z
    )
    h += np.where(bib & torso, KIT.CHAMOIS_PAD * pad, 0)
    # A shoe's straps across the top of the foot.
    straps = np.maximum(0, np.cos(2 * np.pi * KIT.SHOE_STRAPS * y / 0.2)) ** 6
    h += np.where(shoe & (z > foot_floor + KIT.SOLE_HEIGHT), KIT.SHOE_STRAP_RIDGE * straps, 0)
    # The creases the riding pose makes.
    h += creases(point, jersey | bib, np.where(X > 0, 1, -1))
    return h


# The slope of the relief along each texel's own u and v, in metres per metre,
# by central differences one texel either side IN 3-D -- so no island border
# and no neighbouring garment reaches into a texel's slope.
step_u = np.maximum(texel_scale[..., 0] / PIXELS, 1e-5)
step_v = np.maximum(texel_scale[..., 1] / PIXELS, 1e-5)
slope_u = (relief(P + texel_u_axis * step_u[..., None]) - relief(P - texel_u_axis * step_u[..., None])) / (2 * step_u)
slope_v = (relief(P + texel_v_axis * step_v[..., None]) - relief(P - texel_v_axis * step_v[..., None])) / (2 * step_v)
# ⚠️ Rounded to a billionth, `draw-bicycle-maps.ts`' reason: a slope of nothing
# a hair either side of zero must not round to two different bytes.
slope_u = np.where(covered, np.round(slope_u, 9), 0)
slope_v = np.where(covered, np.round(slope_v, 9), 0)
# A shoe is smooth: the foot's toes the bake finds under it are not drawn.
baked_normal[shoe] = (0.0, 0.0, 1.0)
# And no baked normal leans further than MAXIMUM_BAKED_TILT: the fingers the
# decimation merged into a mitten send the bake's rays off the fingertips at
# grazing angles, which is a projection failure and not a surface.
MAXIMUM_BAKED_TILT = math.radians(40)
tilt_xy = np.linalg.norm(baked_normal[..., :2], axis=2)
too_far = tilt_xy > math.sin(MAXIMUM_BAKED_TILT) * np.linalg.norm(baked_normal, axis=2)
scale_xy = math.tan(MAXIMUM_BAKED_TILT) * np.abs(baked_normal[..., 2]) / np.maximum(tilt_xy, 1e-9)
baked_normal[too_far, 0] *= scale_xy[too_far]
baked_normal[too_far, 1] *= scale_xy[too_far]
baked_normal[too_far, 2] = np.abs(baked_normal[too_far, 2])
baked_normal /= np.maximum(np.linalg.norm(baked_normal, axis=2, keepdims=True), 1e-9)
# Whiteout blending: the baked normal's tilt plus the relief's, over its z.
normal = np.stack([baked_normal[..., 0] - slope_u, baked_normal[..., 1] - slope_v, baked_normal[..., 2]], axis=2)
normal /= np.maximum(np.linalg.norm(normal, axis=2, keepdims=True), 1e-9)
relief_tilt = np.degrees(np.arctan(np.hypot(slope_u, slope_v)))

# --- fill every texel no triangle covers, so a mipmap does not bleed ----------


def dilate(values, known, passes=12):
    values = values.copy()
    known = known.copy()
    for _ in range(passes):
        total = np.zeros_like(values)
        count = np.zeros(known.shape)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            shifted = np.roll(np.roll(values, dy, axis=0), dx, axis=1)
            shifted_known = np.roll(np.roll(known, dy, axis=0), dx, axis=1)
            total += np.where(shifted_known[..., None], shifted, 0)
            count += shifted_known
        grow = ~known & (count > 0)
        values[grow] = total[grow] / count[grow, None]
        known = known | grow
    return values


def srgb(linear):
    linear = np.clip(linear, 0, 1)
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)


colour_out = dilate(srgb(colour), covered)
orm = dilate(np.stack([np.clip(baked_occlusion, 0, 1), rough, main_share], axis=2), covered)
# The normal map beyond the islands is the bake's own margin.
normal_out = np.where(covered[..., None], normal, baked_normal)


def write_png(path, values):
    """8-bit RGB PNG, top row first -- written here rather than by Blender, so
    no colour management touches the bytes. Row 0 of `values` is v = 0."""
    data = np.clip(np.round(values[::-1] * 255), 0, 255).astype(np.uint8)
    height_px, width_px = data.shape[:2]
    rows = b"".join(b"\x00" + data[row].tobytes() for row in range(height_px))

    def chunk(kind, body_bytes):
        payload = kind + body_bytes
        return struct.pack(">I", len(body_bytes)) + payload + struct.pack(">I", zlib.crc32(payload) & 0xFFFFFFFF)

    with open(path, "wb") as handle:
        handle.write(b"\x89PNG\r\n\x1a\n")
        handle.write(chunk(b"IHDR", struct.pack(">IIBBBBB", width_px, height_px, 8, 2, 0, 0, 0)))
        handle.write(chunk(b"IDAT", zlib.compress(rows, 9)))
        handle.write(chunk(b"IEND", b""))


write_png(COLOUR_PNG, colour_out)
write_png(NORMAL_PNG, normal_out * 0.5 + 0.5)
write_png(ORM_PNG, orm)


def texel_nearest(point):
    """The covered texel nearest a point, as [column, row from the TOP, metres]."""
    distance = np.where(covered, np.linalg.norm(P - np.array(point), axis=2), np.inf)
    row, column = np.unravel_index(np.argmin(distance), distance.shape)
    return [int(column), int(PIXELS - 1 - row), round(float(distance[row, column]), 4)]


def window_tilt(texel):
    column, row = texel[0], PIXELS - 1 - texel[1]
    return round(float(relief_tilt[max(0, row - 3) : row + 4, max(0, column - 3) : column + 4].mean()), 4)


# Where `realistic-textures.test.ts` samples a crease and a flat panel of the
# committed normal map: the back of the left knee, and the outside of the left
# thigh half-way down the shorts.
crease_texel = texel_nearest(np.array(knee["L"]) + np.array([0.0, 0.05, 0.0]))
flat_texel = texel_nearest(np.array(hip["L"]) * 0.55 + np.array(knee["L"]) * 0.45 + np.array([0.08, 0.0, 0.0]))

# --- 9. clean up and export --------------------------------------------------
bpy.data.objects.remove(high, do_unlink=True)
material.node_tree.nodes.remove(target)
# #2839: the fingers closed round the hoods -- after the bakes and the kit, so
# the maps are the ones the open hand made.
grip_moved, grip_tips = grip(body)
body.parent = armature
skin_modifier = body.modifiers.new("skin", "ARMATURE")
skin_modifier.object = armature
height_m = max(v.co.z for v in body.data.vertices) - min(v.co.z for v in body.data.vertices)

bpy.ops.object.select_all(action="DESELECT")
body.select_set(True)
armature.select_set(True)
helmet.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format="GLB",
    use_selection=True,
    export_skins=True,
    export_animations=False,
    export_vertex_color="ACTIVE",
    export_tangents=True,
    export_image_format="NONE",
    export_yup=True,
)

# --- 10. the crash clip (#2493): the body's own fall and get-up --------------
# `rider_crash.py`'s moments, each posed exactly as `RealisticRiderBelt` poses
# the rider onto a bicycle -- read back off the file just written, with the
# joints of the riding pose `bicycle.ts` gives (`rider-crash.ts`) -- and
# written into it as one animation, `crash`: every kept bone's rotation, and
# the root's position, at each moment, in the file's own node frames. The
# runtime blends the riding body toward it by `crash-look.ts`' share.
CRASH = json.load(open(CRASH_JSON))
document, binary = read_glb(OUT_GLB)
# #2839: the file names its fingertips -- each one's vertex in the body's
# primitive, nearest its rest point in the file's own frame (Blender's (x, y, z)
# is glTF's (x, z, -y)) -- for `realistic-textures.test.ts` to hold to the hood.
rider_mesh = document["meshes"][next(n["mesh"] for n in document["nodes"] if n.get("name") == "rider")]
if len(rider_mesh["primitives"]) != 1:
    raise RuntimeError("the body is one primitive, and its fingertips index it")
file_rest = read_accessor(document, binary, rider_mesh["primitives"][0]["attributes"]["POSITION"])
rider_mesh["extras"] = {
    "fingertips": [
        {
            "side": side,
            "finger": finger,
            "vertex": int(np.argmin(np.linalg.norm(file_rest - np.array([at.x, at.z, -at.y]), axis=1))),
        }
        for side, finger, at in grip_tips
    ]
}
rest, _, vertex_bones, vertex_weights = skinned_vertices(document, binary, ("rider",))
poser = Poser(CRASH["leg"], rest, vertex_bones, vertex_weights)
nodes = document["nodes"]
node_of = {node["name"]: index for index, node in enumerate(nodes) if node.get("name") in KEEP}
parent_node = {child: index for index, node in enumerate(nodes) for child in node.get("children", [])}


def matrix_of(q):
    """A glTF rotation (x, y, z, w) as a matrix."""
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def quaternion_of(m):
    """A rotation matrix as a glTF rotation (x, y, z, w), w not negative."""
    w = math.sqrt(max(0.0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
    x = math.copysign(math.sqrt(max(0.0, 1 + m[0, 0] - m[1, 1] - m[2, 2])) / 2, m[2, 1] - m[1, 2])
    y = math.copysign(math.sqrt(max(0.0, 1 - m[0, 0] + m[1, 1] - m[2, 2])) / 2, m[0, 2] - m[2, 0])
    z = math.copysign(math.sqrt(max(0.0, 1 - m[0, 0] - m[1, 1] + m[2, 2])) / 2, m[1, 0] - m[0, 1])
    q = np.array([x, y, z, w])
    return q / np.linalg.norm(q)


def rest_world(index):
    """A node's rotation and position at rest, through its parents, unscaled."""
    node = nodes[index]
    turn = matrix_of(node.get("rotation", (0.0, 0.0, 0.0, 1.0)))
    move = np.array(node.get("translation", (0.0, 0.0, 0.0)))
    if index not in parent_node:
        return turn, move
    parent_turn, parent_move = rest_world(parent_node[index])
    return parent_turn @ turn, parent_turn @ move + parent_move


REST_TURN = {name: rest_world(node_of[name])[0] for name in KEEP}
# The file's skeleton is the one posed: every bone's head where `Poser` has it.
rest_mismatch = max(
    float(np.linalg.norm(rest_world(node_of[name])[1] * poser.scale - poser.J[poser.index[name]]))
    for name in KEEP
)
if rest_mismatch > 1e-4:
    raise RuntimeError(f"the file's skeleton is {rest_mismatch} m off the posed one")
skeleton_node = parent_node[node_of["root"]]
skeleton_turn, skeleton_move = rest_world(skeleton_node)
# #3022: the get-back-on's moments are posed against the bicycle's own lean.
if abs(CRASH["lean"] - CRASH_KIT.LEAN) > 1e-9:
    raise RuntimeError(f"rider_crash.py lays the bicycle at {CRASH_KIT.LEAN}, the runtime at {CRASH['lean']}")
ANCHORS = {
    name: CRASH[name] for name in ("fall", "riseAt", "liftAt", "lifted", "seated", "end")
}
ANCHORS["start"] = 0.0
FOLLOWING = {
    "start": "fall", "fall": "riseAt", "riseAt": "liftAt", "liftAt": "lifted",
    "lifted": "seated", "seated": "end", "end": "end",
}
POSES = {CRASH_KIT.RIDING: CRASH["riding"], CRASH_KIT.MOUNTED: CRASH["mounted"]}


def resolved(moment):
    """What `Poser.pose` is handed for one of `rider_crash.py`'s moments."""
    riding = POSES.get(moment if isinstance(moment, str) else moment.get("on"))
    if riding is not None:
        # A riding pose; #3022: with any foot the moment moves off its pedal.
        moved = (None, None) if isinstance(moment, str) else moment["feet"]
        # And any foot it holds a little above its pedal (`feet_raised`, metres).
        raised = (0.0, 0.0) if isinstance(moment, str) else moment.get("feet_raised", (0.0, 0.0))
        return {
            "hips": point(riding["hips"]),
            "shoulders": point(riding["shoulders"]),
            "grip": [point(each) for each in riding["grip"]],
            "foot": [
                point(each) + np.array([0.0, up, 0.0]) if at is None else np.array(at)
                for each, at, up in zip(riding["foot"], moved, raised)
            ],
            "nod": CRASH["stance"]["headPitch"] / 2,
            "elbows": None,
            "knees": None,
            "upright": 0.0,
            "planted": (0.0, 0.0),
            "hands": (None, None),
        }
    return {
        "hips": np.array(moment["hips"]),
        "shoulders": np.array(moment["shoulders"]),
        "grip": [np.array(each) for each in moment["hands"]],
        "foot": [np.array(each) for each in moment["feet"]],
        "nod": moment["nod"],
        "elbows": moment.get("elbows"),
        "knees": moment.get("knees"),
        "upright": moment.get("upright", 0.0) * CRASH["lean"],
        "planted": moment.get("planted", (0.0, 0.0)),
        "hands": moment.get("along", (None, None)),
        "legs_of": moment.get("legs_of"),
        "shins_by": moment.get("shins_by"),
    }


def turned(a, b, t):
    """The direction `t` of the way round from `a` to `b`, at one rate."""
    angle = math.acos(min(1.0, max(-1.0, float(a @ b))))
    if angle < 1e-6:
        return a
    return (math.sin((1 - t) * angle) * a + math.sin(t * angle) * b) / math.sin(angle)


def part_way(a, b, t, round_by=(None, None)):
    """The pose `t` of the way from `a` to `b` (`resolved`), every joint, bend
    and turn moved in a straight line -- the review of PR #4566. A bend or a
    hand's direction neither names is left to the stance; one only one names is
    moved from or to the stance's own (`Poser.pose`'s arithmetic).

    `round_by` names, for a knee, the way it points half way (`rider_crash.py`'s
    `knees_by`): the bend goes from `a`'s to that and on to `b`'s. A foot swung
    from under the hip to behind and above it turns the line from hip to foot
    through the way the knee pointed, and a bend moved straight from one to the
    other passes along that line, where the knee has no side to be on and
    whips round: 24 cm in a hundredth of a second, through the seat tube."""
    stance = CRASH["stance"]

    def mix(p, q, share=t):
        return np.array(p, dtype=float) + (np.array(q, dtype=float) - np.array(p, dtype=float)) * share

    def knee(index):
        start = FORWARD if a["knees"] is None else a["knees"][index]
        end = FORWARD if b["knees"] is None else b["knees"][index]
        by = round_by[index]
        if by is None:
            return mix(start, end)
        return mix(start, by, 2 * t) if t < 0.5 else mix(by, end, 2 * t - 1)

    def elbow(pose, index):
        if pose["elbows"] is not None:
            return pose["elbows"][index]
        sign, out = (1 if index == 0 else -1), stance["elbowOut"]
        return (
            sign * math.sin(out),
            -math.cos(out) * math.cos(stance["elbowBack"]),
            -math.cos(out) * math.sin(stance["elbowBack"]),
        )

    def hand(pose, index):
        if pose["hands"][index] is not None:
            return np.array(pose["hands"][index]) / np.linalg.norm(pose["hands"][index])
        return (0.0, -math.sin(stance["handDown"]), math.cos(stance["handDown"]))

    return {
        "hips": mix(a["hips"], b["hips"]),
        "shoulders": mix(a["shoulders"], b["shoulders"]),
        "grip": [mix(p, q) for p, q in zip(a["grip"], b["grip"])],
        "foot": [mix(p, q) for p, q in zip(a["foot"], b["foot"])],
        "nod": a["nod"] + (b["nod"] - a["nod"]) * t,
        "elbows": None
        if a["elbows"] is None and b["elbows"] is None
        else [mix(elbow(a, index), elbow(b, index)) for index in range(2)],
        "knees": None
        if a["knees"] is None and b["knees"] is None and round_by == (None, None)
        else [knee(index) for index in range(2)],
        "upright": a["upright"] + (b["upright"] - a["upright"]) * t,
        "planted": tuple(p + (q - p) * t for p, q in zip(a["planted"], b["planted"])),
        "hands": tuple(
            None if a["hands"][index] is None and b["hands"][index] is None else mix(hand(a, index), hand(b, index))
            for index in range(2)
        ),
    }


# Every pose the clip is keyed at: `rider_crash.py`'s moments, and between a
# moment and the one before it the `steps` it asks for, each as long as the
# moment's `pace` makes it.
crash_keys = []
for _, (anchor, share), moment in CRASH_KIT.CRASH_MOMENTS:
    when = ANCHORS[anchor] + share * (ANCHORS[FOLLOWING[anchor]] - ANCHORS[anchor])
    pose = resolved(moment)
    steps = 1 if isinstance(moment, str) else moment.get("steps", 1)
    if steps > 1:
        before_when, before = crash_keys[-1]
        round_by = moment.get("knees_by", (None, None))
        # How long each step takes beside the others (`pace`); the same, if unsaid.
        pace = moment.get("pace", (1,) * steps)
        if len(pace) != steps:
            raise RuntimeError(f"a moment of {steps} steps is paced over {len(pace)}")
        for step in range(1, steps):
            crash_keys.append(
                (
                    before_when + (when - before_when) * sum(pace[:step]) / sum(pace),
                    part_way(before, pose, step / steps, round_by),
                )
            )
    crash_keys.append((when, pose))
for (earlier, _), (later, _) in zip(crash_keys, crash_keys[1:]):
    if not later > earlier:
        raise RuntimeError(f"rider_crash.py's moments are out of order at {later} s")



def posed(pose, legs=(None, None)):
    """The skeleton put in one of the clip's poses; how far short a foot fell."""
    return poser.pose(
        pose["hips"], pose["shoulders"], pose["grip"], pose["foot"], CRASH["stance"], pose["nod"],
        elbows=pose["elbows"], knees=pose["knees"], upright=pose["upright"], planted=pose["planted"],
        hands=pose["hands"], legs=legs,
    )


def legs_at(index):
    """A key's legs. One that asks for them part of the way between the keys
    either side of its run (`legs_of`, `rider_crash.py` section sitting_up) has
    each thigh and each shin turned that far from the one to the other, and
    names how far each shin is tipped from there (`shins_by`)."""
    share = crash_keys[index][1].get("legs_of")
    if share is None:
        return (None, None)
    ends = []
    for step in (-1, 1):
        end = index + step
        while crash_keys[end][1].get("legs_of") is not None:
            end += step
        posed(crash_keys[end][1])
        ends.append(poser.legs())
    legs = []
    for first, last, tip in zip(*ends, crash_keys[index][1]["shins_by"]):
        thigh, shin = (turned(before, after, share) for before, after in zip(first, last))
        # Tipped the way the key asks (`shins_by`, a share of the shin's length).
        shin = shin + np.array(tip)
        legs.append((thigh, shin / np.linalg.norm(shin)))
    return legs


crash_times, crash_turns, crash_root, crash_shortfall = [], {name: [] for name in KEEP}, [], 0.0
for key, (when, pose) in enumerate(crash_keys):
    crash_times.append(when)
    crash_shortfall = max(crash_shortfall, posed(pose, legs_at(key)))
    for name in KEEP:
        index = poser.index[name]
        parent = parent_node[node_of[name]]
        parent_name = nodes[parent].get("name")
        parent_turn = (
            poser.turns[poser.index[parent_name]] @ REST_TURN[parent_name]
            if parent_name in REST_TURN
            else rest_world(parent)[0]
        )
        local = quaternion_of(parent_turn.T @ poser.turns[index] @ REST_TURN[name])
        # The short way from the moment before, so a blend between them never
        # goes round the long way.
        previous = crash_turns[name][-1] if crash_turns[name] else local
        crash_turns[name].append(-local if local @ previous < 0 else local)
    root = poser.index["root"]
    posed_root = poser.turns[root] @ poser.J[root] + poser.shifts[root]
    crash_root.append(skeleton_turn.T @ (posed_root / poser.scale - skeleton_move))

# Written into the file: one buffer view and accessor a channel, appended.
blobs = bytearray(binary)


def appended(values, kind, extremes=False):
    data = np.ascontiguousarray(np.array(values, dtype="<f4"))
    document["bufferViews"].append({"buffer": 0, "byteOffset": len(blobs), "byteLength": data.nbytes})
    blobs.extend(data.tobytes())
    accessor = {
        "bufferView": len(document["bufferViews"]) - 1,
        "componentType": 5126,
        "count": len(values),
        "type": kind,
    }
    if extremes:
        accessor["min"] = [float(data.min())]
        accessor["max"] = [float(data.max())]
    document["accessors"].append(accessor)
    return len(document["accessors"]) - 1


crash_input = appended(crash_times, "SCALAR", extremes=True)
samplers, channels = [], []
for name in KEEP:
    samplers.append({"input": crash_input, "output": appended(crash_turns[name], "VEC4"), "interpolation": "LINEAR"})
    channels.append({"sampler": len(samplers) - 1, "target": {"node": node_of[name], "path": "rotation"}})
samplers.append({"input": crash_input, "output": appended(crash_root, "VEC3"), "interpolation": "LINEAR"})
channels.append({"sampler": len(samplers) - 1, "target": {"node": node_of["root"], "path": "translation"}})
document["animations"] = [{"name": "crash", "channels": channels, "samplers": samplers}]
document["buffers"][0]["byteLength"] = len(blobs)
text = json.dumps(document, separators=(",", ":")).encode("utf8")
text += b" " * (-len(text) % 4)
blobs.extend(b"\0" * (-len(blobs) % 4))
with open(OUT_GLB, "wb") as handle:
    handle.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(blobs)))
    handle.write(struct.pack("<II", len(text), 0x4E4F534A) + text)
    handle.write(struct.pack("<II", len(blobs), 0x004E4942) + bytes(blobs))

with open(OUT_REPORT, "w") as handle:
    json.dump(
        {
            "body": BODY,
            "build": BUILD,
            "targets": applied,
            "sourceBones": len(bones),
            "bones": len(KEEP),
            "sourceTriangles": source_tris,
            "bodyTriangles": body_tris,
            "helmetTriangles": helmet_tris,
            "eyeTriangles": eye_tris,
            "hairTriangles": hair_tris,
            "gripMetres": grip_moved,
            "triangles": body_tris + helmet_tris,
            "heightMetres": height_m,
            "crashMoments": len(crash_times),
            "crashSeconds": round(crash_times[-1], 6),
            "crashShortfallMetres": round(crash_shortfall, 5),
            "textures": 3,
            "texturePixels": PIXELS,
            "coveredShare": round(float(covered.mean()), 4),
            "meanOcclusion": round(float(baked_occlusion[covered].mean()), 4),
            "browTexels": brow_texels,
            "markZ": round(mark_z, 4),
            "creaseTexel": crease_texel,
            "flatTexel": flat_texel,
            "creaseReliefDegrees": window_tilt(crease_texel),
            "flatReliefDegrees": window_tilt(flat_texel),
        },
        handle,
        indent=2,
    )
print("REPORT", open(OUT_REPORT).read())
