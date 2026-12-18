# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The rider's fall and get-back-on in a Delivery crash -- every number the clip
is posed from, in ONE file (#2493; the get-back-on #3022, ADR 0094 D-10.3).

`process_rider.py` step 10 imports this, poses the MakeHuman rider's own
skeleton onto each moment below exactly as `three-renderer.ts` section
`RealisticRiderBelt` poses it onto a bicycle, and writes the poses into
`rider.glb` as one animation, `crash`. It is this repository's own work, from
arithmetic, derived from no other product or motion capture, and dedicated
CC0-1.0 in `ASSETS.toml` as the kit is.

## What it draws, over #2475's timeline

`src/game/delivery/crash-look.ts` times a crash and rolls the bicycle onto its
side and back; the runtime blends the body from its riding pose to this clip's
by that file's share, so the clip is the BODY'S part and the roll stays the
bicycle's:

- **thrown**, part way through the fall: the hands off the bars, the arm on
  the side going down reaching for the road and the other flung up; the foot
  on that side out of its pedal reaching down, the other knee drawn up.
- **landed**, as the fall ends: on the road beside the bicycle, clear of it
  -- past its saddle and bars, on the side away from its wheels -- lying on
  the low side and facing the bicycle, propped on the low arm, which reaches
  out ahead and away from it with the elbow up, the other hand caught on the
  road before the chest, the top leg lying on its side and partly bent, the
  head lifted. (The owner's ruling of 2026-11-12: the top knee was drawn up
  and pointed stiffly at the sky; its foot is now further back and its knee
  bends towards the bicycle, the thigh along the road.)
- **down**, until the rise: settled (#2505) -- the torso lower and further
  out, the low arm stretched further ahead, the other hand dropped onto the
  hip, the top leg let down onto the low one, the head down.
- **rolling** and **sitting**, from the rise (#3022): rolled up off the low
  side and sat up on the road beside the bicycle, propped on the low hand,
  both feet drawn in -- eight moments made by `sitting_up` between `LYING`
  and `SITTING`, every joint moved above the road, so no limb swings through
  it.
- **crouching**: up onto both feet, crouched beside the fallen bicycle.
- **stooped**, as the lift starts: stooped over the bicycle, the near hand
  on the top of its saddle and the far one on the bar beside the stem.
- **lifting**, seven moments through the lift: the hands where they were on
  saddle and bar, which the bicycle carries up, and the body standing as it
  does, each foot stepping in towards the wheels in turn. Each is written
  where the body is ABOVE THE ROAD and posed against the roll the runtime
  draws at that moment (`beside`), so the feet stay on the road while the
  bicycle turns under the hands.
- **lifted**, as the bicycle is back on its wheels: standing beside it, on
  the side it fell to, still holding it by saddle and bar; then **stepping**
  and **reaching**: the near foot stepped in beside the bicycle, the bar hand
  slid along the bar to its hood, and only then the other let go of the saddle
  for the bar, so a hand is on the bicycle all the way.
- **swing** and **over**: the far leg swung straight out behind, up over the
  saddle and across it, the body leant forward over the bars, the near foot on
  the road. The foot keeps one speed from the road to its pedal.
- **seated**: on the saddle, the swung leg's foot on its pedal and the other
  still on the road.
- **back on** at the end, the riding pose with the cranks parked half a turn
  on (`MOUNTED`), where the bicycle that fell to the right holds them.

## Units and frame

Metres, the BICYCLE's frame in glTF's axes, as `bicycle.ts` section
`riderJoints` gives the riding joints: `+X` the rider's left, `+Y` up, `+Z`
forward, the ground under the wheels at `Y = 0`. Every moment falls to the
rider's RIGHT (`-X`); the runtime mirrors the clip for a fall to the left.

At #2475's 75 degrees on its side, a point of the bicycle's frame is
`0.966 * x + 0.259 * y` above the road. #2505: the lying moments are written
with `on_road` -- how far above the road, how far along it out from the
wheels' line, and how far forward -- because a body lying on the road beside
a bicycle on its side is described by those three and not by the bicycle's
`x` and `y`. The first pass placed the body in the bicycle's own `x` and `y`,
and it lay through the rear wheel, the seat tube and the saddle, with the low
elbow 18 cm under the road.

A moment may say how many `steps` it is reached in from the one before it
(the review of PR #4566): `process_rider.py` step 10 then makes that many
moments, the joints, bends and turns moved in a straight line between the two.
The file's keys are joined by turning each bone, and between two poses far
apart a limb leaves the straight way: a foot went round a 3.3 m loop in 0.12 s
to get 1.4 m, and a hand through the road.

Each moment is `(name, when, joints)`: `when` names #2475's time it is at --
`start`, `fall`, `riseAt`, `liftAt`, `lifted`, `seated` or `end`, in seconds
from `crash-look.ts` -- and a share of the next stretch; `joints` is `RIDING`,
`MOUNTED` or the hips, the shoulders,
each hand's middle and each foot (index 0 the `+X`, left), and the head's
nod in radians (down positive) -- and, if it names them, the way each elbow
and each knee bends (`elbows`, `knees`, directions). Without them the riding
stance's are used, whose elbows bend out and down: into the road, on a
bicycle on its side.

A moment may also ask for in-between keys from the moment before it (`steps`,
made on a straight line; `pace`, how long each takes beside the others;
`knees_by`, the way a knee points half way), for a riding foot held above its
pedal (`feet_raised`), and for its legs turned bone by bone between the
moments either side of its run (`legs_of`, a share; `shins_by`, how far each
shin is tipped from there). `process_rider.py` step 10 reads them.

`realistic-textures.test.ts` section "#2505" reads the drawn body back and
holds it 3 cm clear of every part of the bicycle, out of the road, with the
low arm in sight from above, moving between landed and down, and the landed
top thigh more than 50 degrees from straight up; and section "#3022" the
get-back-on, for both bodies.
"""

import math

RIDING = "riding"
# #3022: the riding pose half a turn of the cranks on, where the clip ends.
MOUNTED = "mounted"

# The bicycle's lean on its side, #2475's 75 degrees: `crash-look.ts` section
# CRASH_LEAN_RADIANS; `process_rider.py` refuses a run whose `rider-crash.ts`
# says otherwise.
LEAN = math.radians(75)
# The bicycle on its right side: the road's up, and the way along the road out
# from the wheels' line, in the bicycle's frame. The lean's own sine and cosine
# -- they were 0.966 and 0.259, rounded, until the review of PR #4566, so a
# lying moment and `beside` at a share of 1 were 0.3 mm apart.
ROAD_UP = (math.sin(LEAN), math.cos(LEAN))
ROAD_OUT = (-math.cos(LEAN), math.sin(LEAN))


def on_road(up, out, forward):
    """The point -- or the direction -- `up` above the road, `out` along it from
    the wheels' line and `forward`, in the bicycle's frame (#2505)."""
    return (
        round(up * ROAD_UP[0] + out * ROAD_OUT[0], 4),
        round(up * ROAD_UP[1] + out * ROAD_OUT[1], 4),
        forward,
    )


# --- #3022: getting back on ----------------------------------------------------


def eased(t):
    """`crash-look.ts`' smoothstep, held to 0..1."""
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


def beside(up, out, forward, share):
    """The point -- or the direction -- `up` above the road, `out` along it from
    the wheels' line towards the side the bicycle fell to, and `forward`, in the
    bicycle's frame while it lies `share` of the way down (`crash-look.ts`
    section crashShare): what a body standing on the road is, against a bicycle
    that turns under it. At `share` 1 it is `on_road`: the same arithmetic."""
    lean = share * LEAN
    return (
        round(up * math.sin(lean) - out * math.cos(lean), 4),
        round(up * math.cos(lean) + out * math.sin(lean), 4),
        forward,
    )


def lerp(a, b, t):
    return tuple(round(p + (q - p) * t, 6) for p, q in zip(a, b))


# Where the hands hold the bicycle, in its own frame: the low side's hood, the
# bar's top either side of the stem, and the saddle's top. The lift is made by
# the saddle and the bar on the low side, as a bicycle is wheeled from there.
LOW_HOOD = (-0.20, 0.91, 0.417)
BAR_TOP = (0.08, 0.91, 0.34)
LOW_BAR_TOP = (-0.10, 0.91, 0.34)
SADDLE_TOP = (0.0, 1.05, -0.26)
# The hand on the saddle lies across its top from the side it is held from,
# fingers towards the far side: the way it points from its wrist.
ACROSS_SADDLE = (0.1, -1.0, 0.0)
# Above the road: the elbow of the arm on the saddle, down, back and out from it.
SADDLE_ELBOW = (-0.4, 0.7, -0.6)

# Every moment written above the road: (up, out, forward), and the elbows'
# and knees' bends as directions in the same terms. The elbows bend down and
# out, the knees forward.
ELBOWS = ((-0.75, -0.64, -0.13), (-0.75, 0.64, -0.13))
KNEES = ((0.0, 0.0, 1.0), (0.0, 0.0, 1.0))

# Stooped beside the fallen bicycle as the lift starts -- bent at the waist
# over it, the knees a little bent -- and standing beside it as the lift ends,
# leant over it, a hand on its saddle and one on its bar.
STOOPED = {
    "hips": (0.58, 1.40, -0.16),
    "shoulders": (0.58, 1.00, 0.22),
    "feet": ((0.10, 1.20, 0.0), (0.10, 1.52, -0.12)),
    "nod": -0.6,
}
STANDING = {
    "hips": (0.90, 0.46, -0.13),
    "shoulders": (1.18, 0.34, 0.10),
    "feet": ((0.10, 0.32, -0.06), (0.10, 0.60, -0.16)),
    "nod": -0.1,
}
# How far a stepping foot is lifted off the road at the top of its step.
STEP_UP = 0.10


def above_road(joints, share, upright=None, planted=(1.0, 1.0)):
    """A moment written above the road, posed against the bicycle `share` of
    the way down: every point and direction through `beside`, and the body
    stood back up from the lean first (`process_rider.py` section Poser.pose's
    `upright`; all the way unless `upright` says how far), with the feet that
    stand on the road `planted` flat on it (each foot's share of the way from
    its rest turn to flat, left then right)."""
    return {
        "hips": beside(*joints["hips"], share),
        "shoulders": beside(*joints["shoulders"], share),
        "hands": tuple(beside(*hand, share) for hand in joints["hands"]),
        "feet": tuple(beside(*foot, share) for foot in joints["feet"]),
        "nod": joints["nod"],
        "elbows": tuple(beside(*each, share) for each in joints.get("elbows", ELBOWS)),
        "knees": tuple(beside(*each, share) for each in joints.get("knees", KNEES)),
        "upright": round(share if upright is None else upright, 6),
        "planted": planted,
    }


def stepped(index, done):
    """A foot part of the way from crouched to standing: the high side's steps
    first, over the first 60 % of the lift, and the other over the last."""
    start = 0.0 if index == 0 else 0.4
    t = min(1.0, max(0.0, (done - start) / 0.6))
    up, out, forward = lerp(STOOPED["feet"][index], STANDING["feet"][index], eased(t))
    return (round(up + STEP_UP * math.sin(math.pi * t), 4), out, forward)


def lifting(share_of_lift):
    """The moment `share_of_lift` through the lift: the bicycle `eased` of the
    way up, as `crash-look.ts` turns it, the hands where they hold saddle and bar, and
    the body as far from crouched to standing, posed against that roll."""
    done = eased(share_of_lift)
    roll = 1 - done
    moment = above_road(
        {
            "hips": lerp(STOOPED["hips"], STANDING["hips"], done),
            "shoulders": lerp(STOOPED["shoulders"], STANDING["shoulders"], done),
            "hands": (),
            "feet": (stepped(0, done), stepped(1, done)),
            "nod": round(STOOPED["nod"] + (STANDING["nod"] - STOOPED["nod"]) * done, 4),
            # The arm on the saddle bends back and away from it, not over it.
            "elbows": (SADDLE_ELBOW, ELBOWS[1]),
        },
        roll,
    )
    # The bicycle carries the hands up, so they are in its frame.
    moment["hands"] = (SADDLE_TOP, LOW_BAR_TOP)
    moment["along"] = (ACROSS_SADDLE, None)
    return moment


# Lying on the road as `down` has it, above the road; and sat up on it,
# propped on the low hand, both feet drawn in.
LYING = {
    "hips": (0.17, 1.35, -0.30),
    "shoulders": (0.21, 1.45, 0.18),
    "hands": ((0.30, 1.40, -0.20), (0.06, 1.68, 0.68)),
    "feet": ((0.12, 1.40, -0.78), (0.06, 1.25, -0.80)),
    "elbows": ((1.0, 0.0, -0.3), (0.5, 1.0, 0.0)),
    "knees": ((0.3, -1.0, 0.3), (0.0, -1.0, 0.3)),
    "nod": 0.1,
}
SITTING = {
    "hips": (0.16, 1.48, -0.30),
    "shoulders": (0.62, 1.52, -0.12),
    "hands": ((0.45, 1.30, 0.10), (0.07, 1.78, -0.40)),
    "feet": ((0.11, 1.32, 0.22), (0.11, 1.60, 0.18)),
    "elbows": ELBOWS,
    "knees": ((1.0, 0.0, 0.3), (1.0, 0.0, 0.3)),
    "nod": 0.0,
}


# How far a hand is lifted off the road at the middle of sitting up.
HAND_UP = 0.05
# How many moments sitting up is made of: the body turns 75 degrees in a fifth
# of a second, and between moments further apart a limb leaves the path.
SITTING_STEPS = 14
# How far the low leg's shin is tipped up off the road at the middle of sitting
# up, as a share of its length.
SHIN_UP = 0.2


def sitting_up(done):
    """`done` of the way from lying to sat up: the hips, the back, the arms
    and their bends moved between the two above the road, the legs turned
    between them, the body stood up from the lean and the
    feet turned flat on the road by as much, so no limb swings through the
    road on the way, as a turn between two far-apart poses would."""
    joints = {
        key: tuple(lerp(p, q, done) for p, q in zip(LYING[key], SITTING[key]))
        for key in ("hands", "feet", "elbows", "knees")
    }
    joints["hips"] = lerp(LYING["hips"], SITTING["hips"], done)
    joints["shoulders"] = lerp(LYING["shoulders"], SITTING["shoulders"], done)
    joints["nod"] = round(LYING["nod"] + (SITTING["nod"] - LYING["nod"]) * done, 4)
    lift = math.sin(math.pi * done)
    # The hands are lifted off the road on the way: the low one swept 7 cm
    # under it as the body turned up over it (the review of PR #4566).
    joints["hands"] = tuple((round(up + HAND_UP * lift, 4), out, fwd) for up, out, fwd in joints["hands"])
    up, out, fwd = joints["hips"]
    joints["hips"] = (round(up + 0.04 * lift, 4), round(out + 0.08 * lift, 4), fwd)
    moment = above_road(joints, 1, upright=done, planted=(done, done))
    if done < 1.0:
        # The legs go from lying to sat up bone by bone, the thigh and the shin
        # each turned at one rate (`process_rider.py` section Poser.pose's
        # `legs`), and the feet are where that puts them. A foot moved in a
        # straight line between the two passes 7 cm from the hip, and a leg
        # folded that far has its knee thrown round the hip as the foot goes
        # by: 20 cm in a hundredth of a second (the second review of PR #4566).
        moment["legs_of"] = done
        # And the low leg's shin tipped up off the road on the way: its foot
        # was 7 cm under it.
        moment["shins_by"] = ((0.0, 0.0, 0.0), beside(SHIN_UP * lift, 0.0, 0.0, 1))
    return moment


# When each moment is, as a share of the stretch it is in (`process_rider.py`
# step 10's ANCHORS). The review of PR #4566 moved a fifth of a second from
# sitting up, crouching and stooping to the leg over the saddle, and timed the
# far foot's way -- off the road, up behind the saddle, over it and down onto
# its pedal -- by its length, so the foot keeps one speed and is no faster than
# the body was getting up: it went 1.4 m in 0.12 s. The second review held
# every joint to that, not the foot alone: one and a half times the furthest
# any joint is moved in a fifth of a second while the rider gets up
# (`realistic-textures.test.ts` section "#3022").
# The way a swung leg's knee points half way up, in the bicycle's frame: out
# to the side the rider stands on (`process_rider.py` section part_way).
KNEE_OUT = (-1.0, 0.3, 0.3)
# The elbow of the arm whose hand slides along the bar to its hood: out and a
# little down, so the forearm comes to the hood from above the bar's top and
# not along it (2.4 cm from it, otherwise).
HOOD_ELBOW = (-1.0, -0.3, -0.1)
# And the way that hand points from its wrist: down onto the hood from above
# and outside it.
ONTO_HOOD = (0.25, -0.6, 0.75)
# How far above its pedal the swung foot is slowed.
FOOT_ABOVE_PEDAL = 0.045

SAT_UP = 0.467
CROUCHED = 0.72
STEPPING = 0.055
REACHING = 0.105
SWUNG = 0.518
OVER = 0.640
LANDING = 0.965
# How many steps the swing up is made in, and how long each takes beside the
# others (`process_rider.py` step 10's `pace`): the foot is moved in a straight
# line at one speed, and the knee, which goes out round the saddle, is half as
# fast again as the foot in the middle of the way up. Those steps are given
# longer (the second review of PR #4566).
SWING_STEPS = 24
SWING_PACE = tuple(
    round(1 + 0.72 * max(0.0, min(1.0, (middle - 0.22) / 0.14, (0.80 - middle) / 0.14)), 4)
    for middle in ((step + 0.5) / SWING_STEPS for step in range(SWING_STEPS))
)
# And the way down onto the pedal, where the knee comes back in round the
# saddle a quarter of the way down.
LANDING_STEPS = 18
LANDING_PACE = tuple(
    0.95 if middle < 0.2 else 1.08 if middle < 0.45 else 1.03 if middle < 0.7 else 0.93
    for middle in ((step + 0.5) / LANDING_STEPS for step in range(LANDING_STEPS))
)
# The elbow of the arm whose hand goes from the saddle to the bar's top: out to
# the rider's side and back while it reaches, and out and down once it holds.
# Left to the stance, the bend went along the arm's own line on the way and the
# elbow whipped round it, 10 cm in a hundredth of a second.
REACH_ELBOW = (-1.0, 0.1, -0.4)
BAR_ELBOW = (-0.8, -0.5, -0.3)

GETTING_UP = (
    *(
        ("rolling", ("riseAt", SAT_UP * step / SITTING_STEPS), sitting_up(step / SITTING_STEPS))
        for step in range(1, SITTING_STEPS)
    ),
    ("sitting", ("riseAt", SAT_UP), sitting_up(1.0)),
    (
        # Squatting, the shins upright over the feet, the high hand on its
        # knee and the low one on its way from the road to the bar. It went by
        # its knee too, and the back straightened before it stooped, until the
        # second review of PR #4566: 84 cm for the hand in a tenth of a second.
        "crouching",
        ("riseAt", CROUCHED),
        {
            **above_road(
                {
                    "hips": (0.56, 1.42, -0.36),
                    "shoulders": (0.80, 1.34, 0.04),
                    "hands": ((0.52, 1.26, 0.10), (0.40, 1.38, 0.0)),
                    "feet": ((0.09, 1.26, 0.08), (0.09, 1.58, 0.04)),
                    "nod": -0.1,
                },
                1,
            ),
            "steps": 5,
        },
    ),
    ("stooped", ("liftAt", 0.0), {**lifting(0.0), "steps": 4}),
    *(("lifting", ("liftAt", step / 8), lifting(step / 8)) for step in range(1, 8)),
    ("lifted", ("lifted", 0.0), lifting(1.0)),
    (
        # The near foot stepping in beside the bicycle, to stand on while the
        # far leg goes over; the bar hand sliding along the bar to its hood.
        "stepping",
        ("lifted", STEPPING),
        {
            **lifting(1.0),
            "hips": (-0.45, 0.91, -0.13),
            "shoulders": (-0.32, 1.19, 0.10),
            "hands": (SADDLE_TOP, lerp(LOW_BAR_TOP, LOW_HOOD, 0.5)),
            "elbows": (beside(*SADDLE_ELBOW, 0), HOOD_ELBOW),
            "along": (ACROSS_SADDLE, ONTO_HOOD),
            "feet": ((-0.32, 0.10, -0.06), (-0.47, 0.10 + 0.6 * STEP_UP, -0.105)),
            "planted": (1.0, 0.5),
            "steps": 3,
        },
    ),
    (
        # Stood on it, the bar hand on its hood and holding the bicycle, the
        # other let go of the saddle and on its way to the bar: one hand is on
        # the bicycle all the way (the review of PR #4566 -- both were off it
        # for a fifth of a second, the bar hand lifted 20 cm and set down again).
        "reaching",
        ("lifted", REACHING),
        {
            **lifting(1.0),
            "hips": (-0.43, 0.92, -0.13),
            "shoulders": (-0.28, 1.21, 0.09),
            "hands": ((0.03, 1.08, -0.08), LOW_HOOD),
            "elbows": (REACH_ELBOW, HOOD_ELBOW),
            "along": (None, ONTO_HOOD),
            "feet": ((-0.32, 0.10, -0.06), (-0.34, 0.10, -0.05)),
            "steps": 3,
        },
    ),
    (
        "swing",
        ("lifted", SWUNG),
        {
            "hips": (-0.35, 0.97, -0.12),
            "shoulders": (-0.03, 1.31, 0.06),
            "hands": (BAR_TOP, LOW_HOOD),
            "elbows": (BAR_ELBOW, HOOD_ELBOW),
            "along": (None, ONTO_HOOD),
            # The far leg straight out behind and above the saddle. It was bent
            # double with the knee over the hip until the review of PR #4566:
            # a thigh pointing straight up is where a bone's turn from its
            # rest has no one way to go, and the foot shook on its way there.
            # Not quite straight: a leg straightened at the foot's speed snaps
            # its knee into line over the last step.
            "feet": ((-0.08, 1.37, -0.83), (-0.34, 0.10, -0.05)),
            "nod": -0.15,
            "knees": ((0.0, 1.0, 0.0), (0.0, 0.0, 1.0)),
            # The swung leg's knee goes out to the side on the way up.
            "knees_by": (KNEE_OUT, None),
            "planted": (0.0, 1.0),
            "steps": SWING_STEPS,
            "pace": SWING_PACE,
        },
    ),
    (
        "over",
        ("lifted", OVER),
        {
            "hips": (-0.18, 1.05, -0.14),
            "shoulders": (-0.03, 1.32, 0.06),
            "hands": (BAR_TOP, LOW_HOOD),
            "elbows": (BAR_ELBOW, HOOD_ELBOW),
            "along": (None, ONTO_HOOD),
            "feet": ((0.30, 1.28, -0.62), (-0.28, 0.17, -0.05)),
            "nod": -0.15,
            "knees": ((0.0, 1.0, 0.0), (0.0, 0.0, 1.0)),
            "steps": 7,
        },
    ),
    # On the saddle in the riding pose the run is handed, but for the near
    # foot, still on the road: a riding moment with that foot moved.
    (
        # The swung foot a little above its pedal, the leg not yet straight:
        # a leg straightened at the foot's own speed snaps its knee into line
        # (10 m/s), so the last of the way down is taken slowly.
        "landing",
        ("lifted", LANDING),
        {
            "on": MOUNTED,
            "feet": (None, (-0.24, 0.14, -0.05)),
            "feet_raised": (FOOT_ABOVE_PEDAL, 0.0),
            # And out to the far side on the way down onto its pedal.
            "knees_by": ((-KNEE_OUT[0], KNEE_OUT[1], KNEE_OUT[2]), None),
            "steps": LANDING_STEPS,
            "pace": LANDING_PACE,
        },
    ),
    ("seated", ("seated", 0.0), {"on": MOUNTED, "feet": (None, (-0.24, 0.14, -0.05)), "steps": 2}),
    ("back on", ("end", 0.0), {"on": MOUNTED, "feet": (None, None), "steps": 4}),
)

CRASH_MOMENTS = (
    ("start", ("start", 0.0), RIDING),
    (
        "thrown",
        ("start", 0.55),
        {
            "hips": (-0.04, 0.95, -0.27),
            "shoulders": (-0.10, 1.40, -0.08),
            "hands": ((0.35, 1.30, 0.15), (-0.55, 0.75, 0.30)),
            "feet": ((0.12, 0.50, -0.10), (-0.40, 0.25, -0.05)),
            "nod": -0.2,
        },
    ),
    (
        "landed",
        ("fall", 0.0),
        {
            "hips": on_road(0.18, 1.32, -0.28),
            "shoulders": on_road(0.24, 1.40, 0.22),
            "hands": (on_road(0.10, 1.15, 0.30), on_road(0.06, 1.60, 0.60)),
            "feet": (on_road(0.16, 1.32, -0.88), on_road(0.06, 1.22, -0.70)),
            "nod": -0.3,
            "elbows": (on_road(1.0, 0.0, -0.3), on_road(0.5, 1.0, 0.0)),
            "knees": (on_road(0.3, -0.8, 0.4), on_road(0.0, -1.0, 0.3)),
        },
    ),
    (
        # `LYING`, which sitting up starts from: one set of numbers, so the
        # rise cannot start with a jump.
        "down",
        ("riseAt", 0.0),
        {
            "hips": on_road(*LYING["hips"]),
            "shoulders": on_road(*LYING["shoulders"]),
            "hands": tuple(on_road(*each) for each in LYING["hands"]),
            "feet": tuple(on_road(*each) for each in LYING["feet"]),
            "nod": LYING["nod"],
            "elbows": tuple(on_road(*each) for each in LYING["elbows"]),
            "knees": tuple(on_road(*each) for each in LYING["knees"]),
        },
    ),
    *GETTING_UP,
)
