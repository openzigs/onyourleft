# SPDX-License-Identifier: AGPL-3.0-or-later
"""
The On Your Left house kit -- every number it is drawn from, in ONE file (#623).

`process_rider.py` imports this and nothing else decides what the kit looks
like. It is this repository's own design, drawn from arithmetic and derived from
nobody's kit, livery or picture (ADR 0009 L1/L2). It carries no text and no
team, sponsor or manufacturer mark. The one mark on it is the app's own logo:
since #968 (the owner's ruling of 2026-12-10) the owner's shield with the rider
and the arrow, which `apps/web/tools/brand/jersey-mark.ts` cuts from the brand
pipeline's splash mark and `process-assets.ts` hands to Blender as a picture.
Until then it was two chevrons drawn from arithmetic. The mark is the owner's
CC-BY-4.0 art (#965), so the two maps it is printed into, the colour map and
the occlusion/roughness map whose blue channel it cuts, are CC-BY-4.0 and
credit the owner in `ASSETS.toml`; the rest of the rider's files carry no
part of it and stay CC0-1.0.

## The main colour is NOT here

The jersey's main colour is one parameter the RENDERER sets
(`three-renderer.ts` section `RealisticRiderBelt`, from `bicycle.ts` section
`RIDER_PALETTE`'s jersey, which is the app's `accent`). The main-colour panels
are stored as a SHADE -- 1 for a panel in the main colour itself, less for one
a darker cut of it -- in the blue channel of the occlusion/roughness map, with
the colour map black there, and the renderer adds `shade * main colour`. So the
kit is drawn once, and a rider's own colour (the later half of #623) is one
uniform.

## Units and frame

Metres, Blender's frame: Z up, the rider facing -Y in MakeHuman's rest pose,
the rider's LEFT at +X. Colours are LINEAR light (the colour map is written
sRGB-encoded by `process_rider.py`). Every length is measured from the
skeleton's own joints, which `process_rider.py` builds from the mesh AFTER the
build targets are applied, so a different build moves the cuffs with the limbs.
"""

# --- where each garment ends ----------------------------------------------------
# A fraction along a limb is 0 at the joint nearer the body and 1 at the next.

# The bib shorts' leg ends this far from the hip to the knee, and the gripper
# band -- the main colour -- is the last GRIPPER of it.
LEG_CUFF = 0.80
LEG_GRIPPER = 0.075
# The sleeve ends this far from the shoulder to the elbow, the cuff band last.
SLEEVE_END = 0.52
SLEEVE_CUFF = 0.08
# The jersey's hem, in metres above the hip joints -- and how much lower it
# hangs at the back, as a cycling jersey is cut for a rider bent forward.
HEM_ABOVE_HIPS = 0.10
HEM_BACK_DROP = 0.05
# The collar: this far above the neck's joint, and its band's depth.
COLLAR_ABOVE_NECK = 0.035
COLLAR_BAND = 0.018
# The sock's top, above the ankle joint, and its cuff band; the shoe's collar.
SOCK_TOP = 0.13
SOCK_CUFF = 0.025
SHOE_COLLAR = 0.012
# The sole's upper edge, above the lowest point of the foot.
SOLE_HEIGHT = 0.014
# The shoe's last (#2504): MakeHuman's foot is bare, with five toes, so each
# foot below the ankle is drawn out onto its own convex hull -- one smooth toe
# box and a flat sole -- and stood this far off it, the upper's thickness. The
# change fades to nothing over this height below the ankle joint, so the leg
# above is not moved.
SHOE_THICKNESS = 0.003
SHOE_BLEND = 0.03
# The toe box: the foot's vertices further than this share of the way from
# the heel to the toes are relaxed over the hull this many times, so the gaps
# between the toes spread into an even skin rather than folding.
SHOE_TOE_BOX = 0.55
SHOE_RELAX = 60

# --- the jersey's panels ---------------------------------------------------------
# Round the torso, in degrees from the front centre line (0) to the back (180).
SIDE_PANEL = (78.0, 112.0)
# ...from the waist to this far below the shoulder joints: under the arm only.
SIDE_PANEL_BELOW_SHOULDERS = 0.09
# The zip: half its width, and its teeth's pitch.
ZIP_HALF_WIDTH = 0.0045
ZIP_PITCH = 0.004
# Three rear pockets: their width all together, their depth, and the elastic
# band along their top edge.
POCKETS_HALF_WIDTH = 0.155
POCKET_DEPTH = 0.17
POCKET_BAND = 0.014
# The bib straps under the jersey, each this far either side of the spine and
# of the breastbone, and this wide. They show through the jersey as relief only.
STRAP_OFFSET = 0.075
STRAP_HALF_WIDTH = 0.018
# The mark: the side of the square it is drawn in on the upper back, and how
# far that square's centre is from the hem towards the shoulders' height.
MARK_METRES = 0.15
MARK_HEIGHT_SHARE = 0.55
# The chamois: half its width, and how far below the hip joints it starts.
CHAMOIS_HALF_WIDTH = 0.075
CHAMOIS_BELOW_HIPS = 0.035

