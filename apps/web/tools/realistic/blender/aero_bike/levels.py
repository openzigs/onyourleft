# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The road bike's two cheaper levels -- #5037: `mid`, for every other rider drawn
in the near body, and `far`, for the riders drawn as stand-ins.

Both are cut from the near bike AFTER its pictures are laid out, so that they
wear the near bike's own maps and one bicycle never changes colour with its
level. A melted or lofted part is collapsed to the triangles named here; a part
made of circles is made again with fewer sides, its picture coordinates in the
same metres, and laid on the near part's place in the picture by `like`.
"""

from aero_bike import parts
from aero_bike.parts import *

# Triangles each part is collapsed to. A part in neither table nor made again
# below is left off the level.
MID = {
    "frame": 640,
    "fork": 240,
    "post": 40,
    "cockpit": 164,
    "hood.L": 72,
    "hood.R": 72,
    "saddle": 124,
    "bottle": 64,
    "tape.L": 64,
    "tape.R": 64,
    "lever.L": 30,
    "lever.R": 30,
    "hub.R": 60,
    "hub.F": 60,
    "arm.R": 44,
    "arm.L": 44,
    "pedal.R": 44,
    "pedal.L": 44,
    "mech": 40,
    "cage-1": 12,
    "cage1": 12,
    "fmech": 20,
    "fcage": 16,
    "caliperR": 36,
    "caliperF": 36,
    "rails": 24,
    "lamp": 28,
    "bottlecap": 28,
    "bottlecage": 16,
    "cover": 12,
}
FAR = {
    "frame": 180,
    "fork": 64,
    "post": 12,
    "cockpit": 44,
    "saddle": 36,
    "bottle": 16,
    "tape.L": 22,
    "tape.R": 22,
    "arm.R": 12,
    "arm.L": 12,
    "pedal.R": 8,
    "pedal.L": 8,
}
SIDES = dict(mid=28, far=14)  # of a wheel
RIM = dict(
    mid=[(0, 0.3400), (0.0140, 0.3262), (0.0149, 0.2985), (0, 0.2600)],
    far=[(0, 0.3400), (0.0147, 0.3080), (0, 0.2600)],
)


def facing(v, f, uv, away):
    """turns each face so that it looks the way `away(middle)` says"""
    out, coords = [], []
    for q, c in zip(f, uv):
        n = np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]])
        flip = n @ away(v[list(q)].mean(0)) < 0
        out.append(q[::-1] if flip else q)
        coords.append(c[::-1] if flip else c)
    return out, coords


def on_wheel(c, x, r, a):
    return c + V(x, -r * np.sin(a), r * np.cos(a))


def ring(c, tag, level):
    """tyre and rim as one tube of few sides"""
    n = SIDES[level]
    prof = RIM[level]
    v = np.array([on_wheel(c, x, r, 2 * np.pi * k / n) for k in range(n) for x, r in prof])
    m = len(prof)
    across = [0.0, 0.0102, 0.0202, 0.0298, 0.0482, 0.0743, 0.1018]  # the near rim's own, in metres
    radii = [0.3400, 0.3360, 0.3262, 0.3168, 0.2985, 0.2725, 0.2600]
    cu = [float(np.interp(-r, [-q for q in radii], across)) for _, r in prof]
    long = 0.330 * 2 * np.pi / n
    f, uv = [], []
    for k in range(n):
        j = (k + 1) % n
        u0, u1 = k % 4 * long, (k % 4 + 1) * long
        for i in range(m - 1):
            f.append((k * m + i, k * m + i + 1, j * m + i + 1, j * m + i))
            uv.append([(u0, cu[i]), (u0, cu[i + 1]), (u1, cu[i + 1]), (u1, cu[i])])

    def away(p):
        radial = V(0, *(p - c)[1:])
        return p - (c + nz(radial) * 0.305)

    f, uv = facing(v, f, uv, away)
    half = P("ring" + tag, "wheelR" if tag == ".R" else "wheelF", "-", (v, f), uv)
    return merge(half["name"], half["group"], "-", [half, mir(half)], like="ring.R", weld=1)


def spokes(near):
    """each blade as one flat strip with two faces, each on corners of its own: of two faces on the same four, the file
    holds one, and the blade is not there from the other side. The hub's corners first, then the rim's"""
    v = near["v"].reshape(-1, 8, 3)
    out, f, uv = [], [], []
    c = near["uv"][0]
    u = sorted({p[0] for p in c})
    w = sorted({p[1] for p in c})
    spot = [(u[0], w[0]), (u[1], w[0]), (u[1], w[1]), (u[0], w[1])]
    for k, blade in enumerate(v):
        out += [blade[i] for i in (0, 2, 0, 2, 6, 4, 6, 4)]
        f += [tuple(k * 8 + i for i in q) for q in ((0, 1, 4, 5), (7, 6, 3, 2))]
        uv += [spot, spot[::-1]]
    return P(near["name"], near["group"], "spoke", (np.array(out), f), uv, like="spokes.R", flat=1)


def disc(name, group, c, x, bore, r, n, look_x, like, phase=0.0):
    """one face of a ring (or, with no bore, a plate), its picture seen square on"""
    p = [
        on_wheel(c, x, q, phase + 2 * np.pi * k / n)
        for q in (r, bore)[: 2 if bore else 1]
        for k in range(n)
    ]
    f = [(k, (k + 1) % n, n + (k + 1) % n, n + k) for k in range(n)] if bore else [tuple(range(n))]
    v = np.array(p)
    uv = [[(v[i][1], v[i][2]) for i in q] for q in f]
    f, uv = facing(v, f, uv, lambda _: V(look_x, 0, 0))
    return P(name, group, "-", (v, f), uv, like=like, flat=1)


def rotor(c, tag):
    """the brake disc's two faces and the outer face of its arms"""
    rear = tag == ".R"
    R, x = (0.070, 0.0555) if rear else (0.080, 0.0345)
    group = "wheelR" if rear else "wheelF"
    n = 15
    out = []
    for s in (1, -1):
        v = np.array(
            [
                on_wheel(c, x + s * 0.0009, r, 2 * np.pi * k / n)
                for k in range(n)
                for r in (R - 0.0140, R)
            ]
        )
        f = [(k * 2, k * 2 + 1, (k + 1) % n * 2 + 1, (k + 1) % n * 2) for k in range(n)]
        long = R * 2 * np.pi / n
        uv = [
            [
                (k % 3 * long, 0),
                (k % 3 * long, 0.014),
                ((k % 3 + 1) * long, 0.014),
                ((k % 3 + 1) * long, 0),
            ]
            for k in range(n)
        ]
        f, uv = facing(v, f, uv, lambda _, s=s: V(s, 0, 0))
        out.append(P("rotor" + tag, group, "-", (v, f), uv, flat=1))
    return merge("rotor" + tag, group, "-", out, like="rotor" + tag, flat=1)


