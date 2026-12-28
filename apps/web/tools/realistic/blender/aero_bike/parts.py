# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Every part of the road bike -- #5037, at two levels: `hi=True` is the master the
maps are baked from, `hi=False` the bike the app draws near. `levels.py` makes
the two cheaper ones.

A part is a dict of name, group, look, v, f, uv and first. `uv` is one (u, v) a
face corner, in metres; `first` says which faces own their piece of the picture,
and the others repeat it. `group` is what the part moves with: frame, steer,
wheelR, wheelF, crank, pedalR or pedalL.
"""

from aero_bike.solids import *

X = CL_BIG


def lu(p, n, m, wrap=True, seam=0):
    """uv in metres for m stations of n points; caps are laid flat beside it"""
    v, f = p
    v = np.asarray(v, float)
    G = v[: n * m].reshape(m, n, 3)
    per = np.linalg.norm(np.roll(G, -1, 1) - G, axis=2)
    cu = np.concatenate([np.zeros((m, 1)), np.cumsum(per, 1)], 1).mean(0)
    ln = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(G, axis=0), axis=2).mean(1))])
    out = []
    ns = n if wrap else n - 1
    k = 0
    for q in f:
        i, j = divmod(k, ns)
        if i < m - 1 and len(q) == 4:
            out.append(
                [(cu[j], ln[i]), (cu[j + 1], ln[i]), (cu[j + 1], ln[i + 1]), (cu[j], ln[i + 1])]
            )
            k += 1
            continue
        c = v[list(q)]
        o = c.mean(0)
        nr = np.linalg.svd(c - o)[2]
        out.append(
            [
                (10 * (1 + (k - (m - 1) * ns)) + float((x - o) @ nr[0]), float((x - o) @ nr[1]))
                for x in c
            ]
        )
        k += 1
    return out


def ll(p, m, n, wrap=True):
    """uv in metres for a lathe: n steps of m profile points"""
    return lu(p, m, n, wrap)


def P(name, group, look, p, uv=None, first=None, **k):
    v, f = p
    f = [tuple(int(i) for i in q) for q in f]
    return dict(
        name=name,
        group=group,
        look=look,
        v=np.asarray(v, float),
        f=f,
        uv=uv,
        first=first if first is not None else np.ones(len(f), bool),
        **k,
    )


def merge(name, group, look, ps, **k):
    v, f = join(*[(q["v"], q["f"]) for q in ps])
    return dict(
        name=name,
        group=group,
        look=look,
        v=v,
        f=f,
        uv=sum([q["uv"] for q in ps], []) if ps[0]["uv"] is not None else None,
        first=np.concatenate([q["first"] for q in ps]),
        **k,
    )


def again(q, p):
    r = dict(q)
    r["v"], r["f"] = np.asarray(p[0], float), p[1]
    r["first"] = np.zeros(len(p[1]), bool)
    return r


def mir(q, name=None, group=None):
    """the other side of the bike, sharing the same texture"""
    r = dict(q)
    r["v"] = q["v"] * [-1, 1, 1]
    r["f"] = [t[::-1] for t in q["f"]]
    r["uv"] = [t[::-1] for t in q["uv"]] if q["uv"] is not None else None
    r["first"] = np.zeros(len(q["f"]), bool)
    r["name"] = name or q["name"]
    r["group"] = group or q["group"]
    return r


# ---------------------------------------------------------------- wheels
def section():
    ty = [(0.0140 * np.sin(a), 0.3262 + 0.0138 * np.cos(a)) for a in np.linspace(0, 2.28, 26)]
    rim = [
        (0.0090, 0.3192),
        (0.0118, 0.3184),
        (0.0132, 0.3166),
        (0.0139, 0.3150),
        (0.0143, 0.3135),
    ] + [
        (x, r)
        for x, r in cat(
            [
                (0.0143, 0.3135),
                (0.0149, 0.304),
                (0.0148, 0.293),
                (0.0138, 0.281),
                (0.0116, 0.2705),
                (0.0078, 0.2632),
                (0.0035, 0.2603),
                (0, 0.2600),
            ],
            40,
        )[1:]
    ]
    return ty, rim


NW = 56  # sides of the game wheel; the flat-sided bake source uses the same number, so that the bead line is baked straight


def wheel(c, rear, hi):
    g = "wheelR" if rear else "wheelF"
    o = []
    ty, rim = section()
    tag = ".R" if rear else ".F"
    if hi == "ring":
        return [
            P("tyreflat", g, "tyre", outward(*lathe([(-x, r) for x, r in ty[:0:-1]] + ty, NW, c))),
            P(
                "rimflat",
                g,
                "rim",
                outward(*lathe([(-x, r) for x, r in rim[:-1]] + rim[::-1], NW, c)),
            ),
        ]
    if hi:
        o += [
            P(
                "tyre" + tag,
                g,
                "tyre",
                outward(*lathe([(-x, r) for x, r in ty[:0:-1]] + ty, 360, c)),
            ),
            P(
                "rim" + tag,
                g,
                "rim",
                outward(*lathe([(-x, r) for x, r in rim[:-1]] + rim[::-1], 360, c)),
            ),
        ]
        o.append(
            P(
                "valve" + tag,
                g,
                "steel",
                join(
                    cyl(c + V(0, 0, -0.262), c + V(0, 0, -0.225), 0.0028, 20),
                    cyl(c + V(0, 0, -0.225), c + V(0, 0, -0.219), 0.0021, 16),
                    cyl(c + V(0, 0, -0.262), c + V(0, 0, -0.2565), 0.0042, 20),
                ),
            )
        )
    else:
        N = NW
        S = 8
        prof = [
            (0, 0.3400),
            (0.0098, 0.3360),
            (0.0140, 0.3262),
            (0.0136, 0.3168),
            (0.0149, 0.2985),
            (0.0122, 0.2725),
            (0, 0.2600),
        ]
        half = []
        a = lathe(prof, N, c, closed=False)
        m = len(prof)
        cu = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(np.array(prof), axis=0).T))])
        uv = []
        first = []
        for k in range(N):
            for j in range(m - 1):
                u0, u1 = (k % S) * 0.330 * 2 * np.pi / N, (k % S + 1) * 0.330 * 2 * np.pi / N
                uv.append([(u0, cu[j]), (u0, cu[j + 1]), (u1, cu[j + 1]), (u1, cu[j])])
                first.append(k < S)
        h = P("ring" + tag, g, "-", a, uv, np.array(first) if rear else np.zeros(len(uv), bool))
        if h["v"] is not None:
            vol = np.cross(
                h["v"][h["f"][0][1]] - h["v"][h["f"][0][0]],
                h["v"][h["f"][0][2]] - h["v"][h["f"][0][0]],
            ) @ (h["v"][h["f"][0][0]] - c)
            if vol < 0:
                h["f"] = [t[::-1] for t in h["f"]]
                h["uv"] = [t[::-1] for t in h["uv"]]
        q = mir(h)
        w = merge("ring" + tag, g, "-", [h, q], src=["tyreflat", "rimflat"], weld=1, den=1.0)
        o.append(w)
        p = cyl(c + V(0, 0, -0.2615), c + V(0, 0, -0.222), 0.0030, 4)
        o.append(
            P(
                "valve" + tag,
                g,
                "steel",
                (p[0], p[1][:4]),
                lu((p[0], p[1][:4]), 4, 2),
                np.full(4, rear),
                src=["valve.R"],
                den=0.5,
            )
        )
    # hub
    if rear:
        h = [
            (-0.0712, 0.0092),
            (-0.0665, 0.0092),
            (-0.0660, 0.0125),
            (-0.0225, 0.0150),
            (-0.0215, 0.0230),
            (-0.0185, 0.0238),
            (-0.0160, 0.0205),
            (-0.004, 0.0142),
            (0.020, 0.0142),
            (0.0270, 0.0190),
            (0.0290, 0.0222),
            (0.0325, 0.0222),
            (0.0350, 0.0190),
            (0.0520, 0.0180),
            (0.0600, 0.0180),
            (0.0610, 0.0125),
            (0.0665, 0.0095),
            (0.0712, 0.0092),
        ]
    else:
        h = [
            (-0.0502, 0.0088),
            (-0.0410, 0.0092),
            (-0.0400, 0.0130),
            (-0.0355, 0.0150),
            (-0.0345, 0.0198),
            (-0.0315, 0.0200),
            (-0.0280, 0.0165),
            (-0.014, 0.0122),
            (0.008, 0.0122),
            (0.0155, 0.0168),
            (0.0175, 0.0205),
            (0.0208, 0.0205),
            (0.0230, 0.0180),
            (0.0320, 0.0178),
            (0.0395, 0.0175),
            (0.0405, 0.0125),
            (0.0415, 0.0092),
            (0.0502, 0.0088),
        ]
    if hi:
        o.append(
            P(
                "hub" + tag,
                g,
                "alloyblack",
                outward(
                    *lathe([(-0.0, 0.004)] * 0 + h + [(h[-1][0], 0.005), (h[0][0], 0.005)], 96, c)
                ),
            )
        )
    else:
        keep = (
            [0, 2, 4, 6, 7, 8, 9, 11, 13, 14, 16]
            if not rear
            else [2, 4, 5, 7, 8, 9, 11, 13, 14, 16]
        )
        hh = [h[i] for i in keep]
        p = lathe(hh, 12, c, closed=False)
        p = (p[0], [t[::-1] for t in p[1]])
        q = P(
            "hub" + tag,
            g,
            "-",
            p,
            None,
            src=["hub" + tag, "rotorhub" + tag],
            den=0.8,
            smart=1,
            cap=0.004,
        )
        o.append(q)
    # bladed spokes
    N = 24 if rear else 20
    sp = []
    xl, xr = (0.0305, -0.0190) if rear else (0.0192, -0.0330)
    fl = 0.0205 if rear else 0.0185
    for i in range(N):
        s = i % 2
        a = 2 * np.pi * (i + 0.5) / N
        b = a + (1 if (i // 2) % 2 else -1) * 1.22
        x = xl if s == 0 else xr
        p0 = c + V(x, -fl * np.sin(b), fl * np.cos(b))
        p1 = c + V(0.0025 * np.sign(x), -0.2625 * np.sin(a), 0.2625 * np.cos(a))
        d = nz(p1 - p0)
        if hi:
            us = [0, 0.05, 0.09, 0.12, 0.5, 0.90, 0.93, 1.0]
            ws = [(0.0021, 0.0021)] * 2 + [
                (0.0024, 0.0017),
                (0.0030, 0.0010),
                (0.0030, 0.0010),
                (0.0030, 0.0010),
                (0.0022, 0.0019),
                (0.0021, 0.0021),
            ]
            sp.append(
                loft(
                    [p0 + (p1 - p0) * u for u in us],
                    [oval(w, t, 14) for w, t in ws],
                    (1, 0, 0),
                    np.cross(d, (1, 0, 0)),
                )
            )
        else:
            q = loft(
                [p0, p1],
                [np.array([(0.0016, 0), (0, 0.0006), (-0.0016, 0), (0, -0.0006)])] * 2,
                (1, 0, 0),
                np.cross(d, (1, 0, 0)),
                cap=False,
            )
            r = P("spokes" + tag, g, "spoke", q, lu(q, 4, 2))
            r["uv"] = [[(u, w * 0.25) for u, w in t] for t in r["uv"]]
            if sp or not rear:
                r["first"][:] = False
            sp.append(r)
    o.append(
        P("spokes" + tag, g, "spoke", join(*sp))
        if hi
        else merge("spokes" + tag, g, "spoke", sp, src=["spokes.R"], den=0.6)
    )
    # rotor
    R = 0.070 if rear else 0.080
    x = 0.0555 if rear else 0.0345
    if hi:
        r0 = R - 0.0140
        n = 864
        NR = 19
        pitch_ = 2 * np.pi * R / 36
        hs = HOLES
        cut = lambda i, j: any(
            ((((i + 0.5) / 24) % 1 - a + 0.5) % 1 - 0.5) ** 2 * pitch_**2
            + ((j + 0.5) * 0.0140 / (NR - 1) - b) ** 2
            < h * h
            for a, b, h in hs
        )
        rr = np.linspace(r0, R, NR)
        vv = []
        ff = []
        for s in (-0.0009, 0.0009):
            for i in range(n):
                for r in rr:
                    a = 2 * np.pi * i / n
                    vv.append(c + V(x + s, -r * np.sin(a), r * np.cos(a)))
        I = lambda s, i, j: s * n * NR + (i % n) * NR + j
        for i in range(n):
            for j in range(NR - 1):
                if cut(i % n, j):
                    continue
                ff += [
                    (I(0, i, j), I(0, i + 1, j), I(0, i + 1, j + 1), I(0, i, j + 1)),
                    (I(1, i, j), I(1, i, j + 1), I(1, i + 1, j + 1), I(1, i + 1, j)),
                ]
                for a, b, no in (
                    ((i, j), (i, j + 1), (i - 1, j)),
                    ((i + 1, j + 1), (i + 1, j), (i + 1, j)),
                    ((i + 1, j), (i, j), (i, j - 1)),
                    ((i, j + 1), (i + 1, j + 1), (i, j + 1)),
                ):
                    if not (0 <= no[1] < NR - 1) or cut(no[0] % n, no[1]):
                        ff.append((I(0, *a), I(0, *b), I(1, *b), I(1, *a)))
        o.append(P("rotor" + tag, g, "steel", (np.array(vv), ff)))
        arms = []
        for k in range(6):
            a = k * np.pi / 3
            C = cat(
                [
                    c + V(x, -r * np.sin(a + t), r * np.cos(a + t))
                    for r, t in ((0.017, 0.0), (0.030, 0.10), (0.045, 0.26), (r0 + 0.002, 0.48))
                ],
                14,
            )
            arms.append(
                loft(
                    C,
                    [oval(w, 0.0018, 16, 6.0) for w in np.linspace(0.0085, 0.0050, 14)],
                    (1, 0, 0),
                    (0, 1, 0.01),
                )
            )
        o.append(P("rotorarms" + tag, g, "alloyblack", join(*arms)))
        o.append(
            P(
                "rotorhub" + tag,
                g,
                "alloydark",
                outward(
                    *lathe(
                        [
                            (x - 0.003, 0.0165),
                            (x - 0.003, 0.0215),
                            (x + 0.0015, 0.0215),
                            (x + 0.0035, 0.0195),
                            (x + 0.0035, 0.0130),
                            (x - 0.001, 0.0125),
                        ],
                        72,
                        c,
                    )
                ),
            )
        )
    else:
        n = 30
        ps = []
        for s in (1, -1):
            q = lathe([(x + s * 0.0009, R - 0.0140), (x + s * 0.0009, R)], n, c, closed=False)
            f = [t if s < 0 else t[::-1] for t in q[1]]
            S = 6
            uv = []
            for k in range(n):
                u = lambda i: (k % S + i) * R * 2 * np.pi / n
                t = [(u(0), 0), (u(0), 0.014), (u(1), 0.014), (u(1), 0)]
                uv.append(t if s < 0 else t[::-1])
            ps.append(
                P(
                    "rotor" + tag,
                    g,
                    "-",
                    (q[0], f),
                    uv,
                    np.array([k < S and s > 0 for k in range(n)]),
                )
            )
        o.append(merge("rotor" + tag, g, "-", ps, den=2.0, synth=rotorpaint(R)))
        ar = []
        for k in range(6):
            for s in (1, -1):
                a = k * np.pi / 3
                vv = [
                    c + V(x + s * 0.0008, -r * np.sin(a + t), r * np.cos(a + t))
                    for r, t in (
                        (0.016, -0.22),
                        (0.016, 0.28),
                        (R - 0.013, 0.42),
                        (R - 0.013, 0.54),
                    )
                ]
                t = (0, 1, 2, 3)
                uv = [(0, 0), (0.008, 0), (0.008, R - 0.03), (0.002, R - 0.03)]
                nn = np.cross(vv[1] - vv[0], vv[2] - vv[0])[0]
                if nn * s < 0:
                    t = t[::-1]
                    uv = uv[::-1]
                ar.append(
                    P(
                        "rotorarms" + tag,
                        g,
                        "alloyblack",
                        (vv, [t]),
                        [uv],
                        np.array([rear and k == 0 and s > 0]),
                    )
                )
        o.append(merge("rotorarms" + tag, g, "alloyblack", ar, src=None, den=0.5))
    if rear:
        if hi:
            o.append(
                P(
                    "cassette",
                    g,
                    "cog",
                    join(
                        *[
                            gear(
                                n,
                                cogx(i),
                                0.0019,
                                max(0.018, pr(n) - 0.012) if n < 21 else pr(n) - 0.0125,
                                PH["cog"] if i == 4 else 0.0,
                            )
                            for i, n in enumerate(COGS)
                        ]
                    ),
                )
            )
            o[-1]["v"] += c
            o.append(
                P(
                    "cogcarrier",
                    g,
                    "alloyblack",
                    join(
                        outward(
                            *lathe(
                                [
                                    (-0.066, 0.0100),
                                    (-0.066, 0.0165),
                                    (-0.0635, 0.0185),
                                    (-0.0235, 0.0185),
                                    (-0.0235, 0.0100),
                                ],
                                64,
                                c,
                            )
                        ),
                        *[
                            loft(
                                [
                                    c + V(cogx(i), -0.016 * np.sin(a), 0.016 * np.cos(a)),
                                    c
                                    + V(
                                        cogx(i),
                                        -(pr(COGS[i]) - 0.010) * np.sin(a + 0.25),
                                        (pr(COGS[i]) - 0.010) * np.cos(a + 0.25),
                                    ),
                                ],
                                [oval(0.0085, 0.0016, 12, 5.0)] * 2,
                                (1, 0, 0),
                                (0, 1, 0.01),
                            )
                            for i in range(7, 12)
                            for a in np.arange(6) * np.pi / 3 + i * 0.1
                        ],
                    ),
                )
            )
        else:
            o += cassette(c)
    return o


TOOTH = [
    (0, -0.00397),
    (0.0015, -0.00368),
    (0.0027, -0.00291),
    (0.0035, -0.00187),
    (0.0039, -0.0007),
    (0.00415, 0.0004),
    (0.0046, 0.0014),
    (0.0052, 0.0021),
    (0.0059, 0.0025),
]  # (along the pitch circle from the middle of a roller, out from the pitch circle)
ROOT = 0.00397
TIP = 0.0026


def gear(n, x, th, bore, ph=0.0):
    """a toothed ring at x about the origin; crank/wheel plane. ph: angle of the first tooth"""
    r = pr(n)
    c = 2 * np.pi / n
    T = (
        [(-c / 2 + w / r, d) for w, d in TOOTH]
        + [(0.0, TIP)]
        + [(c / 2 - w / r, d) for w, d in TOOTH[:0:-1]]
    )
    m = n * len(T)
    O = [(r + d, ph + c * k + a, d) for k in range(n) for a, d in T]
    b2 = r - ROOT - 0.0012
    v = []
    f = []
    for s in (-1, 1):
        for R, q, d in O:
            h = th / 2 * (1 - 0.55 * min(1, max(0, d / TIP)))
            v.append((x + s * h, -R * np.sin(q), R * np.cos(q)))
        for R, q, d in O:
            R = r + min(d - 0.0002, -0.0006)
            v.append(
                (x + s * th / 2, -R * np.sin(q), R * np.cos(q))
            )  # below here the ring is flat; only the teeth are thinned
        for R, q, d in O:
            v.append((x + s * th / 2, -b2 * np.sin(q), b2 * np.cos(q)))
        for R, q, d in O:
            v.append((x + s * th / 2, -bore * np.sin(q), bore * np.cos(q)))
    for k in range(m):
        j = (k + 1) % m
        A = lambda s, l, i: s * 4 * m + l * m + i
        for l in range(3):
            f += [
                (A(0, l, k), A(0, l + 1, k), A(0, l + 1, j), A(0, l, j)),
                (A(1, l, j), A(1, l + 1, j), A(1, l + 1, k), A(1, l, k)),
            ]
        f += [
            (A(0, 0, j), A(1, 0, j), A(1, 0, k), A(0, 0, k)),
            (A(0, 3, k), A(1, 3, k), A(1, 3, j), A(0, 3, j)),
        ]
    return outward(np.array(v), f)


def flatgear(n, x, bore, ph, body, shape, c, th=0.0010):
    """one side (x sign of th) of a game gear: a plain ring or disc and real teeth on it. shape: half outline of a tooth, (half width, out from the pitch circle), foot first"""
    r = pr(n)
    pt = lambda R, q, x_: c + V(x_, -R * np.sin(q), R * np.cos(q))
    v = []
    f = []
    rb = (r - ROOT + 0.0004) / np.cos(np.pi / body) ** 0.5
    sg = np.sign(th)
    for k in range(body):
        v.append(pt(rb, ph + 2 * np.pi * k / body, x + th * 0.8))
    if bore:
        for k in range(body):
            v.append(pt(bore, ph + 2 * np.pi * k / body, x + th))
        for k in range(body):
            j = (k + 1) % body
            f.append((k, j, body + j, body + k))
    else:
        f.append(tuple(range(body)))
    for k in range(n):
        q = ph + 2 * np.pi * k / n
        o = len(v)
        m = len(shape)
        T = [(-w, d) for w, d in shape] + [(w, d) for w, d in shape[::-1]]
        for w, d in T:
            v.append(pt(r + d, q + w / r, x + th * (0.9 if d < 0 else 0.35)))
        for i in range(m - 1):
            f.append((o + i, o + i + 1, o + 2 * m - 2 - i, o + 2 * m - 1 - i))
    v = np.array(v)
    nx = lambda t: np.cross(v[t[1]] - v[t[0]], v[t[2]] - v[t[0]])[0]
    f = [t if nx(t) * sg > 0 else t[::-1] for t in f]
    return (v, f), [[(v[i][1], v[i][2]) for i in t] for t in f]


ROUND = [(0.0040, -0.0046), (0.0022, 0.0008), (0.0010, 0.0025)]
PLAIN = [(0.0040, -0.0046), (0.0014, 0.0024)]
# ---------------------------------------------------------------- the game cassette: twelve rims, each with its own face, all on one small picture that repeats tooth by tooth
HOLES = [
    (0.25, 0.0106, 0.0017),
    (0.55, 0.0072, 0.0017),
    (0.85, 0.0038, 0.0017),
    (0.02, 0.0045, 0.0011),
    (0.36, 0.0030, 0.0011),
    (0.68, 0.0112, 0.0011),
]  # brake disc: (place in one of 36 repeats, up from the inner edge, radius)


def rotorpaint(R):
    def paint(x, y):
        p = 2 * np.pi * R / 36
        k = np.zeros_like(x)
        for a, b, h in HOLES:
            k = np.maximum(
                k,
                np.clip(
                    (h - np.hypot(((x / p - a + 0.5) % 1 - 0.5) * p, y - b)) / 0.0002 + 0.5, 0, 1
                ),
            )
        return (
            0.50 - 0.485 * k,
            0.27 + 0.4 * k,
            1 + 0 * k,
            1 - 0.6 * k,
        )  # metal throughout: a hole that fades to plain dark paint gets a pale edge

    return paint


STRIP = (
    3.4,
    0.0030,
    0.0110,
    0.0030,
)  # teeth long; height of the rim band, the face band and the plain band


def strip(u, band, t):
    """band 0: rim, t 0..1 from left to right. 1: face, t=0 at the tooth tips, 1 where the next smaller cog begins. 2: plain dark metal"""
    y = [
        STRIP[1] * (0.1 + 0.8 * t),
        STRIP[1] + STRIP[2] * (0.04 + 0.90 * t / 1.25),
        STRIP[1] + STRIP[2] + STRIP[3] * (0.2 + 0.6 * t),
    ][band]
    return (u * 0.0127, y)


def strippaint(x, y):
    """colour, roughness, metal, shade at strip place x, y (metres); arrays in, arrays out"""
    sm = lambda a, b, v: (lambda q: q * q * (3 - 2 * q))(np.clip((v - a) / (b - a), 0, 1))
    u = np.abs((x / 0.0127 + 0.5) % 1 - 0.5)
    g = sm(0.27, 0.36, u)  # g: 1 in the gap between two teeth
    e = (y - STRIP[1]) / STRIP[2]
    t = (e - 0.04) / 0.90 * 1.25
    rim = y < STRIP[1]
    plain = y > STRIP[1] + STRIP[2]
    d = 0.30 * np.sqrt(np.clip((u - 0.20) / 0.30, 0, 1))
    face = sm(d - 0.05, d + 0.05, t)
    under = 1 - sm(0.60, 0.80, t)  # the scalloped edge of the teeth; the shadow of the next cog
    L = np.where(rim, 1 - 0.55 * g, np.where(plain, 0.30, face * under))
    return (
        0.028 + 0.33 * L,
        np.where(plain, 0.42, 0.52 - 0.22 * L),
        0.55 + 0.45 * L,
        np.where(plain, 0.8, 0.25 + 0.75 * L),
    )


def cassette(c):
    v = []
    f = []
    uv = []
    cn = []
    n_ = [14, 14, 14, 14, 14, 14, 16, 16, 18, 20, 22, 24]
    pt = lambda x, R, q: c + V(x, -R * np.sin(q), R * np.cos(q))

    def ringof(n, T, a, b, na, nb, sa, sb, ph=0.0):
        """n quads from circle a=(x,r) to b; na/nb: (axial, radial) normals; sa/sb: (band, t)"""
        for k in range(n):
            q0, q1 = ph + 2 * np.pi * k / n, ph + 2 * np.pi * (k + 1) / n
            u0 = (k * T / n) % 1
            u1 = u0 + T / n
            o = len(v)
            C = [(a, q0, na, sa, u0), (b, q0, nb, sb, u0), (b, q1, nb, sb, u1), (a, q1, na, sa, u1)]
            for (x, R), q, _, _, _ in C:
                v.append(pt(x, R, q))
            t = [0, 1, 2, 3]
            P_ = np.array(v[o:])
            w = np.cross(P_[1] - P_[0], P_[2] - P_[0])
            m = V(
                na[0] + nb[0],
                -(na[1] + nb[1]) * np.sin((q0 + q1) / 2),
                (na[1] + nb[1]) * np.cos((q0 + q1) / 2),
            )
            if w @ m < 0:
                t = t[::-1]
            f.append(tuple(o + i for i in t))
            uv.append([strip(C[i][4], *C[i][3]) for i in t])
            cn.extend(
                [
                    tuple(
                        nz(
                            V(
                                C[i][2][0],
                                -C[i][2][1] * np.sin(C[i][1]),
                                C[i][2][1] * np.cos(C[i][1]),
                            )
                        )
                    )
                    for i in t
                ]
            )

    tip = [pr(n) + TIP * 0.9 for n in COGS]
    h = 0.0010
    F = (-1, 0.12)
    E = (0, 1)
    for i, T in enumerate(COGS):
        n = n_[i]
        big = i == 11
        Ro = tip[i] if not big else pr(T) - ROOT + 0.0006
        x = cogx(i)
        ringof(n, T, (x + h, Ro), (x - h, Ro), (0.25, 1), (-0.25, 1), (0, 0.0), (0, 1.0))
        if i:
            st = tip[i] - tip[i - 1]
            dp = 0.0022 if st < 0.003 else 0.0012
            t0 = 0.0 if not big else (tip[i] - Ro) / st
            ringof(
                n,
                T,
                (x - h, Ro),
                (cogx(i - 1) + h, tip[i - 1] - dp),
                F,
                F,
                (1, t0 if not big else 0.42),
                (1, 1.0 + min(0.22, dp / st)),
            )
        else:
            ringof(n, T, (x - h, Ro), (x - h, 0.0165), F, F, (1, 0.18), (1, 0.55))
            ringof(
                n, 1, (x - h, 0.0165), (-0.0662, 0.0122), (-1, 0.5), (-1, 0.5), (2, 0.0), (2, 1.0)
            )
        if big:
            ringof(n, 1, (x + h, Ro), (x + h, 0.0200), (1, 0), (1, 0), (2, 0.0), (2, 1.0))
    r = pr(30)
    for k in range(30):
        q = 2 * np.pi * k / 30
        o = len(v)
        for w, d in ((-0.0040, -0.0046), (-0.0014, 0.0024), (0.0014, 0.0024), (0.0040, -0.0046)):
            v.append(pt(cogx(11) - (0.0010 if d < 0 else 0.0004), r + d, q + w / r))
        t = [0, 1, 2, 3]
        t = t if np.cross(v[o + 1] - v[o], v[o + 2] - v[o])[0] < 0 else t[::-1]
        f.append(tuple(o + i for i in t))
        uv.append(
            [strip(1 + [-0.10, -0.03, 0.03, 0.10][i], 1, [0.52, 0.30, 0.30, 0.52][i]) for i in t]
        )
        cn += [(-1.0, 0.0, 0.0)] * 4
    W, H = STRIP[0] * 0.0127, sum(STRIP[1:])
    z = [BB + V(0, a * 0.004, b * 0.004) for a, b in ((0, 0), (1, 0), (1, 1), (0, 1))]
    return [
        P("cassette", "wheelR", "-", (np.array(v), f), uv, np.zeros(len(f), bool), den=3.2, cn=cn),
        P(
            "cassette.L",
            "wheelR",
            "-",
            (np.array(z), [(0, 1, 2, 3)]),
            [[(0, 0), (W, 0), (W, H), (0, H)]],
            den=3.2,
            synth=strippaint,
            bakeonly=True,
        ),
    ]  # carries the picture through packing and baking, then goes


# ---------------------------------------------------------------- cranks: the right one points forward
def arm(s, hi):
    d = V(0, -1, 0) if s < 0 else V(0, 1, 0)
    n = 30 if hi else 7
    m = 28 if hi else 8
    K = [
        (BB + V(s * 0.0595, 0, 0) - d * 0.0185, 0.0060, 0.0200),
        (BB + V(s * 0.0598, 0, 0) - d * 0.0120, 0.0125, 0.0340),
        (BB + V(s * 0.0600, 0, 0) + d * 0.008, 0.0145, 0.0390),
        (BB + V(s * 0.0610, 0, 0) + d * 0.045, 0.0130, 0.0285),
        (BB + V(s * 0.0622, 0, 0) + d * 0.115, 0.0118, 0.0235),
        (BB + V(s * 0.0632, 0, 0) + d * 0.160, 0.0118, 0.0245),
        (BB + V(s * 0.0634, 0, 0) + d * 0.176, 0.0112, 0.0215),
        (BB + V(s * 0.0634, 0, 0) + d * 0.1835, 0.0060, 0.0110),
    ]
    p = (
        otube([(k[0], k[1], k[2]) for k in K], n, (0, 0, 1), 3.2 if hi else 2.6, (1, 0, 0), m)
        if hi
        else otube(K, len(K), (0, 0, 1), 2.8, (1, 0, 0), 8)
    )
    return p, (len(K) if not hi else n), m


def crank(hi):
    o = []
    g = "crank"
    for s in (-1, 1):
        t = ".R" if s < 0 else ".L"
        p, n, m = arm(s, hi)
        if hi:
            o.append(P("arm" + t, g, "carbon", outward(*join(p))))
            o.append(
                P(
                    "spindle" + t,
                    g,
                    "alloydark",
                    join(
                        cyl(BB + V(s * 0.036, 0, 0), BB + V(s * 0.0535, 0, 0), 0.0150, 48),
                        cyl(BB + V(s * 0.0660, 0, 0), BB + V(s * 0.0676, 0, 0), 0.0110, 40),
                        cyl(
                            BB + V(s * 0.0660, (-1 if s < 0 else 1) * 0.170, 0),
                            BB + V(s * 0.0700, (-1 if s < 0 else 1) * 0.170, 0),
                            0.0075,
                            32,
                        ),
                    ),
                )
            )
        else:
            q = P("arm" + t, g, "-", outward(*p), lu(p, m, n))
            q["uv"] = (
                lu((q["v"], q["f"]), m, n)
                if q["f"][0] == p[1][0]
                else [t_[::-1] for t_ in lu(p, m, n)]
            )
            q.update(src=["arm.R", "spindle.R"], den=0.9)
            if s > 0:
                r = o[0]
                q = dict(r)
                q["v"] = (r["v"] - BB) * [-1, -1, 1] + BB
                q["first"] = np.zeros(len(r["f"]), bool)
                q["name"] = "arm.L"
            o.append(q)
    big, small = 52, 36
    if hi:
        o.append(
            P(
                "ringbig",
                g,
                "ringdark",
                (
                    gear(big, CL_BIG, 0.0024, pr(big) - 0.0135, PH["big"])[0] + BB,
                    gear(big, CL_BIG, 0.0024, pr(big) - 0.0135, PH["big"])[1],
                ),
            )
        )
        q = gear(small, CL_SMALL, 0.0022, pr(small) - 0.0150)
        o.append(P("ringsmall", g, "ringdark", (q[0] + BB, q[1])))
        ar = []
        bo = []
        for k in range(5):
            a = k * 2 * np.pi / 5 + 0.31
            D = lambda r, x: BB + V(x, -r * np.sin(a), r * np.cos(a))
            ar.append(
                loft(
                    cat(
                        [
                            D(0.010, -0.0530),
                            D(0.030, -0.0535),
                            D(0.055, -0.0520),
                            D(0.078, -0.0505),
                            D(pr(big) - 0.0100, -0.0500),
                        ],
                        20,
                    ),
                    [
                        oval(w, t, 20, 3.0)
                        for w, t in zip(
                            np.interp(
                                np.linspace(0, 1, 20),
                                [0, 0.4, 0.8, 1],
                                [0.030, 0.0205, 0.0165, 0.022],
                            ),
                            np.linspace(0.0090, 0.0030, 20),
                        )
                    ],
                    (1, 0, 0),
                    (0, 1, 0.01),
                )
            )
            bo.append(cyl(D(0.0560, -0.0500), D(0.0560, -0.0556), 0.0052, 28))
            ar.append(cyl(D(0.0560, -0.0390), D(0.0560, -0.0510), 0.0068, 24))
        o += [
            P(
                "spider",
                g,
                "carbon",
                join(*ar, cyl(BB + V(-0.0570, 0, 0), BB + V(-0.0480, 0, 0), 0.0215, 64)),
            ),
            P("bolts", g, "steel", join(*bo)),
        ]
    else:
        ps = []
        for th, sh in ((-0.0012, ROUND), (0.0012, PLAIN)):
            p, u = flatgear(big, CL_BIG, pr(big) - 0.0135, PH["big"], 26, sh, BB, th)
            ps.append(P("ringbig", g, "-", p, u, np.full(len(u), th < 0)))
        o.append(merge("ringbig", g, "-", ps, src=["ringbig"], den=1.15, ext=0.003, hits=1))
        ps = []
        p, u = flatgear(small, CL_SMALL, pr(small) - 0.0150, 0.0, 18, PLAIN, BB, -0.0011)
        ps.append(P("ringsmall", g, "-", p, u))
        u_ = len(p[1])
        p = (p[0] * [-1, 1, 1] + [2 * CL_SMALL, 0, 0], [t[::-1] for t in p[1][:18]])
        ps.append(P("ringsmall", g, "-", p, [t[::-1] for t in u[:18]], np.zeros(18, bool)))
        o.append(merge("ringsmall", g, "-", ps, src=["ringsmall"], den=0.7, ext=0.003, hits=1))
        ar = []
        for k in range(5):
            a = k * 2 * np.pi / 5 + 0.31
            D = lambda R, x, w: (
                BB + V(x, -R * np.sin(a) - w * np.cos(a), R * np.cos(a) - w * np.sin(a))
            )
            st_ = [
                (0.012, -0.0565, 0.0145, 0.0070),
                (0.045, -0.0550, 0.0092, 0.0068),
                (pr(big) - 0.0105, -0.0514, 0.0110, 0.0030),
            ]
            vv = []
            for R, x, w, t in st_:
                vv += [D(R, x, w), D(R, x, -w), D(R, x + t, -w), D(R, x + t, w)]
            p = (
                np.array(vv),
                [
                    (i * 4 + j, i * 4 + (j + 1) % 4, i * 4 + 4 + (j + 1) % 4, i * 4 + 4 + j)
                    for i in range(2)
                    for j in range(4)
                ],
            )
            u = lu(p, 4, 3)
            vol = np.cross(
                p[0][p[1][0][1]] - p[0][p[1][0][0]], p[0][p[1][0][2]] - p[0][p[1][0][0]]
            )[0]
            if vol > 0:
                p = (p[0], [t[::-1] for t in p[1]])
                u = [t[::-1] for t in u]
            ar.append(P("spider", g, "-", p, u, np.full(8, k == 0)))
        o.append(merge("spider", g, "-", ar, src=["spider", "bolts"], den=0.9, ext=0.003))
        p = cyl(BB + V(-0.0535, 0, 0), BB + V(-0.034, 0, 0), 0.0170, 10)
        f = p[1][:10]
        o.append(
            P(
                "axleR",
                g,
                "-",
                (p[0], f),
                lu((p[0], f), 10, 2),
                src=None,
                look2="alloydark",
                den=0.4,
            )
        )
        o[-1]["look"] = "alloydark"
        o.append(mir(o[-1]))
    return o


def pedal(s, hi):
    c = BB + V(0, (-1 if s < 0 else 1) * CRK, 0)
    g = "pedalR" if s < 0 else "pedalL"
    t = ".R" if s < 0 else ".L"
    x = s * PX
    K = [
        (c + V(x, -0.0410, -0.0025), 0.0260, 0.0040),
        (c + V(x, -0.0330, -0.0030), 0.0440, 0.0075),
        (c + V(x, -0.0160, -0.0015), 0.0560, 0.0125),
        (c + V(x, 0.0040, -0.0005), 0.0580, 0.0145),
        (c + V(x, 0.0200, -0.0010), 0.0520, 0.0125),
        (c + V(x, 0.0300, 0.0010), 0.0400, 0.0110),
        (c + V(x, 0.0350, 0.0020), 0.0300, 0.0060),
    ]
    if hi:
        return [
            P("pedal" + t, g, "plastic", outward(*otube(K, 50, (0, 0, 1), 4.0, (1, 0, 0), 48))),
            P(
                "pedalplate" + t,
                g,
                "steel",
                outward(
                    *join(
                        otube(
                            [
                                (c + V(x, -0.0150, 0.0048), 0.0400, 0.0030),
                                (c + V(x, 0.0110, 0.0065), 0.0440, 0.0030),
                            ],
                            8,
                            (0, 0, 1),
                            6.0,
                            (1, 0, 0),
                            28,
                        )
                    )
                ),
            ),
            P(
                "pedalclip" + t,
                g,
                "alloydark",
                outward(
                    *otube(
                        [
                            (c + V(x - 0.018, 0.0290, 0.0085), 0.0065, 0.0065),
                            (c + V(x, 0.0265, 0.0105), 0.0065, 0.0065),
                            (c + V(x + 0.018, 0.0290, 0.0085), 0.0065, 0.0065),
                        ],
                        16,
                        (0, 0, 1),
                        3.0,
                        (0, 1, 0),
                        16,
                    )
                ),
            ),
            P(
                "pedalaxle" + t,
                g,
                "steel",
                cyl(c + V(s * 0.0690, 0, 0), c + V(s * 0.0760, 0, 0), 0.0065, 32),
            ),
        ]
    if s > 0:
        a = pedal(-1, False)
        r = []
    if s > 0:
        for q in a:
            m = mir(q, q["name"][:-1] + "L", "pedalL")
            m["v"] = m["v"] + V(0, 2 * CRK, 0)
            r.append(m)
        return r
    p = otube(K, 7, (0, 0, 1), 3.2, (1, 0, 0), 8)
    q = outward(*p)
    u = lu(p, 8, 7)
    u = u if q[1][0] == tuple(p[1][0]) else [t_[::-1] for t_ in u]
    a = cyl(c + V(s * 0.0665, 0, 0), c + V(s * 0.0760, 0, 0), 0.0065, 6)
    a = (a[0], a[1][:6])
    return [
        P(
            "pedal" + t,
            g,
            "-",
            q,
            u,
            src=["pedal.R", "pedalplate.R", "pedalclip.R"],
            den=1.0,
            ext=0.004,
        ),
        P("pedalaxle" + t, g, "steel", a, lu(a, 6, 2), src=None, den=0.3),
    ]


# ---------------------------------------------------------------- chain and changers
J1 = V(0, 0.5080, 0.2470)
J2 = V(0, 0.4650, 0.1900)
RJ1, RJ2 = pr(12), pr(14)


def belt_len():
    B = belt()
    B = np.concatenate([B, B[:1]])
    return np.hypot(*np.diff(B[:, :2], axis=0).T).sum()


def belt():
    C = [(RA, pr(COGS[4]), 1), (BB, pr(52), 1), (J2, RJ2, 1), (J1, RJ1, -1)]
    T = []
    m = len(C)
    O = []
    for i in range(m):
        (a, ra, sa), (b, rb, sb) = C[i], C[(i + 1) % m]
        d = (b - a)[1:]
        D = np.hypot(*d)
        d = d / D
        co = (sa * ra - sb * rb) / D
        n = d * co - np.array([-d[1], d[0]]) * np.sqrt(1 - co * co)
        T.append((a[1:] + sa * ra * n, b[1:] + sb * rb * n))
    kind = []
    for i in range(m):
        p, q = T[i]
        L = np.linalg.norm(q - p)
        O += [(*(p + (q - p) * u), 0) for u in np.linspace(0, 1, max(2, int(L / 0.001)))[:-1]]
        c, r, s = C[(i + 1) % m]
        a0 = np.arctan2(*(q - c[1:])[::-1])
        a1 = np.arctan2(*(T[(i + 1) % m][0] - c[1:])[::-1])
        da = (a1 - a0) * s
        da = (da % (2 * np.pi)) * s
        O += [
            (c[1] + r * np.cos(a), c[2] + r * np.sin(a), 1)
            for a in np.linspace(a0, a0 + da, max(3, int(abs(da) * r / 0.0005)))[:-1]
        ]
    return np.array(O)


def chainpins():
    B = belt()
    B = np.concatenate([B, B[:1]])
    d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(B[:, :2], axis=0).T))])
    L = d[-1]
    nl = int(round(L / 0.0127 / 2)) * 2
    s = np.arange(nl) * L / nl
    return np.stack([np.interp(s, d, B[:, 0]), np.interp(s, d, B[:, 1])], 1), L / nl


# the lower wheel is set where the chain comes to a whole number of real links, and every wheel is turned so that the rollers lie between its teeth
_a, _b = 0.0, 0.012
_j = J2.copy()
_u = nz(V(0, -0.65, 0.76))
for _ in range(30):
    _m = (_a + _b) / 2
    J2 = _j + _u * _m
    if belt_len() > 112 * 0.012707:
        _a = _m
    else:
        _b = _m
PIN, PITCH = chainpins()
PH = {}
for _k, _c, _n in (("big", BB, 52), ("cog", RA, COGS[4]), ("J1", J1, 12), ("J2", J2, 14)):
    _d = PIN - _c[1:]
    _r = np.hypot(*_d.T)
    _q = np.arctan2(-_d[:, 0], _d[:, 1])[abs(_r - pr(_n)) < 0.0003]
    _z = np.exp(1j * _q * _n)
    PH[_k] = (np.angle(_z.mean()) + np.pi) / _n
    _e = np.angle(_z / _z.mean()) / _n * pr(_n) * 1000
    print(
        "CHAIN on",
        _k,
        len(_q),
        "rollers, furthest from its seat mm",
        round(float(abs(_e).max()), 2),
    )
print(
    "CHAIN lower wheel moved mm",
    (np.round((J2 - _j) * 1000, 2)).tolist(),
    "pitch",
    round(PITCH * 1000, 4),
)


def chain(hi):
    """the master's links; the near level's tube with the strip its picture is baked on; or, for "mid", its tube"""
    B = belt()
    B = np.concatenate([B, B[:1]])
    d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(B[:, :2], axis=0).T))])
    L = d[-1]
    nl = int(round(L / 0.0127 / 2)) * 2
    pit = L / nl
    at = lambda s: np.array([np.interp(s % L, d, B[:, 0]), np.interp(s % L, d, B[:, 1])])
    bend = lambda s: B[np.searchsorted(d, s % L, side="right") - 1, 2] > 0.5
    if hi is True:
        A = []
        Ro = []
        A2 = []
        n = 22
        for i in range(nl):
            p, q = at(i * pit), at((i + 1) * pit)
            t = q - p
            ln = np.linalg.norm(t)
            t /= ln
            u = np.array([-t[1], t[0]])
            w = 0.0042
            o = i % 2 == 0
            O = []
            for k in range(n):
                a = 2 * np.pi * k / n
                ca, sa = np.cos(a), np.sin(a)
                O.append(
                    (
                        np.sign(ca + 1e-9) * 0.5 * ln + w * ca * 0.95,
                        w * sa * (1 if abs(ca) > 0.42 else 0.80),
                    )
                )
            for sx in (-1, 1):
                xx = X + sx * (0.0026 if o else 0.0016)
                vv = []
                for z in (-0.00048, 0.00048):
                    for a, b in O:
                        y = (p + q) / 2 + t * a + u * b
                        vv.append((xx + z, y[0], y[1]))
                (A if o else A2).append(
                    (
                        np.array(vv),
                        [tuple(range(n))[::-1], tuple(range(n, 2 * n))]
                        + [(k, (k + 1) % n, (k + 1) % n + n, k + n) for k in range(n)],
                    )
                )
            Ro += [
                cyl((X - 0.0033, *p), (X + 0.0033, *p), 0.0016, 10),
                cyl((X - 0.0012, *p), (X + 0.0012, *p), 0.0036, 12),
            ]
        return [
            P("chain", "frame", "chain", join(*A)),
            P("chaininner", "frame", "chaininner", join(*A2)),
            P("chainpins", "frame", "steel", join(*Ro)),
        ]
    if hi == "mid":
        st_ = chain_stations(nl, pit, at, bend, CHAIN_STEP["mid"])
        return dict(chain_tube(st_, at, pit, 3), like="chain-1", flat=1)
    st_ = chain_stations(nl, pit, at, bend, CHAIN_STEP["near"])
    return [chain_tube(st_, at, pit, 4), chain_strip(nl, pit, at, bend)]


# The chain's picture is CHAIN_STRIP links long and repeats every two (an outer
# and an inner), and the app moves the chain by sliding the picture up to two
# links along a segment (`three-renderer.ts` section CHAIN_SHIFT). A segment
# starts on the picture at link 0 or 1, so none may be longer than
# CHAIN_STRIP - 2 less that start, or it would slide off the picture's end.
CHAIN_STRIP = 8
CHAIN_STEP = dict(near=(6, 2, 1), mid=(6, 4, 2))  # links on a straight, the big ring, a small wheel
CHAIN_HIGH, CHAIN_HALF_WIDE = 0.0040, 0.0031


def chain_stations(nl, pit, at, bend, step):
    """the links the drawn chain has a corner at"""
    straight, ring, tight = step
    out = [0]
    i = 0
    while i < nl:
        most = straight - i % 2
        j = i + 1
        if not bend((i + 0.5) * pit):
            while j < min(nl, i + most) and not bend((j + 0.4) * pit):
                j += 1
        else:
            p = at(i * pit)
            on_ring = abs(np.hypot(p[0] - BB[1], p[1] - BB[2]) - pr(52)) < 0.002
            while j < min(nl, i + min(most, ring if on_ring else tight)) and bend(j * pit):
                j += 1
        out.append(j)
        i = j
    return out


def chain_ring(at, s):
    """the chain's four corners at a place along it"""
    p = at(s)
    t = at(s + 0.002) - at(s - 0.002)
    t /= np.linalg.norm(t)
    u = np.array([-t[1], t[0]])
    H, W = CHAIN_HIGH, CHAIN_HALF_WIDE
    return [(X + a, *(p + u * b)) for a, b in ((-W, -H), (-W, H), (W, H), (W, -H))]


