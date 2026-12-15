# Builds the masquerade masks from scratch into art/masks.blend and exports each as its own glb in
# src/client/assets/masks/, where the game loads them. Developer-only, re-run by hand after changing
# a shape here or in mask_layout.py, or the atlases (paint them first with art/paint_masks.py):
#     blender -b --factory-startup --python art/build_masks.py
# then shrink the files with python art/pack_masks.py.
# Every mask is built on the Hunter it is made for: src/client/assets/hunter.glb is imported (and
# kept in the .blend, unexported, for the review renders), the head and eyes are measured, and each
# mask's shell is the head's own surface pushed out a little, so it fits whatever the head's shape.
# Masks are exported in the Hunter's model space (glTF: Y up, facing +Z, the head about 0.5 across),
# so a mask added as a child of the Hunter's model sits on its head with no transform of its own.
#
# A mask is one mesh with one material, `Mask`: unlit, like the Hunter's body, its colour all
# emission from its 256 x 256 atlas (art/masks/atlas/mask_<id>.png), sampled unfiltered. It is made
# of a shell, the rim round its edge and eye holes, and the parts that stand off it (ears,
# antlers, beaks, ribbons...). The shell is a triangulation of its outline on the map of the head
# (mask_layout.py) with points spread evenly over the head inside it, each pushed out from the
# middle of the head to the head's surface (or the eyes', which sit proud of it) plus an offset.
# The eye holes are cut round the Hunter's own eyes, which show through.
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mask_layout import (  # noqa: E402
    EAR_WIDTHS, EYE_OUTLINE, HEAD_CENTER, LEAF, MASK_IDS, PARTS, angles, direction, eye_hole, from_map, inside,
    map_scale, outline, region_uv, shell_uv, to_map,
)

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'art'
ATLAS_DIR = ART / 'masks' / 'atlas'
GLB_DIR = ROOT / 'src' / 'client' / 'assets' / 'masks'
BLEND = ART / 'masks.blend'
HUNTER = ROOT / 'src' / 'client' / 'assets' / 'hunter.glb'
CENTER = Vector(HEAD_CENTER)
# Triangles per mask; the build fails outside this.
BUDGET = (300, 1300)
# Every point of a shell must clear the head (and the eyes) by this much, in model units.
CLEARANCE = 0.004
# Where each mask stands in the .blend for browsing, after export: columns by animal, rows by take.
SHOWCASE_STEP = 1.1
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
# glTF's axes to Blender's: (x, y, z) -> (x, -z, y).
GLTF_TO_BLENDER = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def ramp(x, a, b):
    """0 at a, 1 at b, smoothly between (a may be above b)."""
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


# ---------- The Hunter ----------

def import_hunter():
    """hunter.glb in its rest pose as the game draws it, in a collection of its own. Blender's
    importer places the parts parented to bones off by their bones' lengths, so every part is
    placed again from the file's own node transforms, unparented, and the rigs are dropped."""
    import json
    import struct
    collection = bpy.data.collections.new('Hunter')
    bpy.context.scene.collection.children.link(collection)
    layer = bpy.context.view_layer.layer_collection.children['Hunter']
    bpy.context.view_layer.active_layer_collection = layer
    bpy.ops.import_scene.gltf(filepath=str(HUNTER))
    data = HUNTER.read_bytes()
    nodes = json.loads(data[20:20 + struct.unpack_from('<I', data, 12)[0]])['nodes']
    parent = {child: i for i, node in enumerate(nodes) for child in node.get('children', [])}

    def local(node):
        q = node.get('rotation', [0, 0, 0, 1])
        return (Matrix.Translation(node.get('translation', [0, 0, 0]))
                @ Quaternion((q[3], q[0], q[1], q[2])).to_matrix().to_4x4()
                @ Matrix.Diagonal((*node.get('scale', [1, 1, 1]), 1)))

    for i, node in enumerate(nodes):
        if 'mesh' not in node:
            continue
        matrix = local(node)
        j = i
        while j in parent:
            j = parent[j]
            matrix = local(nodes[j]) @ matrix
        obj = bpy.data.objects[node['name']]
        obj.parent = None
        obj.matrix_world = GLTF_TO_BLENDER @ matrix @ GLTF_TO_BLENDER.inverted()
    for obj in list(bpy.data.objects):
        if obj.type != 'MESH' or not obj.data.materials:
            bpy.data.objects.remove(obj)
    for obj in collection.objects:
        obj.name = 'Hunter.' + obj.name
    bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection
    bpy.context.view_layer.update()
    return collection


class Surface:
    """The head and eyes, for rays from the middle of the head."""

    def __init__(self, head, eyes):
        self.head = self._tree(head)
        self.eyes = self._tree(eyes)
        self.eye_mesh = eyes

    @staticmethod
    def _tree(obj):
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bm.transform(obj.matrix_world)
        tree = BVHTree.FromBMesh(bm)
        bm.free()
        return tree

    def radius(self, d):
        """How far the head (or an eye, where one sits proud of it) is along unit direction d."""
        hit = self.head.ray_cast(CENTER, d)
        reach = hit[3] if hit[0] is not None else 0.25
        eye = self.eyes.ray_cast(CENTER, d)
        if eye[0] is not None:
            reach = max(reach, eye[3])
        return reach

    def normal(self, d):
        hit = self.head.ray_cast(CENTER, d)
        return hit[1] if hit[0] is not None else d


def check_hunter(surface, head):
    """The head's middle and the eye outline in mask_layout.py must still match hunter.glb."""
    corners = [head.matrix_world @ Vector(c) for c in head.bound_box]
    middle = sum(corners, Vector()) / 8
    assert (middle - CENTER).length < 2e-3, f'the head has moved: its middle is {tuple(middle)}'
    bm = bmesh.new()
    bm.from_mesh(surface.eye_mesh.data)
    bm.transform(surface.eye_mesh.matrix_world)
    measured = [angles(*(v.co - CENTER)) for v in bm.verts if v.is_boundary and v.co.x > 0]
    bm.free()
    for key in (0, 1):
        stored = [p[key] for p in EYE_OUTLINE]
        got = [p[key] for p in measured]
        assert abs(min(stored) - min(got)) < 0.6 and abs(max(stored) - max(got)) < 0.6, \
            'the Hunter\'s eyes have changed: measure EYE_OUTLINE again'


# ---------- Building meshes ----------

class Part:
    """A mesh being built: a bmesh with one UV layer."""

    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')

    def vert(self, co):
        return self.bm.verts.new(co)

    def face(self, verts, uvs, smooth=False):
        face = self.bm.faces.new(verts)
        for loop, uv in zip(face.loops, uvs):
            loop[self.uv].uv = uv
        face.smooth = smooth
        return face

    def oriented(self, verts, uvs, outward, smooth=False):
        """A face wound so its normal points along `outward`."""
        a, b, c = (v.co for v in verts[:3])
        if (b - a).cross(c - a).dot(outward) < 0:
            verts, uvs = verts[::-1], uvs[::-1]
        return self.face(verts, uvs, smooth)


