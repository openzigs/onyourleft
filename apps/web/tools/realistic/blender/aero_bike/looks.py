# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The road bike's materials and its three paint schemes -- #5037. Each look gives
colour, roughness and metalness as node sockets, so one recipe is baked into
each map it goes to. No look carries a maker's mark, a name or a letter.
"""

import bpy
from aero_bike.nodes import T, lin
from aero_bike.fit import *
from aero_bike.solids import bottle_axis

DEEP = lin(12, 66, 48)
WHITE = (0.78, 0.78, 0.76)
BLACK = (0.0135, 0.0135, 0.0145)
ACC = lin(24, 150, 92)
UDB = (0.0165, 0.0168, 0.0175)


def pos(t):
    return t.nd("ShaderNodeNewGeometry").outputs["Position"]


SCHEMES = dict(A="deep green and white", B="matt black carbon with green", C="white with green")


def paint_nodes(t, which, scheme):
    """colour and roughness of the painted frame or fork"""
    p = pos(t)
    x, y, z = t.sep(p)
    ab = lambda v: t.ma("ABSOLUTE", v)
    mul = lambda *a: a[0] if len(a) == 1 else t.ma("MULTIPLY", a[0], mul(*a[1:]))
    st_ = lambda v, a, s=0.0007: t.step(v, a - s, a + s)
    inv = lambda v: t.ma("SUBTRACT", 1.0, v)
    band = lambda v, a, b: mul(st_(v, a), inv(st_(v, b)))
    fib = t.noise(t.vm("MULTIPLY", p, (900, 55, 900)), 1.0, 3)
    ud = t.mix(t.step(fib, 0.35, 0.65), (0.0150, 0.0152, 0.0158), (0.0184, 0.0188, 0.0196))
    base, second, line = dict(A=(DEEP, WHITE, WHITE), B=(ud, ACC, ACC), C=(WHITE, ACC, DEEP))[
        scheme
    ]
    c = base
    ro = dict(A=0.30, B=0.46, C=0.30)[scheme]
    M = []
    Ln = []
    if which == "frame":
        b, d, n = bottle_axis()
        r = t.vm("SUBTRACT", p, tuple(b))
        s = t.vm("DOT_PRODUCT", r, tuple(d))
        h = t.vm("DOT_PRODUCT", r, tuple(n))
        sl = t.ma("SUBTRACT", s, t.ma("MULTIPLY", h, 0.55))  # slanted across the tube
        on = mul(t.step(ab(h), 0.0560, 0.0550), st_(s, 0.085, 0.004), inv(st_(s, 0.545, 0.002)))
        r2 = t.vm("SUBTRACT", p, tuple(BB))
        q = t.vm("DOT_PRODUCT", r2, tuple(ST))
        f = t.vm("DOT_PRODUCT", r2, (0, -ST[2], ST[1]))
        qs = t.ma("ADD", q, t.ma("MULTIPLY", f, 0.35))
        near = mul(t.step(f, -0.075, -0.070), t.step(f, 0.024, 0.0235))
        tt = t.vm("DOT_PRODUCT", t.vm("SUBTRACT", p, tuple(AF)), tuple(AX))
        if scheme == "A":
            M = [mul(on, band(sl, 0.205, 0.440))]
            Ln = [
                mul(on, band(sl, 0.448, 0.4545)),
                mul(on, band(sl, 0.4625, 0.4655)),
                mul(on, band(sl, 0.1905, 0.197)),
                mul(near, band(qs, 0.425, 0.500)),
                mul(near, band(qs, 0.411, 0.4165)),
            ]
        if scheme == "B":
            M = [
                mul(on, band(sl, 0.452, 0.476)),
                mul(on, band(sl, 0.486, 0.4925)),
                mul(near, band(qs, 0.452, 0.470)),
                mul(near, band(qs, 0.478, 0.4825)),
            ]
        if scheme == "C":
            M = [
                mul(t.step(ab(h), 0.0560, 0.0550), st_(s, -0.030), inv(st_(sl, 0.190))),
                mul(inv(st_(q, 0.130)), st_(y, -0.02), inv(st_(y, 0.30))),
                mul(near, band(qs, 0.440, 0.500)),
            ]
            Ln = [mul(on, band(sl, 0.199, 0.2055)), mul(near, band(qs, 0.428, 0.4335))]
        if scheme == "C":
            M[1] = mul(near, inv(st_(qs, 0.120)))
    else:
        tt = t.vm("DOT_PRODUCT", t.vm("SUBTRACT", p, tuple(AF)), tuple(AX))
        ff = t.vm("DOT_PRODUCT", t.vm("SUBTRACT", p, tuple(AF)), tuple(FWD))
        u = t.ma("ADD", tt, t.ma("MULTIPLY", ff, 0.55))
        if scheme == "A":
            M = [inv(st_(u, 0.190))]
            Ln = [band(u, 0.198, 0.2045), band(u, 0.2125, 0.2155)]
        if scheme == "B":
            M = [band(u, 0.178, 0.200), band(u, 0.209, 0.215)]
        if scheme == "C":
            M = [inv(st_(u, 0.165))]
            Ln = [band(u, 0.173, 0.179)]
    for m in M:
        c = t.mix(m, c, second)
        ro = t.mix(m, ro, 0.30) if scheme == "B" else ro
    for m in Ln:
        c = t.mix(m, c, line)
    return c, ro


def coat(scheme):
    return dict(A=1.0, B=0.0, C=1.0)[scheme]


def look(name, scheme="A"):
    t = T("M-" + name + ("-" + scheme if name.startswith("paint") else ""))
    n = None
    me = 0.0
    ex = {}
    p = pos(t)
    if name.startswith("paint"):
        c, ro = paint_nodes(t, name[6:], scheme)
        ex = dict(Coat_Weight=coat(scheme), Coat_Roughness=0.06)
    elif name == "carbon":
        f = t.noise(t.vm("MULTIPLY", p, (70, 700, 700)), 1.0, 3)
        c = t.mix(t.step(f, 0.35, 0.65), (0.0125, 0.0127, 0.0132), (0.0165, 0.0168, 0.0174))
        ro = 0.42
    elif name == "rim":
        f = t.noise(p, 420.0, 3)
        c = t.mix(t.step(f, 0.35, 0.65), (0.0195, 0.0198, 0.0205), (0.0215, 0.0219, 0.0227))
        ro = 0.33
    elif name == "tyre":
        x, y, z = t.sep(p)
        f = t.noise(p, 150.0, 4)
        c = t.mix(f, (0.013, 0.013, 0.0132), (0.0215, 0.0212, 0.0208))
        ro = 0.80
        n = t.bump(t.noise(p, 900.0, 2), 0.00025, 0.5)
    elif name == "spoke":
        c = (0.050, 0.051, 0.053)
        ro = 0.34
        me = 0.7
    elif name == "alloyblack":
        c = (0.0190, 0.0190, 0.0200)
        ro = 0.36
        me = 0.35
    elif name == "alloydark":
        c = (0.130, 0.132, 0.138)
        ro = 0.33
        me = 1.0
    elif name == "ringdark":
        c = (0.085, 0.086, 0.090)
        ro = 0.36
        me = 1.0
    elif name == "steel":
        c = (0.50, 0.50, 0.51)
        ro = 0.27
        me = 1.0
    elif name == "cog":
        c = (0.34, 0.34, 0.345)
        ro = 0.30
        me = 1.0
    elif name == "chain":
        c = (0.42, 0.415, 0.405)
        ro = 0.30
        me = 0.9
    elif name == "chaininner":
        c = (0.17, 0.168, 0.165)
        ro = 0.36
        me = 0.85
    elif name == "plastic":
        c = (0.0145, 0.0145, 0.0152)
        ro = 0.40
    elif name == "lever":
        c = (0.0170, 0.0172, 0.0180)
        ro = 0.30
    elif name == "hood":
        c = (0.0165, 0.0165, 0.0168)
        ro = 0.68
        n = t.bump(t.noise(p, 1100.0, 1), 0.0003, 0.35)
    elif name == "saddle":
        c = (0.0150, 0.0150, 0.0155)
        ro = 0.55
        n = t.bump(t.noise(p, 1500.0, 2), 0.0002, 0.3)
    elif name == "bottle":
        b, d, nn = bottle_axis()
        s = t.vm("DOT_PRODUCT", t.vm("SUBTRACT", p, tuple(b)), tuple(d))
        g = t.ma("MULTIPLY", t.step(s, 0.2760, 0.2766), t.step(s, 0.2850, 0.2844))
        c = (0.060, 0.062, 0.066)
        ro = 0.48
        n = t.bump(g, 0.0012, -1.0)
    elif name == "lamp":
        c = (0.32, 0.012, 0.010)
        ro = 0.22
    elif name == "tape":
        u, v, _ = t.sep(t.attr("suv"))
        q = t.ma("FRACT", t.ma("ADD", v, u))
        e = t.step(q, 0.0, 0.07)
        c = t.mix(
            e,
            (0.006, 0.006, 0.006),
            t.mix(t.noise(p, 500.0, 2), (0.0140, 0.0140, 0.0145), (0.0215, 0.0215, 0.0220)),
        )
        ro = 0.72
        n = t.bump(t.ma("ADD", e, t.ma("MULTIPLY", t.noise(p, 1300.0, 1), 0.2)), 0.0008, 0.7)
    else:
        raise SystemExit("no look " + name)
    t.set(Base_Color=c, Roughness=ro, Metallic=me, **({"Normal": n} if n is not None else {}), **ex)
    t.m["src"] = 1
    LOOKS[t.m.name] = (t, c, ro, me)
    return t.m


LOOKS = {}
