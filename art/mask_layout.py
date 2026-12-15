# Shared by art/paint_masks.py, art/build_masks.py and art/render_masks.py: the masquerade masks,
# their shapes on the Hunter's head and where everything sits in their atlases. Plain data and
# math, no bpy, numpy or Pillow.
#
# Five animals, three takes on each (the user picks one per animal):
#   a  Reference     the concept turnaround's silhouette, palette and pattern, in the house style;
#   b  Ransom Note   the same animal as papier-mache: cut and torn paper scraps in the UI's palette,
#                    stiff cardboard shapes, a ransom-note letter pasted on;
#   c  Midnight Ball a gilded Venetian half-mask over the brow and eyes, tied on with ribbons.
#
# Directions on the Hunter's head are (lam, th) in degrees, seen from HEAD_CENTER: th is the angle
# down from straight up (0 the crown, 90 level with the middle of the head, 180 the chin) and lam
# the angle round from the face (0 the face, 90 the Hunter's left, -90 its right, 180 the back of
# its head). Blender's axes, as the build sees the model: Z up, the face toward -Y, the Hunter's
# left toward +X. Every mask is left-right symmetric, so shapes are given for lam >= 0 only.
#
# The shell's texture is the head seen from straight above, stretched so that nothing is
# distorted: a stereographic map from the chin, (x, y) / (1 + z) of the unit direction. The crown
# is the middle of the SHELL region, the face toward its bottom edge, the back of the head toward
# its top and the Hunter's left toward its right. Shapes painted at the right size there sit on
# the head undistorted, only smaller toward the crown (the map's scale halves from the eyes up).
import math

ATLAS_SIZE = 256
# The middle of the head's bounds (`Cube.005` in hunter.glb), in Blender's axes.
HEAD_CENTER = (0.0, 0.0099, 1.0609)
# How far from the crown the SHELL region reaches, in map units: th up to 2 * atan(2.3) = 133.
MAP_RADIUS = 2.3

# The outline of the Hunter's left eye (lam > 0), measured from `Plane` in hunter.glb: an almond
# from its inner corner (lam 12.6) to its outer corner (lam 69.7). The build checks it still fits.
EYE_OUTLINE = [
    (20.2, 82.0), (17.6, 84.3), (15.2, 86.7), (13.3, 89.6), (12.6, 92.5), (13.2, 95.2),
    (14.7, 97.5), (16.6, 99.1), (18.8, 100.3), (21.7, 101.6), (26.1, 103.2), (32.8, 104.9),
    (39.9, 105.3), (46.2, 103.8), (51.5, 101.3), (56.3, 99.1), (61.2, 96.5), (66.4, 93.6),
    (69.7, 90.6), (69.4, 87.6), (65.8, 84.0), (59.8, 79.5), (53.3, 75.5), (47.3, 73.4),
    (40.8, 73.1), (33.5, 74.5), (27.0, 76.9), (22.9, 79.5),
]
EYE_CENTER = (41.15, 89.2)

# Atlas regions, (x, y, width, height) in texels, y down from the top of the image. SHELL holds
# the map above; EDGE the rims round the mask's edge and its eye holes (u along the edge,
# repeating); the rest hold the parts that stand off the shell, each mask choosing its own (PARTS).
REGIONS = {
    'SHELL': (0, 0, 192, 192),
    'EDGE': (0, 192, 192, 8),
    'EAR_FRONT': (192, 0, 64, 128),
    'EAR_BACK': (192, 128, 64, 64),
    'PART_A': (0, 200, 64, 56),
    'PART_B': (64, 200, 64, 56),
    'PART_C': (128, 200, 64, 56),
    'PART_D': (192, 192, 32, 32),
    'PART_E': (224, 192, 32, 32),
    'PART_F': (192, 224, 32, 32),
    'PART_G': (224, 224, 32, 32),
}

