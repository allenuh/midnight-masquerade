# The masks' 2D assets for the game's UI, written into src/client/assets/masks/:
#   <id>.svg            the icon (guest list, HUD, results): the animal's line art on its colour
#   <id>_<view>.webp    the picker's five turnaround views (art/masks/review/renders/, from
#                       art/render_masks.py), the left 3/4 one doubling as the picker's tile
# Developer-only, plain Python with Pillow (no Blender), re-run by hand after changing a drawing here
# or re-rendering the masks:
#     python art/mask_ui_assets.py
# The models themselves are exported to the same folder by art/build_masks.py.
#
# Icons: one line drawing per animal, the same in all three styles, in a 48-unit box. Every icon's
# ground is the animal's Ransom Note colour; the lines are a deep shade of it (a pale one on the
# stag's dark teal), never black. The style shows in the ground only:
#   a (Classic)       flat paper, tilted like the ransom-note letters' torn tiles
#   b (Ransom Note)   pinked edge and the title screen's damask dots, tone on tone
#   c (Midnight Ball) cut corners, a gold frame, and gold edging along every line
import colorsys
import math
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'src' / 'client' / 'assets' / 'masks'
RENDERS = ROOT / 'art' / 'masks' / 'review' / 'renders'

ANIMALS = ['hare', 'fox', 'owl', 'stag', 'lamb']
STYLES = ['a', 'b', 'c']
# Left side round to right side: the order the picker's arrows step through.
VIEWS = ['left_profile', 'left_34', 'front', 'right_34', 'right_profile']
W = 48

GROUND = {'hare': '#e5b84a', 'fox': '#d9662e', 'owl': '#93b6d6', 'stag': '#1f6f73', 'lamb': '#e0568f'}
GOLD = '#e5b84a'
# On the hare's own gold, the edging is a paler gold so it still shows.
EDGE = {'hare': '#fff0c2'}
LINE_WIDTH, THIN_WIDTH = 2.0, 1.1


def mix(hex_a, hex_b, t):
    a = [int(hex_a[i:i + 2], 16) for i in (1, 3, 5)]
    b = [int(hex_b[i:i + 2], 16) for i in (1, 3, 5)]
    return '#' + ''.join(f'{round(x + (y - x) * t):02x}' for x, y in zip(a, b))


def shade(hex_colour, lightness):
    """The same hue at another lightness: the line colour."""
    r, g, b = (int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5))
    h, _, s = colorsys.rgb_to_hls(r, g, b)
    r, g, b = colorsys.hls_to_rgb(h, lightness, min(1.0, s * (0.9 if lightness < 0.5 else 0.7)))
    return '#' + ''.join(f'{round(v * 255):02x}' for v in (r, g, b))


LINE = {a: shade(GROUND[a], 0.86 if a == 'stag' else 0.22) for a in ANIMALS}
# The damask, as the buttons and guest rows draw it: lighter dots in the ground's own colour.
DOT = {a: mix(GROUND[a], '#ffffff', 0.21) for a in ANIMALS}
CORNER = {a: mix(GROUND[a], '#ffffff', 0.12) for a in ANIMALS}


def circle(x, y, r):
    return f'M{x - r:g} {y:g}a{r:g} {r:g} 0 1 0 {2 * r:g} 0a{r:g} {r:g} 0 1 0 {-2 * r:g} 0Z'


def ellipse(x, y, rx, ry):
    return f'M{x - rx:g} {y:g}a{rx:g} {ry:g} 0 1 0 {2 * rx:g} 0a{rx:g} {ry:g} 0 1 0 {-2 * rx:g} 0Z'


def crest(points, bulge):
    """Feathers along a crest: each segment bows outward, above the direction of travel."""
    out = [f'M{points[0][0]:g} {points[0][1]:g}']
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        out.append(f'Q{(x0 + x1) / 2 + bulge * (y1 - y0):.2f} {(y0 + y1) / 2 - bulge * (x1 - x0):.2f} {x1:g} {y1:g}')
    return ''.join(out)