class Head:
    """Where things sit on the head: points on the head's surface or on a mask's shell."""

    def __init__(self, surface):
        self.surface = surface

    def point(self, lam, th, lift=0.0):
        """The point `lift` off the head's surface at (lam, th)."""
        d = Vector(direction(lam, th))
        return CENTER + d * (self.surface.radius(d) + lift)

    def frame(self, lam, th):
        """Unit vectors at (lam, th): out of the head, up toward the crown, round toward +lam."""
        d = Vector(direction(lam, th))
        out = self.surface.normal(d).normalized()
        east = Vector((math.cos(math.radians(lam)), math.sin(math.radians(lam)), 0))
        up = out.cross(east).normalized()
        if up.z < 0:
            up = -up
        return out, up, up.cross(out).normalized()


def interior_points(loop, holes, spacing):
    """Map points spread evenly over the head (about `spacing` degrees apart) inside `loop` and
    outside `holes` (map loops), kept clear of their edges."""
    count = int(4 * math.pi / (math.radians(spacing) ** 2 * 0.866))
    golden = math.pi * (3 - math.sqrt(5))
    edges = [(a, b) for ring in [loop, *holes] for a, b in zip(ring, ring[1:] + ring[:1])]
    points = []
    for i in range(count):
        z = 1 - 2 * (i + 0.5) / count
        r = math.sqrt(1 - z * z)
        lam, th = angles(r * math.cos(i * golden), r * math.sin(i * golden), z)
        p = to_map(lam, th)
        if not inside(p, loop) or any(inside(p, hole) for hole in holes):
            continue
        reach = min(_segment_distance(p, a, b) for a, b in edges) / map_scale(th)
        if reach > 0.55 * spacing:
            points.append(p)
    return points


def _segment_distance(p, a, b):
    ax, ay = b[0] - a[0], b[1] - a[1]
    t = max(0.0, min(1.0, ((p[0] - a[0]) * ax + (p[1] - a[1]) * ay) / (ax * ax + ay * ay or 1)))
    return math.hypot(p[0] - a[0] - ax * t, p[1] - a[1] - ay * t)


def shell(part, head, mask_id, look):
    """The mask's shell and its rims. Returns its boundary loops as lists of 3D points (the
    outline first, then the two eye holes) and the shell's smallest clearance over the head."""
    loop = outline(mask_id)
    holes = [eye_hole(mask_id, side) for side in (1, -1)]
    outer = [to_map(lam, th) for lam, th, _ in loop]
    hole_maps = [[to_map(lam, th) for lam, th in hole] for hole in holes]
    inner = interior_points(outer, hole_maps, look['spacing'])
    coords = [Vector(p) for p in outer + hole_maps[0] + hole_maps[1] + inner]
    rings, start = [], 0
    for ring in (outer, *hole_maps):
        rings.append(list(range(start, start + len(ring))))
        start += len(ring)
    flare = {i: loop[i][2] for i in range(len(loop))}
    out_coords, _, faces, orig_verts, _, _ = delaunay_2d_cdt(coords, [], rings, 2, 1e-9, True)
    offset = look['offset']
    bulge = look.get('bulge')
    verts, radial = [], []
    for i, co in enumerate(out_coords):
        lam, th = from_map(co.x, co.y)
        d = Vector(direction(lam, th))
        source = orig_verts[i][0] if orig_verts[i] else None
        lift = offset + (bulge(lam, th) if bulge else 0.0) + flare.get(source, 0.0)
        surface = head.surface.radius(d)
        verts.append(part.vert(CENTER + d * (surface + lift)))
        radial.append((d, surface, surface + lift, lam, th))
    relax(head, faces, verts, radial)
    smooth = look.get('smooth', True)
    for face in faces:
        corners = [verts[i] for i in face]
        uvs = [shell_uv(radial[i][3], radial[i][4]) for i in face]
        middle = sum((v.co for v in corners), Vector()) / 3
        part.oriented(corners, uvs, middle - CENTER, smooth)
    index_of = {orig[0]: i for i, orig in enumerate(orig_verts) if orig}
    boundaries = []
    for ring in rings:
        ids = [index_of[i] for i in ring]
        rim(part, verts, radial, ids, look)
        boundaries.append([verts[i].co.copy() for i in ids])
    return boundaries, fit_clearance(head, part, verts)


def gap(head, p):
    """How far point p stands off the head (or an eye), along the ray from the head's middle."""
    d = (p - CENTER).normalized()
    return (p - CENTER).length - head.surface.radius(d)


def relax(head, faces, verts, radial, margin=0.0015, passes=12):
    """Lifts the corners of every face whose flat middle or edges sag nearer the head than
    CLEARANCE (big faces on the wide sides of the egg do), until none does."""
    for _ in range(passes):
        lifts = {}
        for face in faces:
            corners = [verts[i].co for i in face]
            samples = [sum(corners, Vector()) / len(corners)]
            samples += [(a + b) / 2 for a, b in zip(corners, corners[1:] + corners[:1])]
            low = min(gap(head, p) for p in samples)
            if low < CLEARANCE + margin / 2:
                for i in face:
                    lifts[i] = max(lifts.get(i, 0.0), CLEARANCE + margin - low)
        if not lifts:
            return
        for i, lift in lifts.items():
            d, surface, reach, lam, th = radial[i]
            radial[i] = (d, surface, reach + lift, lam, th)
            verts[i].co = CENTER + d * (reach + lift)


def rim(part, verts, radial, ids, look):
    """The mask's thickness along one boundary loop: a band from the shell's edge in toward the
    head, at most look['rim'] deep, wound to face away from the shell beside it."""
    depth = look.get('rim', 0.02)
    inner = []
    for i in ids:
        d, surface, reach, _, _ = radial[i]
        inner.append(part.vert(CENTER + d * max(surface + 0.003, reach - depth)))
    total = sum((verts[a].co - verts[b].co).length for a, b in zip(ids, ids[1:] + ids[:1]))
    walked = 0.0
    for k in range(len(ids)):
        a, b = ids[k], ids[(k + 1) % len(ids)]
        step = (verts[a].co - verts[b].co).length
        u0, u1 = walked / total, (walked + step) / total
        walked += step
        edge = part.bm.edges.get((verts[a], verts[b]))
        beside = edge.link_faces[0].calc_center_median() if edge and edge.link_faces else CENTER
        middle = (verts[a].co + verts[b].co) / 2
        away = middle - beside
        corners = [verts[a], verts[b], inner[(k + 1) % len(ids)], inner[k]]
        uvs = [region_uv('EDGE', u0, 1), region_uv('EDGE', u1, 1), region_uv('EDGE', u1, 0), region_uv('EDGE', u0, 0)]
        part.oriented(corners, uvs, away)


def fit_clearance(head, part, verts):
    """The smallest gap between the shell and the head (or eyes), over the shell's corners, edge
    middles and face middles."""
    shell_verts = set(verts)
    samples = [v.co for v in verts]
    for face in part.bm.faces:
        if all(v in shell_verts for v in face.verts):
            samples.append(face.calc_center_median())
            samples += [(e.verts[0].co + e.verts[1].co) / 2 for e in face.edges]
    return min(gap(head, p) for p in samples)