CHAIN_AROUND = np.cumsum(
    [0, 2 * CHAIN_HIGH, 2 * CHAIN_HALF_WIDE, 2 * CHAIN_HIGH, 2 * CHAIN_HALF_WIDE]
)


def chain_part(name, v, segments, first):
    """a chain of segments, each (its corners here, its corners there, its first and last link on the picture)"""
    f = []
    uv = []
    for here, there, a0, a1, sides in segments:
        for e in range(sides):
            f.append((here + e, here + (e + 1) % 4, there + (e + 1) % 4, there + e))
            c0, c1 = CHAIN_AROUND[e], CHAIN_AROUND[e + 1]
            uv.append([(c0, a0), (c1, a0), (c1, a1), (c0, a1)])
    v = np.array(v)
    q = f[1]
    c = np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]])
    if c[1:] @ (v[1] - v[0])[1:] < 0:
        f = [t[::-1] for t in f]
        uv = [t[::-1] for t in uv]
    src = ["chain", "chaininner", "chainpins"]
    k = dict(src=src, den=1.3, ext=0.002, moves="chain", bakeonly=first)
    return P(name, "frame", "-", (v, f), uv, np.full(len(f), first), **k)


def chain_tube(st_, at, pit, sides):
    """the drawn chain: `sides` 4 is a closed tube, 3 leaves off the side that lies on the teeth"""
    m = len(st_) - 1
    v = [p for i in st_[:-1] for p in chain_ring(at, i * pit)]
    order = [
        (k * 4, (k + 1) % m * 4, i % 2 * pit, (i % 2 + j - i) * pit, sides)
        for k, (i, j) in enumerate(zip(st_[:-1], st_[1:]))
    ]
    print("CHAIN links", st_[-1], "pitch mm", round(pit * 1000, 3), "stations", m)
    return chain_part("chain", v, order, False)


