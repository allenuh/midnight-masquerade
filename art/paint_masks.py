# Paints the masquerade masks' atlases into art/masks/atlas/, mask_<id>.png, which
# art/build_masks.py packs into the models. Developer-only: needs numpy and Pillow, and is re-run
# by hand after a change (then re-run the build):
#     python art/paint_masks.py [mask ids...]          (--debug paints a UV check instead)
# The layout comes from mask_layout.py. Like the battery's and the furniture's atlases, the look is
# flat fills with hard texel edges (shapes are drawn straight onto the texel grid, unsmoothed) and a
# little texel noise last. The game samples the atlases unfiltered.
# The shell (SHELL) is the head seen from above (see mask_layout.py): shapes painted on it are placed
# by direction on the head, (lam, th), and sized in degrees, so each lands where it should and keeps
# its shape whatever the map's scale there. Leaves, feathers and tufts point down the head (away
# from the crown), and rows are painted from the lowest up, so each row overlaps the one below like
# shingles.
#
# The three takes paint differently:
#   a  Reference      the concept sheet's palette and pattern: shingled leaves (hare), flame tufts
#                     (fox), feathers (owl), short fur and a shaggy ruff (stag), wool curls (lamb).
#   b  Ransom Note    torn and cut paper scraps in the UI's palette, some printed (newsprint, rules,
#                     dots), the animal's markings pasted over them, and its name spelt round the
#                     head in cut-out letters, its initial on the card at the front.
#   c  Midnight Ball  lacquer with a raised sheen, gilt trim round the edges and eyes, filigree
#                     scrolls and sequins, satin ribbons and gilt rope.
# No colour is a neutral grey (see the browser tests: they find the Creature by its grey robe).
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mask_layout import (  # noqa: E402
    ATLAS_SIZE, EAR_WIDTHS, MAP_RADIUS, MASK_IDS, REGIONS, UI, angles, direction, eye_hole, outline,
    shell_texel, texels_per_degree,
)

OUT = Path(__file__).resolve().parent / 'masks' / 'atlas'
NOISE = 0.04
FONTS = Path('C:/Windows/Fonts')
YY, XX = np.mgrid[0:ATLAS_SIZE, 0:ATLAS_SIZE]


def hexc(value):
    return np.array([int(value[i:i + 2], 16) for i in (1, 3, 5)], np.float32)


def as_colour(colour):
    return hexc(colour) if isinstance(colour, str) else np.asarray(colour, np.float32)


def mix(a, b, t):
    a, b = as_colour(a), as_colour(b)
    return a + (b - a) * t


def shade(colour, k):
    return np.clip(as_colour(colour) * k, 0, 255)


def ramp(x, a, b):
    """0 at a, 1 at b, smoothly between (a may be above b); x a number or an array."""
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def rand(*keys):
    """A fixed random number in [0, 1) for these integer keys: the same every run, and the same
    for both halves of a mirrored pattern."""
    return float(np.random.default_rng([abs(int(k)) for k in keys]).random())


def field(lam, th, seed, freq=3.0):
    """Smooth noise over the head, roughly -1..1, mirrored left to right: for patches of colour."""
    lam, th = np.radians(lam), np.radians(th)
    p = (np.abs(np.sin(th) * np.sin(lam)), -np.sin(th) * np.cos(lam), np.cos(th))
    rng = np.random.default_rng(seed)
    total = 0.0
    for _ in range(4):
        k = rng.normal(size=3)
        k /= np.linalg.norm(k)
        total = total + np.sin(freq * (k[0] * p[0] + k[1] * p[1] + k[2] * p[2]) + rng.uniform(0, 2 * np.pi))
    return total / 2


def grow(m, n=1):
    """Mask m grown by n texels (alternately four and eight neighbours, so it grows round)."""
    for i in range(n):
        g = m.copy()
        g[1:] |= m[:-1]
        g[:-1] |= m[1:]
        g[:, 1:] |= m[:, :-1]
        g[:, :-1] |= m[:, 1:]
        if i % 2:
            g[1:, 1:] |= m[:-1, :-1]
            g[:-1, :-1] |= m[1:, 1:]
            g[1:, :-1] |= m[:-1, 1:]
            g[:-1, 1:] |= m[1:, :-1]
        m = g
    return m


def shrink(m, n=1):
    return ~grow(~m, n)


def edge_of(m):
    """The texels of m along its edge."""
    return m & ~shrink(m)


def dense(path, step=2.0, closed=True):
    """A path of (lam, th) points with points put in between, at most `step` degrees apart, so it
    keeps its shape on the map (which bends straight lines)."""
    pairs = list(zip(path, path[1:] + path[:1])) if closed else list(zip(path, path[1:]))
    out = []
    for (l0, t0), (l1, t1) in pairs:
        span = max(abs(l1 - l0) * math.sin(math.radians((t0 + t1) / 2)), abs(t1 - t0))
        n = max(1, int(math.ceil(span / step)))
        out += [(l0 + (l1 - l0) * k / n, t0 + (t1 - t0) * k / n) for k in range(n)]
    if not closed:
        out.append(path[-1])
    return out


def mirrored(half):
    """A whole loop from its half on lam >= 0, which runs from a point on lam 0 to another."""
    return half + [(-lam, th) for lam, th in reversed(half[1:-1])]


def whole(half):
    """A whole shape (x across, t along) from its half on x >= 0, from (0, t0) round to (0, t1)."""
    return half + [(-x, t) for x, t in reversed(half[1:-1])]


def cap(lam, th, r, n=16):
    """A circle r degrees round (lam, th) on the head, as (lam, th) points."""
    d = np.array(direction(lam, th))
    lr, tr = math.radians(lam), math.radians(th)
    east = np.array([math.cos(lr), math.sin(lr), 0.0])
    north = np.array([-math.cos(tr) * math.sin(lr), math.cos(tr) * math.cos(lr), math.sin(tr)])
    rr = math.radians(r)
    return [angles(*(math.cos(rr) * d + math.sin(rr) * (math.cos(a) * north + math.sin(a) * east)))
            for a in np.linspace(0, 2 * math.pi, n, endpoint=False)]


def grown(loop, centre, k):
    """A loop of (lam, th) points scaled by k about `centre`."""
    cl, ct = centre
    return [(cl + (lam - cl) * k, ct + (th - ct) * k) for lam, th in loop]


