# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The field life's shapes: the cow and the sheep out of Quaternius's CC0 Farm
Animal Pack, each held still in two poses at two levels of detail, and a
round bale -- #3286, the owner's ruling of 2026-11-28 on pull request #3384,
under ADR 0099 D-1.

Run by `process-assets.ts`, never by hand:

    Blender -b --factory-startup --python process_field_life.py -- \
        <pack-dir> <out.glb> <report.json> <shape> <shape> ...

and each <shape> is `name|source|pose|coat|size|triangles`:

- `name` is the node the GLB names it by (`field-life.ts`' kind, coat, pose
  and level: `cow-holstein-grazing-near`);
- `source` is an FBX inside <pack-dir>, or `made` for the bale, which no
  admitted source publishes (see `sources.ts` section FIELD_LIFE_SOURCE);
- `pose` is `head-up`, the pack's rest pose, or `grazing`, its shoulders,
  neck and head turned down by GRAZE_DEGREES until the muzzle is at the grass; `lying` for
  the bale, which lies on its side;
- `coat` names an entry of COATS: the colour each of the pack's materials is
  given (`-` for the bale);
- `size` is the animal's length nose to rump in metres, in its rest pose (the
  bale's diameter);
- `triangles` is the most the shape may be, which `realistic-budget.ts`
  section REALISTIC_TRIANGLES holds the committed file to.

The realistic world draws every piece of field life in ONE merged,
vertex-coloured mesh (`three-renderer.ts` section FieldLifeBelt), so a shape
carries its colour in its corners and the GLB carries no material and no
picture.

1. Import the FBX. ⚠️ The FBX, never the pack's `.blend`: a `.blend` can carry
   a script, and the pack is downloaded, untrusted input. Exactly one
   armature and one mesh, or the run stops.
2. Pose it: the rest pose, or for `grazing` the `Shoulders`, `Neck` and
   `Head` bones turned down about the animal's own left-right axis by the
   shares of GRAZE_DEGREES below. Apply the armature, so the pose is the
   mesh's, and drop the armature and every animation: a piece is still.
3. Give each face its coat's colour for its material, and weld, triangulate
   and collapse-decimate to `triangles` (repeated until it is at most that,
   a collapse lands near its ratio, not on it).