ANIMALS = ['hare', 'fox', 'owl', 'stag', 'lamb']
VARIANTS = {'a': 'Reference', 'b': 'Ransom Note', 'c': 'Midnight Ball'}
TITLES = {'hare': 'The Hare', 'fox': 'The Fox', 'owl': 'The Snow Owl', 'stag': 'The Stag', 'lamb': 'The Lamb'}
MASK_IDS = [f'{animal}_{variant}' for animal in ANIMALS for variant in VARIANTS]

# The UI's paper and ink (src/client/style.css), for the Ransom Note masks and the review sheets.
UI = {
    'cream': '#efe6d2', 'paper': '#fbf6ea', 'ink': '#1d1822', 'wine': '#8a1f2e', 'wine_dark': '#4a0f19',
    'gold': '#e5b84a', 'gilt': '#b8923a', 'teal': '#1f6f73', 'pink': '#e0568f', 'powder': '#93b6d6',
    'orange': '#d9662e', 'muted': '#c9bba3', 'faded': '#5a4e3e',
}

# Each mask's outline and eye holes. A full mask ('edge') covers the head above its lower edge:
# (lam, th) points from the face (lam 0) round to the back (lam 180), joined by straight lines.
# A half mask ('band') covers a band over the brow and eyes, between a 'top' and a 'bottom' edge
# that run from the face out to the band's end ('end': the point where they meet, at its side).
# 'jags' cut zig-zags into the lower edge: (lam from, lam to, teeth, depth in degrees, flare),
# where flare lifts each tooth's tip off the head, in model units (the head is about 0.5 across).
# 'scallop' rounds the teeth instead. 'eyes' shapes the eye holes (see eye_hole).
SHAPES = {
    # The Reference masks follow the concept sheets: a cap over the crown and the back of the head,
    # its edge passing under the eyes to a point at the nose.
    'hare_a': {
        'edge': [(0, 121), (8, 117), (22, 115.5), (42, 116), (62, 114), (84, 110), (112, 113), (145, 121), (180, 125)],
        'jags': [(58, 168, 7, 5.5, 0.006)],
        'eyes': {'margin': 3.5, 'points': 14},
    },
    'fox_a': {
        'edge': [(0, 122), (9, 117.5), (28, 116), (46, 117), (60, 116), (80, 112), (112, 115), (145, 123), (180, 126)],
        'jags': [(56, 122, 5, 13, 0.045), (130, 180, 3, 6, 0.008)],
        'eyes': {'margin': 3.5, 'points': 14},
    },
    'owl_a': {
        'edge': [(0, 117), (14, 117), (40, 117.5), (68, 114), (96, 112), (130, 118), (180, 124)],
        'jags': [(14, 180, 11, 5, 0.012)],
        'scallop': True,
        'eyes': {'margin': 4.5, 'points': 16, 'round': 0.45},
    },
    'stag_a': {
        'edge': [(0, 122), (12, 117), (38, 116), (66, 113.5), (98, 114.5), (138, 120.5), (180, 123)],
        'jags': [(86, 176, 6, 9, 0.04)],
        'eyes': {'margin': 3.5, 'points': 14},
    },
    'lamb_a': {
        'edge': [(0, 124), (18, 121.5), (44, 118.5), (74, 113), (108, 115), (148, 123), (180, 127)],
        'jags': [(52, 180, 9, 5, 0.01)],
        'scallop': True,
        'eyes': {'margin': 4, 'points': 16, 'round': 0.25},
    },
    # The Ransom Note masks: the same caps cut from card, so straight cuts and pinked edges.
    'hare_b': {
        'edge': [(0, 121), (20, 115.5), (44, 116.5), (66, 113), (100, 111), (140, 120), (180, 124)],
        'jags': [(0, 180, 20, 3, 0.0)],
        'eyes': {'margin': 4.5, 'points': 8},
    },
    'fox_b': {
        'edge': [(0, 122), (24, 116), (50, 117), (78, 112), (120, 116), (180, 125)],
        'jags': [(52, 122, 4, 14, 0.05), (122, 180, 9, 3, 0.0)],
        'eyes': {'margin': 4.5, 'points': 8, 'flick': (4, 5)},
    },
    'owl_b': {
        'edge': [(0, 117), (30, 117.5), (64, 114), (100, 112), (140, 119), (180, 124)],
        'jags': [(0, 180, 12, 6, 0.012)],
        'eyes': {'margin': 5, 'points': 10, 'round': 0.6},
    },
    'stag_b': {
        'edge': [(0, 122), (26, 116), (60, 114), (100, 114.5), (140, 120.5), (180, 123)],
        'jags': [(86, 180, 5, 9, 0.035), (0, 86, 8, 3, 0.0)],
        'eyes': {'margin': 4.5, 'points': 8},
    },
    'lamb_b': {
        'edge': [(0, 124), (30, 120), (66, 114), (108, 115), (150, 123), (180, 126)],
        'jags': [(0, 180, 12, 5, 0.008)],
        'scallop': True,
        'eyes': {'margin': 4.5, 'points': 10, 'round': 0.3},
    },
    # The Midnight Ball half masks: a band over the brow and eyes, tied on at the sides.
    'hare_c': {
        'band': {'top': [(0, 50), (14, 57), (36, 60), (64, 64), (86, 72)], 'bottom': [(0, 112), (18, 113), (40, 114), (64, 110), (86, 101)], 'end': (100, 86)},
        'eyes': {'margin': 3, 'points': 16, 'flick': (2, 3)},
    },
    'fox_c': {
        'band': {'top': [(0, 56), (16, 60), (38, 61), (62, 60), (84, 54), (98, 48)], 'bottom': [(0, 116), (14, 114), (38, 113.5), (62, 109), (88, 96)], 'end': (106, 52)},
        'eyes': {'margin': 3, 'points': 16, 'flick': (5, 6)},
    },
    'owl_c': {
        'band': {'top': [(0, 44), (12, 52), (30, 57), (56, 60), (82, 66)], 'bottom': [(0, 118), (12, 114), (36, 115.5), (62, 111), (86, 100)], 'end': (100, 84)},
        'eyes': {'margin': 4, 'points': 16, 'round': 0.5},
    },
    'stag_c': {
        'band': {'top': [(0, 52), (10, 58), (34, 61), (60, 63), (84, 70)], 'bottom': [(0, 116), (16, 113), (40, 114), (64, 109), (86, 100)], 'end': (100, 84)},
        'eyes': {'margin': 3, 'points': 16},
    },
    'lamb_c': {
        'band': {'top': [(0, 54), (18, 58), (40, 60), (64, 64), (86, 72)], 'bottom': [(0, 117), (20, 115), (44, 114), (66, 110), (88, 100)], 'end': (100, 86)},
        'eyes': {'margin': 3.5, 'points': 16, 'round': 0.3},
    },
}