def oriented_frame(toward, facing):
    """Unit axes (X, Y, Z) with Y along `toward` and Z as close to `facing` as it can be."""
    y = Vector(toward).normalized()
    f = Vector(facing)
    z = (f - f.dot(y) * y).normalized()
    return y.cross(z), y, z


def ear(part, head, side, at, toward, facing, length, width, widths, regions, cup=0.25, thick=0.02,
        bend=0.0, jag=0.0, sink=0.02, smooth=False):
    """A leaf-shaped ear rooted at (lam, th) = `at` on the side `side` (1 the Hunter's left),
    running along `toward` with its front facing `facing` (both given for the left side and
    mirrored for the right). `widths` are its half-widths, as shares of width / 2, from root to
    tip at evenly spaced stations (the last 0, the tip). The front is hollowed by `cup`, the back
    `thick` behind it, the tip curled back by `bend`; `jag` serrates the edge. Returns the ear's
    local-to-world function (x across, t from root to tip, z out of its front)."""
    lam, th = at
    out, _, _ = head.frame(side * lam, th)
    root = head.point(side * lam, th, 0.012) - out * sink
    ax, ay, az = oriented_frame((side * toward[0], toward[1], toward[2]), (side * facing[0], facing[1], facing[2]))

    def local(x, t, z):
        z -= bend * t * t * length
        return root + ax * x + ay * (t * length) + az * z

    n = len(widths)
    front_region, back_region = regions
    rows = []
    for i, w in enumerate(widths):
        t = i / (n - 1)
        if jag and 0 < i < n - 1:
            w *= 1 + jag if i % 2 else 1 - jag * 0.6
        half = w * width / 2
        cupped = -cup * half
        if half == 0:
            tip = part.vert(local(0, t, 0))
            rows.append((tip, tip, tip, tip, t, 0))
            continue
        rows.append((part.vert(local(-half, t, 0)), part.vert(local(0, t, cupped)),
                     part.vert(local(half, t, 0)), part.vert(local(0, t, cupped - thick * (1 - 0.7 * t))), t, half))

    def fuv(region, x, t, back=False):
        u = 0.5 + side * x / width * (-1 if back else 1)
        return region_uv(region, u, t)

    for (l0, s0, r0, b0, t0, h0), (l1, s1, r1, b1, t1, h1) in zip(rows, rows[1:]):
        if h1 == 0:
            tip = l1
            part.face([l0, s0, tip], [fuv(front_region, -h0, t0), fuv(front_region, 0, t0), fuv(front_region, 0, t1)], smooth)
            part.face([s0, r0, tip], [fuv(front_region, 0, t0), fuv(front_region, h0, t0), fuv(front_region, 0, t1)], smooth)
            part.face([tip, b0, l0], [fuv(back_region, 0, t1, True), fuv(back_region, 0, t0, True), fuv(back_region, -h0, t0, True)], smooth)
            part.face([tip, r0, b0], [fuv(back_region, 0, t1, True), fuv(back_region, h0, t0, True), fuv(back_region, 0, t0, True)], smooth)
            continue
        part.face([l0, s0, s1, l1], [fuv(front_region, -h0, t0), fuv(front_region, 0, t0), fuv(front_region, 0, t1), fuv(front_region, -h1, t1)], smooth)
        part.face([s0, r0, r1, s1], [fuv(front_region, 0, t0), fuv(front_region, h0, t0), fuv(front_region, h1, t1), fuv(front_region, 0, t1)], smooth)
        part.face([l1, b1, b0, l0], [fuv(back_region, -h1, t1, True), fuv(back_region, 0, t1, True), fuv(back_region, 0, t0, True), fuv(back_region, -h0, t0, True)], smooth)
        part.face([b1, r1, r0, b0], [fuv(back_region, 0, t1, True), fuv(back_region, h1, t1, True), fuv(back_region, h0, t0, True), fuv(back_region, 0, t0, True)], smooth)
    return local


def blob(part, centre, axes, region, segments=6, rings=4, smooth=True, squash_uv=1.0):
    """An ellipsoid round `centre` with semi-axes `axes` (three vectors, the second its poles'),
    its texture wrapped round it: u round, v from the bottom pole to the top."""
    a, b, c = axes
    top = part.vert(centre + b)
    bottom = part.vert(centre - b)
    ring_verts = []
    for k in range(1, rings):
        phi = -math.pi / 2 + math.pi * k / rings
        ring = []
        for j in range(segments):
            psi = 2 * math.pi * j / segments
            ring.append(part.vert(centre + a * (math.cos(phi) * math.cos(psi)) + c * (math.cos(phi) * math.sin(psi)) + b * math.sin(phi)))
        ring_verts.append(ring)

    def uv(j, k):
        return region_uv(region, j / segments, (k / rings - 0.5) * squash_uv + 0.5)

    for j in range(segments):
        j1 = (j + 1) % segments
        part.oriented([bottom, ring_verts[0][j], ring_verts[0][j1]], [uv(j + 0.5, 0), uv(j, 1), uv(j + 1, 1)],
                      (ring_verts[0][j].co + ring_verts[0][j1].co) / 2 - centre, smooth)
        part.oriented([top, ring_verts[-1][j1], ring_verts[-1][j]], [uv(j + 0.5, rings), uv(j + 1, rings - 1), uv(j, rings - 1)],
                      (ring_verts[-1][j].co + ring_verts[-1][j1].co) / 2 - centre, smooth)
        for k in range(rings - 2):
            quad = [ring_verts[k][j], ring_verts[k][j1], ring_verts[k + 1][j1], ring_verts[k + 1][j]]
            middle = sum((v.co for v in quad), Vector()) / 4
            part.oriented(quad, [uv(j, k + 1), uv(j + 1, k + 1), uv(j + 1, k + 2), uv(j, k + 2)], middle - centre, smooth)


def tube(part, points, radii, region, sides=5, v_from=0.0, v_to=1.0, tip=True, smooth=False, u_from=0.0, u_to=1.0):
    """A tube along `points` (its start left open, to be buried), tapering through `radii`,
    closed to a point at the end when `tip`. Texture: u round it, v along it from v_from to v_to."""
    lengths = [0.0]
    for a, b in zip(points, points[1:]):
        lengths.append(lengths[-1] + (b - a).length)
    total = lengths[-1]
    tangent = (points[1] - points[0]).normalized()
    normal = tangent.orthogonal().normalized()
    rings = []
    last = len(points) - 1
    for i, p in enumerate(points):
        if i == last and tip:
            rings.append([part.vert(p)])
            continue
        t_next = (points[min(i + 1, last)] - points[max(i - 1, 0)]).normalized()
        # Carry the normal along the path (parallel transport), so the tube does not twist.
        normal = (normal - t_next * normal.dot(t_next)).normalized()
        binormal = t_next.cross(normal)
        rings.append([part.vert(p + (normal * math.cos(2 * math.pi * s / sides) + binormal * math.sin(2 * math.pi * s / sides)) * radii[i])
                      for s in range(sides)])
    vs = [v_from + (v_to - v_from) * length / total for length in lengths]

    def uv(s, i):
        return region_uv(region, u_from + (u_to - u_from) * s / sides, vs[i])

    for i in range(last):
        a, b = rings[i], rings[i + 1]
        for s in range(sides):
            s1 = (s + 1) % sides
            out = (a[s].co + a[s1].co) / 2 - points[i]
            if len(b) == 1:
                part.oriented([a[s], a[s1], b[0]], [uv(s, i), uv(s + 1, i), uv(s + 0.5, i + 1)], out, smooth)
            else:
                part.oriented([a[s], a[s1], b[s1], b[s]], [uv(s, i), uv(s + 1, i), uv(s + 1, i + 1), uv(s, i + 1)], out, smooth)