def chain_strip(nl, pit, at, bend):
    """the straight stretch the chain's picture is baked on: it goes when the maps are made"""
    i = next(
        i
        for i in range(0, nl, 2)
        if not any(bend((i + k * 0.5) * pit) for k in range(-1, 2 * CHAIN_STRIP + 2))
    )
    v = chain_ring(at, i * pit) + chain_ring(at, (i + CHAIN_STRIP) * pit)
    return chain_part("chain-1", v, [(0, 4, 0, CHAIN_STRIP * pit, 4)], True)


def changers(hi):
    o = []
    g = "frame"
    n = lambda a, b: a if hi else b
    K = [
        (V(-0.0775, 0.5010, 0.3330), 0.0080, 0.0170),
        (V(-0.0830, 0.5080, 0.3060), 0.0170, 0.0230),
        (V(-0.0820, 0.5110, 0.2860), 0.0230, 0.0250),
        (V(-0.0740, 0.5080, 0.2640), 0.0230, 0.0245),
        (V(-0.0640, 0.5060, 0.2500), 0.0170, 0.0270),
        (V(-0.0585, 0.5075, 0.2430), 0.0100, 0.0230),
    ]
    if hi:
        body = otube(K, 50, (0, -1, 0), 3.0, (1, 0, 0), 36)
        mot = otube(
            [
                (V(-0.0660, 0.4950, 0.2830), 0.0150, 0.0170),
                (V(-0.0670, 0.4900, 0.2700), 0.0190, 0.0200),
                (V(-0.0640, 0.4940, 0.2560), 0.0140, 0.0160),
            ],
            24,
            (0, -1, 0),
            2.6,
            (1, 0, 0),
            28,
        )
        o += [
            P("mech", g, "plastic", join(outward(*body), outward(*mot))),
            P(
                "mechbolts",
                g,
                "steel",
                join(
                    cyl(V(-0.0880, 0.5075, 0.3060), V(-0.0932, 0.5075, 0.3060), 0.0055, 28),
                    cyl(V(-0.0846, 0.5095, 0.2750), V(-0.0934, 0.5095, 0.2719), 0.0042, 28),
                ),
            ),
        ]
        c = []
        for x in (X - 0.0070, X + 0.0062):
            d = nz(J2 - J1)
            c.append(
                loft(
                    [
                        J1 + V(x, 0, 0) - d * 0.012,
                        J1 + V(x, 0, 0) - d * 0.004,
                        J1 + V(x, 0, 0) + d * 0.012,
                        (J1 + J2) / 2 + V(x, 0, 0),
                        J2 + V(x, 0, 0) - d * 0.010,
                        J2 + V(x, 0, 0) + d * 0.004,
                        J2 + V(x, 0, 0) + d * 0.011,
                    ],
                    [
                        oval(w, 0.0018, 20, 4.0)
                        for w in (0.010, 0.018, 0.019, 0.0135, 0.017, 0.016, 0.008)
                    ],
                    (1, 0, 0),
                    (0, 1, 0.01),
                )
            )
        o += [
            P("cage", g, "carbon", join(*c)),
            P(
                "cagebolts",
                g,
                "steel",
                join(
                    *[
                        cyl(j + V(X - 0.0095, 0, 0), j + V(X + 0.0080, 0, 0), 0.0034, 20)
                        for j in (J1, J2)
                    ]
                ),
            ),
        ]
        o.append(
            P(
                "jockeys",
                g,
                "alloyblack",
                join(
                    *[
                        (gear(k, X, 0.0022, 0.0045, PH[h])[0] + j, gear(k, X, 0.0022, 0.0045)[1])
                        for k, j, h in ((12, J1, "J1"), (14, J2, "J2"))
                    ]
                ),
            )
        )
    else:
        p = otube(K, 6, (0, -1, 0), 2.8, (1, 0, 0), 8)
        q = outward(*p)
        u = lu(p, 8, 6)
        o.append(
            P(
                "mech",
                g,
                "-",
                q,
                u if q[1][0] == tuple(p[1][0]) else [t[::-1] for t in u],
                src=["mech", "mechbolts"],
                den=0.9,
                ext=0.005,
            )
        )
        d = nz(J2 - J1)
        e = V(0, -d[2], d[1])
        for x, s in ((X - 0.0078, -1), (X + 0.0071, 1)):
            v = [
                J1 + V(x, 0, 0) - d * 0.012,
                *[
                    a + V(x, 0, 0) + e * b
                    for a, b in ((J1, 0.0090), ((J1 + J2) / 2, 0.0068), (J2, 0.0085))
                ],
                J2 + V(x, 0, 0) + d * 0.0115,
                *[
                    a + V(x, 0, 0) - e * b
                    for a, b in ((J2, 0.0085), ((J1 + J2) / 2, 0.0068), (J1, 0.0090))
                ],
            ]
            ps = []
            f = [(0, 1, 7), (1, 2, 6, 7), (2, 3, 5, 6), (3, 4, 5)]
            r = np.cross(v[1] - v[0], v[7] - v[0])[0]
            f = f if r * s > 0 else [t[::-1] for t in f]
            f2 = [t[::-1] for t in f]
            U = lambda F: [[(float((v[i] - J1) @ e), float((v[i] - J1) @ d)) for i in t] for t in F]
            o.append(
                merge(
                    "cage%d" % s,
                    g,
                    "-",
                    [
                        P("c", g, "-", (v, f), U(f)),
                        P(
                            "c",
                            g,
                            "-",
                            ([a - V(s * 0.0012, 0, 0) for a in v], f2),
                            U(f2),
                            np.zeros(4, bool),
                        ),
                    ],
                    src=["cage", "cagebolts"],
                    den=0.9,
                    ext=0.004,
                )
            )
        for k, (c, n_, h) in enumerate(((J1, 12, "J1"), (J2, 14, "J2"))):
            for th in (-0.0009, 0.0009):
                p, u = flatgear(n_, X, 0, PH[h], n_, PLAIN, c, th)
                o.append(
                    P(
                        "jockey%d%d" % (k, np.sign(th)),
                        g,
                        "-",
                        p,
                        u,
                        np.full(len(u), th < 0),
                        src=["jockeys"],
                        den=0.9,
                        ext=0.003,
                        hits=1,
                        moves="jockey%d" % k,
                    )
                )
    # front changer
    R = pr(52)
    A = np.radians(np.linspace(-6, 36, 18 if hi else 4))
    pt = lambda r, a, x: BB + V(x, r * np.sin(a), r * np.cos(a))
    C = []
    for x, lo in ((CL_BIG - 0.0062, -0.007), (CL_SMALL + 0.0050, -0.020)):
        w = np.interp(A, [A[0], A[len(A) // 2], A[-1]], [0.013, 0.021, 0.012])
        path = np.array([pt(R + 0.0095 + (lo + 0.007) * 0.5, a, x) for a in A])
        C.append(
            loft(
                path,
                [oval(b - lo - 0.007, 0.0016, 14 if hi else 4, 5.0 if hi else 1.0) for b in w],
                (1, 0, 0),
                (0, 0, 1),
            )
        )
    K = [
        (V(-0.0150, 0.0960, 0.3960), 0.0300, 0.0240),
        (V(-0.0270, 0.0980, 0.4010), 0.0290, 0.0280),
        (V(-0.0390, 0.1000, 0.4010), 0.0240, 0.0210),
        (V(-0.0440, 0.1010, 0.3990), 0.0150, 0.0130),
    ]
    b = otube(K, 24 if hi else 4, (0, 0, 1), 3.4 if hi else 2.6, (0, 1, 0), 32 if hi else 8)
    top = otube(
        [
            (pt(R + 0.0225, 0.18, CL_BIG - 0.0062), 0.0120, 0.0022),
            (pt(R + 0.0225, 0.18, CL_SMALL + 0.005), 0.0120, 0.0022),
        ],
        2,
        (0, 0, 1),
        4.0,
        (0, 1, 0),
        16,
    )
    if hi:
        o += [
            P("fmech", g, "plastic", outward(*b)),
            P("fcage", g, "alloydark", join(*[outward(*c) for c in C], outward(*top))),
        ]
    else:
        q = outward(*b)
        u = lu(b, 8, 4)
        o.append(
            P(
                "fmech",
                g,
                "-",
                q,
                u if q[1][0] == tuple(b[1][0]) else [t[::-1] for t in u],
                src=["fmech"],
                den=0.7,
            )
        )
        ps = []
        for i, c in enumerate(C):
            q = outward(*c)
            u = lu(c, 4, 4)
            ps.append(
                P(
                    "fcage",
                    g,
                    "alloydark",
                    q,
                    u if q[1][0] == tuple(c[1][0]) else [t[::-1] for t in u],
                )
            )
        o.append(
            merge(
                "fcage",
                g,
                "alloydark",
                [dict(ps[0], uv=[[(a + 0.1, b_) for a, b_ in t] for t in ps[0]["uv"]]), ps[1]],
                src=None,
                den=0.5,
            )
        )
    return o


# ---------------------------------------------------------------- brakes, saddle rails, bottle cage, grips, lamp
def small(hi):
    o = []
    N = 28 if hi else 8
    d = nz(V(0.004, 0.055, 0.0125))
    c = V(0.0575, 0.4290, 0.3480)
    K = [
        (c - d * 0.033, 0.0180, 0.0160),
        (c - d * 0.028, 0.0290, 0.0240),
        (c, 0.0330, 0.0275),
        (c + d * 0.026, 0.0290, 0.0240),
        (c + d * 0.032, 0.0190, 0.0160),
    ]
    r = (
        otube(K, 30, (0, 0, 1), 3.4, (1, 0, 0), N)
        if hi
        else otube(K, 5, (0, 0, 1), 2.8, (1, 0, 0), 8)
    )
    a = ax(0.100, 0.0035, 0.0375)
    b = ax(0.036, 0.0190, 0.0385)
    d = nz(b - a)
    c = (a + b) / 2
    K = [
        (c - d * 0.033, 0.0180, 0.0150),
        (c - d * 0.028, 0.0280, 0.0220),
        (c, 0.0310, 0.0250),
        (c + d * 0.026, 0.0280, 0.0220),
        (c + d * 0.032, 0.0190, 0.0150),
    ]
    f = (
        otube(K, 30, (0, 1, 0), 3.4, (1, 0, 0), N)
        if hi
        else otube(K, 5, (0, 1, 0), 2.8, (1, 0, 0), 8)
    )
    for n, g, p in (("caliperR", "frame", r), ("caliperF", "steer", f)):
        q = outward(*p)
        if hi:
            o.append(P(n, g, "alloyblack", q))
        else:
            u = lu(p, 8, 5)
            o.append(
                P(
                    n,
                    g,
                    "-",
                    q,
                    u if q[1][0] == tuple(p[1][0]) else [t[::-1] for t in u],
                    src=[n],
                    den=0.7,
                )
            )
    # thru axles
    for n, g, c, x in (("axleheadR", "frame", RA, 0.0795), ("axleheadF", "steer", FA, 0.0598)):
        if hi:
            o.append(
                P(
                    n,
                    g,
                    "alloydark",
                    join(cyl(c + V(-x - 0.0048, 0, 0), c + V(x + 0.0048, 0, 0), 0.0085, 40)),
                )
            )
        else:
            for s in (-1, 1):
                w = cyl(c + V(s * (x - 0.002), 0, 0), c + V(s * (x + 0.0046), 0, 0), 0.0088, 8)
                F = [
                    t
                    for t in w[1]
                    if len(t) == 4 or abs(w[0][t[0]][0] - c[0] - s * (x + 0.0046)) < 1e-6
                ]
                F = [
                    t
                    if np.cross(w[0][t[1]] - w[0][t[0]], w[0][t[2]] - w[0][t[0]])
                    @ (w[0][list(t)].mean(0) - c - V(s * x * 0.9, 0, 0))
                    > 0
                    else t[::-1]
                    for t in F
                ]
                o.append(
                    P(
                        "%s%d" % (n, s),
                        g,
                        "alloydark",
                        (w[0], F),
                        [
                            [(0.0, 0.0), (0.001, 0.0), (0.001, 0.001), (0.0, 0.001)]
                            if len(t) == 4
                            else [(0.004 + (w[0][i] - c)[1], (w[0][i] - c)[2]) for i in t]
                            for t in F
                        ],
                        src=None,
                        den=0.5,
                    )
                )
    # saddle rails
    K = [
        (SAD + V(0.0100, -0.0850, -0.0200),),
        (SAD + V(0.0170, -0.0620, -0.0330),),
        (SAD + V(0.0220, -0.0350, -0.0415),),
        (SAD + V(0.0220, 0.0250, -0.0415),),
        (SAD + V(0.0280, 0.0600, -0.0330),),
        (SAD + V(0.0350, 0.0850, -0.0200),),
    ]
    if hi:
        r = loft(cat([k[0] for k in K], 50), [oval(0.0072, 0.0090, 16)] * 50, (0, 0, 1))
        o.append(P("rails", "frame", "carbon", join(outward(*r), outward(*mirror(r)))))
    else:
        r = loft([k[0] for k in K], [oval(0.0074, 0.0090, 4)] * 6, (0, 0, 1), cap=False)
        o.append(P("rails", "frame", "carbon", outwardopen(r), lu(r, 4, 6), src=None, den=0.3))
        q = mir(o[-1])
        o.append(q)
    if hi:
        o.append(
            P(
                "clampbolt",
                "frame",
                "steel",
                join(
                    cyl(
                        SAD + V(-0.031, -0.004, -0.0420),
                        SAD + V(-0.0285, -0.004, -0.0420),
                        0.0050,
                        24,
                    ),
                    cyl(
                        SAD + V(0.0285, -0.004, -0.0420),
                        SAD + V(0.031, -0.004, -0.0420),
                        0.0050,
                        24,
                    ),
                ),
            )
        )
    # rear light on the seat post
    e = st(0.645, -0.0275)
    up = nz(ST)
    K = [
        (e - up * 0.0215, 0.0110, 0.0060),
        (e - up * 0.0180, 0.0165, 0.0120),
        (e + up * 0.0180, 0.0165, 0.0120),
        (e + up * 0.0215, 0.0110, 0.0060),
    ]
    r = otube(K, 24 if hi else 4, (0, 1, 0), 3.0 if hi else 2.5, (1, 0, 0), 24 if hi else 8)
    q = outward(*r)
    o.append(
        P("lamp", "frame", "lamp", q)
        if hi
        else P(
            "lamp",
            "frame",
            "-",
            q,
            lu(r, 8, 4) if q[1][0] == tuple(r[1][0]) else [t[::-1] for t in lu(r, 8, 4)],
            src=["lamp"],
            den=0.8,
            moves="lamp",
        )
    )
    # bottle cage: a tray and two wings
    b, d, n = bottle_axis()
    T = lambda s, h, x=0: b + d * s + n * h + V(x, 0, 0)
    W_ = [
        (T(0.180, 0.0390, 0.012), 0.026, 0.0030),
        (T(0.200, 0.0420, 0.0235), 0.024, 0.0030),
        (T(0.232, 0.0600, 0.0275), 0.021, 0.0028),
        (T(0.262, 0.0850, 0.0262), 0.018, 0.0028),
        (T(0.276, 0.1010, 0.0190), 0.014, 0.0028),
    ]
    w = loft(
        cat([k[0] for k in W_], 26 if hi else 5),
        [
            oval(a, t, 20, 5.0)
            if hi
            else np.array([(a / 2, 0), (0, t / 2), (-a / 2, 0), (0, -t / 2)])
            for a, t in zip(
                np.interp(
                    np.linspace(0, 1, 26 if hi else 5), np.linspace(0, 1, 5), [k[1] for k in W_]
                ),
                [0.0030] * 26,
            )
        ],
        (1, 0, 0),
        d,
    )
    if hi:
        o.append(
            P(
                "bottlecage",
                "frame",
                "carbon",
                join(
                    outward(*w),
                    outward(*mirror(w)),
                    outward(
                        *otube(
                            [(T(0.158, 0.0390), 0.020, 0.007), (T(0.250, 0.0390), 0.020, 0.007)],
                            6,
                            n,
                            6.0,
                            (1, 0, 0),
                            16,
                        )
                    ),
                ),
            )
        )
    else:
        r = P(
            "bottlecage",
            "frame",
            "carbon",
            (w[0], w[1][:-2]),
            lu((w[0], w[1][:-2]), 4, 5),
            src=None,
            den=0.4,
        )
        r["v"], r["f"] = outwardopen((r["v"], r["f"]))
        o += [r, mir(r)]
    c = bottlecap()
    if hi:
        o.append(P("bottlecap", "frame", "plastic", outward(*c)))
    else:
        c = otube(
            [
                (b + d * s + n * 0.0725, q, q2)
                for s, q, q2 in (
                    (0.3452, 0.0400, 0.0440),
                    (0.3560, 0.0400, 0.0440),
                    (0.3620, 0.0215, 0.0215),
                    (0.3710, 0.0180, 0.0180),
                    (0.3725, 0.0215, 0.0215),
                    (0.3860, 0.0180, 0.0180),
                )
            ],
            6,
            n,
            2.2,
            (1, 0, 0),
            8,
        )
        q = outward(*c)
        u = lu(c, 8, 6)
        o.append(
            P(
                "bottlecap",
                "frame",
                "-",
                q,
                u if q[1][0] == tuple(c[1][0]) else [t[::-1] for t in u],
                src=["bottlecap"],
                den=0.6,
            )
        )
    return o


def outwardopen(p):
    """for tubes without ends: faces look away from the middle line"""
    v, f = np.asarray(p[0], float), [tuple(q) for q in p[1]]
    s = 0
    n = 4
    for i, q in enumerate(f):
        k = i // n
        c = v[k * n : (k + 2) * n].mean(0)
        s += np.sign(np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]]) @ (v[list(q)].mean(0) - c))
    return v, (f if s > 0 else [q[::-1] for q in f])