_crest = crest([(11.4, 18.6), (12.8, 12.4), (16, 15.6), (18.6, 10.2), (21.4, 14), (24, 8.4),
                (26.6, 14), (29.4, 10.2), (32, 15.6), (35.2, 12.4), (36.6, 18.6)], 0.16)

# Each drawing: `line` the main strokes, `thin` the details, `solid` small filled shapes (noses, beaks).
ART = {
    'hare': dict(
        line=(
            'M8 28C8 20.2 15 15.5 24 15.5C33 15.5 40 20.2 40 28C40 33.4 36.6 36.6 32 36.8C29.4 36.9 27.4 37.6 26.2 39.2'
            'C25.6 40 24.8 40.4 24 40.4C23.2 40.4 22.4 40 21.8 39.2C20.6 37.6 18.6 36.9 16 36.8C11.4 36.6 8 33.4 8 28Z'
            'M18.4 16.2C14.6 12 12.3 7 13.4 1.9C17.8 4.6 20.6 9.6 21.4 15.6'
            'M29.6 16.2C33.4 12 35.7 7 34.6 1.9C30.2 4.6 27.4 9.6 26.6 15.6'
            'M12.6 27C14.2 24.4 19.6 24.2 21.4 27C19.6 29.6 14.2 29.6 12.6 27Z'
            'M26.6 27C28.4 24.2 33.8 24.4 35.4 27C33.8 29.6 28.4 29.6 26.6 27Z'
        ),
        thin=(
            'M14.7 5.2L19.3 14.2M33.3 5.2L28.7 14.2'
            'M24 34.6V36.4M24 36.4C23.3 37.6 22 37.8 21.2 37.2M24 36.4C24.7 37.6 26 37.8 26.8 37.2'
            'M19.6 33.2L12.4 32.2M19.4 35L13 36.4M28.4 33.2L35.6 32.2M28.6 35L35 36.4'
        ),
        solid='M22.1 32.4Q24 31.7 25.9 32.4L24 34.7Z' + circle(12.6, 9.4, 1.1) + circle(35.4, 9.4, 1.1),
    ),
    'fox': dict(
        line=(
            'M7.5 27C7.5 20 14.5 15.5 24 15.5C33.5 15.5 40.5 20 40.5 27L41.5 33.5L38.4 32.6L38.6 36.6L34.8 34.8'
            'C31.5 35.5 28.6 36.4 26.6 38.6L24 42.2L21.4 38.6C19.4 36.4 16.5 35.5 13.2 34.8L9.4 36.6L9.6 32.6'
            'L6.5 33.5Z'
            'M9.5 21.1L8.6 3.6L20 15.8M38.5 21.1L39.4 3.6L28 15.8'
            'M12.4 27.2C14.4 24.4 19.6 24.6 21.4 27.8C19.2 29.8 14.6 29.6 12.4 27.2Z'
            'M35.6 27.2C33.6 24.4 28.4 24.6 26.6 27.8C28.8 29.8 33.4 29.6 35.6 27.2Z'
        ),
        thin=(
            'M11.6 17.4L11.2 8.6L17.2 14.6M36.4 17.4L36.8 8.6L30.8 14.6'
            'M18 32.4C20.4 33.4 22 35.4 22.8 37.6M30 32.4C27.6 33.4 26 35.4 25.2 37.6'
        ),
        solid=circle(24, 41.2, 1.9),
    ),
    'owl': dict(
        line=(
            'M8 28C8 23.5 9.2 20.6 11.4 18.6' + _crest[_crest.index('Q'):] +
            'C38.8 20.6 40 23.5 40 28C40 34 36.4 37.6 31.6 37.6C28.6 37.6 26.2 36.4 24 38.6'
            'C21.8 36.4 19.4 37.6 16.4 37.6C11.6 37.6 8 34 8 28Z'
            + ellipse(17, 27, 3.6, 2.8) + ellipse(31, 27, 3.6, 2.8)
        ),
        thin=circle(17, 27, 6.4) + circle(31, 27, 6.4) + 'M19.4 18.4Q21.6 16.6 24 18.6Q26.4 16.6 28.6 18.4',
        solid='M22 31.4C23.4 30.8 24.6 30.8 26 31.4C25.6 33.8 24.8 35.4 24 36.4C23.2 35.4 22.4 33.8 22 31.4Z',
    ),
    'stag': dict(
        line=(
            'M9 27.5C9 20 15.5 16 24 16C32.5 16 39 20 39 27.5C39 32 37 34.6 34 35.6C31 36.6 28.6 38.4 27 40.4'
            'C26 41.8 25 42.4 24 42.4C23 42.4 22 41.8 21 40.4C19.4 38.4 17 36.6 14 35.6C11 34.6 9 32 9 27.5Z'
            'M19.2 16.5C17.6 12.2 14.8 8.4 10.4 5.2M16.6 11.6C17.8 9 18 6.4 17.2 3.4M13.4 7.7C11.6 7.1 9.2 7.3 7.2 8.6'
            'M28.8 16.5C30.4 12.2 33.2 8.4 37.6 5.2M31.4 11.6C30.2 9 30 6.4 30.8 3.4M34.6 7.7C36.4 7.1 38.8 7.3 40.8 8.6'
            'M10.4 22C6.8 19.6 3.8 19.2 2 20.2C3.8 23.2 7 24.4 9.7 23.5'
            'M37.6 22C41.2 19.6 44.2 19.2 46 20.2C44.2 23.2 41 24.4 38.3 23.5'
            'M13.2 27.4C14.8 24.9 20 24.9 21.6 27.4C20 29.9 14.8 29.9 13.2 27.4Z'
            'M26.4 27.4C28 24.9 33.2 24.9 34.8 27.4C33.2 29.9 28 29.9 26.4 27.4Z'
        ),
        thin='',
        solid='M21.6 39C21.6 37.6 26.4 37.6 26.4 39C26.4 40.4 21.6 40.4 21.6 39Z',
    ),
    'lamb': dict(
        line=(
            'M8.4 28C6 26.4 5.8 22.4 8.8 21C8.4 17.4 12 15 15.4 16.2C16.6 12.8 21 11.6 24 13.6C27 11.6 31.4 12.8 32.6 16.2'
            'C36 15 39.6 17.4 39.2 21C42.2 22.4 42 26.4 39.6 28C39.4 33 36.4 36 32.4 36C29 36 27 35.6 25.4 37.8L24 39.6'
            'L22.6 37.8C21 35.6 19 36 15.6 36C11.6 36 8.6 33 8.4 28Z'
            'M8.5 28.6C5 28.4 2.4 31 2.6 35C5.8 35.4 8 34 9.3 31.9'
            'M39.5 28.6C43 28.4 45.6 31 45.4 35C42.2 35.4 40 34 38.7 31.9'
            'M12.8 29.4C14.4 27 19.4 27 21 29.4C19.4 31.8 14.4 31.8 12.8 29.4Z'
            'M27 29.4C28.6 27 33.6 27 35.2 29.4C33.6 31.8 28.6 31.8 27 29.4Z'
        ),
        thin=(
            'M10.6 24.6C12 23 14.2 23 15.4 24.4C16.8 22.8 19.4 22.8 20.6 24.2C22 22.6 26 22.6 27.4 24.2'
            'C28.6 22.8 31.2 22.8 32.6 24.4C33.8 23 36 23 37.4 24.6'
        ),
        solid='M22.2 33.6Q24 32.8 25.8 33.6L24 35.8Z',
    ),
}

