# Lays the masks' review renders (art/render_masks.py) out as sheets for picking one take per
# animal: art/masks/review/<animal>.png, a row per take (A, B, C) and a column per view, like the
# concept turnarounds, plus the game's own camera at its own size; and overview.png, all fifteen
# side by side. Developer-only: needs Pillow, re-run by hand after the renders:
#     python art/review_masks.py
# Titles are set in ransom-note letters cut from the UI's papers (src/client/style.css).
import json
import random
import struct
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mask_layout import ANIMALS, MASK_IDS, TITLES, UI, VARIANTS  # noqa: E402

ART = Path(__file__).resolve().parent
REVIEW = ART / 'masks' / 'review'
RENDERS = REVIEW / 'renders'
GLB_DIR = ART / 'masks' / 'glb'
FONTS = Path('C:/Windows/Fonts')
VIEWS = [('left_profile', 'LEFT PROFILE'), ('left_34', 'LEFT 3/4'), ('front', 'FRONT'), ('right_34', 'RIGHT 3/4'),
         ('right_profile', 'RIGHT PROFILE')]
CELL = (360, 440)
GAME_ZOOM = 3
FLOOR = '#231d29'
LABEL_W = 300
RANSOM_FACES = ['BOD_BLAR.TTF', 'ELEPHNT.TTF', 'SHOWG.TTF', 'ROCKEB.TTF', 'ALGER.TTF', 'STENCIL.TTF', 'COOPBL.TTF',
                'BERNHC.TTF', 'GOUDYSTO.TTF', 'BRITANIC.TTF']
PAPERS = [(UI['cream'], UI['ink']), (UI['paper'], UI['wine']), (UI['gold'], UI['ink']), (UI['wine'], UI['paper']),
          (UI['teal'], UI['paper']), (UI['pink'], UI['paper']), (UI['powder'], UI['ink']), (UI['orange'], UI['ink']),
          (UI['ink'], UI['gold'])]
BLURBS = {
    'a': ('follows the', 'concept sheet'),
    'b': ('paper collage,', 'ransom letters'),
    'c': ('gilded Venetian', 'half-mask'),
}


def face(name, size):
    return ImageFont.truetype(str(FONTS / name), size)


def ransom(text, height, seed):
    """`text` as a ransom note: each letter cut from a different paper, in a different face,
    pasted a little crooked. Returns an RGBA image `height` pixels tall."""
    rng = random.Random(seed)
    tiles = []
    for k, letter in enumerate(text):
        if letter == ' ':
            tiles.append(None)
            continue
        paper, ink = PAPERS[(k * 5 + seed) % len(PAPERS)]
        font = face(RANSOM_FACES[(k * 3 + seed) % len(RANSOM_FACES)], int(height * rng.uniform(0.62, 0.78)))
        probe = ImageDraw.Draw(Image.new('L', (1, 1)))
        left, top, right, bottom = probe.textbbox((0, 0), letter, font=font)
        w = max(right - left, int(height * 0.36)) + int(height * 0.26)
        h = int(height * rng.uniform(0.82, 0.94))
        tile = Image.new('RGBA', (w, h), paper)
        draw = ImageDraw.Draw(tile)
        draw.text(((w - (right - left)) / 2 - left, (h - (bottom - top)) / 2 - top), letter, font=font, fill=ink)
        draw.rectangle((0, 0, w - 1, h - 1), outline=UI['faded'])
        tiles.append(tile.rotate(rng.uniform(-7, 7), resample=Image.BICUBIC, expand=True))
    gap = int(height * 0.06)
    space = int(height * 0.3)
    width = sum(t.width + gap if t else space for t in tiles)
    out = Image.new('RGBA', (width, height + int(height * 0.2)), (0, 0, 0, 0))
    x = 0
    for tile in tiles:
        if tile is None:
            x += space
            continue
        out.alpha_composite(tile, (x, int((out.height - tile.height) / 2 + rng.uniform(-0.06, 0.06) * height)))
        x += tile.width + gap
    return out