def loop_tube(part, points, radius, region, sides=4, smooth=True):
    """A closed tube round the loop `points` (a raised bead along an edge)."""
    n = len(points)
    rings = []
    middle = sum(points, Vector()) / n
    for i, p in enumerate(points):
        tangent = (points[(i + 1) % n] - points[i - 1]).normalized()
        out = (p - CENTER).normalized()
        side = tangent.cross(out).normalized()
        rings.append([part.vert(p + (out * math.cos(2 * math.pi * s / sides) + side * math.sin(2 * math.pi * s / sides)) * radius)
                      for s in range(sides)])
    for i in range(n):
        a, b = rings[i], rings[(i + 1) % n]
        for s in range(sides):
            s1 = (s + 1) % sides
            quad = [a[s], a[s1], b[s1], b[s]]
            centre = (points[i] + points[(i + 1) % n]) / 2
            out = sum((v.co for v in quad), Vector()) / 4 - centre
            part.oriented(quad, [region_uv(region, s / sides, i / n), region_uv(region, (s + 1) / sides, i / n),
                                 region_uv(region, (s + 1) / sides, (i + 1) / n), region_uv(region, s / sides, (i + 1) / n)], out, smooth)
    return middle


def card(part, base, toward, facing, length, width, region, widths=(0.5, 0.95, 1.0, 0.7, 0.0), fold=0.3,
         bend=0.0, smooth=False, u_flip=False):
    """A thin leaf or feather standing off a surface: one sheet (the material is two-sided) with a
    crease down its middle raised by `fold`, curling back by `bend`. Texture: u across, v root to tip."""
    ax, ay, az = oriented_frame(toward, facing)
    n = len(widths)
    rows = []
    for i, w in enumerate(widths):
        t = i / (n - 1)
        half = w * width / 2
        z = -bend * t * t * length
        spine = part.vert(base + ay * (t * length) + az * (z + fold * half))
        if half == 0:
            rows.append((spine, spine, spine, t, 0))
            continue
        rows.append((part.vert(base + ay * (t * length) + az * z - ax * half), spine,
                     part.vert(base + ay * (t * length) + az * z + ax * half), t, half))

    def uv(x, t):
        u = 0.5 + x / width
        return region_uv(region, 1 - u if u_flip else u, t)

    for (l0, s0, r0, t0, h0), (l1, s1, r1, t1, h1) in zip(rows, rows[1:]):
        if h1 == 0:
            part.face([l0, s0, s1], [uv(-h0, t0), uv(0, t0), uv(0, t1)], smooth)
            part.face([s0, r0, s1], [uv(0, t0), uv(h0, t0), uv(0, t1)], smooth)
        else:
            part.face([l0, s0, s1, l1], [uv(-h0, t0), uv(0, t0), uv(0, t1), uv(-h1, t1)], smooth)
            part.face([s0, r0, r1, s1], [uv(0, t0), uv(h0, t0), uv(h1, t1), uv(0, t1)], smooth)


def slab(part, shape, origin, axes, thickness, front, back, edge='EDGE'):
    """A flat cut-out of card: the outline `shape` ((x, y) points, anticlockwise) on the plane of
    axes (X, Y) at `origin`, `thickness` deep along Z, its front and back textured from regions
    `front` and `back` (the back mirrored) and its cut edge from `edge`."""
    ax, ay, az = axes
    xs, ys = [p[0] for p in shape], [p[1] for p in shape]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    tris = delaunay_2d_cdt([Vector(p) for p in shape], [], [list(range(len(shape)))], 2, 1e-9, True)
    co2, _, faces, orig, _, _ = tris
    fronts, backs = [], []
    for co in co2:
        p = origin + ax * co.x + ay * co.y
        fronts.append(part.vert(p + az * thickness / 2))
        backs.append(part.vert(p - az * thickness / 2))

    def fuv(region, co, mirror=False):
        u = (co.x - x0) / (x1 - x0)
        return region_uv(region, 1 - u if mirror else u, (co.y - y0) / (y1 - y0))

    for face in faces:
        part.oriented([fronts[i] for i in face], [fuv(front, co2[i]) for i in face], az)
        part.oriented([backs[i] for i in face], [fuv(back, co2[i], True) for i in face], -az)
    index_of = {o[0]: i for i, o in enumerate(orig) if o}
    ring = [index_of[i] for i in range(len(shape))]
    for k in range(len(ring)):
        a, b = ring[k], ring[(k + 1) % len(ring)]
        mid = (fronts[a].co + fronts[b].co) / 2 - az * thickness / 2
        centre = origin + ax * ((x0 + x1) / 2) + ay * ((y0 + y1) / 2)
        part.oriented([fronts[a], fronts[b], backs[b], backs[a]],
                      [region_uv(edge, k / len(ring), 1), region_uv(edge, (k + 1) / len(ring), 1),
                       region_uv(edge, (k + 1) / len(ring), 0), region_uv(edge, k / len(ring), 0)], mid - centre)


def strip(part, centres, across, widths, region, out, smooth=True):
    """A ribbon through `centres`, `widths[i]` wide along unit vectors `across[i]`, facing `out[i]`.
    Texture: u across, v along."""
    total = sum((b - a).length for a, b in zip(centres, centres[1:]))
    walked, prev = 0.0, None
    for i, c in enumerate(centres):
        if i:
            walked += (c - centres[i - 1]).length
        left = part.vert(c - across[i] * widths[i] / 2)
        right = part.vert(c + across[i] * widths[i] / 2)
        if prev:
            pl, pr, pv = prev
            v = walked / total
            part.oriented([pl, pr, right, left], [region_uv(region, 0, pv), region_uv(region, 1, pv), region_uv(region, 1, v), region_uv(region, 0, v)],
                          out[i], smooth)
        prev = (left, right, walked / total)


# ---------- The masks ----------

def bulge_owl(lam, th):
    """A snowy owl's plumage stands up round its face: puffed over the crown and out at the sides,
    flatter round the eyes."""
    crown = 0.03 * ramp(th, 100, 45)
    sides = 0.022 * ramp(abs(lam), 35, 95) * ramp(th, 125, 85)
    return crown + sides