class Canvas:
    """The atlas being painted: an RGB float array, drawn into through Pillow layers."""

    def __init__(self, base='#808080', seed=0):
        self.img = np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), np.float32) + as_colour(base)
        self.rng = np.random.default_rng(seed)

    # ----- Plain shapes -----

    def mask(self, draw_fn):
        """A boolean texel mask of whatever draw_fn(ImageDraw) fills with 255."""
        image = Image.new('L', (ATLAS_SIZE, ATLAS_SIZE), 0)
        draw = ImageDraw.Draw(image)
        draw.fontmode = '1'
        draw_fn(draw)
        return np.asarray(image) > 127

    def fill(self, m, colour):
        self.img[m] = as_colour(colour)

    def polygon(self, points, colour, outline=None):
        m = self.mask(lambda d: d.polygon(points, fill=255))
        self.fill(m, colour)
        if outline:
            edge = self.mask(lambda d: d.polygon(points, outline=255))
            self.fill(edge & m, outline)
        return m

    def line_mask(self, points, width=1):
        return self.mask(lambda d: d.line(points, fill=255, width=width))

    def rect(self, region, colour):
        x, y, w, h = REGIONS[region]
        self.img[y:y + h, x:x + w] = as_colour(colour)

    # ----- Part regions -----

    def region_mask(self, region):
        x, y, w, h = REGIONS[region]
        m = np.zeros((ATLAS_SIZE, ATLAS_SIZE), bool)
        m[y:y + h, x:x + w] = True
        return m

    def region_grid(self, region):
        """For every texel of `region`: (fu, fv), its share across and up (fv = 0 at the bottom)."""
        x, y, w, h = REGIONS[region]
        ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
        return (xs + 0.5) / w, 1 - (ys + 0.5) / h

    def region_paint(self, region, values):
        x, y, w, h = REGIONS[region]
        self.img[y:y + h, x:x + w] = values

    def region_where(self, region, where, colour):
        x, y, w, h = REGIONS[region]
        self.img[y:y + h, x:x + w][where] = as_colour(colour)

    def region_px(self, region, fu, fv):
        """Atlas texel coordinates of the point fu across and fv up `region`."""
        x, y, w, h = REGIONS[region]
        return x + fu * w, y + (1 - fv) * h

    # ----- The shell -----

    def shell_grid(self):
        """(lam, th) in degrees of every texel of SHELL, and whether it is on the map."""
        x0, y0, w, h = REGIONS['SHELL']
        ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
        mx = (xs + 0.5 - w / 2) / (w / 2) * MAP_RADIUS
        my = -(ys + 0.5 - h / 2) / (h / 2) * MAP_RADIUS
        rho = np.hypot(mx, my)
        lam = np.degrees(np.arctan2(mx, -my))
        th = np.degrees(2 * np.arctan(rho))
        return lam, th, rho <= MAP_RADIUS

    def shell_mask(self, where=None):
        """A whole-atlas mask from one over SHELL (all of the map when None)."""
        x0, y0, w, h = REGIONS['SHELL']
        m = np.zeros((ATLAS_SIZE, ATLAS_SIZE), bool)
        m[y0:y0 + h, x0:x0 + w] = self.shell_grid()[2] if where is None else where
        return m

    def shell_paint(self, values, where=None):
        x0, y0, w, h = REGIONS['SHELL']
        view = self.img[y0:y0 + h, x0:x0 + w]
        if where is None:
            view[:] = values
        else:
            view[where] = values[where] if values.ndim == 3 else values

    def shell_shape(self, lam, th, shape, length, width, angle=0.0):
        """Texel points of `shape` ((x across, t along) points, t from 0 at its root to 1 at its
        tip, x in -0.5..0.5) placed on the head with its root at (lam, th), pointing down the head
        (turned by `angle` degrees), `length` by `width` degrees."""
        scale = texels_per_degree(th + length * 0.4)
        cx, cy = shell_texel(lam, th)
        # Down the head is away from the crown on the map: from the middle of SHELL to here.
        x0, y0, w, h = REGIONS['SHELL']
        dx, dy = cx - (x0 + w / 2), cy - (y0 + h / 2)
        norm = math.hypot(dx, dy)
        if norm < 1e-6:
            dx, dy, norm = 0.0, 1.0, 1.0
        dx, dy = dx / norm, dy / norm
        a = math.radians(angle)
        dx, dy = dx * math.cos(a) - dy * math.sin(a), dx * math.sin(a) + dy * math.cos(a)
        sx, sy = -dy, dx
        return [(cx + (dx * t * length + sx * x * width) * scale, cy + (dy * t * length + sy * x * width) * scale)
                for x, t in shape]

    def shell_polygon(self, points):
        """Texel points of a loop of (lam, th) points."""
        return [shell_texel(lam, th) for lam, th in points]

    def loop_mask(self, loop, step=2.0):
        """A loop of (lam, th) points (filled in so it keeps its shape), filled."""
        points = self.shell_polygon(dense(loop, step))
        return self.mask(lambda d: d.polygon(points, fill=255))

    def points_mask(self, loop):
        """A loop of (lam, th) points taken as they are (for loops round the back of the head,
        where lam wraps), filled."""
        points = self.shell_polygon(loop)
        return self.mask(lambda d: d.polygon(points, fill=255))

    def shell_line(self, path, colour, width=1):
        points = self.shell_polygon(dense(path, 1.5, closed=False))
        self.fill(self.line_mask(points, width) & self.shell_mask(), colour)

    def holes(self, mask_id):
        return self.loop_mask(eye_hole(mask_id, 1), 1.0) | self.loop_mask(eye_hole(mask_id, -1), 1.0)

    def finish(self, noise=NOISE):
        self.img *= 1 + noise * self.rng.standard_normal((ATLAS_SIZE, ATLAS_SIZE, 1)).astype(np.float32)
        return np.clip(self.img, 0, 255).astype(np.uint8)


# ---------- Shingles: leaves, tufts, feathers and fur ----------

# Shapes as (x across, -0.5..0.5; t along, 0 at the root to 1 at the tip).
LEAF_SHAPE = whole([(0.0, 0.0), (0.24, 0.07), (0.38, 0.2), (0.47, 0.34), (0.4, 0.42), (0.5, 0.52), (0.42, 0.62),
                    (0.43, 0.72), (0.29, 0.8), (0.27, 0.88), (0.12, 0.94), (0.0, 1.0)])
FLAME_SHAPE = [(-0.5, 0.0), (0.5, 0.0), (0.44, 0.28), (0.3, 0.52), (0.2, 0.74), (0.16, 1.0), (0.04, 0.8), (-0.12, 0.62),
               (-0.32, 0.4), (-0.46, 0.18)]
FEATHER_SHAPE = whole([(0.0, 0.0), (0.5, 0.0), (0.5, 0.5), (0.45, 0.72), (0.32, 0.88), (0.16, 0.97), (0.0, 1.0)])
FEATHER_TIP = whole([(0.0, 0.62), (0.47, 0.62), (0.45, 0.72), (0.32, 0.88), (0.16, 0.97), (0.0, 1.0)])
HAIR_SHAPE = whole([(0.0, 0.0), (0.5, 0.0), (0.38, 0.42), (0.18, 0.76), (0.0, 1.0)])
SHAG_SHAPE = [(-0.5, 0.0), (0.5, 0.0), (0.32, 0.3), (0.4, 0.46), (0.14, 0.72), (0.08, 1.0), (-0.06, 0.74), (-0.3, 0.52),
              (-0.24, 0.32)]


def rows(th_from, th_to, step, length, width, lam_step):
    """Shingle rows every `step` degrees from colatitude th_from to th_to, alternate rows staggered."""
    out, k, th = [], 0, th_from
    while th <= th_to:
        out.append((th, length, width, lam_step, 0.5 * (k % 2)))
        th += step
        k += 1
    return out


def shingles(c, rows_, shape, pick, edge_k=0.82, vein=None, tip_shape=None, seed=0):
    """Rows of `shape` over the shell like shingles, each row (th, length, width, step, stagger)
    in degrees: roots on colatitude th, `step` apart round the head, staggered by a share of a
    step. The lowest row is painted first, so each row overlaps the one below. pick(lam, th, r)
    gives the colour of the shape whose middle is at (lam, th) (r a fixed random number), or a
    (colour, tip colour) pair, or None to leave it out. Shapes are mirrored across the face, the
    same colour on both sides. edge_k darkens each shape's outline; vein (a factor) its midrib."""
    for th, length, width, step, stagger in sorted(rows_, key=lambda row: -row[0]):
        count = max(1, round(180 * math.sin(math.radians(th)) / step))
        for k in range(count + 1):
            lam = (k + stagger) * 180 / count
            if lam > 180.001:
                continue
            got = pick(lam, th + length / 2, rand(seed, round(th * 10), k))
            if got is None:
                continue
            colour, tip = got if isinstance(got, tuple) else (got, None)
            colour = as_colour(colour)
            for side in ((1,) if lam < 1e-6 or lam > 179.999 else (1, -1)):
                pts = c.shell_shape(side * lam, th, [(side * x, t) for x, t in shape], length, width)
                m = c.mask(lambda d: d.polygon(pts, fill=255))
                c.fill(m, colour)
                tip_mask = np.zeros_like(m)
                if tip is not None:
                    tp = c.shell_shape(side * lam, th, [(side * x, t) for x, t in tip_shape], length, width)
                    tip_mask = c.mask(lambda d: d.polygon(tp, fill=255)) & m
                    c.fill(tip_mask, tip)
                if edge_k:
                    e = c.mask(lambda d: d.polygon(pts, outline=255)) & m & ~tip_mask
                    c.fill(e, colour * edge_k)
                if vein:
                    vp = c.shell_shape(side * lam, th, [(0, 0.18), (0, 0.78)], length, width)
                    c.fill(c.line_mask(vp) & m & ~tip_mask, colour * vein)


def region_shingles(c, region, rows_, shape, pick, edge_k=0.82, vein=None, seed=0):
    """Shapes pointing up a part's texture (+v) in rows (fv, length, width, step, stagger), all in
    shares of the region; the top row is painted first, so each row overlaps the one above, like
    the scales of an ear of wheat. pick(fu, fv, r) gives each shape's colour, or None."""
    clip = c.region_mask(region)
    for fv, length, width, step, stagger in sorted(rows_, key=lambda row: -row[0]):
        count = int(round(1 / step))
        for k in range(-1, count + 2):
            fu = (k + stagger) * step
            colour = pick(fu, fv + length / 2, rand(seed, round(fv * 1000) + 5000, k + 10))
            if colour is None:
                continue
            colour = as_colour(colour)
            pts = [c.region_px(region, fu + x * width, fv + t * length) for x, t in shape]
            m = c.mask(lambda d: d.polygon(pts, fill=255)) & clip
            c.fill(m, colour)
            if edge_k:
                c.fill(c.mask(lambda d: d.polygon(pts, outline=255)) & m, colour * edge_k)
            if vein:
                vp = [c.region_px(region, fu, fv + 0.18 * length), c.region_px(region, fu, fv + 0.8 * length)]
                c.fill(c.line_mask(vp) & m, colour * vein)


def region_rows(fv_from, fv_to, step, length, width, across):
    out, k, fv = [], 0, fv_from
    while fv <= fv_to:
        out.append((fv, length, width, across, 0.5 * (k % 2)))
        fv += step
        k += 1
    return out


def profile(widths, fv):
    """Half the width of a part's outline (a share of the region's width) at fv, from its widths
    (EAR_WIDTHS): the ears' textures span their widest point."""
    return np.interp(fv, np.linspace(0, 1, len(widths)), widths) / 2


def ear_grid(c, region, widths):
    """(fu, fv, d) for an ear's region: d is 0 down the ear's middle and 1 at its outline."""
    fu, fv = c.region_grid(region)
    half = np.maximum(profile(widths, fv), 1e-3)
    return fu, fv, np.abs(fu - 0.5) / half