def triangles(mask_id):
    """The triangle count of the exported mask, from its glb."""
    path = GLB_DIR / f'mask_{mask_id}.glb'
    if not path.exists():
        return None
    data = path.read_bytes()
    gltf = json.loads(data[20:20 + struct.unpack_from('<I', data, 12)[0]])
    return sum(gltf['accessors'][p['indices']]['count'] // 3 for m in gltf['meshes'] for p in m['primitives'])


def cell(mask_id, view):
    image = Image.open(RENDERS / f'{mask_id}_{view}.png').convert('RGBA')
    out = Image.new('RGBA', CELL, UI['paper'])
    out.alpha_composite(image, ((CELL[0] - image.width) // 2, (CELL[1] - image.height) // 2))
    return out


def game_cell(mask_id):
    image = Image.open(RENDERS / f'{mask_id}_game.png').convert('RGBA')
    image = image.resize((image.width * GAME_ZOOM, image.height * GAME_ZOOM), Image.NEAREST)
    out = Image.new('RGBA', CELL, FLOOR)
    out.alpha_composite(image, ((CELL[0] - image.width) // 2, (CELL[1] - image.height) // 2 + 10))
    return out


def sheet(animal):
    pad, top = 40, 250
    columns = len(VIEWS) + 1
    width = LABEL_W + columns * CELL[0] + (columns - 1) * 8 + pad * 2
    height = top + 50 + 3 * CELL[1] + 2 * 16 + pad + 60
    out = Image.new('RGBA', (width, height), UI['cream'])
    draw = ImageDraw.Draw(out)
    draw.rectangle((10, 10, width - 11, height - 11), outline=UI['wine'], width=4)
    title = ransom(TITLES[animal].upper(), 130, seed=ANIMALS.index(animal) * 7 + 3)
    out.alpha_composite(title, (pad, 40))
    small = face('courbd.ttf', 26)
    tiny = face('courbd.ttf', 20)
    draw.text((pad + title.width + 40, 92), 'masquerade mask: three takes, pick one', font=small, fill=UI['faded'])
    x0, y0 = pad + LABEL_W, top
    for k, (_, label) in enumerate(VIEWS + [('game', 'IN GAME')]):
        cx = x0 + k * (CELL[0] + 8) + CELL[0] / 2
        box = draw.textbbox((0, 0), label, font=small)
        draw.text((cx - (box[2] - box[0]) / 2, y0), label, font=small, fill=UI['ink'])
    for r, variant in enumerate(VARIANTS):
        mask_id = f'{animal}_{variant}'
        y = y0 + 50 + r * (CELL[1] + 16)
        tag = ransom(variant.upper(), 110, seed=ANIMALS.index(animal) * 11 + r * 5 + 1)
        out.alpha_composite(tag, (pad + 10, y + 40))
        draw.text((pad + 10, y + 190), VARIANTS[variant].upper(), font=small, fill=UI['wine'])
        for k, line in enumerate(BLURBS[variant]):
            draw.text((pad + 10, y + 228 + 26 * k), line, font=tiny, fill=UI['faded'])
        tris = triangles(mask_id)
        if tris:
            draw.text((pad + 10, y + 290), f'{tris:,} triangles', font=tiny, fill=UI['faded'])
        for k, (view, _) in enumerate(VIEWS):
            out.alpha_composite(cell(mask_id, view), (x0 + k * (CELL[0] + 8), y))
        out.alpha_composite(game_cell(mask_id), (x0 + len(VIEWS) * (CELL[0] + 8), y))
    note = ('IN GAME: the game camera (71.6 deg down) at true size on a 1080p screen, enlarged 3x. '
            'Hunter shown in its own-player colour.')
    draw.text((x0, height - pad - 30), note, font=tiny, fill=UI['faded'])
    return out.convert('RGB')


def overview():
    pad, top = 40, 230
    width = LABEL_W + len(ANIMALS) * (CELL[0] + 8) + pad * 2
    height = top + 50 + 3 * (CELL[1] + 16) + pad
    out = Image.new('RGBA', (width, height), UI['cream'])
    draw = ImageDraw.Draw(out)
    draw.rectangle((10, 10, width - 11, height - 11), outline=UI['wine'], width=4)
    out.alpha_composite(ransom('THE MASKS', 130, seed=5), (pad, 40))
    small = face('courbd.ttf', 26)
    x0, y0 = pad + LABEL_W, top
    for k, animal in enumerate(ANIMALS):
        label = TITLES[animal].upper()
        cx = x0 + k * (CELL[0] + 8) + CELL[0] / 2
        box = draw.textbbox((0, 0), label, font=small)
        draw.text((cx - (box[2] - box[0]) / 2, y0), label, font=small, fill=UI['ink'])
    for r, variant in enumerate(VARIANTS):
        y = y0 + 50 + r * (CELL[1] + 16)
        out.alpha_composite(ransom(variant.upper(), 110, seed=r * 5 + 1), (pad + 10, y + 40))
        draw.text((pad + 10, y + 190), VARIANTS[variant].upper(), font=small, fill=UI['wine'])
        for k, animal in enumerate(ANIMALS):
            out.alpha_composite(cell(f'{animal}_{variant}', 'left_34'), (x0 + k * (CELL[0] + 8), y))
    return out.convert('RGB')


if __name__ == '__main__':
    missing = [i for i in MASK_IDS if not (RENDERS / f'{i}_front.png').exists()]
    if missing:
        raise SystemExit(f'no renders for {missing}: run art/render_masks.py first')
    for animal in ANIMALS:
        sheet(animal).save(REVIEW / f'{animal}.png', optimize=True)
        print('MASK sheet', animal)
    overview().save(REVIEW / 'overview.png', optimize=True)
    print('MASK sheet overview')