# The atlas regions each mask's parts use (see REGIONS). Every mask also has SHELL and EDGE.
PARTS = {
    'hare_a': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'bobble': 'PART_D', 'leaf': 'PART_A'},
    'fox_a': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'nose': 'PART_D', 'tuft': 'PART_A'},
    'owl_a': {'feather': 'PART_A', 'beak': 'PART_D'},
    'stag_a': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'antler': 'PART_A', 'nose': 'PART_D'},
    'lamb_a': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'nose': 'PART_D'},
    'hare_b': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'bobble': 'PART_D', 'card': 'PART_E'},
    'fox_b': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'nose': 'PART_D', 'card': 'PART_E'},
    'owl_b': {'feather': 'PART_A', 'beak': 'PART_D', 'card': 'PART_E'},
    'stag_b': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'antler': 'PART_A', 'antler_back': 'PART_B', 'nose': 'PART_D', 'card': 'PART_E'},
    'lamb_b': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'nose': 'PART_D', 'card': 'PART_E'},
    'hare_c': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'ribbon': 'PART_A', 'gilt': 'PART_D', 'crescent': 'PART_E'},
    'fox_c': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'ribbon': 'PART_A', 'gilt': 'PART_D'},
    'owl_c': {'plume': 'PART_A', 'ribbon': 'PART_B', 'gilt': 'PART_D', 'beak': 'PART_E'},
    'stag_c': {'antler': 'PART_A', 'ribbon': 'PART_B', 'gilt': 'PART_D', 'jewel': 'PART_E'},
    'lamb_c': {'ear': ('EAR_FRONT', 'EAR_BACK'), 'ribbon': 'PART_A', 'gilt': 'PART_D', 'pearl': 'PART_E', 'bow': 'PART_F'},
}