def grips(hi):
    A = cat([np.concatenate([V(*p), q]) for p, q in zip(WING, WS)], 160)
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(A[:, :3], axis=0), axis=1))])
    s0 = d[(A[:, 2] > 0.882).nonzero()[0][-1]]
    o = []
    if hi:
        B = even(A[d >= s0 - 0.002], 170)
        n = 40
        v, f = outward(*loft(B[:, :3], [oval(0.0308, 0.0308, n)] * 170, (0, 0, 1), (0, -1, 0)))
        L = d[-1] - s0
        suv = np.array([(k / n, i / 169 * L / 0.0245, 0) for i in range(170) for k in range(n)])
        o.append(P("tape.L", "steer", "tape", (v, f), suv=suv))
        a = B[-1, :3]
        t = nz(B[-1, :3] - B[-4, :3])
        o.append(
            P(
                "plug.L",
                "steer",
                "plastic",
                outward(
                    *loft(
                        [a - t * 0.001, a + t * 0.002, a + t * 0.0045],
                        [oval(q, q, 40) for q in (0.0318, 0.0318, 0.024)],
                        (0, 0, 1),
                        (1, 0, 0),
                    )
                ),
            )
        )
        o.append(
            P(
                "lever.L",
                "steer",
                "lever",
                outward(*otube(lever(), 50, (0, -1, 0), 3.0, (1, 0, 0), 28)),
            )
        )
        o.append(
            P(
                "paddle.L",
                "steer",
                "plastic",
                outward(*otube(paddle(), 40, (0, -1, 0), 3.0, (1, 0, 0), 24)),
            )
        )
        for q in list(o):
            m = dict(q)
            m["v"], m["f"] = mirror((q["v"], q["f"]))
            m["name"] = q["name"][:-1] + "R"
            o.append(m)
    else:
        us = np.array([0, 0.11, 0.21, 0.31, 0.41, 0.51, 0.62, 0.78, 1.0])
        B = A[[np.abs(d - (s0 + (d[-1] + 0.0035 - s0) * u)).argmin() for u in us]]
        n = 12
        p = loft(B[:, :3], [oval(0.0312, 0.0312, n)] * len(B), (0, 0, 1), (0, -1, 0))
        p = (p[0], p[1][:-2] + [p[1][-1]])
        q = outward(*p)
        u = lu(p, n, len(B))
        g = [
            P(
                "tape.L",
                "steer",
                "-",
                q,
                u if q[1][0] == tuple(p[1][0]) else [t[::-1] for t in u],
                src=["tape.L", "plug.L"],
                den=1.0,
                ext=0.003,
            )
        ]
        for nm, K, k, m in (("lever.L", lever(), 6, 8), ("paddle.L", paddle(), 4, 4)):
            p = otube(K, k, (0, -1, 0), 2.0 if m == 4 else 2.4, (1, 0, 0), m)
            q = outward(*p)
            u = lu(p, m, k)
            g.append(
                P(
                    nm,
                    "steer",
                    "-",
                    q,
                    u if q[1][0] == tuple(p[1][0]) else [t[::-1] for t in u],
                    src=[nm],
                    den=0.7,
                    ext=0.003,
                )
            )
        o = g + [mir(q, q["name"][:-1] + "R") for q in g]
    return o