def bulge_lamb(lam, th):
    """Wool: lumps over the crown, sides and back; the face below the brow stays smooth."""
    brow = 62 + 34 * ramp(abs(lam), 20, 75)
    if th > brow + 4 and abs(lam) < 75:
        return 0.004
    lift = 0.018
    for k in range(26):
        # Lumps scattered evenly over the head (a golden-angle spiral), fixed so it builds the same.
        z = 1 - 2 * (k + 0.5) / 26
        r = math.sqrt(1 - z * z)
        cl, ct = angles(r * math.cos(k * 2.39996), r * math.sin(k * 2.39996), z)
        if ct > 125:
            continue
        cos_dist = (math.cos(math.radians(th)) * math.cos(math.radians(ct))
                    + math.sin(math.radians(th)) * math.sin(math.radians(ct)) * math.cos(math.radians(lam - cl)))
        dist = math.degrees(math.acos(max(-1, min(1, cos_dist))))
        if dist < 24:
            lift = max(lift, 0.018 + 0.034 * math.cos(dist / 24 * math.pi / 2) ** 2)
    return lift * ramp(th, brow + 6, brow - 6) if abs(lam) < 75 else lift


def bulge_brow(lam, th):
    """A low ridge over each eye."""
    return 0.007 * ramp(abs(th - 70), 14, 0) * ramp(abs(abs(lam) - 40), 30, 0)


# Each mask's shell: its offset from the head, how far apart its points are (degrees), smooth or
# faceted, its rim's depth and an optional bulge (extra offset by direction).
LOOKS = {
    'hare_a': {'offset': 0.016, 'spacing': 13, 'bulge': bulge_brow},
    'fox_a': {'offset': 0.016, 'spacing': 13, 'bulge': bulge_brow},
    'owl_a': {'offset': 0.014, 'spacing': 12, 'bulge': bulge_owl, 'rim': 0.03},
    'stag_a': {'offset': 0.016, 'spacing': 13, 'bulge': bulge_brow},
    'lamb_a': {'offset': 0.014, 'spacing': 11, 'bulge': bulge_lamb, 'rim': 0.035},
    'hare_b': {'offset': 0.016, 'spacing': 19, 'smooth': False},
    'fox_b': {'offset': 0.016, 'spacing': 19, 'smooth': False},
    'owl_b': {'offset': 0.014, 'spacing': 17, 'smooth': False, 'bulge': bulge_owl, 'rim': 0.03},
    'stag_b': {'offset': 0.016, 'spacing': 19, 'smooth': False},
    'lamb_b': {'offset': 0.014, 'spacing': 15, 'smooth': False, 'bulge': bulge_lamb, 'rim': 0.035},
    'hare_c': {'offset': 0.014, 'spacing': 12, 'rim': 0.014},
    'fox_c': {'offset': 0.014, 'spacing': 12, 'rim': 0.014},
    'owl_c': {'offset': 0.014, 'spacing': 12, 'rim': 0.014},
    'stag_c': {'offset': 0.014, 'spacing': 12, 'rim': 0.014},
    'lamb_c': {'offset': 0.014, 'spacing': 12, 'rim': 0.014},
}

def profile_at(widths, t):
    """A width profile (evenly spaced stations, root to tip) at share t of the length."""
    x = max(0.0, min(1.0, t)) * (len(widths) - 1)
    i = min(int(x), len(widths) - 2)
    return widths[i] + (widths[i + 1] - widths[i]) * (x - i)


def hare_ears(part, head, regions, length=0.5, width=0.16, slab_ears=False, at=(27, 24)):
    ears = []
    for side in (1, -1):
        if slab_ears:
            ears.append(card_ear(part, head, side, at, (0.24, 0.1, 1), (0.25, -1, 0.05), length, width,
                                 LEAF, regions))
        else:
            ears.append(ear(part, head, side, at, (0.24, 0.12, 1), (0.25, -1, 0.05), length, width, LEAF, regions,
                            cup=0.3, thick=0.024, bend=0.08, jag=0.05))
    return ears


def card_ear(part, head, side, at, toward, facing, length, width, widths, regions, sink=0.02):
    """An ear cut flat from card (the Ransom Note masks): a slab along `toward`, its front facing
    `facing`, mirrored for the right side like ear()."""
    lam, th = at
    out, _, _ = head.frame(side * lam, th)
    root = head.point(side * lam, th, 0.012) - out * sink
    ax, ay, az = oriented_frame((side * toward[0], toward[1], toward[2]), (side * facing[0], facing[1], facing[2]))
    n = len(widths)
    right = [(w * width / 2, i / (n - 1) * length) for i, w in enumerate(widths)]
    shape = [(x, y) for x, y in right] + [(-x, y) for x, y in reversed(right) if x > 0]
    shape = [p for i, p in enumerate(shape) if i == 0 or p != shape[i - 1]]
    slab(part, shape, root, (ax, ay, az), 0.012, regions[0], regions[1])

    def local(x, t, z):
        return root + ax * x + ay * (t * length) + az * z
    return local


def bobbles(part, ear_local, side, region, width, stations=(0.1, 0.2, 0.3, 0.4, 0.5), size=0.024):
    """The hare's seed pods: small eggs along each ear's outer edge."""
    for t in stations:
        w = 0.5 * width * profile_at(LEAF, t)
        root = ear_local(side * (w + size * 0.55), t, -0.006)
        along = (ear_local(0, t + 0.1, 0) - ear_local(0, t, 0)).normalized()
        across = (ear_local(side, t, 0) - ear_local(0, t, 0)).normalized()
        outward = (across * 0.8 + along * 0.6).normalized()
        depth = outward.cross(along).normalized()
        blob(part, root, (across * size * 0.75, outward * size * 1.25, depth * size * 0.6), region, segments=6, rings=4)


def nose(part, head, at, size, region, lift=0.01):
    lam, th = at
    out, up, east = head.frame(lam, th)
    centre = head.point(lam, th, lift) + out * size[2] * 0.3
    blob(part, centre, (east * size[0], up * size[1], out * size[2]), region, segments=8, rings=4)


def ribbons(part, head, region, end, back_th=84, tails=True, width=0.034):
    """Satin ties: from each end of the band round the back of the head to a knot, and two tails
    hanging from it."""
    for side in (1, -1):
        lam0, th0 = end
        centres, across, outs, widths = [], [], [], []
        steps = 8
        for k in range(steps + 1):
            t = k / steps
            lam = side * (lam0 + (180 - lam0) * t)
            th = th0 + (back_th - th0) * t
            p = head.point(lam, th, 0.01)
            out, up, _ = head.frame(lam, th)
            centres.append(p)
            across.append(up)
            outs.append(out)
            widths.append(width * (0.7 + 0.3 * t))
        strip(part, centres, across, widths, region, outs)
    knot = head.point(180, back_th, 0.016)
    out, up, east = head.frame(180, back_th)
    blob(part, knot, (east * 0.03, up * 0.022, out * 0.014), region, segments=6, rings=3, squash_uv=0.3)
    if not tails:
        return
    for side in (1, -1):
        centres, across, outs, widths = [], [], [], []
        for k in range(5):
            t = k / 4
            lam = 180 + side * (6 + 16 * t)
            th = back_th + 4 + 36 * t
            p = head.point(lam, th, 0.014 + 0.05 * t * t)
            out, up, east = head.frame(lam, th)
            centres.append(p)
            across.append(east)
            outs.append(out)
            widths.append(width * (1 + 0.5 * t))
        strip(part, centres, across, widths, region, outs)