# The ears' outlines: half-widths, as shares of half the ear's width, at evenly spaced stations
# from root to tip (the last 0, the tip). The build shapes the ears to them and the painter paints
# to them.
LEAF = (0.55, 0.85, 1.0, 0.95, 0.8, 0.6, 0.36, 0.0)
_LAMB_EAR = (0.6, 0.9, 1.0, 0.98, 0.85, 0.6, 0.0)
EAR_WIDTHS = {
    'hare_a': LEAF, 'fox_a': (1.0, 0.92, 0.78, 0.6, 0.4, 0.2, 0.0), 'stag_a': LEAF, 'lamb_a': _LAMB_EAR,
    'hare_b': LEAF, 'fox_b': (1.0, 0.75, 0.88, 0.5, 0.62, 0.22, 0.0), 'stag_b': LEAF, 'lamb_b': _LAMB_EAR,
    'hare_c': LEAF, 'fox_c': (1.0, 0.85, 0.66, 0.46, 0.26, 0.0), 'lamb_c': _LAMB_EAR,
}

# ---------- Directions and the map ----------

def direction(lam, th):
    """The unit vector (x, y, z) pointing at (lam, th) from the middle of the head."""
    lam, th = math.radians(lam), math.radians(th)
    return (math.sin(th) * math.sin(lam), -math.sin(th) * math.cos(lam), math.cos(th))


def angles(x, y, z):
    """(lam, th) in degrees of the direction (x, y, z), which need not be unit length."""
    length = math.sqrt(x * x + y * y + z * z)
    return math.degrees(math.atan2(x, -y)), math.degrees(math.acos(max(-1.0, min(1.0, z / length))))


def to_map(lam, th):
    """The map point (X, Y) of a direction: the head from above, crown at (0, 0), face toward -Y."""
    rho = math.tan(math.radians(th) / 2)
    lam = math.radians(lam)
    return rho * math.sin(lam), -rho * math.cos(lam)


def from_map(x, y):
    """The (lam, th) of a map point."""
    return math.degrees(math.atan2(x, -y)), math.degrees(2 * math.atan(math.hypot(x, y)))


def map_scale(th):
    """Map units per degree on the head, at colatitude th: the map grows toward the chin."""
    return math.radians(1) / (1 + math.cos(math.radians(th)))


def shell_texel(lam, th):
    """Where (lam, th) falls in the atlas, in texels (x right, y down from the top)."""
    x0, y0, w, h = REGIONS['SHELL']
    mx, my = to_map(lam, th)
    return x0 + w / 2 + mx * (w / 2) / MAP_RADIUS, y0 + h / 2 - my * (h / 2) / MAP_RADIUS


def shell_uv(lam, th):
    """(u, v) of (lam, th) in Blender's convention: v up from the bottom of the image."""
    x, y = shell_texel(lam, th)
    return x / ATLAS_SIZE, 1 - y / ATLAS_SIZE


def texels_per_degree(th):
    """How many shell texels one degree on the head spans at colatitude th."""
    return map_scale(th) * (REGIONS['SHELL'][2] / 2) / MAP_RADIUS