def rim(c, outer, inner, rows_outer=2):
    """The rims (EDGE): the outer rows (next to the mask's face) one colour, the rest another."""
    c.rect('EDGE', inner)
    x, y, w, h = REGIONS['EDGE']
    c.img[y:y + rows_outer, x:x + w] = as_colour(outer)


def blob_paint(c, region, body, top=None, bottom=None, glint=None, glint_at=(0.25, 0.7)):
    """A blob's texture (u round it, v from its bottom pole to its top): a body colour, its top
    and bottom thirds shaded, and a glint on its front."""
    fu, fv = c.region_grid(region)
    c.rect(region, body)
    if top is not None:
        c.region_where(region, fv > 0.7, top)
    if bottom is not None:
        c.region_where(region, fv < 0.3, bottom)
    if glint is not None:
        gu, gv = glint_at
        c.region_where(region, (np.abs(fu - gu) < 0.07) & (np.abs(fv - gv) < 0.1), glint)


# ---------- The Reference masks ----------

def paint_hare_a(mask_id):
    p = {'dark': '#664b3c', 'brown': '#8b6b58', 'taupe': '#a78770', 'tan': '#bd9d84', 'light': '#d1b398',
         'cream': '#e9d7c1', 'line': '#4b362a'}
    c = Canvas(p['taupe'], seed=11)
    on = c.shell_mask()

    def band(lam, th):
        """The dark band round the eyes and back along the sides, under the ears."""
        a = abs(lam)
        eye = ((a - 41) / 35) ** 2 + ((th - 90) / 21) ** 2 < 1
        return eye or (52 < a < 150 and 89 + 0.06 * (a - 52) < th < 110 + 0.08 * (a - 52))

    def pick(lam, th, r):
        if band(lam, th):
            return p['brown'] if r < 0.6 else p['dark']
        f = field(lam, th, 5, 3.4)
        choices = ('brown', 'taupe', 'taupe', 'dark') if f > 0.4 else \
            ('light', 'tan', 'cream', 'light') if f < -0.4 else ('tan', 'light', 'taupe', 'tan')
        return p[choices[int(r * 4)]]

    shingles(c, rows(4, 132, 9, 17, 14, 11.5), LEAF_SHAPE, pick, edge_k=0.8, vein=0.88, seed=1)
    # The cream blaze: one big leaf down the forehead, its tip at the nose.
    half = [(0, 38), (5, 41), (9, 46), (13, 50), (11, 55), (16, 60), (13, 66), (16, 72), (12, 79), (10, 87),
            (8.5, 95), (7, 102), (5, 110), (3, 116), (0, 124)]
    blaze = c.loop_mask(mirrored(half)) & on
    c.fill(blaze, p['cream'])
    c.fill(edge_of(blaze), shade(p['cream'], 0.8))
    c.shell_line([(0, 44), (0, 121)], shade(p['cream'], 0.82))
    for th0 in (56, 70, 84, 98):
        for s in (1, -1):
            c.shell_line([(0, th0), (s * 9, th0 + 7)], shade(p['cream'], 0.86))
    holes = c.holes(mask_id)
    c.fill(grow(holes, 1) & ~holes, p['line'])
    # The ears: leaves up the front like an ear of wheat, lighter down the middle, darker outside.
    widths = EAR_WIDTHS[mask_id]
    c.rect('EAR_FRONT', p['taupe'])

    def ear_pick(fu, fv, r):
        d = fu - 0.5
        if abs(d) < 0.1:
            return p['cream'] if r < 0.5 else p['light']
        if d > 0.12:
            return (p['brown'], p['dark'], p['taupe'])[int(r * 3)]
        return (p['tan'], p['taupe'], p['light'])[int(r * 3)]

    region_shingles(c, 'EAR_FRONT', region_rows(-0.1, 0.98, 0.07, 0.15, 0.32, 0.2), LEAF_SHAPE, ear_pick, vein=0.88, seed=2)
    c.rect('EAR_BACK', p['brown'])
    region_shingles(c, 'EAR_BACK', region_rows(-0.1, 0.98, 0.09, 0.2, 0.34, 0.22), LEAF_SHAPE,
                    lambda fu, fv, r: (p['brown'], p['dark'], p['taupe'])[int(r * 3)], seed=3)
    blob_paint(c, 'PART_D', p['cream'], top='#f3e7d6', bottom=p['tan'])
    fu, fv = c.region_grid('PART_A')
    c.rect('PART_A', p['tan'])
    c.region_where('PART_A', (fu < 0.14) | (fu > 0.86) | (fv > 0.86), p['brown'])
    c.region_where('PART_A', np.abs(fu - 0.5) < 0.05, p['light'])
    rim(c, p['brown'], p['line'])
    return c.finish()


def paint_fox_a(mask_id):
    p = {'orange': '#d4733a', 'rust': '#bb5a2b', 'deep': '#9a3a1b', 'dark': '#5c2b18', 'cream': '#f2d7b9',
         'pale': '#f9e9d5', 'black': '#1c1517', 'gloss': '#5a4a50'}
    c = Canvas(p['orange'], seed=22)
    on = c.shell_mask()

    def pick(lam, th, r):
        f = field(lam, th, 8, 3.0)
        if r < 0.16 + 0.12 * max(float(f), 0.0):
            return p['deep']
        return p['rust'] if r < 0.46 else p['orange']

    shingles(c, rows(4, 132, 7, 17, 9, 8), FLAME_SHAPE, pick, edge_k=0.84, seed=4)
    # Cream up the bridge of the nose, out over the brows and under the eyes.
    bridge = [(0, 52), (4, 55), (6, 64), (7, 76), (8.5, 88), (8, 98), (7, 106), (5, 113), (0, 125)]
    cream = c.loop_mask(mirrored(bridge))
    for s in (1, -1):
        brow = [(5, 84), (9, 76), (16, 68), (26, 61), (40, 56), (31, 63), (21, 70), (12, 80), (7, 90)]
        cheek = [(4, 109), (14, 108.5), (26, 110), (40, 110.5), (52, 107), (60, 112), (46, 118), (30, 120), (14, 120),
                 (3, 123)]
        cream |= c.loop_mask([(s * lam, th) for lam, th in brow]) | c.loop_mask([(s * lam, th) for lam, th in cheek])
    cream &= on
    c.fill(cream, p['cream'])
    c.fill(edge_of(cream), p['pale'])
    c.fill(grow(cream, 1) & ~cream & on, p['rust'])
    holes = c.holes(mask_id)
    c.fill(grow(holes, 1) & ~holes, p['dark'])
    # Ears: orange outside, dark inside, a cream tuft at the bottom of the inside.
    fu, fv, d = ear_grid(c, 'EAR_FRONT', EAR_WIDTHS[mask_id])
    c.rect('EAR_FRONT', p['orange'])
    c.region_where('EAR_FRONT', d > 0.86, p['rust'])
    c.region_where('EAR_FRONT', (d < 0.66) & (fv > 0.05) & (fv < 0.9), p['dark'])
    region_shingles(c, 'EAR_FRONT', region_rows(-0.06, 0.3, 0.06, 0.22, 0.2, 0.12), FLAME_SHAPE,
                    lambda u, v, r: (p['cream'], p['pale'])[int(r * 2)] if abs(u - 0.5) < 0.24 else None, edge_k=0.9, seed=5)
    c.rect('EAR_BACK', p['orange'])
    region_shingles(c, 'EAR_BACK', region_rows(-0.1, 0.9, 0.1, 0.26, 0.22, 0.16), FLAME_SHAPE,
                    lambda u, v, r: p['dark'] if v > 0.82 else (p['orange'], p['rust'], p['deep'])[int(r * 3)], seed=6)
    blob_paint(c, 'PART_D', p['black'], glint=p['gloss'])
    c.rect('PART_A', p['orange'])
    rim(c, p['deep'], p['dark'])
    return c.finish()


def paint_owl_a(mask_id):
    p = {'white': '#f2f0ec', 'snow': '#e5e4ea', 'grey': '#c7c6d0', 'mid': '#9d9ca8', 'dark': '#58565f',
         'black': '#201c25', 'rim': '#3f3b46'}
    c = Canvas(p['white'], seed=33)

    def pick(lam, th, r):
        a = abs(lam)
        if th > 98 and a > 104:
            return (p['mid'], p['grey'], p['dark'], p['grey'])[int(r * 4)]
        colour = p['white'] if r < 0.85 else p['snow']
        r2 = (r * 7.31) % 1
        if 14 < th < 50 and a > 10 and r2 < 0.5:
            return colour, p['black']
        return colour

    shingles(c, rows(4, 132, 8, 14, 13, 10.5), FEATHER_SHAPE, pick, edge_k=0.86, tip_shape=FEATHER_TIP, seed=7)
    holes = c.holes(mask_id)
    c.fill(grow(holes, 3) & ~holes, p['rim'])
    c.fill(grow(holes, 4) & ~grow(holes, 3), p['dark'])
    fu, fv = c.region_grid('PART_A')
    c.rect('PART_A', p['white'])
    c.region_where('PART_A', (fu < 0.1) | (fu > 0.9), p['grey'])
    c.region_where('PART_A', (np.abs(fu - 0.5) < 0.04) & (fv < 0.62), p['grey'])
    c.region_where('PART_A', fv > 0.62, p['black'])
    c.region_where('PART_A', (fv > 0.58) & (fv <= 0.62), p['dark'])
    fu, fv = c.region_grid('PART_D')
    c.rect('PART_D', p['black'])
    c.region_where('PART_D', (fu > 0.25) & (fu < 0.5), p['dark'])
    rim(c, p['grey'], p['mid'])
    return c.finish()


