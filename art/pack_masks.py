# Shrinks the mask models in src/client/assets/masks/: each glb's PNG atlas is rewritten as a lossless
# WebP (the same pixels, checked here, in about half the bytes), which three.js's GLTFLoader reads
# through the glTF extension EXT_texture_webp. Developer-only, plain Python with Pillow (no Blender),
# re-run by hand after every art/build_masks.py; a mask already packed is left alone:
#     python art/pack_masks.py
import io
import json
import struct
from pathlib import Path

from PIL import Image

MASKS = Path(__file__).resolve().parent.parent / 'src' / 'client' / 'assets' / 'masks'
JSON_CHUNK, BIN_CHUNK = 0x4E4F534A, 0x004E4942


def read(path):
    data = path.read_bytes()
    length = struct.unpack_from('<I', data, 12)[0]
    return json.loads(data[20:20 + length]), data[28 + length:]


def write(path, gltf, binary):
    text = json.dumps(gltf, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    chunks = struct.pack('<II', len(text), JSON_CHUNK) + text + struct.pack('<II', len(binary), BIN_CHUNK) + binary
    path.write_bytes(struct.pack('<4sII', b'glTF', 2, 12 + len(chunks)) + chunks)


def pack(path):
    gltf, binary = read(path)
    pictures = {image['bufferView']: image for image in gltf['images']}
    if all(image['mimeType'] == 'image/webp' for image in pictures.values()):
        return False
    packed = b''
    for index, view in enumerate(gltf['bufferViews']):
        start = view.get('byteOffset', 0)
        part = binary[start:start + view['byteLength']]
        if index in pictures:
            atlas = Image.open(io.BytesIO(part))
            webp = io.BytesIO()
            atlas.save(webp, 'WEBP', lossless=True, quality=100, method=6, exact=True)
            part = webp.getvalue()
            assert Image.open(io.BytesIO(part)).convert(atlas.mode).tobytes() == atlas.tobytes(), f'{path.name}: the WebP differs'
            pictures[index]['mimeType'] = 'image/webp'
        packed += b'\0' * (-len(packed) % 4)
        view['byteOffset'], view['byteLength'] = len(packed), len(part)
        packed += part
    packed += b'\0' * (-len(packed) % 4)
    gltf['buffers'][0]['byteLength'] = len(packed)
    for texture in gltf['textures']:
        texture['extensions'] = {'EXT_texture_webp': {'source': texture.pop('source')}}
    for key in ('extensionsUsed', 'extensionsRequired'):
        gltf[key] = sorted({*gltf.get(key, []), 'EXT_texture_webp'})
    write(path, gltf, packed)
    return True


if __name__ == '__main__':
    for glb in sorted(MASKS.glob('mask_*.glb')):
        before = glb.stat().st_size
        if pack(glb):
            print(f'{glb.name}: {before // 1024} KB -> {glb.stat().st_size // 1024} KB')