def region_uv(region, fu, fv):
    """(u, v) of the point a share fu across and fv up region `region` (fv = 0 its bottom)."""
    x, y, w, h = REGIONS[region]
    return (x + fu * w) / ATLAS_SIZE, 1 - (y + (1 - fv) * h) / ATLAS_SIZE


# ---------- Outlines ----------

def _interpolate(points, lam):
    """th of a polyline of (lam, th) points at lam (held flat beyond its ends)."""
    if lam <= points[0][0]:
        return points[0][1]
    for (l0, t0), (l1, t1) in zip(points, points[1:]):
        if lam <= l1:
            return t0 + (t1 - t0) * (lam - l0) / (l1 - l0)
    return points[-1][1]


def _edge_side(shape, step=8.0):
    """One side of a full mask's lower edge, face to back, as (lam, th, flare) with its jags cut in."""
    edge = shape['edge']
    jags = shape.get('jags', [])
    scallop = shape.get('scallop', False)
    lams = {float(lam) for lam, _ in edge}
    lam = 0.0
    while lam < 180:
        lams.add(round(lam, 3))
        lam += step
    lams.add(180.0)
    points = []
    for lam in sorted(lams):
        jag = next((j for j in jags if j[0] < lam < j[1]), None)
        if jag is None:
            points.append((lam, _interpolate(edge, lam), 0.0))
    for start, end, teeth, depth, flare in jags:
        width = (end - start) / teeth
        for tooth in range(teeth):
            a = start + tooth * width
            if scallop:
                # A rounded lobe: five points round a half circle hanging below the edge.
                for k in range(5):
                    t = k / 4
                    lam = a + width * t
                    drop = depth * math.sin(math.pi * t) ** 0.6
                    points.append((lam, _interpolate(edge, lam) + drop, flare * math.sin(math.pi * t)))
            else:
                points.append((a, _interpolate(edge, a), 0.0))
                tip = a + width * 0.5
                points.append((tip, _interpolate(edge, tip) + depth, flare))
        points.append((end, _interpolate(edge, end), 0.0))
    # Teeth share their ends with each other and with the plain edge: keep one point per lam.
    side = []
    for point in sorted(points, key=lambda p: p[0]):
        if not side or point[0] - side[-1][0] > 1e-6:
            side.append(point)
    return side


def outline(mask_id):
    """The mask's outline as one closed loop of (lam, th, flare) points, with no point repeated.
    A full mask's loop runs round the crown from the back, down the Hunter's right side to the
    face and up its left; a half mask's runs along the band's top edge from its right end to its
    left, then back along the bottom edge."""
    shape = SHAPES[mask_id]
    if 'edge' in shape:
        side = _edge_side(shape)
        front, back = side[0], side[-1]
        assert front[0] == 0 and back[0] == 180, f'{mask_id}: the edge must run from lam 0 to 180'
        middle = side[1:-1]
        right = [(-lam, th, flare) for lam, th, flare in reversed(middle)]
        return [(-180.0, back[1], back[2])] + right + [front] + middle
    band = shape['band']
    end_lam, end_th = band['end']
    top = [(lam, th, 0.0) for lam, th in band['top']]
    bottom = [(lam, th, 0.0) for lam, th in band['bottom']]
    loop = [(-end_lam, end_th, 0.0)]
    loop += [(-lam, th, f) for lam, th, f in reversed(top) if lam > 0]
    loop += [p for p in top if p[0] == 0]
    loop += [p for p in top if p[0] > 0]
    loop += [(end_lam, end_th, 0.0)]
    loop += [p for p in reversed(bottom) if p[0] > 0]
    loop += [p for p in bottom if p[0] == 0]
    loop += [(-lam, th, f) for lam, th, f in bottom if lam > 0]
    return loop