# --- colours: LINEAR light, and shades of the main colour --------------------
# A shade is a multiple of the renderer's main colour (where the mask is 1).
MAIN = 1.0
SIDE_PANEL_SHADE = 0.42
POCKET_BAND_SHADE = 0.55
SEAM_SHADE = 0.72
# Colours of their own (where the mask is 0).
WHITE = (0.80, 0.80, 0.80)
BIB = (0.016, 0.019, 0.024)
# The mark's own colours are scaled by this, so the white of its sticker
# outline is the kit's white cloth and not a brighter white than the cuffs (#968).
MARK_ALBEDO = WHITE[0]
ZIP = (0.20, 0.20, 0.21)
SHOE = (0.020, 0.020, 0.022)
SOLE = (0.62, 0.62, 0.60)
# The skin's tone is the one the rider has worn since #369: the skin pack
# brings its detail (divided by its own mean) and not its tone.
SKIN_TONE = (0.52, 0.32, 0.23)
# Which of MakeHuman's CC0 system skins brings that detail, and which of its CC0
# eyebrows is laid on -- paths inside the system assets pack. Each file's own
# entry on the pack's page reads CC0 by "makehuman_system" (`sources.ts`
# section `systemAssetVerdict` checks it before a byte is written).
SKIN_PICTURE = ("skins", "young_caucasian_male", "young_lightskinned_male_diffuse.png")
BROW_DIRECTORY = ("eyebrows", "eyebrow001")
# How far the pack's detail may move the tone, either way.
SKIN_DETAIL_RANGE = (0.55, 1.45)

# --- the eyes (#2495) ------------------------------------------------------------
# Each eye is the front of a ball at MakeHuman's own eye, drawn in bands round
# its gaze: (from, to) in degrees off the gaze, and the colour at each edge,
# LINEAR light. The pupil; a brown iris darkening to its rim (the limbal ring);
# and a white that is not white -- a pure one stares out of the socket -- and
# greys towards the lids, which the occlusion bake does not reach because the
# eyes are in the helmet's mesh.
EYE_PUPIL = (0.008, 0.008, 0.008)
EYE_IRIS = (0.12, 0.06, 0.025)
EYE_IRIS_RIM = (0.035, 0.022, 0.015)
EYE_WHITE = (0.60, 0.56, 0.52)
EYE_WHITE_SHADED = (0.36, 0.30, 0.27)
EYE_BANDS = (
    (0.0, 7.0, EYE_PUPIL, EYE_PUPIL),
    (7.0, 26.0, EYE_IRIS, EYE_IRIS_RIM),
    (26.0, 55.0, EYE_WHITE, EYE_WHITE),
    (55.0, 90.0, EYE_WHITE, EYE_WHITE_SHADED),
)
# Segments round the gaze.
EYE_SEGMENTS = 12

# --- roughness ---------------------------------------------------------------
ROUGHNESS = {
    "jersey": 0.78,
    "bib": 0.46,
    "chamois": 0.85,
    "skin": 0.52,
    "sock": 0.88,
    "shoe": 0.34,
    "sole": 0.6,
    "zip": 0.3,
    "cuff": 0.7,
}

# --- relief, in metres: the normal map's height field ------------------------
# Negative is a groove.
SEAM_DEPTH = -0.0006
SEAM_HALF_WIDTH = 0.0022
ZIP_RIDGE = 0.0012
STRAP_RIDGE = 0.0005
POCKET_STEP = 0.0008
CUFF_RIDGE = 0.0006
CHAMOIS_PAD = 0.004
SHOE_STRAP_RIDGE = 0.0015
SHOE_STRAPS = 3