4. Scale it evenly (the pack's own proportions) by what brings its REST pose
   to `size` nose to rump, read before it is posed, so both poses of an
   animal are one animal's size: a grazing animal is shorter nose to rump,
   and scaled on its own it came out 8-13 % bigger (#3384's review). Its
   footprint centred at x = y = 0 and its hooves on z = 0,
   its nose along -y as the pack has it -- glTF's +z, which is the way
   `field-life.ts`' heading points a piece.
5. Shade it flat, as the pack is drawn, and export the GLB: one node a shape,
   each one primitive, with its corners' colour as COLOR_0 and its normals,
   no material, no texture coordinates, no picture.

The bale is made here: a cylinder of BALE_SIDES sides, `size` across and
BALE_WIDTH wide, lying on its side with its axis along x, its rolled side
in two straws a side about and its ends a third, lighter one.

ADR 0026 D-5: every choice is an argument or a constant here, the input is
pinned by `inputs.lock.json` and the tool by `sources.ts` section
PINNED_BLENDER.
"""

import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Euler, Vector

sys.dont_write_bytecode = True

args = sys.argv[sys.argv.index("--") + 1 :]
PACK, OUT_GLB, OUT_REPORT = args[:3]
SHAPES = [each.split("|") for each in args[3:]]

# Step 2: how far the grazing pose turns the neck down, in degrees, and each
# bone's share of it -- the head's against the rest, so the muzzle points down
# the grass rather than curling back under the neck. Chosen by eye on the
# pack's cow and sheep: the cow's muzzle meets the ground, the sheep's is
# about 10 cm above it.
GRAZE_DEGREES = 75.0
GRAZE_SHARES = {"Shoulders": 0.8, "Neck": 0.4, "Head": -0.2}

# Step 3: each coat, as the linear colour each of the pack's materials is
# given. `holstein` and `fleece` are the pack's own colours; `brown` is the
# pack's black patches in a red-brown and its white in a cream.
COATS = {
    "holstein": {"White": (0.8, 0.8, 0.8), "Black": (0.029, 0.029, 0.029), "Pink": (0.8, 0.176, 0.217)},
    "brown": {"White": (0.62, 0.52, 0.38), "Black": (0.16, 0.06, 0.025), "Pink": (0.72, 0.2, 0.2)},
    "fleece": {"White": (0.74, 0.7, 0.6), "Black": (0.04, 0.04, 0.04)},
}

# The bale: how many sides its round has, and how wide it is along its axis,
# metres -- a 1.5 m bale is about 1.2 m wide.
BALE_SIDES = 14
BALE_WIDTH = 1.2
# Its straw, linear: the rolled side in two shades a side about, and its ends.
BALE_STRAW = ((0.5, 0.36, 0.11), (0.44, 0.31, 0.09))
BALE_ENDS = (0.6, 0.47, 0.19)


def triangles(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def clear_scene():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)


def select_only(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def import_animal(source):
    """Step 1: the FBX's one mesh and its one armature."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=os.path.join(PACK, source))
    added = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in added if o.type == "MESH"]
    armatures = [o for o in added if o.type == "ARMATURE"]
    if len(meshes) != 1 or len(armatures) != 1:
        raise SystemExit(f"{source}: expected one mesh and one armature, found {[o.name for o in added]}")
    return meshes[0], armatures[0], added


def pose(armature, how):
    """Step 2: the rest pose, or the head down in the grass."""
    armature.animation_data_clear()
    for bone in armature.pose.bones:
        bone.rotation_mode = "XYZ"
        bone.rotation_euler = Euler((0.0, 0.0, 0.0))
        bone.location = (0.0, 0.0, 0.0)
    if how == "grazing":
        for name, share in GRAZE_SHARES.items():
            bone = armature.pose.bones.get(name)
            if bone is None:
                raise SystemExit(f"no {name} bone to graze with")
            # Down about the armature's own x (the animal's left-right), in
            # the bone's frame: the rest matrix's inverse turns it there.
            axis = bone.bone.matrix_local.to_3x3().inverted() @ Vector((1.0, 0.0, 0.0))
            bone.rotation_mode = "AXIS_ANGLE"
            bone.rotation_axis_angle = (math.radians(GRAZE_DEGREES * share), *axis.normalized())
    elif how != "head-up":
        raise SystemExit(f"no pose {how}")
    bpy.context.view_layer.update()


def colour_faces(mesh_obj, coat):
    """Step 3, its first half: each face its coat's colour for its material, a colour a corner."""
    colours = COATS.get(coat)
    if colours is None:
        raise SystemExit(f"no coat {coat}")
    mesh = mesh_obj.data
    names = [slot.material.name.split(".")[0] if slot.material else "" for slot in mesh_obj.material_slots]
    missing = sorted({name for name in names if name not in colours})
    if missing:
        raise SystemExit(f"coat {coat} gives no colour for {missing}")
    attribute = mesh.color_attributes.new("colour", "FLOAT_COLOR", "CORNER")
    for polygon in mesh.polygons:
        r, g, b = colours[names[polygon.material_index]]
        for loop in polygon.loop_indices:
            attribute.data[loop].color = (r, g, b, 1.0)
    for other in [a for a in mesh.color_attributes if a.name != "colour"]:
        mesh.color_attributes.remove(other)
    mesh.color_attributes.active_color = mesh.color_attributes["colour"]
    mesh.materials.clear()
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])