# The site's four torn-tile clips (style.css), in 48ths.
TILTS = [
    [(1.44, 0), (48, 2.4), (46.08, 48), (0, 45.12)],
    [(0, 2.88), (46.56, 0), (48, 45.6), (1.92, 48)],
    [(0.96, 1.44), (48, 0), (47.04, 46.56), (0, 48)],
    [(0, 0), (48, 1.92), (46.56, 46.08), (1.44, 48)],
]
CHAMFER = 'M3.6 0H44.4L48 3.6V44.4L44.4 48H3.6L0 44.4V3.6Z'
FRAME = 'M4.9 2.5H43.1L45.5 4.9V43.1L43.1 45.5H4.9L2.5 43.1V4.9Z'
# The drawing sits a little inside the edge.
ART_BOX = '<g transform="translate(3 3) scale(0.875)">'


def poly(points):
    return 'M' + 'L'.join(f'{x:.2f} {y:.2f}' for x, y in points) + 'Z'


def pinked(teeth=7, depth=1.9):
    step = W / (2 * teeth)
    n = 2 * teeth
    points = [(i * step, 0 if i % 2 == 0 else depth) for i in range(n + 1)]
    points += [(W if i % 2 == 0 else W - depth, i * step) for i in range(1, n + 1)]
    points += [(W - i * step, W if i % 2 == 0 else W - depth) for i in range(1, n + 1)]
    points += [(0 if i % 2 == 0 else depth, W - i * step) for i in range(1, n)]
    return poly(points)