def antler(part, head, side, at, beam, tines, region, radius=0.028, sides=5, flat=False):
    """One antler rooted at (lam, th) = `at`: a beam through `beam` (offsets from the root, for the
    left side, mirrored for the right) and tines, each (share along the beam, offset of its tip
    from there). Texture v runs root (0) to tip (1), dark to pale."""
    lam, th = at
    root = head.point(side * lam, th, 0.0)
    mirror = Vector((side, 1, 1))
    pts = [root] + [root + Vector(b) * mirror for b in beam]
    lengths = [0.0]
    for a, b in zip(pts, pts[1:]):
        lengths.append(lengths[-1] + (b - a).length)
    radii = [radius * (1 - 0.72 * length / lengths[-1]) for length in lengths]
    radii[-1] = radius * 0.2
    tube(part, pts, radii, region, sides=sides)
    for share, tip in tines:
        target = share * lengths[-1]
        i = next(k for k in range(1, len(pts)) if lengths[k] >= target)
        f = (target - lengths[i - 1]) / (lengths[i] - lengths[i - 1])
        start = pts[i - 1].lerp(pts[i], f)
        end = start + Vector(tip) * mirror
        mid = start.lerp(end, 0.5) + (end - start).cross(Vector((side, 0, 0))).normalized() * 0.004
        r0 = radius * (1 - 0.72 * share) * 0.8
        tube(part, [start, mid, end], [r0, r0 * 0.6, r0 * 0.2], region, sides=4, v_from=share * 0.8, v_to=1.0)


def feathers(part, head, region, ring_th, count, length, width, rise, lift=0.01, phase=0.0, skip_front=0.0):
    """A ring of feather cards round the head at colatitude ring_th, standing out and up by `rise`."""
    for k in range(count):
        lam = -180 + 360 * (k + phase) / count
        if abs(lam) < skip_front:
            continue
        out, up, east = head.frame(lam, ring_th)
        base = head.point(lam, ring_th, lift) - out * 0.012
        toward = (out * math.cos(rise) + Z * math.sin(rise)).normalized()
        card(part, base, toward, (Z - toward * Z.dot(toward)).normalized() + out * 0.2, length, width, region,
             widths=(0.45, 0.9, 1.0, 0.75, 0.0), fold=0.35, bend=0.05)


def beak(part, head, at, size, region, hook=0.5):
    """A hooked beak: a four-sided horn from (lam, th) curving down to a point."""
    lam, th = at
    out, up, east = head.frame(lam, th)
    root = head.point(lam, th, 0.004)
    w, length = size
    pts = [root - out * 0.01, root + out * length * 0.35, root + out * length * 0.65 - up * length * 0.25 * hook,
           root + out * length * 0.8 - up * length * 0.75 * hook]
    tube(part, pts, [w, w * 0.8, w * 0.5, 0.0], region, sides=4)


def build_hare_a(part, head, regions):
    left, right = hare_ears(part, head, regions['ear'])
    bobbles(part, left, 1, regions['bobble'], 0.16)
    bobbles(part, right, -1, regions['bobble'], 0.16)
    for side in (1, -1):
        for lam, th, size in ((58, 44, 0.09), (70, 58, 0.075)):
            out, up, east = head.frame(side * lam, th)
            base = head.point(side * lam, th, 0.012) - out * 0.008
            card(part, base, (out * 0.8 + up * 0.5).normalized(), up * 0.3 - out * 0.1 + Z, size, size * 0.5, regions['leaf'])


def build_fox_a(part, head, regions):
    for side in (1, -1):
        ear(part, head, side, (30, 32), (0.32, 0.06, 1), (0.35, -1, 0.15), 0.27, 0.21,
            EAR_WIDTHS['fox_a'], regions['ear'], cup=0.35, thick=0.03, bend=0.02, jag=0.14)
    nose(part, head, (0, 117), (0.032, 0.022, 0.024), regions['nose'])


def build_owl_a(part, head, regions):
    feathers(part, head, regions['feather'], 34, 12, 0.11, 0.06, math.radians(40), lift=0.035, phase=0.5)
    feathers(part, head, regions['feather'], 14, 5, 0.09, 0.055, math.radians(62), lift=0.04)
    beak(part, head, (0, 101), (0.034, 0.11), regions['beak'])


def build_stag_a(part, head, regions):
    for side in (1, -1):
        antler(part, head, side, (24, 30),
               [(0.05, 0.02, 0.1), (0.12, 0.05, 0.2), (0.19, 0.04, 0.3), (0.22, 0.0, 0.41)],
               [(0.12, (0.0, -0.12, 0.08)), (0.5, (0.02, -0.09, 0.11)), (0.78, (-0.04, -0.03, 0.1))],
               regions['antler'])
        ear(part, head, side, (68, 50), (1, 0.15, 0.35), (0.1, -1, 0.3), 0.17, 0.095, LEAF, regions['ear'],
            cup=0.4, thick=0.02, bend=-0.03)
    nose(part, head, (0, 117), (0.03, 0.02, 0.022), regions['nose'])


def build_lamb_a(part, head, regions):
    for side in (1, -1):
        ear(part, head, side, (80, 74), (0.62, -0.25, -0.75), (0.35, -1, 0), 0.2, 0.105,
            EAR_WIDTHS['lamb_a'], regions['ear'], cup=0.35, thick=0.022, bend=-0.06)
    nose(part, head, (0, 108), (0.034, 0.022, 0.022), regions['nose'])


def glyph_tile(part, head, at, size, region, tilt=0.0):
    """A ransom-note letter on a square of card, pasted on the mask."""
    lam, th = at
    out, up, east = head.frame(lam, th)
    origin = head.point(lam, th, 0.019)
    c, s = math.cos(tilt), math.sin(tilt)
    ax, ay = east * c + up * s, up * c - east * s
    w, h = size
    slab(part, [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)], origin, (ax, ay, out), 0.006, region, region)


def build_hare_b(part, head, regions):
    left, right = hare_ears(part, head, regions['ear'], length=0.46, width=0.15, slab_ears=True)
    for side, local in ((1, left), (-1, right)):
        for t in (0.14, 0.3, 0.46):
            centre = local(side * 0.085, t, 0.0)
            along = (local(0, t + 0.1, 0) - local(0, t, 0)).normalized()
            across = (local(1, t, 0) - local(0, t, 0)).normalized() * side
            normal = across.cross(along).normalized()
            disc = [(0.022 * math.cos(a), 0.022 * math.sin(a)) for a in [2 * math.pi * k / 7 for k in range(7)]]
            slab(part, disc, centre + across * 0.012, (across, along, normal), 0.008, regions['bobble'], regions['bobble'])
    glyph_tile(part, head, (-46, 52), (0.075, 0.085), regions['card'], tilt=0.18)