def paint_stag_a(mask_id):
    p = {'fur': '#7b6a5f', 'dusk': '#6a5950', 'light': '#8f7c70', 'tan': '#b39581', 'cream': '#e0cfbd',
         'stripe': '#5a4a41', 'ruff': '#5f4636', 'ruff_dark': '#4a362a', 'ruff_light': '#7b5b45',
         'nose': '#7d4f47', 'pink': '#d4a698', 'pink_dark': '#ab7c70', 'line': '#3e3029'}
    c = Canvas(p['fur'], seed=44)
    on = c.shell_mask()

    def pick(lam, th, r):
        if abs(lam) < 7 and 34 < th < 100:
            return p['stripe'] if r < 0.6 else p['dusk']
        f = field(lam, th, 9, 3.2)
        if f > 0.45:
            return p['dusk'] if r < 0.6 else p['fur']
        if f < -0.45:
            return p['light'] if r < 0.6 else p['fur']
        return p['fur'] if r < 0.5 else p['dusk'] if r < 0.75 else p['light']

    shingles(c, rows(4, 132, 6.5, 11, 7, 7), HAIR_SHAPE, pick, edge_k=0.88, seed=8)

    def ruff(lam, th, r):
        a = abs(lam)
        if a < 62 or th < 84 + 10 * float(ramp(a, 62, 110)):
            return None
        return p['ruff'] if r < 0.45 else p['ruff_dark'] if r < 0.75 else p['ruff_light']

    shingles(c, rows(80, 132, 6, 17, 9, 7), SHAG_SHAPE, ruff, edge_k=0.8, seed=9)
    muzzle = [(0, 99), (5, 101), (10, 106), (20, 110), (34, 111.5), (48, 110), (58, 112), (52, 117), (34, 118),
              (18, 118.5), (8, 120), (0, 126)]
    m = c.loop_mask(mirrored(muzzle)) & on
    c.fill(grow(m, 1) & ~m & on, p['tan'])
    c.fill(m, p['cream'])
    holes = c.holes(mask_id)
    c.fill(grow(holes, 1) & ~holes, p['line'])
    fu, fv, d = ear_grid(c, 'EAR_FRONT', EAR_WIDTHS[mask_id])
    c.rect('EAR_FRONT', p['fur'])
    c.region_where('EAR_FRONT', (d < 0.7) & (fv > 0.06) & (fv < 0.9), p['pink'])
    c.region_where('EAR_FRONT', (d < 0.3) & (fv > 0.06) & (fv < 0.55), p['pink_dark'])
    c.region_where('EAR_FRONT', (d >= 0.7) & (d < 0.8) & (fv > 0.06) & (fv < 0.9), p['dusk'])
    c.rect('EAR_BACK', p['fur'])
    region_shingles(c, 'EAR_BACK', region_rows(-0.1, 0.9, 0.1, 0.25, 0.22, 0.16), HAIR_SHAPE,
                    lambda u, v, r: (p['fur'], p['dusk'], p['light'])[int(r * 3)], seed=10)
    fu, fv = c.region_grid('PART_A')
    steps = np.digitize(fv, [0.36, 0.56, 0.72, 0.86])
    colours = np.array([hexc(h) for h in ('#4d3c32', '#6e5e55', '#9c8676', '#cdbba6', '#efe4d2')])
    vals = colours[steps] * np.where((fu < 0.2)[..., None], 1.1, np.where(((fu > 0.6) & (fu < 0.8))[..., None], 0.86, 1.0))
    c.region_paint('PART_A', np.clip(vals, 0, 255))
    blob_paint(c, 'PART_D', p['nose'], top='#91604f', bottom='#5f3a34', glint='#b07e72')
    rim(c, p['dusk'], p['ruff_dark'])
    return c.finish()


def paint_lamb_a(mask_id):
    p = {'wool': '#f2eadb', 'shadow': '#d8c5ad', 'deep': '#b9a08b', 'light': '#fcf8f0', 'face': '#f5eee2',
         'lid': '#dc9ea2', 'lid_dark': '#b2787f', 'pink': '#e0a4a7', 'pink_edge': '#b98a8a', 'nose': '#9b6966'}
    c = Canvas(p['wool'], seed=55)
    on = c.shell_mask()
    lam_g, th_g, on_g = c.shell_grid()
    brow = 62 + 34 * ramp(np.abs(lam_g), 20, 75)
    front = np.abs(lam_g) < 75
    c.fill(c.shell_mask((th_g > brow + 4) & front & on_g), p['face'])
    holes = c.holes(mask_id)
    # Big lumps of wool, as on the sheet, where the shell itself is lumpy (the golden-angle spiral
    # of build_masks.bulge_lamb), lowest first: each a disc shadowed under and lit on top. They
    # hang a little over the smooth face, so the wool's edge is scalloped, but stay off the lids.
    clip = on & ~grow(holes, 2) & ~c.shell_mask((th_g > brow + 13) & front)
    lumps = []
    for k in range(26):
        z = 1 - 2 * (k + 0.5) / 26
        r = math.sqrt(1 - z * z)
        lam, th = angles(r * math.cos(k * 2.39996), r * math.sin(k * 2.39996), z)
        if th > 125 or (abs(lam) < 75 and th > 62 + 34 * float(ramp(abs(lam), 20, 75)) + 2):
            continue
        lumps.append((lam, th, 21 + 4 * rand(55, k)))

    def lump(lam, th, radius):
        body = c.points_mask(cap(lam, th, radius, 24)) & clip
        upper = c.points_mask(cap(lam, th - 0.28 * radius, radius, 24))
        c.fill(body, p['wool'])
        c.fill(body & ~upper, p['shadow'])
        c.fill(edge_of(body) & ~upper, p['deep'])
        c.fill(c.points_mask(cap(lam, th - 0.42 * radius, 0.3 * radius, 12)) & body & upper, p['light'])

    for lam, th, radius in sorted(lumps, key=lambda l_: -l_[1]):
        lump(lam, th, radius)
    # A fringe of smaller curls along the brow, the middle one on top.
    for lam in sorted(range(-64, 65, 16), key=lambda l_: -abs(l_)):
        lump(lam, 61 + 34 * float(ramp(abs(lam), 20, 75)), 9 + 2 * rand(56, lam))
    c.fill(grow(holes, 2) & ~holes, p['lid'])
    c.fill(grow(holes, 1) & ~holes, p['lid_dark'])
    fu, fv, d = ear_grid(c, 'EAR_FRONT', EAR_WIDTHS[mask_id])
    c.rect('EAR_FRONT', p['wool'])
    inner = (d < 0.66) & (fv > 0.08) & (fv < 0.88)
    c.region_where('EAR_FRONT', (d < 0.76) & (fv > 0.05) & (fv < 0.92), p['pink_edge'])
    c.region_where('EAR_FRONT', inner, p['pink'])
    c.region_where('EAR_FRONT', inner & (d < 0.25) & (fv < 0.6), p['lid'])
    fu, fv = c.region_grid('EAR_BACK')
    c.rect('EAR_BACK', p['wool'])
    c.region_where('EAR_BACK', ((np.floor(fv * 6) + np.floor(fu * 3)) % 2 == 0) & ((fv * 6) % 1 < 0.35), p['shadow'])
    blob_paint(c, 'PART_D', p['nose'], top='#b58280', bottom='#7f5452')
    rim(c, p['shadow'], p['deep'])
    return c.finish()


# ---------- The Ransom Note masks ----------

PAPER = UI['paper']
INK = UI['ink']
CARDBOARD = ('#b59b74', '#9b825f')


