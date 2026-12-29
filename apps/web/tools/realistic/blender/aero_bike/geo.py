# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Shapes from numbers -- #5037: smooth paths, wing and oval sections, lofts,
lathes, and a distance field in which solids are melted together.
"""

import numpy as np, openvdb as vdb
from aero_bike.fit import *


def cat(P, n=60):
    P = np.array(P, float)
    Q = np.concatenate([[2 * P[0] - P[1]], P, [2 * P[-1] - P[-2]]])
    o = []
    for u in np.linspace(0, len(P) - 1 - 1e-7, n):
        i = int(u)
        t = u - i
        a, b, c, d = Q[i : i + 4]
        o.append(
            0.5
            * (
                2 * b
                + (c - a) * t
                + (2 * a - 5 * b + 4 * c - d) * t * t
                + (-a + 3 * b - 3 * c + d) * t**3
            )
        )
    return np.array(o)


def even(P, n):
    """n points evenly spaced along a polyline; extra columns are carried along"""
    P = np.array(P, float)
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P[:, :3], axis=0), axis=1))])
    s = np.linspace(0, d[-1], n)
    return np.stack([np.interp(s, d, P[:, k]) for k in range(P.shape[1])], 1)


def aero(w, fore, aft, tail, r=0.003, nn=14, ns=8, nc=4):
    """truncated aerofoil, points (x, depth) going round; depth>0 is the leading edge. widest at depth 0"""
    r = min(r, tail * 0.49)
    R = []
    for a in np.linspace(np.pi / 2, 0, nn, endpoint=False):
        R.append((w / 2 * np.cos(a), fore * np.sin(a)))
    ln = aft - r
    for q in np.linspace(0, 1, ns):
        R.append((w / 2 - (w / 2 - tail / 2) * q**1.7, -ln * q))
    for a in np.linspace(0, np.pi / 2, nc + 1)[1:]:
        R.append((tail / 2 - r + r * np.cos(a), -ln - r * np.sin(a)))
    L = [(-x, d) for x, d in R[::-1]]
    return np.array(R + L[:-1])


def oval(w, h, n=40, p=2.0):
    q = np.linspace(0, 2 * np.pi, n, endpoint=False)
    c, s = np.cos(q), np.sin(q)
    return np.stack(
        [w / 2 * np.sign(c) * abs(c) ** (2 / p), h / 2 * np.sign(s) * abs(s) ** (2 / p)], 1
    )


def loft(P, secs, front=(0, -1, 0), side=(1, 0, 0), cap=True, T=None):
    """sections (x, depth) set square to the path P; depth points as near to `front` as it can"""
    P = np.array(P, float)
    T = np.gradient(P, axis=0) if T is None else T
    v = []
    f = []
    n = len(secs[0])
    m = len(P)
    F = np.array(front, float)
    for i in range(m):
        t = nz(T[i])
        s = np.array(side, float)
        s = nz(s - t * s.dot(t))
        d = np.cross(t, s)
        d = d if d.dot(F) > 0 else -d
        for x, y in secs[i]:
            v.append(P[i] + s * x + d * y)
    for i in range(m - 1):
        for k in range(n):
            f.append((i * n + k, i * n + (k + 1) % n, (i + 1) * n + (k + 1) % n, (i + 1) * n + k))
    if cap:
        f += [tuple(range(n))[::-1], tuple(range((m - 1) * n, m * n))]
    return np.array(v), f


def atube(K, n=40, front=(0, -1, 0), r=0.003, ext=0, **k):
    """aerofoil tube through knots (point, width, fore, aft, tail)"""
    A = cat([np.concatenate([p, q]) for p, *q in K], n)
    P = A[:, :3]
    if ext:
        P[0] -= nz(P[1] - P[0]) * ext
        P[-1] += nz(P[-1] - P[-2]) * ext
    return loft(P, [aero(*a[3:7], r=r, **k) for a in A], front)


def otube(K, n=40, front=(0, 0, 1), p=2.0, side=(1, 0, 0), m=40):
    """oval tube through knots (point, width, height)"""
    A = cat([np.concatenate([q[0], q[1:]]) for q in K], n)
    return loft(A[:, :3], [oval(a[3], a[4], m, p) for a in A], front, side)


def lathe(prof, n=96, c=(0, 0, 0), closed=True, a0=0, a1=2 * np.pi):
    full = abs(a1 - a0 - 2 * np.pi) < 1e-9
    m = len(prof)
    v = []
    f = []
    N = n if full else n + 1
    for k in range(N):
        q = a0 + (a1 - a0) * k / n
        for x, r in prof:
            v.append((c[0] + x, c[1] - r * np.sin(q), c[2] + r * np.cos(q)))
    for k in range(n):
        j2 = (k + 1) % N
        for j in range(m if closed else m - 1):
            f.append((k * m + j, k * m + (j + 1) % m, j2 * m + (j + 1) % m, j2 * m + j))
    return np.array(v), f


def cyl(a, b, r, n=32, r2=None):
    a, b = np.array(a, float), np.array(b, float)
    d = nz(b - a)
    s = (1, 0, 0) if abs(d[0]) < 0.9 else (0, 1, 0)
    P = np.array([a, b])
    return loft(P, [oval(2 * r, 2 * r, n), oval(2 * (r2 or r), 2 * (r2 or r), n)], (0, -1, 0.01), s)


def join(*ps):
    v = []
    f = []
    o = 0
    for a, b in ps:
        v.append(np.asarray(a, float))
        f += [tuple(i + o for i in q) for q in b]
        o += len(a)
    return np.concatenate(v), f


def mirror(p):
    return np.asarray(p[0]) * [-1, 1, 1], [q[::-1] for q in p[1]]


def move(p, d):
    return np.asarray(p[0]) + np.asarray(d), p[1]


# ------------------------------------------------- melting solids together
class Field:
    def __init__(s, lo, hi, vox, band=0.026):
        s.h = vox
        s.lo = np.floor(np.array(lo) / vox).astype(int)
        s.n = np.ceil(np.array(hi) / vox).astype(int) - s.lo
        s.b = band
        s.a = np.full(s.n, band, np.float32)

    def dist(s, p):
        v, f = p
        tri = []
        for q in f:
            for i in range(1, len(q) - 1):
                tri.append((q[0], q[i], q[i + 1]))
        v = np.asarray(v, np.float32)
        v = v + np.float32(1e-7)
        tr = vdb.createLinearTransform(voxelSize=s.h)
        w = s.b / s.h
        g = vdb.FloatGrid.createLevelSetFromPolygons(
            v, triangles=np.array(tri, np.uint32), transform=tr, halfWidth=float(w)
        )
        a = np.maximum(np.floor(v.min(0) / s.h).astype(int) - int(w) - 2, s.lo)
        b = np.minimum(np.ceil(v.max(0) / s.h).astype(int) + int(w) + 3, s.lo + s.n)
        d = np.zeros(b - a, np.float32)
        g.copyToArray(d, ijk=tuple(int(i) for i in a))
        o = a - s.lo
        return d, tuple(slice(int(o[i]), int(o[i] + d.shape[i])) for i in range(3))

    def add(s, p, k=0.008):
        d, w = s.dist(p)
        a = s.a[w]
        h = np.maximum(k - abs(a - d), 0) / k
        s.a[w] = np.minimum(a, d) - h * h * k / 4
        return s

    def cut(s, p, k=0.003):
        d, w = s.dist(p)
        d = -d
        a = s.a[w]
        h = np.maximum(k - abs(a - d), 0) / k
        s.a[w] = np.maximum(a, d) + h * h * k / 4
        return s

    def mesh(s, smooth=2):
        a = s.a
        for _ in range(smooth):
            for ax in range(3):
                a = 0.25 * np.roll(a, 1, ax) + 0.5 * a + 0.25 * np.roll(a, -1, ax)
        g = vdb.FloatGrid(float(s.b))
        g.copyFromArray(a, ijk=tuple(int(i) for i in s.lo), tolerance=0.0)
        g.transform = vdb.createLinearTransform(voxelSize=s.h)
        v, q = g.convertToQuads(0.0)
        return outward(np.array(v, float), [tuple(int(i) for i in t) for t in q])


def outward(v, f):
    vol = 0.0
    A = np.array([q[:3] for q in f])
    vol = np.einsum("ij,ij->i", v[A[:, 0]], np.cross(v[A[:, 1]], v[A[:, 2]])).sum()
    if vol < 0:
        f = [q[::-1] for q in f]
    return v, f