def build_fox_b(part, head, regions):
    for side in (1, -1):
        card_ear(part, head, side, (30, 32), (0.34, 0.08, 1), (0.35, -1, 0.15), 0.27, 0.22,
                 EAR_WIDTHS['fox_b'], regions['ear'])
    lam, th = 0, 116
    out, up, east = head.frame(lam, th)
    disc = [(0.034 * math.cos(a), 0.024 * math.sin(a)) for a in [2 * math.pi * k / 8 for k in range(8)]]
    slab(part, disc, head.point(lam, th, 0.022), (east, up, out), 0.012, regions['nose'], regions['nose'])
    glyph_tile(part, head, (50, 56), (0.075, 0.085), regions['card'], tilt=-0.2)


def build_owl_b(part, head, regions):
    for k in range(9):
        lam = -100 + 200 * k / 8
        th = 26 + 10 * abs(lam) / 100
        out, up, east = head.frame(lam, th)
        root = head.point(lam, th, 0.03) - out * 0.012
        toward = (out * 0.5 + Z * 0.9).normalized()
        ax, ay, az = oriented_frame(toward, out)
        feather = [(0, 0), (0.028, 0.02), (0.03, 0.07), (0.0, 0.11), (-0.03, 0.07), (-0.028, 0.02)]
        slab(part, feather, root, (ax, ay, az), 0.008, regions['feather'], regions['feather'])
    beak(part, head, (0, 101), (0.034, 0.1), regions['beak'], hook=0.3)
    glyph_tile(part, head, (-50, 50), (0.075, 0.085), regions['card'], tilt=0.15)


def build_stag_b(part, head, regions):
    shape = [(-0.02, 0.0), (0.02, 0.0), (0.03, 0.12), (0.1, 0.1), (0.12, 0.12), (0.05, 0.19), (0.1, 0.3), (0.13, 0.28),
             (0.13, 0.33), (0.07, 0.41), (0.05, 0.4), (0.07, 0.33), (0.02, 0.24), (-0.04, 0.31), (-0.06, 0.29), (-0.01, 0.19), (-0.03, 0.1)]
    for side in (1, -1):
        lam, th = 24, 30
        out, up, east = head.frame(side * lam, th)
        root = head.point(side * lam, th, 0.0) - out * 0.01
        ax, ay, az = oriented_frame((side * 0.45, 0.0, 1), (0, -1, 0))
        slab(part, [(side * x, y) for x, y in shape], root, (ax, ay, az), 0.016, regions['antler'], regions['antler_back'])
        card_ear(part, head, side, (68, 50), (1, 0.15, 0.35), (0.1, -1, 0.3), 0.17, 0.1, LEAF, regions['ear'])
    lam, th = 0, 116
    out, up, east = head.frame(lam, th)
    disc = [(0.03 * math.cos(a), 0.022 * math.sin(a)) for a in [2 * math.pi * k / 6 for k in range(6)]]
    slab(part, disc, head.point(lam, th, 0.022), (east, up, out), 0.012, regions['nose'], regions['nose'])
    glyph_tile(part, head, (48, 54), (0.075, 0.085), regions['card'], tilt=-0.12)


def build_lamb_b(part, head, regions):
    for side in (1, -1):
        card_ear(part, head, side, (80, 74), (0.62, -0.25, -0.75), (0.35, -1, 0), 0.2, 0.11,
                 EAR_WIDTHS['lamb_b'], regions['ear'])
    lam, th = 0, 108
    out, up, east = head.frame(lam, th)
    heart = [(0.0, -0.02), (0.03, 0.006), (0.026, 0.02), (0.012, 0.022), (0.0, 0.012), (-0.012, 0.022), (-0.026, 0.02), (-0.03, 0.006)]
    slab(part, heart, head.point(lam, th, 0.018), (east, up, out), 0.01, regions['nose'], regions['nose'])
    glyph_tile(part, head, (-52, 46), (0.075, 0.085), regions['card'], tilt=0.2)


def gilt_edges(part, boundaries, region, radius=0.007):
    for loop in boundaries:
        loop_tube(part, loop, radius, region)


def build_hare_c(part, head, regions, boundaries):
    gilt_edges(part, boundaries, regions['gilt'])
    for side in (1, -1):
        ear(part, head, side, (20, 58), (0.16, 0.12, 1), (0.2, -1, 0.1), 0.42, 0.11, LEAF, regions['ear'],
            cup=0.3, thick=0.02, bend=0.06, sink=0.01)
    lam, th = 0, 64
    out, up, east = head.frame(lam, th)
    moon = []
    for k in range(9):
        a = math.radians(-120 + 240 * k / 8)
        moon.append((0.045 * math.sin(a), 0.045 * math.cos(a)))
    for k in range(9):
        a = math.radians(120 - 240 * k / 8)
        moon.append((0.03 * math.sin(a) + 0.012, 0.034 * math.cos(a)))
    slab(part, moon, head.point(lam, th, 0.024), (east, up, out), 0.01, regions['crescent'], regions['crescent'], regions['gilt'])
    ribbons(part, head, regions['ribbon'], (100, 86))


def build_fox_c(part, head, regions, boundaries):
    gilt_edges(part, boundaries, regions['gilt'])
    for side in (1, -1):
        ear(part, head, side, (34, 58), (0.45, 0.1, 1), (0.4, -1, 0.2), 0.2, 0.16,
            EAR_WIDTHS['fox_c'], regions['ear'], cup=0.3, thick=0.024, sink=0.012)
    ribbons(part, head, regions['ribbon'], (106, 52), back_th=70)


def build_owl_c(part, head, regions, boundaries):
    gilt_edges(part, boundaries, regions['gilt'])
    for k, (lam, rise, length) in enumerate(((0, 88, 0.34), (-16, 70, 0.3), (16, 70, 0.3), (-30, 55, 0.24), (30, 55, 0.24))):
        out, up, east = head.frame(lam, 46)
        base = head.point(lam, 46, 0.012)
        toward = (Z * math.sin(math.radians(rise)) + east * math.cos(math.radians(rise)) * (1 if lam > 0 else -1)
                  + Y * 0.25).normalized() if lam else (Z + Y * 0.2).normalized()
        card(part, base, toward, out - Y * 0.5, length, 0.09, regions['plume'], widths=(0.2, 0.7, 0.95, 1.0, 0.85, 0.5, 0.0),
             fold=0.2, bend=0.12)
    beak(part, head, (0, 100), (0.03, 0.1), regions['beak'])
    ribbons(part, head, regions['ribbon'], (100, 84))


def build_stag_c(part, head, regions, boundaries):
    gilt_edges(part, boundaries, regions['gilt'])
    for side in (1, -1):
        antler(part, head, side, (22, 56),
               [(0.05, 0.03, 0.1), (0.12, 0.06, 0.19), (0.17, 0.05, 0.28), (0.18, 0.02, 0.37)],
               [(0.25, (0.03, -0.1, 0.08)), (0.6, (-0.02, -0.07, 0.1))], regions['antler'], radius=0.024)
    lam, th = 0, 60
    out, up, east = head.frame(lam, th)
    centre = head.point(lam, th, 0.03)
    blob(part, centre, (east * 0.026, up * 0.036, out * 0.02), regions['jewel'], segments=6, rings=3, smooth=False)
    ribbons(part, head, regions['ribbon'], (100, 84))


