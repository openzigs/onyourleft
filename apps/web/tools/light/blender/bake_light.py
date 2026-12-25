# SPDX-License-Identifier: AGPL-3.0-or-later
"""The light of a route's scene, worked out by Cycles -- #4641.

Run by `tools/light/main.ts`, headless:

    Blender -b --factory-startup --python bake_light.py -- <work directory>

The work directory holds `scene.json` and `ground.f32`, written from the app's
own placement (`tools/light/scene.ts`). This writes one little-endian float32
raster a plane beside them, and `baked.json` with their shape. It decides
nothing about the route: a scene of other trees is another `scene.json`.

A receiver is a sheet laid over the ground at some height, and no ray sees it.
Each is cut into the squares `scene.json` lists, and only those are worked out.

A thing must not shade itself: a sample at 5 m in a tree is how shaded that
tree is by its NEIGHBOURS. So a surface struck from behind is let through, and
a ray that starts inside a crown or a building leaves it unhindered.

CPU only, a fixed seed, no denoiser and no adaptive sampling: the same scene is
the same light.
"""

import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

WORK = sys.argv[sys.argv.index("--") + 1]
with open(os.path.join(WORK, "scene.json"), encoding="utf-8") as handle:
    SCENE = json.load(handle)

SQUARE = SCENE["squareMetres"]
SQUARES = SCENE["squares"]
GROUND_STEP = SCENE["groundStepMetres"]
GROUND_SIDE = SQUARE // GROUND_STEP + 1
GROUND = np.fromfile(os.path.join(WORK, "ground.f32"), dtype="<f4").reshape(
    len(SQUARES), GROUND_SIDE, GROUND_SIDE
)
SUN = Vector((SCENE["sun"][0], -SCENE["sun"][2], SCENE["sun"][1])).normalized()


def material(name, colour, stops=1):
    """A matt surface that lets through a ray that strikes it from behind.

    One that `stops` less than all of the light is that share of the surface
    and the rest of it nothing: a bare crown, whose twigs are finer than this
    scene is modelled.
    """
    made = bpy.data.materials.new(name)
    made.use_nodes = True
    tree = made.node_tree
    tree.nodes.clear()
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    mix = tree.nodes.new("ShaderNodeMixShader")
    front = tree.nodes.new("ShaderNodeBsdfDiffuse")
    front.inputs["Color"].default_value = (colour, colour, colour, 1)
    behind = tree.nodes.new("ShaderNodeBsdfTransparent")
    geometry = tree.nodes.new("ShaderNodeNewGeometry")
    tree.links.new(geometry.outputs["Backfacing"], mix.inputs["Fac"])
    if stops < 1:
        whole = front
        front = tree.nodes.new("ShaderNodeMixShader")
        front.inputs["Fac"].default_value = stops
        tree.links.new(behind.outputs[0], front.inputs[1])
        tree.links.new(whole.outputs[0], front.inputs[2])
    tree.links.new(front.outputs[0], mix.inputs[1])
    tree.links.new(behind.outputs[0], mix.inputs[2])
    tree.links.new(mix.outputs[0], out.inputs["Surface"])
    return made


def linked(name, mesh, collection):
    made = bpy.data.objects.new(name, mesh)
    collection.objects.link(made)
    return made


def collection(name):
    made = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(made)
    return made


def outward(mesh):
    """Faces turned to look outward, which is what `Backfacing` is read from."""
    work = bmesh.new()
    work.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(work, faces=work.faces)
    work.to_mesh(mesh)
    work.free()


def unit_crown():
    """`CROWN_LUMPS` as ONE closed skin: a lump's far side inside another would shade the tree itself."""
    work = bmesh.new()
    for x, y, z, radius in SCENE["crownLumps"]:
        bmesh.ops.create_icosphere(
            work, subdivisions=2, radius=radius, matrix=Matrix.Translation((x, -z, y))
        )
    mesh = bpy.data.meshes.new("crown")
    work.to_mesh(mesh)
    work.free()
    holder = linked("crown-source", mesh, bpy.context.scene.collection)
    remesh = holder.modifiers.new("one-skin", "REMESH")
    remesh.mode = "VOXEL"
    remesh.voxel_size = 0.14
    whole = bpy.data.meshes.new_from_object(
        holder.evaluated_get(bpy.context.evaluated_depsgraph_get())
    )
    bpy.data.objects.remove(holder)
    outward(whole)
    return whole


def placed(name, mesh, placements, into):
    """An instance of `mesh` at each `[x, y, z, yaw, scale x, y, z]` of the app's axes."""
    for index, (x, y, z, yaw, sx, sy, sz) in enumerate(placements):
        made = linked(f"{name}-{index}", mesh, into)
        made.matrix_world = (
            Matrix.Translation((x, -z, y))
            @ Matrix.Rotation(yaw, 4, "Z")
            @ Matrix.Diagonal((sx, sz, sy, 1))
        )


