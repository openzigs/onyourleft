# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The measurements of the realistic world's road bike -- #5037. Blender's frame,
in metres: forward -y, up z, the rider's left +x, with the origin
`src/game/bicycle.ts` has, so (x, y, z) here is (x, z, -y) there. A comment
that says GAME marks a fit point taken from that file: change one there and it
has to change here.
"""

import numpy as np

V = lambda *a: np.array(a, float)


def nz(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


RW = 0.340  # GAME WHEEL_RADIUS, outside of the tyre
RA = V(0, 0.500, RW)  # GAME rear hub
FA = V(0, -0.520, RW)  # GAME front hub
BB = V(0, 0.060, 0.270)  # GAME bottom bracket
CRK = 0.170  # GAME crank length
PX = 0.102  # pedal centre from the middle; GAME .100
SAD = V(0, 0.300, 0.9825)  # GAME middle and top of the saddle
BAR = V(0, -0.340, 0.910)  # GAME middle of the bar tops
HAND_HOOD = V(0.200, -0.417, 0.910)
HAND_DROP = V(0.200, -0.352, 0.780)
HAND_TOP = V(0, -0.340, 0.922)  # GAME hands
ST = nz(V(0, 0.220, 0.670))  # GAME seat tube direction (71.8 degrees)
RAKE = 0.045  # GAME has 0: the axis there runs through the hub. Real forks: 43 to 50 mm. Moves the axis back 47 mm.
_h = np.radians(72.0)
AX = V(0, np.cos(_h), np.sin(_h))
FWD = V(0, -np.sin(_h), np.cos(_h))  # GAME head angle; FWD is square to it, forward
AF = FA - FWD * RAKE  # the axis's nearest point to the front hub
ax = lambda t, f=0.0, x=0.0: AF + AX * t + FWD * f + V(x, 0, 0)
st = lambda s, f=0.0, x=0.0: (
    BB + ST * s + V(0, -ST[2], ST[1]) * f + V(x, 0, 0)
)  # along the seat tube; f forward of it
CL_BIG, CL_SMALL = (
    -0.0483,
    -0.0408,
)  # chain line of the two rings (drive side is the rider's right, -x)
pr = lambda n: 0.0127 / (2 * np.sin(np.pi / n))  # pitch radius of an n-tooth wheel
COGS = [11, 12, 13, 14, 15, 16, 17, 19, 21, 24, 27, 30]
cogx = lambda i: -0.0625 + 0.00355 * i
