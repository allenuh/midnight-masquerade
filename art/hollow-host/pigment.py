"""Bake the cut-paper paint and stylized illumination onto a packed atlas."""
import bpy
import numpy as np

# sRGB. Dark edge, midtone, lit planes, pale glints.
RAMPS = {
    'hood': '32101d 701f2c a73536 df584b',
    'wine': '240e18 49141f 80212c a33032',
    'garnet': '321019 571a28 912833 b74943',
    'scarlet': '631924 9f3036 c44440 f87858',
    'piping': '73232b b0443e d9604b ff9371',
    'seam': '100910 220e19 401923 582331',
    'mantle': '1c1420 392633 5b4142 836059',
    'fray': '281b24 49313b 72514e 9d7464',
    'edge': '0e0b12 1d1219 3b2127 6f4d44',
    'char': '130f1a 302330 49333c 714f46',
    'sleeve': '1a1220 392934 59403c 85614f',
    'ink': '09070c 16111a 2a1d2b 472d39',
    'claw': '140f19 291e29 4d3539 98685c',
    'bone': '714539 bd896c efc097 ffe6c2',
    'ivory': '916146 d8ad83 fbd5ae fff2cf',
    'ochre': '4b2b2c 906043 d3966c e8b887',
    'horn': '452924 946445 d7a373 ffe1a9',
    'tip': '2a1620 58372d 996046 bc8a63',
    'groove': '160c12 240f19 492429 734734',
    'earth': '2a151b 694034 a56849 bf865e',
    'shadow': '0e0b15 191322 211928 2e2437',
    'mist': '161220 211a29 30263b 423343',
    'wisp': '191421 281f31 3b2e43 534052',
    'void': '030207',
    'ember': 'a50822',
    'red': 'ff1833',
    'spark': 'fff3c9'
}
COLORS = {k: np.array([list(bytes.fromhex(rgb)) for rgb in v.split()]) for k, v in RAMPS.items()}
SIZE = 1024


def shade(normal, ink, center, floor):
    stops = COLORS[ink]
    if len(stops) == 1:
        return stops[0]
    x, y, z = normal
    light = .32 + .57*(z*.73-y*.64-x*.24) + .085*abs(x)
    # Cool rim along the planes facing the wings of the silhouette.
    rim = max(0, abs(x)*.89+y*.45-.65)*.9
    light += rim
    # Falloff under the lip and in the centre of the horn. +Z is up here.
    depth = floor-center[2]
    if ink in ('ivory', 'bone', 'ochre') and depth < 270:
        light -= .06+.12*abs(center[0])/85+max(0, 130-depth)*.005
    if ink == 'horn':
        light -= .07+max(0, depth-160)*.002
    if ink in ('hood', 'scarlet', 'wine') and depth < 280:
        light -= .06+max(0, depth-130)*.0012
    if ink in ('char', 'sleeve', 'ink', 'garnet', 'hood') and depth > 292:
        light -= max(0, 1-abs(depth-365)/100)*.20
    if ink == 'hood' and center[1] < -104:
        light += .04
    a = np.clip(light*3, 0, 2.999)
    i = int(a)
    return stops[i]+(a-i)*(stops[i+1]-stops[i])+rim*np.array([5, 14, 60])


def layout(parts, floor):
    # Pack one planar island per polygon in height order. Never share UVs
    # between facets, so all areas remain independently paintable in Blender.
    faces = []
    for obj, inks in parts:
        mesh = obj.data
        uv = mesh.uv_layers.new(name='Mask paint')
        points = np.array([tuple((v.co+obj.location)*400) for v in mesh.vertices])
        for face, ink in zip(mesh.polygons, inks, strict=True):
            p = points[list(face.vertices)]
            n = np.array(face.normal)
            local = np.delete(p, np.argmax(abs(n)), axis=1)
            local -= local.min(axis=0)
            if np.ptp(local[:, 1]) > np.ptp(local[:, 0]):
                local = local[:, ::-1]
            faces.append((uv, face, local, ink, shade(n, ink, p.mean(axis=0), floor)))
    faces.sort(key=lambda f: -f[2][:, 1].max())
    for scale in (.32, .30, .28, .26, .24, .22, .20, .18, .15):
        x = y = height = 0
        result = []
        for uv, face, coords, ink, rgb in faces:
            box = np.ceil(coords.max(axis=0)*scale).astype(int)+5
            w, h = box
            if x+w > SIZE:
                x = 0
                y += height
                height = 0
            if y+h > SIZE:
                break
            result.append((uv, face, coords*scale+np.array([x+2.5, y+2.5]), ink, rgb, x, y, w, h))
            height = max(height, h)
            x += w
        else:
            print('Brush scale:', scale, 'atlas rows:', y+height)
            return result
    raise RuntimeError('Increase atlas size')


def bake(parts, floor):
    tiles = layout(parts, floor)
    rng = np.random.default_rng(4017)
    y, x = np.mgrid[:SIZE, :SIZE]
    # Tiny square flecks interspersed with larger blocks of pigment.
    noise = rng.normal(0, .036, (SIZE, SIZE))
    noise += rng.normal(0, .045, (SIZE//2, SIZE//2))[y//2, x//2]
    noise += rng.normal(0, .037, (SIZE//4, SIZE//4))[y//4, x//4]
    noise += rng.choice([0, .15, -.12], (SIZE, SIZE), p=[.945, .027, .028])
    rgba = np.zeros((SIZE, SIZE, 4), np.float32)
    rgba[:, :, 3] = 1
    for uv, face, coords, ink, color, x, y, w, h in tiles:
        for index, xy in zip(face.loop_indices, coords, strict=True):
            uv.data[index].uv = xy/SIZE
        amount = 0 if len(COLORS[ink]) == 1 else (.45 if ink in ('bone', 'ivory', 'mist', 'wisp') else 1)
        paint = color*(1+amount*noise[y:y+h, x:x+w, None])
        rgba[y:y+h, x:x+w, :3] = np.clip(np.rint(paint)/255, 0, 1)
    img = bpy.data.images.new('B2 paint', width=SIZE, height=SIZE, alpha=False)
    img.pixels.foreach_set(rgba.ravel())
    img.update()
    img.filepath_raw = '//B2-paint.png'
    img.pack()
    mat = bpy.data.materials.new('Painted paper')
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    tex = nodes.new('ShaderNodeTexImage')
    tex.image = img
    tex.interpolation = 'Closest'
    tex.location = (-360, 0)
    emission = nodes.new('ShaderNodeEmission')
    output = nodes.new('ShaderNodeOutputMaterial')
    output.location = (220, 0)
    link = mat.node_tree.links.new
    link(tex.outputs['Color'], emission.inputs['Color'])
    link(emission.outputs[0], output.inputs['Surface'])
    for obj, _ in parts:
        obj.data.materials.append(mat)