def prisms(outlines, into, surface):
    work = bmesh.new()
    for each in outlines:
        ring = each["outline"]
        points = [(ring[i], -ring[i + 1]) for i in range(0, len(ring), 2)]
        foot = [work.verts.new((x, y, each["foot"])) for x, y in points]
        top = [work.verts.new((x, y, each["top"])) for x, y in points]
        for i in range(len(points)):
            j = (i + 1) % len(points)
            work.faces.new((foot[i], foot[j], top[j], top[i]))
        work.faces.new(top)
        work.faces.new(foot[::-1])
    bmesh.ops.recalc_face_normals(work, faces=work.faces)
    mesh = bpy.data.meshes.new("mapped-buildings")
    work.to_mesh(mesh)
    work.free()
    mesh.materials.append(surface)
    linked("mapped-buildings", mesh, into)


def ground_sheet():
    """The ground itself, over every square."""
    side = GROUND_SIDE
    steps = np.arange(side) * GROUND_STEP
    across, along = np.meshgrid(steps, steps)
    points = np.empty((len(SQUARES), side, side, 3), dtype=np.float32)
    for at, (ix, iz) in enumerate(SQUARES):
        points[at, :, :, 0] = ix * SQUARE + across
        points[at, :, :, 1] = -(iz * SQUARE + along)
        points[at, :, :, 2] = GROUND[at]
    corner = np.arange(side * side).reshape(side, side)
    ring = (corner[1:, :-1], corner[1:, 1:], corner[:-1, 1:], corner[:-1, :-1])
    faces = np.stack(ring, axis=-1).reshape(-1, 4)
    every = faces[None] + np.arange(len(SQUARES))[:, None, None] * side * side
    return quads("ground", points.reshape(-1, 3), every.reshape(-1, 4))


def quads(name, points, faces):
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set("co", points.astype(np.float32).reshape(-1))
    mesh.loops.add(faces.size)
    mesh.loops.foreach_set("vertex_index", faces.reshape(-1).astype(np.int32))
    mesh.polygons.add(len(faces))
    mesh.polygons.foreach_set("loop_start", np.arange(len(faces), dtype=np.int32) * 4)
    mesh.update(calc_edges=True)
    return mesh