SOL = dict(
    frame=("frame", "paint", 1868),
    fork=("steer", "paint", 760),
    post=("frame", "carbon", 100),
    cockpit=("steer", "carbon", 430),
    hood=("steer", "hood", 250),
    saddle=("frame", "saddle", 400),
    bottle=("frame", "bottle", 130),
)


def master():
    o = []
    for n, (g, l, _) in SOL.items():
        if n == "hood":
            q = P("hood.L", g, l, solid(n))
            m = dict(q)
            m["v"], m["f"] = mirror((q["v"], q["f"]))
            m["name"] = "hood.R"
            o += [q, m]
        else:
            o.append(P(n, g, l, solid(n)))
    c = cover()
    o.append(P("cover", "frame", "carbon", outward(*c)))
    return (
        o
        + wheel(RA, True, True)
        + wheel(FA, False, True)
        + crank(True)
        + pedal(-1, True)
        + pedal(1, True)
        + chain(True)
        + changers(True)
        + small(True)
        + grips(True)
    )


def game():
    c = atube(
        [
            (ax(0.5715), 0.0434, 0.0256, 0.0401, 0.0245),
            (ax(0.5895), 0.0404, 0.0238, 0.0352, 0.0225),
        ],
        2,
        FWD,
        nn=5,
        ns=3,
        nc=2,
    )
    n = len(c[0]) // 2
    c = (c[0], c[1][:-2])
    q = P("cover", "frame", "carbon", c, lu(c, n, 2), src=None, den=0.4)
    s = sum(
        np.sign(
            np.cross(q["v"][t[1]] - q["v"][t[0]], q["v"][t[2]] - q["v"][t[0]])
            @ (q["v"][list(t)].mean(0) - q["v"].mean(0))
        )
        for t in q["f"]
    )
    if s < 0:
        q["f"] = [t[::-1] for t in q["f"]]
        q["uv"] = [t[::-1] for t in q["uv"]]
    return (
        [q]
        + wheel(RA, True, False)
        + wheel(FA, False, False)
        + crank(False)
        + pedal(-1, False)
        + pedal(1, False)
        + chain(False)
        + changers(False)
        + small(False)
        + grips(False)
    )