def eye_hole(mask_id, side=1):
    """The hole for the Hunter's left eye (side 1) or right eye (side -1) as (lam, th) points:
    the eye's outline grown by 'margin' degrees, made rounder by 'round' (0..1), its outer top
    corner swept out and up by 'flick' (degrees out, degrees up), resampled to 'points' points."""
    shape = SHAPES[mask_id]['eyes']
    margin = shape.get('margin', 3.5)
    count = shape.get('points', 14)
    roundness = shape.get('round', 0.0)
    flick = shape.get('flick', (0, 0))
    lam_c, th_c = EYE_CENTER
    squeeze = math.sin(math.radians(th_c))
    # The outline in degrees on the head round the eye's middle: x out (away from the nose), y up.
    pts = [((lam - lam_c) * squeeze, th_c - th) for lam, th in EYE_OUTLINE]
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1]))
    turn = 1 if area > 0 else -1
    grown = []
    for i, p in enumerate(pts):
        a, b = pts[i - 1], pts[(i + 1) % len(pts)]
        n1 = _normal(a, p, turn)
        n2 = _normal(p, b, turn)
        nx, ny = n1[0] + n2[0], n1[1] + n2[1]
        length = math.hypot(nx, ny) or 1
        nx, ny = nx / length, ny / length
        push = margin / max(0.35, nx * n1[0] + ny * n1[1])
        grown.append((p[0] + nx * push, p[1] + ny * push))
    if roundness:
        # Toward the ellipse round the grown almond, along lines from its middle: both contain
        # the eye, so every blend of the two does too.
        cx = (max(p[0] for p in grown) + min(p[0] for p in grown)) / 2
        cy = (max(p[1] for p in grown) + min(p[1] for p in grown)) / 2
        a = max(abs(p[0] - cx) for p in grown)
        b = max(abs(p[1] - cy) for p in grown) * 1.08
        rounded = []
        for x, y in grown:
            angle = math.atan2(y - cy, x - cx)
            reach = 1 / math.sqrt((math.cos(angle) / a) ** 2 + (math.sin(angle) / b) ** 2)
            tx, ty = cx + reach * math.cos(angle), cy + reach * math.sin(angle)
            rounded.append((x + (tx - x) * roundness, y + (ty - y) * roundness))
        grown = rounded
    xmax = max(p[0] for p in grown)
    swept = []
    for x, y in grown:
        w = max(0.0, min(1.0, (x - 0.25 * xmax) / (0.75 * xmax))) ** 2
        w *= 1.0 if y > -4 else 0.35
        swept.append((x + flick[0] * w, y + flick[1] * w))
    hole = _resample(swept, count)
    return [(side * (lam_c + x / squeeze), th_c - y) for x, y in hole]


def _normal(a, b, turn):
    """The outward unit normal of edge a -> b of a loop that turns `turn` (1 anticlockwise)."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = math.hypot(dx, dy) or 1
    return (dy / length * turn, -dx / length * turn)


def _resample(loop, count):
    """`count` points spaced evenly along a closed loop, starting at its outermost point (max x)."""
    start = max(range(len(loop)), key=lambda i: loop[i][0])
    loop = loop[start:] + loop[:start]
    closed = loop + [loop[0]]
    lengths = [math.dist(a, b) for a, b in zip(closed, closed[1:])]
    total = sum(lengths)
    out, walked, seg = [], 0.0, 0
    for k in range(count):
        target = total * k / count
        while walked + lengths[seg] < target:
            walked += lengths[seg]
            seg += 1
        t = (target - walked) / lengths[seg]
        a, b = closed[seg], closed[seg + 1]
        out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def inside(point, loop):
    """Whether (x, y) is inside the closed loop of (x, y) points (even-odd rule)."""
    x, y = point
    hit = False
    for (x0, y0), (x1, y1) in zip(loop, loop[1:] + loop[:1]):
        if (y0 > y) != (y1 > y) and x < x0 + (x1 - x0) * (y - y0) / (y1 - y0):
            hit = not hit
    return hit