def receiver(height, squares, columns, down):
    """A sheet over `squares`, `height` metres above the ground, each square on its place in a picture.

    Level steps, one a cell of the ground's grid: what a slope's own tilt does
    to its light is the app's to work out, from the ground's own normal.
    """
    cells = GROUND_SIDE - 1
    column, row = np.meshgrid(np.arange(cells), np.arange(cells))
    points, places = [], []
    corners = ((0, 1), (1, 1), (1, 0), (0, 0))
    for at, square in enumerate(squares):
        ix, iz = SQUARES[square]
        grid = GROUND[square]
        middle = (grid[:-1, :-1] + grid[1:, :-1] + grid[:-1, 1:] + grid[1:, 1:]) / 4 + height
        for right, far in corners[::-1] if down else corners:
            across, along = column + right, row + far
            points.append(
                np.stack(
                    (
                        ix * SQUARE + across * GROUND_STEP,
                        -(iz * SQUARE + along * GROUND_STEP),
                        middle,
                    ),
                    axis=-1,
                )
            )
            places.append(
                np.stack(
                    (
                        (at % columns + across / cells) / columns,
                        (at // columns + along / cells) / columns,
                    ),
                    axis=-1,
                )
            )
    # Four corners a cell, side by side.
    shape = (len(squares), 4, cells, cells)
    points = np.stack(points).reshape(*shape, 3).transpose(0, 2, 3, 1, 4).reshape(-1, 3)
    places = np.stack(places).reshape(*shape, 2).transpose(0, 2, 3, 1, 4).reshape(-1, 2)
    mesh = quads("receiver", points, np.arange(len(points)).reshape(-1, 4))
    layer = mesh.uv_layers.new(name="light")
    layer.data.foreach_set("uv", places.astype(np.float32).reshape(-1))
    return mesh


def settings():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    cycles = scene.cycles
    cycles.device = "CPU"
    cycles.seed = 4641
    cycles.use_animated_seed = False
    cycles.use_adaptive_sampling = False
    cycles.use_denoising = False
    cycles.max_bounces = 1
    cycles.diffuse_bounces = 1
    cycles.transparent_max_bounces = 64
    cycles.sample_clamp_indirect = 0
    cycles.use_fast_gi = False
    scene.render.bake.margin = 0
    scene.render.bake.use_clear = True
    scene.render.threads_mode = "FIXED"
    scene.render.threads = SCENE["threads"]


def world(strength):
    made = bpy.data.worlds.new("sky")
    made.use_nodes = True
    made.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
    made.node_tree.nodes["Background"].inputs[1].default_value = strength
    bpy.context.scene.world = made
    return made.node_tree.nodes["Background"].inputs[1]


for each in list(bpy.data.objects):
    bpy.data.objects.remove(each)
settings()
sky = world(0.0)
lamp = bpy.data.lights.new("sun", "SUN")
lamp.angle = math.radians(SCENE["sunAcrossDegrees"])
lamp_object = linked("sun", lamp, bpy.context.scene.collection)
lamp_object.rotation_euler = SUN.to_track_quat("Z", "Y").to_euler()

plants = collection("plants")
walls = collection("walls")
floor = collection("floor")
sheets = collection("sheets")

albedo = SCENE["albedo"]
crown = unit_crown()
for stops in sorted(set(SCENE["crownsStop"])):
    skin = crown.copy()
    skin.materials.clear()
    skin.materials.append(material("crown", albedo["leaf" if stops == 1 else "twig"], stops))
    those = [at for at, each in zip(SCENE["crowns"], SCENE["crownsStop"]) if each == stops]
    placed(f"crown-{stops}", skin, those, plants)

wall = material("wall", albedo["wall"])
cube = bmesh.new()
bmesh.ops.create_cube(cube, size=1.0)
box = bpy.data.meshes.new("box")
cube.to_mesh(box)
cube.free()
outward(box)
box.materials.append(wall)
placed("box", box, SCENE["boxes"], walls)
if SCENE["prisms"]:
    prisms(SCENE["prisms"], walls, wall)

ground = ground_sheet()
ground.materials.append(material("ground", albedo["ground"]))
ground_object = linked("ground", ground, floor)
# Ground gives light back and throws no shade: the app's own shade is of what stands on it.
ground_object.visible_shadow = False

LEFT = min(ix for ix, _ in SQUARES)
NEAR = min(iz for _, iz in SQUARES)
WIDE = max(ix for ix, _ in SQUARES) - LEFT + 1
DEEP = max(iz for _, iz in SQUARES) - NEAR + 1


def seen(of, shown):
    # Both: Cycles reaches the sky by a shadow ray and by a diffuse one, and weighs the two.
    for each in of.objects:
        each.visible_shadow = shown
        each.visible_diffuse = shown


def baked(plane):
    """One plane's raster over the whole route, `NaN` where there is no square."""
    per = round(SQUARE / plane["texelMetres"])
    whole = np.full((DEEP * per, WIDE * per), np.nan, dtype=np.float32)
    columns = max(1, 1024 // per)
    batch = columns * columns
    seen(plants, plane["plants"])
    seen(walls, plane["walls"])
    ground_object.visible_diffuse = plane["pass"] == "INDIRECT"
    sky.default_value = plane["sky"]
    lamp.energy = plane["sun"]
    bpy.context.scene.cycles.samples = plane["samples"]
    for start in range(0, len(SQUARES), batch):
        squares = range(start, min(start + batch, len(SQUARES)))
        image = bpy.data.images.new(
            "light", columns * per, columns * per, alpha=False, float_buffer=True, is_data=True
        )
        surface = bpy.data.materials.new("sheet")
        surface.use_nodes = True
        surface.node_tree.nodes.clear()
        matt = surface.node_tree.nodes.new("ShaderNodeBsdfDiffuse")
        end = surface.node_tree.nodes.new("ShaderNodeOutputMaterial")
        surface.node_tree.links.new(matt.outputs[0], end.inputs["Surface"])
        node = surface.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        surface.node_tree.nodes.active = node
        mesh = receiver(plane["height"], squares, columns, plane["down"])
        mesh.materials.append(surface)
        laid = linked("sheet", mesh, sheets)
        # Left visible to a camera, of which there is none: Cycles drops an object nothing can see.
        for ray in ("diffuse", "glossy", "transmission", "volume_scatter", "shadow"):
            setattr(laid, f"visible_{ray}", False)
        bpy.ops.object.select_all(action="DESELECT")
        laid.select_set(True)
        bpy.context.view_layer.objects.active = laid
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={plane["pass"]}, use_clear=True, margin=0)
        pixels = np.empty(image.size[0] * image.size[1] * 4, dtype=np.float32)
        image.pixels.foreach_get(pixels)
        picture = pixels.reshape(image.size[1], image.size[0], 4)[:, :, 0]
        for at, square in enumerate(squares):
            ix, iz = SQUARES[square]
            row, column = (at // columns) * per, (at % columns) * per
            top, left = (iz - NEAR) * per, (ix - LEFT) * per
            whole[top : top + per, left : left + per] = picture[row : row + per, column : column + per]
        bpy.data.objects.remove(laid)
        bpy.data.meshes.remove(mesh)
        bpy.data.materials.remove(surface)
        bpy.data.images.remove(image)
    return whole


report = {"left": LEFT, "near": NEAR, "wide": WIDE, "deep": DEEP}
for plane in SCENE["planes"]:
    raster = baked(plane)
    raster.astype("<f4").tofile(os.path.join(WORK, f"{plane['name']}.f32"))
    print("LIGHT", plane["name"], float(np.nanmin(raster)), float(np.nanmean(raster)), float(np.nanmax(raster)), flush=True)
with open(os.path.join(WORK, "baked.json"), "w", encoding="utf-8") as handle:
    json.dump(report, handle)