def pattern_mask(kind, rng):
    """Printing on a scrap of paper: newsprint ('type', rows of words), ruled lines, polka dots or
    stripes."""
    if kind == 'lines':
        return (YY % 3) == 0
    if kind == 'dots':
        return ((YY % 4) == 1) & (((XX + 2 * ((YY // 4) % 2)) % 4) == 1)
    if kind == 'stripes':
        return ((XX + YY) // 3) % 2 == 0
    m = np.zeros((ATLAS_SIZE, ATLAS_SIZE), bool)
    for y in range(int(rng.integers(0, 3)), ATLAS_SIZE, 3):
        x = int(rng.integers(0, 3))
        while x < ATLAS_SIZE:
            w = int(rng.integers(1, 5))
            m[y, x:x + w] = True
            x += w + 1 + int(rng.integers(0, 2))
    return m


def torn(points, rng, jag=0.8, step=1.6):
    """A polygon's edges roughened, as if torn: points put in every `step` texels and nudged."""
    out = []
    for (x0, y0), (x1, y1) in zip(points, points[1:] + points[:1]):
        length = math.hypot(x1 - x0, y1 - y0) or 1.0
        n = max(1, int(length / step))
        nx, ny = (y1 - y0) / length, -(x1 - x0) / length
        for k in range(n):
            f = k / n
            j = rng.uniform(-jag, jag) if k else 0.0
            out.append((x0 + (x1 - x0) * f + nx * j, y0 + (y1 - y0) * f + ny * j))
    return out


def pinked(points, depth=1.2, step=2.4):
    """A polygon's edges cut with pinking shears: a zig-zag."""
    out = []
    for (x0, y0), (x1, y1) in zip(points, points[1:] + points[:1]):
        length = math.hypot(x1 - x0, y1 - y0) or 1.0
        n = max(1, int(length / step))
        nx, ny = (y1 - y0) / length, -(x1 - x0) / length
        for k in range(n):
            f = k / n
            j = depth if k % 2 else 0.0
            out.append((x0 + (x1 - x0) * f + nx * j, y0 + (y1 - y0) * f + ny * j))
    return out


def paste(c, m, paper, pattern=None, rng=None, ink=INK, strength=0.55, edge=None):
    """Pastes a scrap of `paper` over mask m, printed with `pattern`, its edge `edge` (a torn
    white fringe, say)."""
    c.fill(m, paper)
    if pattern:
        c.fill(pattern_mask(pattern, rng) & m, mix(paper, ink, strength))
    if edge is not None:
        c.fill(edge_of(m), edge)


def collage(c, papers, rng, count, size, patterns=(('type', 0.3), ('lines', 0.12), ('dots', 0.08), ('stripes', 0.05)),
            round_=False, fringe=0.22, edge=None):
    """`count` scraps of paper pasted over the shell at random, each `size` degrees across (a
    range), its paper chosen from `papers` (repeat one to make it commoner)."""
    clip = c.shell_mask()
    for _ in range(count):
        th = math.degrees(math.acos(rng.uniform(math.cos(math.radians(134)), 1)))
        lam = rng.uniform(-180, 180)
        cx, cy = shell_texel(lam, th)
        radius = rng.uniform(*size) / 2 * texels_per_degree(th)
        n = 11 if round_ else int(rng.integers(4, 7))
        turn = rng.uniform(0, 2 * math.pi)
        points = []
        for k in range(n):
            a = turn + 2 * math.pi * (k + (0 if round_ else rng.uniform(-0.3, 0.3))) / n
            reach = radius * (rng.uniform(0.9, 1.0) if round_ else rng.uniform(0.62, 1.0))
            points.append((cx + reach * math.cos(a), cy + reach * math.sin(a)))
        outline_ = torn(points, rng) if round_ or rng.random() < 0.6 else pinked(points)
        m = c.mask(lambda d: d.polygon(outline_, fill=255)) & clip
        pattern, roll, acc = None, rng.random(), 0.0
        for kind, share in patterns:
            acc += share
            if roll < acc:
                pattern = kind
                break
        paper = papers[int(rng.integers(len(papers)))]
        paste(c, m, paper, pattern, rng, edge=PAPER if rng.random() < fringe else edge)


def paste_loop(c, loop, paper, rng, pattern=None, edge=None, clip=None):
    """A torn scrap cut to a loop of (lam, th) points."""
    points = torn(c.shell_polygon(dense(loop, 2.0)), rng, 0.6, 2.0)
    m = c.mask(lambda d: d.polygon(points, fill=255))
    if clip is not None:
        m &= clip
    paste(c, m, paper, pattern, rng, edge=edge)
    return m


def font(name, size):
    return ImageFont.truetype(str(FONTS / name), size)


def letter_mask(letter, face, box):
    """A letter set in `face`, centred in a w x h box: a boolean array."""
    w, h = box
    image = Image.new('L', (w, h), 0)
    draw = ImageDraw.Draw(image)
    draw.fontmode = '1'
    left, top, right, bottom = draw.textbbox((0, 0), letter, font=face)
    draw.text(((w - (right - left)) / 2 - left, (h - (bottom - top)) / 2 - top), letter, font=face, fill=255)
    return image


def glyph_card(c, region, letter, font_name, paper, ink, shadow=None):
    """The card pasted on the front of a Ransom Note mask: one ransom-note letter."""
    x, y, w, h = REGIONS[region]
    c.rect(region, paper)
    image = letter_mask(letter, font(font_name, int(h * 0.86)), (w, h))
    m = np.asarray(image) > 127
    view = c.img[y:y + h, x:x + w]
    if shadow is not None:
        shifted = np.zeros_like(m)
        shifted[1:, 1:] = m[:-1, :-1]
        view[shifted & ~m] = as_colour(shadow)
    view[m] = as_colour(ink)
    view[0, :] = view[-1, :] = view[:, 0] = view[:, -1] = shade(paper, 0.82)


def letter_scrap(c, lam, th, letter, font_name, paper, ink, size=17.0, tilt=0.0):
    """A cut-out letter on its own scrap of paper, pasted upright on the head at (lam, th)."""
    n = max(8, int(round(size * texels_per_degree(th))))
    image = letter_mask(letter, font(font_name, int(n * 0.92)), (n, n))
    card = Image.new('L', (n, n), 255)
    turn = lam + tilt
    image = image.rotate(turn, resample=Image.NEAREST, expand=True)
    card = card.rotate(turn, resample=Image.NEAREST, expand=True)
    cx, cy = shell_texel(lam, th)
    ox, oy = int(round(cx - image.width / 2)), int(round(cy - image.height / 2))

    def place(a):
        out = np.zeros((ATLAS_SIZE, ATLAS_SIZE), bool)
        a = np.asarray(a) > 127
        x0, y0 = max(ox, 0), max(oy, 0)
        x1, y1 = min(ox + a.shape[1], ATLAS_SIZE), min(oy + a.shape[0], ATLAS_SIZE)
        out[y0:y1, x0:x1] = a[y0 - oy:y1 - oy, x0 - ox:x1 - ox]
        return out & c.shell_mask()

    paper_mask = place(card)
    c.fill(paper_mask, paper)
    c.fill(edge_of(paper_mask), shade(paper, 0.8))
    c.fill(place(image) & paper_mask, ink)


def cardboard(c, region):
    """The back of a card cut-out: brown cardboard, its corrugations showing."""
    fu, fv = c.region_grid(region)
    c.rect(region, CARDBOARD[0])
    x, y, w, h = REGIONS[region]
    c.region_where(region, (np.arange(w)[None, :] % 3 == 0) & np.ones((h, 1), bool), CARDBOARD[1])


def paper_rim(c):
    rim(c, PAPER, UI['muted'], rows_outer=3)


def eye_patch(mask_id, side, k):
    """The eye hole scaled by k about the eye's middle (for paper pasted round it)."""
    loop = eye_hole(mask_id, side)
    cl = sum(lam for lam, _ in loop) / len(loop)
    ct = sum(th for _, th in loop) / len(loop)
    return grown(loop, (cl, ct), k)


def spell(c, word, places, fonts, papers, inks):
    """The animal's name round the head (after the initial on the card), letter by letter."""
    for k, (letter, (lam, th, tilt)) in enumerate(zip(word, places)):
        letter_scrap(c, lam, th, letter, fonts[k % len(fonts)], papers[k % len(papers)], inks[k % len(inks)], tilt=tilt)


def paint_hare_b(mask_id):
    rng = np.random.default_rng(101)
    gold, mustard, wine = UI['gold'], '#cf9a2e', UI['wine']
    c = Canvas(UI['cream'], seed=101)
    on = c.shell_mask()
    collage(c, [gold, gold, mustard, UI['cream'], UI['cream'], PAPER, UI['muted'], '#f0d27a'], rng, 260, (14, 26))
    collage(c, [wine, UI['faded'], UI['teal']], rng, 7, (5, 9), patterns=(), fringe=0.0)
    for s in (1, -1):
        paste_loop(c, eye_patch(mask_id, s, 1.5), UI['faded'], rng, 'lines', clip=on)
    half = [(0, 40), (9, 46), (14, 58), (14, 72), (11, 86), (8.5, 96), (6, 106), (3.5, 115), (0, 124)]
    blaze = paste_loop(c, mirrored(half), PAPER, rng, 'type', clip=on)
    c.fill(edge_of(blaze), UI['muted'])
    holes = c.holes(mask_id)
    c.fill(grow(holes, 1) & ~holes, INK)
    spell(c, 'ARE', [(96, 70, -8), (180, 64, 6), (-96, 70, 10)], ['BOD_BLAR.TTF', 'SHOWG.TTF', 'ROCKEB.TTF'],
          [PAPER, UI['wine'], UI['powder']], [INK, PAPER, INK])
    fu, fv, d = ear_grid(c, 'EAR_FRONT', EAR_WIDTHS[mask_id])
    c.rect('EAR_FRONT', gold)
    c.region_where('EAR_FRONT', d > 0.84, mustard)
    inner = (d < 0.5) & (fv > 0.08) & (fv < 0.86)
    c.region_where('EAR_FRONT', inner, PAPER)
    c.region_where('EAR_FRONT', inner & pattern_mask('type', rng)[0:128, 192:256], mix(PAPER, INK, 0.55))
    c.region_where('EAR_FRONT', (np.abs(fu - 0.62) < 0.1) & (np.abs(fv - 0.2) < 0.05), wine)
    cardboard(c, 'EAR_BACK')
    fu, fv = c.region_grid('PART_D')
    r = np.hypot(fu - 0.5, fv - 0.5) * 2
    c.rect('PART_D', PAPER)
    c.region_where('PART_D', r > 0.78, INK)
    c.region_where('PART_D', r < 0.3, gold)
    glyph_card(c, 'PART_E', 'H', 'ELEPHNT.TTF', gold, INK, shadow=wine)
    paper_rim(c)
    return c.finish()


def paint_fox_b(mask_id):
    rng = np.random.default_rng(202)
    orange, deep, wine = UI['orange'], '#b8501f', UI['wine']
    c = Canvas(orange, seed=202)
    on = c.shell_mask()
    collage(c, [orange, orange, orange, deep, deep, '#e8834a', wine, UI['cream']], rng, 260, (14, 26))
    collage(c, [INK, UI['gold']], rng, 6, (5, 8), patterns=(), fringe=0.0)
    bridge = [(0, 52), (5, 56), (7, 66), (8.5, 80), (9, 92), (8, 102), (6, 110), (0, 125)]
    cream = paste_loop(c, mirrored(bridge), UI['cream'], rng, 'type', clip=on)
    for s in (1, -1):
        brow = [(5, 84), (9, 76), (16, 68), (26, 61), (40, 56), (31, 63), (21, 70), (12, 80), (7, 90)]
        cheek = [(4, 109), (14, 108.5), (26, 110), (40, 110.5), (52, 107), (60, 112), (46, 118), (30, 120), (14, 120),
                 (3, 123)]
        cream |= paste_loop(c, [(s * lam, th) for lam, th in brow], UI['cream'], rng, 'type', clip=on)
        cream |= paste_loop(c, [(s * lam, th) for lam, th in cheek], PAPER, rng, 'lines', clip=on)
    holes = c.holes(mask_id)
    c.fill(grow(holes, 2) & ~holes, INK)
    spell(c, 'OX', [(96, 72, -6), (-96, 72, 8)], ['ELEPHNT.TTF', 'STENCIL.TTF'], [UI['gold'], PAPER], [wine, INK])
    fu, fv, d = ear_grid(c, 'EAR_FRONT', EAR_WIDTHS[mask_id])
    c.rect('EAR_FRONT', orange)
    c.region_where('EAR_FRONT', (d < 0.6) & (fv > 0.06) & (fv < 0.84), wine)
    c.region_where('EAR_FRONT', (d < 0.7) & (fv > 0.02) & (fv < 0.26), UI['cream'])
    c.region_where('EAR_FRONT', (d < 0.7) & (fv > 0.02) & (fv < 0.26) & ((XX[0:128, 192:256] + YY[0:128, 192:256]) % 4 == 0),
                   mix(UI['cream'], INK, 0.4))
    cardboard(c, 'EAR_BACK')
    fu, fv = c.region_grid('PART_D')
    c.rect('PART_D', INK)
    c.region_where('PART_D', (np.abs(fu - 0.34) < 0.09) & (np.abs(fv - 0.66) < 0.09), PAPER)
    glyph_card(c, 'PART_E', 'F', 'SHOWG.TTF', UI['cream'], orange, shadow=INK)
    paper_rim(c)
    return c.finish()


def paint_owl_b(mask_id):
    rng = np.random.default_rng(303)
    powder, light = UI['powder'], '#bcd2e6'
    c = Canvas(PAPER, seed=303)
    on = c.shell_mask()
    collage(c, [PAPER, PAPER, PAPER, UI['cream'], UI['cream'], light, UI['muted']], rng, 260, (14, 26))
    collage(c, [INK, powder], rng, 8, (5, 9), patterns=(), fringe=0.0)
    for s in (1, -1):
        paste_loop(c, eye_patch(mask_id, s, 1.75), powder, rng, 'lines', clip=on)
    holes = c.holes(mask_id)
    c.fill(grow(holes, 3) & ~holes, INK)
    spell(c, 'WL', [(96, 70, -8), (-96, 70, 8)], ['BOD_BLAR.TTF', 'ROCKEB.TTF'], [INK, UI['gold']], [PAPER, INK])
    fu, fv = c.region_grid('PART_A')
    c.rect('PART_A', PAPER)
    c.region_where('PART_A', np.abs(fu - 0.5) < 0.12, light)
    c.region_where('PART_A', fv > 0.66, INK)
    fu, fv = c.region_grid('PART_D')
    c.rect('PART_D', INK)
    c.region_where('PART_D', (fu > 0.25) & (fu < 0.5), '#3b3446')
    glyph_card(c, 'PART_E', 'O', 'BOD_BLAR.TTF', powder, INK, shadow=PAPER)
    paper_rim(c)
    return c.finish()


def paint_stag_b(mask_id):
    rng = np.random.default_rng(404)
    teal, light, gold, gilt = UI['teal'], '#2f8589', UI['gold'], UI['gilt']
    c = Canvas(teal, seed=404)
    on = c.shell_mask()
    collage(c, [teal, teal, teal, light, light, '#185a5d', gold, UI['cream']], rng, 260, (14, 26))
    collage(c, [INK, UI['wine']], rng, 6, (5, 8), patterns=(), fringe=0.0)
    stripe = [(0, 36), (5, 40), (6, 60), (5.5, 84), (0, 98)]
    paste_loop(c, mirrored(stripe), gold, rng, 'lines', clip=on)
    muzzle = [(0, 99), (6, 101), (11, 106), (20, 110), (34, 111.5), (48, 110), (58, 112), (52, 117), (34, 118),
              (18, 118.5), (8, 120), (0, 126)]
    paste_loop(c, mirrored(muzzle), UI['cream'], rng, 'type', clip=on)
    holes = c.holes(mask_id)
    c.fill(grow(holes, 2) & ~holes, INK)
    spell(c, 'TAG', [(100, 74, -6), (180, 62, 4), (-100, 74, 8)], ['ROCKEB.TTF', 'BOD_BLAR.TTF', 'SHOWG.TTF'],
          [PAPER, gold, UI['wine']], [INK, INK, PAPER])
    fu, fv, d = ear_grid(c, 'EAR_FRONT', EAR_WIDTHS[mask_id])
    c.rect('EAR_FRONT', teal)
    c.region_where('EAR_FRONT', (d < 0.62) & (fv > 0.08) & (fv < 0.86), UI['cream'])
    c.region_where('EAR_FRONT', (d < 0.62) & (fv > 0.08) & (fv < 0.86) & pattern_mask('dots', rng)[0:128, 192:256], UI['pink'])
    cardboard(c, 'EAR_BACK')
    fu, fv = c.region_grid('PART_A')
    c.rect('PART_A', gold)
    c.region_where('PART_A', pattern_mask('type', rng)[200:256, 0:64], mix(gold, teal, 0.6))
    cardboard(c, 'PART_B')
    c.rect('PART_D', INK)
    glyph_card(c, 'PART_E', 'S', 'ALGER.TTF', gold, teal, shadow=INK)
    paper_rim(c)
    return c.finish()


def paint_lamb_b(mask_id):
    rng = np.random.default_rng(505)
    pink, blush = UI['pink'], '#f2b8cf'
    c = Canvas(UI['cream'], seed=505)
    on = c.shell_mask()
    collage(c, [UI['cream'], UI['cream'], PAPER, PAPER, '#f4e9d6', '#e6d9c0'], rng, 320, (13, 20), round_=True,
            patterns=(('type', 0.16), ('dots', 0.08)), fringe=0.0, edge=UI['muted'])
    lam_g, th_g, on_g = c.shell_grid()
    face = (th_g > 62 + 34 * ramp(np.abs(lam_g), 20, 75) + 5) & (np.abs(lam_g) < 75) & on_g
    m = c.shell_mask(face)
    paste(c, m, PAPER, 'type', rng, strength=0.35)
    collage(c, [pink, blush], rng, 6, (5, 8), patterns=(), fringe=0.0)
    holes = c.holes(mask_id)
    c.fill(grow(holes, 3) & ~holes, pink)
    c.fill(grow(holes, 1) & ~holes, UI['wine'])
    spell(c, 'AMB', [(100, 72, -8), (180, 62, 6), (-100, 72, 8)], ['SHOWG.TTF', 'ELEPHNT.TTF', 'BOD_BLAR.TTF'],
          [pink, PAPER, UI['powder']], [PAPER, UI['wine'], INK])
    fu, fv, d = ear_grid(c, 'EAR_FRONT', EAR_WIDTHS[mask_id])
    c.rect('EAR_FRONT', UI['cream'])
    c.region_where('EAR_FRONT', (d < 0.74) & (fv > 0.05) & (fv < 0.9), pink)
    c.region_where('EAR_FRONT', (d < 0.42) & (fv > 0.12) & (fv < 0.78), blush)
    cardboard(c, 'EAR_BACK')
    fu, fv = c.region_grid('PART_D')
    c.rect('PART_D', pink)
    c.region_where('PART_D', (fu < 0.1) | (fu > 0.9) | (fv < 0.1) | (fv > 0.9), UI['wine'])
    glyph_card(c, 'PART_E', 'L', 'ROCKEB.TTF', pink, INK, shadow=UI['cream'])
    paper_rim(c)
    return c.finish()


# ---------- The Midnight Ball masks ----------

def band_mask(c, mask_id):
    return c.loop_mask([(lam, th) for lam, th, _ in outline(mask_id)], 1.5) & c.shell_mask()


def lacquer(c, band, base, dark, sheen, glints):
    """The band lacquered: darker at its edges, with highlights along `glints` (paths of
    (lam, th) points) where it catches the light."""
    c.fill(band, dark)
    c.fill(shrink(band, 2), base)
    for path in glints:
        c.fill(c.line_mask(c.shell_polygon(dense(path, 1.5, closed=False)), 2) & shrink(band, 3), sheen)


def scroll_path(turns=1.0, n=26, flip=False):
    """A gilt scroll: a curl of `turns` turns, as (x, t) points in a unit box."""
    pts = []
    for k in range(n):
        f = k / (n - 1)
        a = 2 * math.pi * turns * f
        r = 0.5 * (1 - 0.82 * f)
        pts.append(((-1 if flip else 1) * r * math.sin(a), 0.5 - r * math.cos(a)))
    return pts


def motif(c, lam, th, path, size, colour, angle=0.0, clip=None, mirror=True, width=1):
    """A gilt line along `path` ((x, t) points in a unit box) at (lam, th), `size` degrees across,
    and its mirror image on the other side of the face."""
    for side in ((1, -1) if mirror and abs(lam) > 1e-6 else (1,)):
        pts = c.shell_shape(side * lam, th, [(side * x, t) for x, t in path], size, size, side * angle)
        m = c.line_mask(pts, width)
        if clip is not None:
            m &= clip
        c.fill(m, colour)


def gilt_trim(c, band, holes, gold, gap=2, width=2):
    """A gilt ring round each eye, `gap` texels out from the hole (the gilt rope edges the rest)."""
    ring = grow(holes, gap + width) & ~grow(holes, gap)
    c.fill(ring & band, gold)


def sequins(c, area, rng, density, colours):
    """Single bright texels scattered over `area`."""
    hit = (rng.random((ATLAS_SIZE, ATLAS_SIZE)) < density) & area
    which = rng.integers(0, len(colours), (ATLAS_SIZE, ATLAS_SIZE))
    for i, colour in enumerate(colours):
        c.fill(hit & (which == i), colour)


def gilt_rope(c, region, gold=UI['gold'], gilt=UI['gilt'], light='#f7e2a0', dark='#7d5f22'):
    """The raised gilt bead round a Midnight Ball mask's edge and eyes (a four-sided tube: u round
    it, v along it): lit on top, darker underneath, twisted like rope."""
    fu, fv = c.region_grid(region)
    face = np.floor(fu * 4) % 4
    vals = np.where((face == 0)[..., None], hexc(light), np.where((face == 3)[..., None], hexc(gold),
                    np.where((face == 1)[..., None], hexc(gilt), hexc(dark))))
    twist = ((np.floor(fv * 32 + fu * 8)) % 3 == 0)[..., None]
    c.region_paint(region, np.where(twist, vals * 0.82, vals))


def satin(c, region, base, light, dark):
    """A satin ribbon (u across, v along): a sheen down the middle, darker edges."""
    fu, fv = c.region_grid(region)
    c.rect(region, base)
    c.region_where(region, np.abs(fu - 0.5) < 0.12, light)
    c.region_where(region, (fu < 0.12) | (fu > 0.88), dark)


def tear(c, lam, th, colour, edge):
    """A painted tear under the eye (the Midnight Ball's haunted touch)."""
    drop = [(lam, th - 4), (lam + 2.2, th + 1), (lam + 1.6, th + 3.5), (lam, th + 4.5), (lam - 1.6, th + 3.5),
            (lam - 2.2, th + 1)]
    m = c.loop_mask(drop, 0.8)
    c.fill(m, colour)
    c.fill(edge_of(m), edge)


def paint_hare_c(mask_id):
    p = {'base': '#24315f', 'dark': '#151b3a', 'sheen': '#3e518f', 'gold': UI['gold'], 'pale': '#f6e7b4',
         'ice': '#cfe1f1', 'powder': UI['powder']}
    rng = np.random.default_rng(707)
    c = Canvas(p['base'], seed=707)
    band = band_mask(c, mask_id)
    holes = c.holes(mask_id)
    lacquer(c, band, p['base'], p['dark'], p['sheen'], [[(-30, 64), (-14, 60), (0, 58)], [(18, 61), (34, 64)]])
    gilt_trim(c, band, holes, p['gold'])
    for lam, th, size, angle, flip in ((70, 74, 18, 30, True), (84, 90, 13, 70, False)):
        motif(c, lam, th, scroll_path(flip=flip), size, p['gold'], angle, clip=shrink(band, 1))
    stars = shrink(band, 3) & ~grow(holes, 5)
    sequins(c, stars, rng, 0.03, [p['pale'], p['ice'], p['gold']])
    fu, fv, d = ear_grid(c, 'EAR_FRONT', EAR_WIDTHS[mask_id])
    c.rect('EAR_FRONT', p['base'])
    c.region_where('EAR_FRONT', (d > 0.5) & (d < 0.62) & (fv > 0.08) & (fv < 0.9), p['gold'])
    c.region_where('EAR_FRONT', (d < 0.5) & (fv > 0.08) & (fv < 0.9), p['powder'])
    c.region_where('EAR_FRONT', (np.abs(fu - 0.5) < 0.03) & (fv > 0.12) & (fv < 0.85), p['ice'])
    c.rect('EAR_BACK', p['base'])
    c.region_where('EAR_BACK', np.abs(c.region_grid('EAR_BACK')[0] - 0.5) < 0.05, p['sheen'])
    satin(c, 'PART_A', p['powder'], '#c9def0', '#6f93b6')
    gilt_rope(c, 'PART_D')
    fu, fv = c.region_grid('PART_E')
    c.rect('PART_E', p['gold'])
    c.region_where('PART_E', fu < 0.35, UI['gilt'])
    c.region_where('PART_E', (fu > 0.62) & (fu < 0.72), p['pale'])
    rim(c, p['dark'], p['dark'])
    return c.finish()


def paint_fox_c(mask_id):
    p = {'base': UI['wine'], 'dark': UI['wine_dark'], 'sheen': '#b33a50', 'gold': UI['gold'], 'pale': '#f6e7b4',
         'ink': INK}
    rng = np.random.default_rng(808)
    c = Canvas(p['base'], seed=808)
    band = band_mask(c, mask_id)
    holes = c.holes(mask_id)
    lacquer(c, band, p['base'], p['dark'], p['sheen'], [[(-26, 66), (-10, 64), (0, 63)], [(14, 64), (30, 66)],
                                                        [(70, 58), (86, 54), (96, 52)]])
    gilt_trim(c, band, holes, p['gold'])
    for lam, th, size, angle, flip in ((78, 62, 18, 40, False), (90, 80, 12, 70, True)):
        motif(c, lam, th, scroll_path(flip=flip), size, p['gold'], angle, clip=shrink(band, 1))
    wings = shrink(band, 2) & c.shell_mask((np.abs(c.shell_grid()[0]) > 70)) & ~grow(holes, 5)
    sequins(c, wings, rng, 0.05, [p['gold'], p['pale']])
    tear(c, 30, 113, p['ink'], p['gold'])
    fu, fv, d = ear_grid(c, 'EAR_FRONT', EAR_WIDTHS[mask_id])
    c.rect('EAR_FRONT', p['base'])
    c.region_where('EAR_FRONT', (d < 0.6) & (fv < 0.7), p['ink'])
    c.region_where('EAR_FRONT', fv > 0.68, p['gold'])
    c.region_where('EAR_FRONT', (fv > 0.66) & (fv <= 0.7), UI['gilt'])
    c.rect('EAR_BACK', p['base'])
    c.region_where('EAR_BACK', c.region_grid('EAR_BACK')[1] > 0.68, p['gold'])
    satin(c, 'PART_A', INK, '#4b4458', '#0f0c12')
    gilt_rope(c, 'PART_D')
    rim(c, p['dark'], p['dark'])
    return c.finish()


def paint_owl_c(mask_id):
    p = {'base': '#efe6d2', 'dark': '#cbbd9f', 'sheen': '#fbf6ea', 'gold': UI['gold'], 'ink': INK, 'grey': '#8f8a9a'}
    rng = np.random.default_rng(909)
    c = Canvas(p['base'], seed=909)
    band = band_mask(c, mask_id)
    holes = c.holes(mask_id)
    lacquer(c, band, p['base'], p['dark'], p['sheen'], [[(-30, 62), (-12, 58), (0, 56)], [(12, 58), (30, 62)]])
    # The snowy owl's dark eye rims, then gilt.
    c.fill(grow(holes, 3) & ~holes & band, p['ink'])
    gilt_trim(c, band, holes, p['gold'], gap=3)
    # Feather strokes in ink, fanning out from the beak, and gilt dots.
    for lam, th in ((22, 64), (40, 66), (58, 70), (74, 76), (88, 86), (60, 108), (80, 98)):
        motif(c, lam, th, [(0, 0), (0.18, 0.5), (0.1, 1.0)], 9, p['grey'], 0, clip=shrink(band, 2) & ~grow(holes, 4))
    sequins(c, shrink(band, 3) & ~grow(holes, 5), rng, 0.04, [p['gold']])
    fu, fv = c.region_grid('PART_A')
    c.rect('PART_A', PAPER)
    c.region_where('PART_A', ((fu * 10 + fv * 6) % 1 < 0.25) & (np.abs(fu - 0.5) > 0.06), '#e4e0ec')
    c.region_where('PART_A', fv > 0.72, p['ink'])
    c.region_where('PART_A', (np.abs(fu - 0.5) < 0.05) & (fv <= 0.72), p['gold'])
    satin(c, 'PART_B', INK, '#4b4458', '#0f0c12')
    gilt_rope(c, 'PART_D')
    fu, fv = c.region_grid('PART_E')
    c.rect('PART_E', p['gold'])
    c.region_where('PART_E', (fu > 0.5) & (fu < 0.75), UI['gilt'])
    rim(c, p['dark'], p['dark'])
    return c.finish()


def paint_stag_c(mask_id):
    p = {'base': '#1d6669', 'dark': '#0f3d40', 'sheen': '#3f9497', 'gold': UI['gold'], 'pale': '#f6e7b4',
         'crack': '#0b2e30', 'ruby': '#b0213a'}
    rng = np.random.default_rng(1010)
    c = Canvas(p['base'], seed=1010)
    band = band_mask(c, mask_id)
    holes = c.holes(mask_id)
    lacquer(c, band, p['base'], p['dark'], p['sheen'], [[(-30, 64), (-12, 60), (0, 58)], [(14, 60), (30, 64)]])
    gilt_trim(c, band, holes, p['gold'])
    # Gilt vines over the brow and temples.
    for lam, th, size, angle, flip in ((72, 74, 18, 40, True), (86, 90, 13, 70, False)):
        motif(c, lam, th, scroll_path(flip=flip), size, p['gold'], angle, clip=shrink(band, 1))
    sequins(c, shrink(band, 3) & ~grow(holes, 5), rng, 0.02, [p['pale'], p['gold']])
    # Hairline cracks in the lacquer on one side (only one: it is old).
    for path in ([(-72, 92), (-64, 98), (-66, 104), (-58, 110)], [(-64, 98), (-74, 102)]):
        c.fill(c.line_mask(c.shell_polygon(dense(path, 1.0, closed=False))) & shrink(band, 1) & ~grow(holes, 1),
               p['crack'])
    fu, fv = c.region_grid('PART_A')
    c.rect('PART_A', p['gold'])
    c.region_where('PART_A', (fu > 0.5) & (fu < 0.75), UI['gilt'])
    c.region_where('PART_A', (fu < 0.2) & (fv > 0.2), p['pale'])
    c.region_where('PART_A', fv < 0.12, UI['gilt'])
    satin(c, 'PART_B', UI['wine'], '#b33a50', UI['wine_dark'])
    gilt_rope(c, 'PART_D')
    blob_paint(c, 'PART_E', p['ruby'], top='#d23a55', bottom='#6e1020', glint='#f6b0c0', glint_at=(0.25, 0.62))
    rim(c, p['dark'], p['dark'])
    return c.finish()


def paint_lamb_c(mask_id):
    p = {'base': '#f0c4cc', 'dark': '#d496a5', 'sheen': '#fbe6ea', 'gold': UI['gold'], 'pale': '#fbf3dc',
         'pink': '#e0889c', 'pearl': '#f7f0e6', 'velvet': '#7a1a2c'}
    rng = np.random.default_rng(1111)
    c = Canvas(p['base'], seed=1111)
    band = band_mask(c, mask_id)
    holes = c.holes(mask_id)
    lacquer(c, band, p['base'], p['dark'], p['sheen'], [[(-30, 66), (-12, 62), (0, 61)], [(12, 62), (30, 66)]])
    gilt_trim(c, band, holes, p['gold'])
    for lam, th, size, angle, flip in ((70, 74, 18, 30, True), (84, 90, 13, 70, False)):
        motif(c, lam, th, scroll_path(flip=flip), size, p['gold'], angle, clip=shrink(band, 1))
    sequins(c, shrink(band, 3) & ~grow(holes, 5), rng, 0.03, [p['pale'], p['gold'], '#ffffff'])
    fu, fv, d = ear_grid(c, 'EAR_FRONT', EAR_WIDTHS[mask_id])
    c.rect('EAR_FRONT', p['base'])
    c.region_where('EAR_FRONT', (d < 0.66) & (fv > 0.08) & (fv < 0.88), p['pink'])
    c.region_where('EAR_FRONT', (d >= 0.66) & (d < 0.76) & (fv > 0.06) & (fv < 0.9), p['gold'])
    c.rect('EAR_BACK', p['base'])
    satin(c, 'PART_A', p['velvet'], '#a3324a', UI['wine_dark'])
    gilt_rope(c, 'PART_D')
    blob_paint(c, 'PART_E', p['pearl'], top='#ffffff', bottom='#d9c9cf', glint='#ffffff', glint_at=(0.25, 0.72))
    fu, fv = c.region_grid('PART_F')
    c.rect('PART_F', p['velvet'])
    c.region_where('PART_F', (np.floor(fu * 6) % 2 == 0) & (fv < 0.5), UI['wine_dark'])
    c.region_where('PART_F', fv > 0.72, '#a3324a')
    rim(c, p['dark'], p['dark'])
    return c.finish()


# ---------- Debug: a UV check ----------

def paint_debug(mask_id):
    c = Canvas('#404050', seed=1)
    lam, th, on = c.shell_grid()
    hue = np.stack([np.cos(np.radians(lam)) * 0.5 + 0.5, np.sin(np.radians(lam)) * 0.5 + 0.5,
                    1 - np.cos(np.radians(lam)) * 0.5 - 0.5], -1)
    base = 70 + 150 * hue
    band = (np.floor(th / 15) % 2 == 0)[..., None]
    base = np.where(band, base, base * 0.75)
    lines = (np.abs((lam + 180) % 30 - 15) > 14.2)[..., None]
    base = np.where(lines, 20, base)
    c.shell_paint(base.astype(np.float32), on)
    for side in (1, -1):
        c.polygon(c.shell_polygon(eye_hole(mask_id, side)), '#ffffff', '#000000')
    loop = c.shell_polygon([(p[0], p[1]) for p in outline(mask_id)])
    edge = c.mask(lambda d: d.line(loop + loop[:1], fill=255, width=1))
    c.fill(edge, '#ffffff')
    colours = ['#d04040', '#40d040', '#4040d0', '#d0d040', '#d040d0', '#40d0d0', '#d08040', '#8040d0', '#80d040', '#4080d0']
    for k, name in enumerate(r for r in REGIONS if r != 'SHELL'):
        fu, fv = c.region_grid(name)
        col = hexc(colours[k % len(colours)])
        values = col * (0.35 + 0.65 * fv[..., None])
        values = np.where((np.abs(fu - 0.5) < 0.04)[..., None], 255, values)
        values = np.where((fu < 0.06)[..., None], 0, values)
        c.region_paint(name, values)
    return c.finish(0)


PAINTERS = {
    'hare_a': paint_hare_a, 'fox_a': paint_fox_a, 'owl_a': paint_owl_a, 'stag_a': paint_stag_a, 'lamb_a': paint_lamb_a,
    'hare_b': paint_hare_b, 'fox_b': paint_fox_b, 'owl_b': paint_owl_b, 'stag_b': paint_stag_b, 'lamb_b': paint_lamb_b,
    'hare_c': paint_hare_c, 'fox_c': paint_fox_c, 'owl_c': paint_owl_c, 'stag_c': paint_stag_c, 'lamb_c': paint_lamb_c,
}


def neutral_greys(atlas):
    """How many texels are the dark neutral grey the browser tests take for the Creature's robe."""
    a = atlas.astype(int)
    spread = a.max(-1) - a.min(-1)
    return int(((spread <= 2) & (a.min(-1) >= 16) & (a.max(-1) <= 110)).sum())


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    debug = '--debug' in sys.argv
    OUT.mkdir(parents=True, exist_ok=True)
    for mask_id in [i for i in MASK_IDS if not args or i in args]:
        atlas = paint_debug(mask_id) if debug else PAINTERS[mask_id](mask_id)
        Image.fromarray(atlas).save(OUT / f'mask_{mask_id}.png')
        greys = 0 if debug else neutral_greys(atlas)
        print('MASK painted', mask_id, '(debug)' if debug else '', f'- {greys} neutral grey texels' if greys else '')