def damask(animal, tile=12):
    # The CSS damask's dots: radius 18 % of the centre-to-corner distance, 9 % of the corner-to-corner.
    r = tile * 0.18 * math.sqrt(2) / 2
    return (
        f'<pattern id="damask" width="{tile}" height="{tile}" patternUnits="userSpaceOnUse">'
        f'<rect width="{tile}" height="{tile}" fill="{GROUND[animal]}"/>'
        f'<circle cx="{tile / 2:g}" cy="{tile / 2:g}" r="{r:.2f}" fill="{DOT[animal]}"/>'
        f'<circle r="{r:.2f}" fill="{CORNER[animal]}"/><circle cx="{tile}" cy="{tile}" r="{r:.2f}" fill="{CORNER[animal]}"/>'
        '</pattern>'
    )


def strokes(d, colour, width):
    if not d:
        return ''
    return f'<path d="{d}" fill="none" stroke="{colour}" stroke-width="{width:g}" stroke-linecap="round" stroke-linejoin="round"/>'


def fill(d, colour):
    return f'<path d="{d}" fill="{colour}"/>' if d else ''


def face(animal, edge=None):
    art, ink = ART[animal], LINE[animal]
    out = ''
    if edge:
        out += strokes(art['line'], edge, LINE_WIDTH + 1.8) + strokes(art['thin'], edge, THIN_WIDTH + 1.4)
    out += fill(art['solid'], ink) + strokes(art['thin'], ink, THIN_WIDTH) + strokes(art['line'], ink, LINE_WIDTH)
    return ART_BOX + out + '</g>'


def icon(animal, style):
    head = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}" width="{W}" height="{W}">'
    if style == 'a':
        body = fill(poly(TILTS[ANIMALS.index(animal) % 4]), GROUND[animal]) + face(animal)
    elif style == 'b':
        body = '<defs>' + damask(animal) + '</defs>' + fill(pinked(), 'url(#damask)') + face(animal)
    else:
        gold = EDGE.get(animal, GOLD)
        body = (fill(CHAMFER, GROUND[animal]) + strokes(FRAME, LINE[animal], 2.2) + strokes(FRAME, gold, 1.0)
                + face(animal, gold))
    return head + body + '</svg>\n'


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for animal in ANIMALS:
        for style in STYLES:
            mask_id = f'{animal}_{style}'
            (OUT / f'{mask_id}.svg').write_text(icon(animal, style), encoding='utf-8', newline='\n')
            for view in VIEWS:
                Image.open(RENDERS / f'{mask_id}_{view}.png').save(OUT / f'{mask_id}_{view}.webp', 'WEBP', quality=90, method=6)
    print(f'wrote {len(ANIMALS) * len(STYLES)} icons and their views to {OUT.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
