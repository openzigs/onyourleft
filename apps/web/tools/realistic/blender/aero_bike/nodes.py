# SPDX-License-Identifier: AGPL-3.0-or-later
"""A small helper so that a material reads like a formula -- #5037."""

import bpy


class T:
    def __init__(s, name):
        old = bpy.data.materials.get(name)
        if old:
            bpy.data.materials.remove(old)
        s.m = bpy.data.materials.new(name)
        s.m.use_nodes = True
        s.nt = s.m.node_tree
        s.bs = s.nt.nodes["Principled BSDF"]

    def nd(s, t, **k):
        n = s.nt.nodes.new(t)
        for a, v in k.items():
            setattr(n, a, v)
        return n

    def put(s, v, sock):
        if v is None:
            return
        if isinstance(v, bpy.types.NodeSocket):
            s.nt.links.new(v, sock)
        else:
            if hasattr(sock.default_value, "__len__") and not hasattr(v, "__len__"):
                v = (v,) * len(sock.default_value)
            if (
                hasattr(sock.default_value, "__len__")
                and len(sock.default_value) == 4
                and len(v) == 3
            ):
                v = (*v, 1)
            sock.default_value = v

    def ma(s, op, a, b=None, c=None, cl=False):
        n = s.nd("ShaderNodeMath", operation=op, use_clamp=cl)
        [s.put(v, n.inputs[i]) for i, v in enumerate((a, b, c))]
        return n.outputs[0]

    def vm(s, op, a, b=None):
        n = s.nd("ShaderNodeVectorMath", operation=op)
        s.put(a, n.inputs[0])
        s.put(b, n.inputs[1])
        return n.outputs["Value"] if op in ("LENGTH", "DOT_PRODUCT", "DISTANCE") else n.outputs[0]

    def attr(s, name):
        return s.nd("ShaderNodeAttribute", attribute_name=name).outputs["Vector"]

    def sep(s, v):
        n = s.nd("ShaderNodeSeparateXYZ")
        s.put(v, n.inputs[0])
        return n.outputs[0], n.outputs[1], n.outputs[2]

    def comb(s, x, y, z=0):
        n = s.nd("ShaderNodeCombineXYZ")
        s.put(x, n.inputs[0])
        s.put(y, n.inputs[1])
        s.put(z, n.inputs[2])
        return n.outputs[0]

    def mix(s, f, a, b, mode="MIX"):
        n = s.nd("ShaderNodeMix", data_type="RGBA", blend_type=mode)
        s.put(f, n.inputs[0])
        s.put(a, n.inputs[6])
        s.put(b, n.inputs[7])
        return n.outputs[2]

    def step(s, v, a, b, o0=0, o1=1):  # smooth ramp from a to b
        n = s.nd("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
        s.put(v, n.inputs[0])
        s.put(a, n.inputs[1])
        s.put(b, n.inputs[2])
        s.put(o0, n.inputs[3])
        s.put(o1, n.inputs[4])
        return n.outputs[0]

    def noise(s, v, scale, detail=3, rough=0.5):
        n = s.nd("ShaderNodeTexNoise")
        s.put(v, n.inputs[0])
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        return n.outputs[0]

    def img(s, path, v, alpha=False):
        n = s.nd("ShaderNodeTexImage", extension="CLIP", interpolation="Cubic")
        n.image = bpy.data.images.load(path, check_existing=True)
        s.put(v, n.inputs[0])
        return n.outputs[0], n.outputs[1]

    def bump(s, h, dist, strength=1, normal=None):
        n = s.nd("ShaderNodeBump")
        n.inputs["Strength"].default_value = strength
        n.inputs["Distance"].default_value = dist
        s.put(h, n.inputs["Height"])
        if normal is not None:
            s.put(normal, n.inputs["Normal"])
        return n.outputs[0]

    def set(s, **k):
        for a, v in k.items():
            s.put(v, s.bs.inputs[a.replace("_", " ")])
        return s.m


def lin(r, g, b):
    return tuple(
        ((c / 255 + 0.055) / 1.055) ** 2.4 if c / 255 > 0.04045 else c / 255 / 12.92
        for c in (r, g, b)
    )