def build_lamb_c(part, head, regions, boundaries):
    gilt_edges(part, boundaries, regions['gilt'])
    top = [(0, 54), (18, 58), (40, 60), (64, 64), (86, 72)]
    for k in range(11):
        lam = -84 + 168 * k / 10
        th = next(t0 + (t1 - t0) * (abs(lam) - l0) / (l1 - l0) for (l0, t0), (l1, t1) in zip(top, top[1:]) if abs(lam) <= l1) - 1
        out, up, east = head.frame(lam, th)
        blob(part, head.point(lam, th, 0.03), (east * 0.019, up * 0.019, out * 0.019), regions['pearl'], segments=6, rings=4)
    for side in (1, -1):
        ear(part, head, side, (92, 80), (0.6, -0.2, -0.78), (0.35, -1, 0), 0.19, 0.1,
            EAR_WIDTHS['lamb_c'], regions['ear'], cup=0.35, thick=0.02, bend=-0.05, sink=0.01)
    # A velvet bow at the left temple, where the ribbon ties on: two lobes and a knot.
    lam, th = 94, 80
    out, up, east = head.frame(lam, th)
    knot = head.point(lam, th, 0.03)
    for side in (1, -1):
        blob(part, knot + east * side * 0.045 + out * 0.006, (east * 0.04, up * 0.028, out * 0.016), regions['bow'],
             segments=6, rings=4)
    blob(part, knot + out * 0.01, (east * 0.017, up * 0.02, out * 0.015), regions['bow'], segments=6, rings=3)
    ribbons(part, head, regions['ribbon'], (100, 86))


BUILDERS = {
    'hare_a': build_hare_a, 'fox_a': build_fox_a, 'owl_a': build_owl_a, 'stag_a': build_stag_a, 'lamb_a': build_lamb_a,
    'hare_b': build_hare_b, 'fox_b': build_fox_b, 'owl_b': build_owl_b, 'stag_b': build_stag_b, 'lamb_b': build_lamb_b,
    'hare_c': build_hare_c, 'fox_c': build_fox_c, 'owl_c': build_owl_c, 'stag_c': build_stag_c, 'lamb_c': build_lamb_c,
}


def finish(part, mesh):
    """Writes the part into `mesh`; returns its triangle count."""
    part.bm.normal_update()
    part.bm.to_mesh(mesh)
    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    part.bm.free()
    return tris


def mask_material(mask_id):
    """Unlit: base colour black, all the colour emitted from the atlas, sampled unfiltered."""
    path = ATLAS_DIR / f'mask_{mask_id}.png'
    image = bpy.data.images.load(str(path))
    image.pack()
    image.name = f'mask_{mask_id}_atlas'
    material = bpy.data.materials.new(f'mask_{mask_id}')
    if material.node_tree is None:
        material.use_nodes = True
    nodes = material.node_tree.nodes
    bsdf = nodes['Principled BSDF']
    texture = nodes.new('ShaderNodeTexImage')
    texture.image = image
    texture.interpolation = 'Closest'
    material.node_tree.links.new(texture.outputs['Color'], bsdf.inputs['Emission Color'])
    bsdf.inputs['Base Color'].default_value = (0, 0, 0, 1)
    bsdf.inputs['Emission Strength'].default_value = 1.0
    bsdf.inputs['Roughness'].default_value = 1.0
    bsdf.inputs['Specular IOR Level'].default_value = 0.0
    material.use_backface_culling = False
    return material


def build(mask_id, head):
    part = Part()
    regions = PARTS[mask_id]
    look = LOOKS[mask_id]
    boundaries, clearance = shell(part, head, mask_id, look)
    builder = BUILDERS[mask_id]
    if mask_id.endswith('_c'):
        builder(part, head, regions, boundaries)
    else:
        builder(part, head, regions)
    mesh = bpy.data.meshes.new(f'mask_{mask_id}')
    tris = finish(part, mesh)
    mesh.materials.append(mask_material(mask_id))
    obj = bpy.data.objects.new(f'mask_{mask_id}', mesh)
    collection = bpy.data.collections.new(f'mask_{mask_id}')
    bpy.context.scene.collection.children.link(collection)
    collection.objects.link(obj)
    low, high = BUDGET
    print(f'MASK {mask_id}: {tris} tris (budget {low}-{high}), clearance {clearance:.4f}')
    assert low <= tris <= high, f'{mask_id} has {tris} triangles, outside {low}-{high}'
    assert clearance >= CLEARANCE, f'{mask_id} comes within {clearance:.4f} of the head'
    for side in (1, -1):
        hole = [to_map(lam, th) for lam, th in eye_hole(mask_id, side)]
        assert all(inside(to_map(side * lam, th), hole) for lam, th in EYE_OUTLINE), f'{mask_id} covers an eye'
    return obj


def export(obj, path):
    """Exports `obj` alone, its material named `Mask` as the game will look it up."""
    material = obj.data.materials[0]
    own_name = material.name
    material.name = 'Mask'
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', use_selection=True, export_animations=False)
    material.name = own_name


if __name__ == '__main__':
    only = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ids = [i for i in MASK_IDS if not only or i in only]
    missing = [ATLAS_DIR / f'mask_{i}.png' for i in ids if not (ATLAS_DIR / f'mask_{i}.png').exists()]
    if missing:
        raise SystemExit(f'{missing[0]} is missing: run python art/paint_masks.py first')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    hunter = import_hunter()
    head_obj = bpy.data.objects['Hunter.Cube.005']
    eyes_obj = bpy.data.objects['Hunter.Plane']
    surface = Surface(head_obj, eyes_obj)
    check_hunter(surface, head_obj)
    head = Head(surface)
    GLB_DIR.mkdir(parents=True, exist_ok=True)
    objects = {}
    for mask_id in ids:
        obj = build(mask_id, head)
        export(obj, GLB_DIR / f'mask_{mask_id}.glb')
        objects[mask_id] = obj
    # Laid out for browsing: a column per animal, a row per take, each on a copy of the Hunter.
    for mask_id, obj in objects.items():
        animal, variant = mask_id.split('_')
        offset = Vector((['hare', 'fox', 'owl', 'stag', 'lamb'].index(animal) * SHOWCASE_STEP,
                         'abc'.index(variant) * SHOWCASE_STEP, 0))
        obj.location = offset
        instance = bpy.data.objects.new(f'hunter_under_{mask_id}', None)
        instance.instance_type = 'COLLECTION'
        instance.instance_collection = hunter
        instance.location = offset
        obj.users_collection[0].objects.link(instance)
    bpy.context.view_layer.layer_collection.children['Hunter'].exclude = True
    bpy.context.preferences.filepaths.save_version = 0  # no masks.blend1 backup
    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND), compress=True)
    print('MASKS saved', BLEND)