# --- the creases the riding pose makes: procedural folds (#623) ------------
# No cloth simulation -- Blender's is not reproducible byte for byte, and ADR
# 0026 D-5's `--check` needs it to be. Each crease is rings of folds round a
# limb, centred on a joint, on the side the joint BENDS towards on the bicycle
# (`bicycle.ts` section `riderJoints` puts the hips flexed, the knees flexed,
# the elbows a little bent and the arms reaching forward):
#
#   joint -> (the side it bends to, how far the folds reach down the limb,
#             their spacing, their depth on cloth, and on skin, and how far
#             from the limb's axis they reach -- about the limb's own radius,
#             so a hip's folds stay in the groin and off the belly)
#
# The side is a direction in the rest pose: -Y is the front of the body. The
# folds reach a quarter as far back up the limb as down it.
CREASES = {
    "hip": ((0.0, -1.0, 0.0), 0.075, 0.020, 0.0014, 0.0006, 0.10),
    "knee": ((0.0, 1.0, 0.0), 0.055, 0.012, 0.0010, 0.0005, 0.07),
    "elbow": ((0.0, -1.0, 0.0), 0.045, 0.010, 0.0008, 0.0004, 0.05),
    "shoulder": ((0.0, -1.0, 0.0), 0.060, 0.018, 0.0012, 0.0006, 0.07),
}

# --- the grip on the hoods (#2839, the owner's ruling of 2026-11-18) ---------
# The fingers close round the brake hood instead of splaying open: each finger
# turned towards its palm at each of its three joints -- the knuckle, the
# middle joint and the last -- by MakeHuman's own finger bones and weights, and
# the thumb by less, round the inside of the hood. Degrees, knuckle first.
# Every body, and the pack's rider, holds the hoods this way.
GRIP_FINGER = (30.0, 50.0, 30.0)
GRIP_THUMB = (35.0, 30.0, 25.0)
# And the forearm turned about its own line by this, from nothing at the elbow
# to all of it at the wrist, so the palm is over the hood the fingers close on.
GRIP_ROLL = 45.0
# And held by `process_rider.py` §`grip` (review 5975483536): each fingertip it
# names is within TIP_FROM_END of its finger's own end, and each hand's five
# named tips are at least TIPS_APART from each other. Metres.
TIP_FROM_END = 0.01
TIPS_APART = 0.01

# --- the female rider's hair (#2839) -------------------------------------------
# A low ponytail out from under the back of the helmet, and a band of hair
# under its rim between the straps -- in the helmet's mesh, on the head bone,
# as the eyes are, so it costs no draw call. LINEAR light: a light brown,
# lighter than an iris (whose red is under 0.2) so the eye tests can tell them
# apart, and than the jersey's main colour, so the chase camera can.
HAIR = (0.40, 0.20, 0.08)
# The ponytail: (share of its length, radius in metres) from the tie down,
# rings round it, and how long it hangs and how far it stands off the neck.
PONYTAIL_PROFILE = ((0.0, 0.012), (0.1, 0.024), (0.35, 0.027), (0.7, 0.019), (1.0, 0.005))
PONYTAIL_RINGS = 9
PONYTAIL_SEGMENTS = 8
PONYTAIL_LENGTH = 0.19
PONYTAIL_STAND_OFF = 0.022
# The band under the rim, round the back and the sides above the ears from
# just behind one front strap to the other's (rim segments, `process_rider.py`
# section shell_point): how far below the rim, how wide, how far off the skin.
HAIR_BAND_SEGMENTS = (4.5, 17.5)
HAIR_BAND_BELOW_RIM = 0.010
HAIR_BAND_HALF_WIDTH = 0.012
HAIR_BAND_LIFT = 0.004

# --- the female rider's figure (#2839) -----------------------------------------
# MakeHuman's own breast sliders (0 to 1, 0.5 its average), weighted by
# MakeHuman's own arithmetic (`apps/human.py` at the pinned commit), and a few
# of its own shape targets at a share each: narrower shoulders and waist,
# wider hips, and a softer jaw and brow. Each file is in `sources.ts` section
# RIDER_BUILD_TARGETS.
BREAST_SIZE = 0.65
BREAST_FIRMNESS = 0.6
FIGURE_TARGETS = (
    ("torso/torso-scale-horiz-decr", 0.3),
    ("hip/hip-scale-horiz-incr", 0.4),
    ("stomach/stomach-pregnant-decr", 0.3),
    ("neck/neck-scale-horiz-decr", 0.3),
    ("chin/chin-width-decr", 0.4),
    ("chin/chin-bones-decr", 0.4),
    ("chin/chin-prominent-decr", 0.3),
    ("eyebrows/eyebrows-trans-backward", 0.4),
)