def cassette(c):
    """five of the twelve cogs, each a rim and the face down to the next"""
    v, f, uv = [], [], []
    n = 12
    chosen = [0, 3, 6, 9, 11]
    tip = [pr(k) + TIP * 0.9 for k in COGS]

    def band(a, b, sa, sb, teeth):
        for k in range(n):
            q0, q1 = 2 * np.pi * k / n, 2 * np.pi * (k + 1) / n
            u0 = (k * teeth / n) % 1
            u1 = u0 + teeth / n
            o = len(v)
            v.extend(
                [on_wheel(c, *a, q0), on_wheel(c, *b, q0), on_wheel(c, *b, q1), on_wheel(c, *a, q1)]
            )
            f.append((o, o + 1, o + 2, o + 3))
            uv.append(
                [
                    parts.strip(u0, *sa),
                    parts.strip(u0, *sb),
                    parts.strip(u1, *sb),
                    parts.strip(u1, *sa),
                ]
            )

    for at, i in enumerate(chosen):
        inner = (
            (cogx(chosen[at - 1]), tip[chosen[at - 1]] - 0.0012)
            if at
            else (cogx(0) - 0.001, 0.0122)
        )
        band((cogx(i) - 0.001, tip[i]), inner, (1, 0.0), (1, 1.1), COGS[i])
    band((cogx(11) + 0.001, tip[11]), (cogx(11) + 0.001, 0.0200), (2, 0.0), (2, 1.0), 1)
    split = 5 * n
    v = np.array(v)
    fa, ua = facing(v, f[:split], uv[:split], lambda _: V(-1, 0, 0))
    fb, ub = facing(v, f[split:], uv[split:], lambda _: V(1, 0, 0))
    return P("cassette", "wheelR", "-", (v, fa + fb), ua + ub, like="cassette.L", flat=1)


def spider(near):
    """the spider's five legs, each straight from its middle to the big ring"""
    f, uv = [], []
    for q, c in zip(near["f"], near["uv"]):
        if min(q) % 12 >= 4:
            continue
        lift = [i + 4 if i % 12 >= 4 else i for i in q]
        f.append(tuple(lift))
        uv.append(c)
    return P("spider", "crank", "-", (near["v"], f), uv, like="spider", flat=1)


def middle(near):
    """the parts of the middle level that are made again; `near` is the near bike's by name"""
    big = pr(52)
    small = pr(36)
    out = [ring(RA, ".R", "mid"), ring(FA, ".F", "mid")]
    out += [spokes(near["spokes.R"]), spokes(near["spokes.F"])]
    out += [rotor(RA, ".R"), rotor(FA, ".F"), cassette(RA), spider(near["spider"])]
    out += [
        disc("ringbig", "crank", BB, CL_BIG - 0.0012, big - 0.0135, big, 24, -1, "ringbig"),
        disc("ringbig", "crank", BB, CL_BIG + 0.0012, big - 0.0135, big, 16, 1, "ringbig"),
        disc("ringsmall", "crank", BB, CL_SMALL, small - 0.0150, small, 12, 1, "ringsmall"),
    ]
    for k, (c, n) in enumerate(((J1, 12), (parts.J2, 14))):
        name = "jockey%d" % k
        out.append(disc(name, "frame", c, X - 0.0009, None, pr(n), 8, -1, name + "-1"))
        out[-1]["moves"] = name
    out.append(parts.chain("mid"))
    return out


def farthest(near):
    """the parts of the far level that are made again"""
    big = pr(52)
    out = [ring(RA, ".R", "far"), ring(FA, ".F", "far")]
    out.append(disc("ringbig", "crank", BB, CL_BIG, big - 0.0135, big, 10, -1, "ringbig"))
    return out