def cut_to(obj, most):
    """Step 3, its second half: weld, triangulate, and collapse to at most `most` triangles."""
    select_only(obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.object.mode_set(mode="OBJECT")
    for _ in range(40):
        if triangles(obj) <= most:
            return
        ratio = most / triangles(obj) * 0.995
        modifier = obj.modifiers.new("collapse", "DECIMATE")
        modifier.ratio = ratio
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    raise SystemExit(f"{obj.name}: could not cut to {most} triangles ({triangles(obj)})")


def rest_length(mesh_obj, armature):
    """Step 4's measure: the mesh's length nose to rump in the rest pose, in the world's frame."""
    pose(armature, "head-up")
    evaluated = mesh_obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.to_mesh()
    ys = [(mesh_obj.matrix_world @ v.co).y for v in mesh.vertices]
    evaluated.to_mesh_clear()
    return max(ys) - min(ys)


def stand(obj, scale):
    """Step 4: scaled evenly by `scale`, the footprint centred and the hooves on z = 0."""
    co = [v.co.copy() for v in obj.data.vertices]
    low = Vector((min(c.x for c in co), min(c.y for c in co), min(c.z for c in co)))
    high = Vector((max(c.x for c in co), max(c.y for c in co), max(c.z for c in co)))
    shift = Vector(((low.x + high.x) / 2, (low.y + high.y) / 2, low.z))
    for vertex in obj.data.vertices:
        vertex.co = (vertex.co - shift) * scale
    obj.data.update()


def animal(name, source, how, coat, length, most):
    mesh_obj, armature, added = import_animal(source)
    source_tris = triangles(mesh_obj)
    # Step 4's scale, from the rest pose, before any other pose is taken.
    scale = length / rest_length(mesh_obj, armature)
    pose(armature, how)
    select_only(mesh_obj)
    for modifier in list(mesh_obj.modifiers):
        if modifier.type == "ARMATURE":
            bpy.ops.object.modifier_apply(modifier=modifier.name)
        else:
            mesh_obj.modifiers.remove(modifier)
    # The mesh in the world's frame, its parent gone.
    world = mesh_obj.matrix_world.copy()
    mesh_obj.parent = None
    mesh_obj.matrix_world = world
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    mesh_obj.vertex_groups.clear()
    for obj in added:
        if obj is not mesh_obj:
            bpy.data.objects.remove(obj, do_unlink=True)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)
    colour_faces(mesh_obj, coat)
    cut_to(mesh_obj, most)
    stand(mesh_obj, scale)
    mesh_obj.name = name
    mesh_obj.data.name = name
    return mesh_obj, source_tris


def bale(name, diameter, most):
    """The bale, made: BALE_SIDES sides about an axis along x, lying on its round."""
    mesh = bpy.data.meshes.new(name)
    built = bmesh.new()
    radius = diameter / 2
    half = BALE_WIDTH / 2
    rings = []
    for side in (-half, half):
        ring = []
        for step in range(BALE_SIDES):
            turn = 2 * math.pi * (step + 0.5) / BALE_SIDES
            ring.append(built.verts.new((side, radius * math.cos(turn), radius + radius * math.sin(turn))))
        rings.append(ring)
    faces = []
    for step in range(BALE_SIDES):
        nxt = (step + 1) % BALE_SIDES
        faces.append((built.faces.new((rings[0][step], rings[0][nxt], rings[1][nxt], rings[1][step])), BALE_STRAW[step % 2]))
    faces.append((built.faces.new(list(reversed(rings[0]))), BALE_ENDS))
    faces.append((built.faces.new(rings[1]), BALE_ENDS))
    built.normal_update()
    bmesh.ops.recalc_face_normals(built, faces=[f for f, _ in faces])
    built.faces.index_update()
    shade = {f.index: c for f, c in faces}
    built.to_mesh(mesh)
    built.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    attribute = mesh.color_attributes.new("colour", "FLOAT_COLOR", "CORNER")
    for polygon in mesh.polygons:
        r, g, b = shade[polygon.index]
        for loop in polygon.loop_indices:
            attribute.data[loop].color = (r, g, b, 1.0)
    mesh.color_attributes.active_color = attribute
    select_only(obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.object.mode_set(mode="OBJECT")
    if triangles(obj) > most:
        raise SystemExit(f"{name}: {triangles(obj)} triangles, more than {most}")
    return obj


bpy.ops.wm.read_factory_settings(use_empty=True)
clear_scene()
made = []
shapes_report = {}
for name, source, how, coat, size, most in SHAPES:
    if source == "made":
        obj = bale(name, float(size), int(most))
        source_tris = 0
    else:
        obj, source_tris = animal(name, source, how, coat, float(size), int(most))
    made.append(obj)
    co = [v.co for v in obj.data.vertices]
    extent = [max(c[axis] for c in co) - min(c[axis] for c in co) for axis in range(3)]
    shapes_report[name] = {
        "sourceTriangles": source_tris,
        "triangles": triangles(obj),
        "lengthMetres": round(extent[1], 4),
        "widthMetres": round(extent[0], 4),
        "heightMetres": round(extent[2], 4),
    }

# Step 5: flat, as the pack is drawn; one node a shape.
for obj in made:
    select_only(obj)
    bpy.ops.object.shade_flat()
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
    export_extras=False,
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
