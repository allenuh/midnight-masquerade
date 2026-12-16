"""Standalone B2 art study. Run with Blender 5.2, factory settings, in background.
The working canvas is in design units (+X right, +Y behind the mask, +Z down).
One Blender unit = 400 design units. No dependencies on other project assets.
"""
from math import sin, cos, pi, tau, radians
from pathlib import Path
import sys

import bpy
import bmesh
from mathutils import Vector as V

sys.dont_write_bytecode = True
OUT = Path(__file__).resolve().parent
sys.path.insert(0, str(OUT))
from pigment import bake  # noqa: E402

STRETCH = 1.18
CROWN_TO_NECK = 307


def longer(z):
    return CROWN_TO_NECK + (z - CROWN_TO_NECK) * STRETCH


def blender(p):
    x, y, z = p
    return V((x, y, longer(788)-z))/400


def mix(a, b, t):
    return V(a).lerp(V(b), t)


def circle(n):
    return [tau*i/n for i in range(n)]


def paint(c, i):
    return c(i) if callable(c) else c


class Mesh:
    def __init__(self):
        self.coords, self.faces, self.inks = {}, [], []

    def poly(self, pts, ink):
        ids = [self.coords.setdefault(tuple(round(x, 4) for x in p), len(self.coords)) for p in pts]
        assert len(set(ids)) == len(ids)
        self.faces.append(ids)
        self.inks.append(ink)

    def join(self, a, b, c, loop=True):
        assert len(a) == len(b)
        for i in range(len(a) if loop else len(a)-1):
            j = (i+1) % len(a)
            self.poly([a[i], a[j], b[j], b[i]], paint(c, i))

    def cap(self, a, p, c):
        for i in range(len(a)):
            self.poly([a[i], a[(i+1) % len(a)], p], paint(c, i))

    def loft(self, rings, inks):
        assert len(inks) == len(rings)-1
        for a, b, c in zip(rings, rings[1:], inks):
            self.join(a, b, c)
        for ring, c in [(rings[0], inks[0]), (rings[-1], inks[-1])]:
            self.cap(ring, sum(map(V, ring), V())/len(ring), c)

    def tube(self, path, ink, n=8, guide=(1, 0, 0), aspect=1):
        # Minimum-twist cross sections preserve the facets along bent fingers.
        points = [V(row[:3]) for row in path]
        axis = V(guide)
        rings = []
        for i, p in enumerate(points):
            tangent = (points[min(i+1, len(points)-1)]-points[max(0, i-1)]).normalized()
            axis = (axis-tangent*axis.dot(tangent)).normalized()
            across = tangent.cross(axis)
            rings.append([p+path[i][3]*(cos(u)*axis+sin(u)*aspect*across) for u in circle(n)])
        self.loft(rings, ink if isinstance(ink, list) else [ink]*(len(path)-1))

    def build(self, group, name, pivot, mirror=1):
        center = blender(pivot)
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([blender((mirror*x, y, z))-center for x, y, z in self.coords], [], self.faces)
        if mesh.validate():
            raise ValueError('Bad faces in '+name)
        # Consistent winding on both left and right components.
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        # Concave shells can fool Blender's outermost-face heuristic. Check the
        # signed volume of each connected island before baking the lighting.
        unseen = set(bm.faces)
        while unseen:
            island = [unseen.pop()]
            for face in island:
                for edge in face.edges:
                    assert edge.is_contiguous, name
                    for other in edge.link_faces:
                        if other in unseen:
                            unseen.remove(other)
                            island.append(other)
            if sum(f.normal.dot(f.calc_center_median())*f.calc_area() for f in island) < 0:
                bmesh.ops.reverse_faces(bm, faces=island)
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        group.objects.link(obj)
        obj.location = center
        parts.append((obj, self.inks))
        return obj


def group(name):
    collection = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(collection)
    return collection


def hood():
    m = Mesh()
    # One folded shell that turns back into the black negative space.
    half = [(0, -146, 54), (38, -146, 65), (72, -139, 88), (90, -130, 120),
            (96, -120, 162), (105, -119, 196), (114, -116, 223), (115, -119, 244),
            (91, -126, 253), (63, -132, 263), (36, -137, 274), (12, -141, 290), (0, -145, 305)]
    opening = half+[(-x, y, z) for x, y, z in half[-2:0:-1]]

    def lip(w, h, d):
        return [(x*w, y+d-min(21, max(0, z-92)*.18), 177+(z-177)*h) for x, y, z in opening]
    a = lip(.86, .91, 43)
    m.cap(a, (0, -49, 159), 'void')
    b = lip(.972, .984, 14)
    m.join(a, b, 'void')
    c = lip(1, 1, 0)
    m.join(b, c, 'seam')
    d = lip(1.058, 1.054, -2)
    m.join(c, d, lambda i: 'piping' if i % 5 else 'scarlet')
    e = lip(1.14, 1.11, 12)
    m.join(d, e, 'scarlet')
    # Trace both edges of the side profile. Through the bend, the crown
    # becomes the outside of the hanging tail, and the underside turns inward.
    # Each section is (lateral offset, half width, outer Y/Z, inner Y/Z).
    profile = [
        (-3, 141, -90, 15, -86, 293),
        (-7, 146, -51, 1, -40, 283),
        (-9, 141, -10, -4, 2, 271),
        (-12, 130, 31, -2, 35, 249),
        (-16, 113, 68, 6, 61, 216),
        (-26, 98, 105, 20, 80, 178),
        (-48, 88, 130, 34, 94, 139),
        (-72, 78, 149, 50, 104, 118),
        (-96, 64, 161, 73, 113, 113),
        (-120, 53, 163, 95, 120, 120),
        (-144, 41, 158, 120, 122, 143),
        (-160, 32, 156, 146, 129, 167),
        (-171, 26, 166, 174, 142, 186),
        (-185, 21, 173, 194, 154, 197),
        (-205, 15, 169, 211, 156, 207),
        (-220, 10, 158, 228, 148, 221),
        (-222, 7, 148, 246, 140, 243),
        (-219, 4, 149, 261, 143, 262),
    ]
    prev = e
    for k, (x, w, yo, zo, yi, zi) in enumerate(profile):
        ring = []
        for u in circle(len(prev)):
            fold = 1 + .033*cos(6*u-.38*k) + .015*cos(9*u+.31*k)
            t = .5 + .5*cos(u)*fold
            # Cant the folds toward the shoulder and break up the trailing edge.
            bias = min(1, max(0, (k-4)/5))
            fray = {10: 13, 12: 14, 14: 8, 16: 3}.get(k, 0) * max(0, sin(u))**6
            ring.append((x + w*sin(u)*fold, yi + (yo-yi)*t,
                         zi + (zo-zi)*t + .58*bias*w*sin(u) + fray))
        m.join(prev, ring, lambda i: 'wine' if i in (8, 15) else 'hood')
        prev = ring
    m.cap(prev, (-228, 156, 280), 'wine')
    m.build(head, 'Oxblood hood', (0, 0, 220))


# Mask coordinates in a tilted plane, with positive relief coming toward the viewer.
def skullpoint(x, z, h):
    ang = radians(16)
    # The lower edge advances as the mask tips up. Limit the projection of
    # the bridge so the muzzle clears the hood without jutting past the hands.
    h -= max(0, z-161)*.73
    return V((x, -141-(z-144)*sin(ang)-h*cos(ang), 148+(z-144)*cos(ang)-h*sin(ang)))


def skull():
    m = Mesh()
    # Draw each half as radial strips around an actual hollow orbit.
    # The inner edge meets the nasal bridge and continues into a split muzzle.
    outer = [(0, 125, 50), (0, 69, 25), (34, 72, 21), (65, 85, 12),
             (81, 103, 6), (84, 121, 2), (87, 140, 0), (74, 157, 10),
             (52, 161, 31), (36, 174, 53), (27, 194, 74), (0, 171, 77)]
    orbit = [(19, 142, 55), (29, 126, 47), (43, 112, 37), (62, 106, 29),
             (77, 111, 24), (73, 129, 23), (63, 142, 28), (51, 149, 37),
             (40, 151, 42), (31, 150, 47), (25, 148, 50), (21, 145, 52)]
    for sign in (-1, 1):
        def point(p):
            return skullpoint(sign*p[0], *p[1:])
        a, b = [list(map(point, pts)) for pts in (outer, orbit)]
        m.join(a, b, lambda i: ['ivory', 'bone', 'bone', 'bone', 'bone', 'ochre',
                                'bone', 'ivory', 'ochre', 'bone', 'bone', 'ivory'][i])

        def socket(amount, off):
            return [point(mix(p, (47, 131, 34), amount)+V((0, 0, off))) for p in orbit]
        c = socket(.084, -4)
        d = socket(.19, -18)
        m.join(b, c, lambda i: 'earth' if i < 5 else 'ochre')
        m.join(c, d, 'void')
        m.cap(d, point((47, 131, 4)), 'void')
        # A curved brow and a thin tapering sidewall turn under the cheek.
        rear = [point((x*.75, 133+(z-139)*.67, -33)) for x, z, h in outer]
        middle = [mix(p, q, .24) for p, q in zip(a, rear)]
        for i in range(1, 10):
            m.poly([a[i], a[i+1], middle[i+1], middle[i]], 'ochre')
            m.poly([middle[i], middle[i+1], rear[i+1], rear[i]], 'earth' if i < 7 else 'edge')
        m.cap(rear[1:], point((38, 140, -63)), 'earth')
        # Split nasal opening: black, narrow, and triangular. No mandible.
        P = point((0, 206, 101))
        Q = point((10, 217, 105))
        R = point((5, 256, 121))
        S = point((20, 224, 95))
        T = point((18, 205, 86))
        U = point((6, 239, 94))
        N = point((0, 232, 92))
        for face, col in [
            ([a[11], a[10], T, P], 'ivory'), ([P, T, Q], 'bone'), ([Q, T, R], 'bone'),
            ([T, S, R], 'ochre'), ([a[10], S, T], 'bone'), ([P, Q, R, U, N], 'void'),
            ([R, S, U], 'earth'), ([S, a[10], middle[10], U], 'ochre'),
                ([U, middle[10], rear[10], rear[11], N], 'edge')]:
            m.poly(face, col)
        # Scarlet glass beads nested just inside the sockets.
        def pupil(radius, depth): return [point((47+radius*cos(t), 131+radius*sin(t), depth-0.52*radius*cos(t)))
                                          for t in circle(12)]
        r1, r2, r3 = pupil(5.8, 33), pupil(4.1, 34), pupil(1.52, 35)
        m.cap(r1, point((47, 131, 21)), 'ember')
        m.join(r1, r2, 'ember')
        m.join(r2, r3, 'red')
        m.cap(r3, point((47, 131, 36)), 'spark')
    m.build(head, 'Split ivory mask', (0, -115, 169))


def horns(s):
    m = Mesh()
    # Corkscrew in a swept plane: the coils come toward the viewer as they turn.
    knots = [(85, -46, 112, 43), (110, -46, 85, 50), (143, -40, 67, 52),
             (175, -19, 64, 51), (201, 6, 80, 49), (216, 25, 110, 47),
             (217, 34, 144, 46), (211, 27, 176, 42), (201, 7, 204, 39),
             (181, -20, 222, 36), (159, -50, 225, 34), (143, -76, 214, 32),
             (138, -95, 195, 29), (141, -101, 171, 26), (153, -94, 153, 23),
             (167, -78, 142, 21), (181, -63, 143, 19), (192, -53, 153, 16),
             (195, -52, 166, 13), (190, -59, 178, 10), (181, -70, 181, 6), (172, -81, 177, 1)]
    # Put the engraved bands across the coil, keeping them parallel to the
    # contour even on the inside of the spiral.
    axis = V((1, -.8, 0))
    rings = []
    inks = []
    for i, knot in enumerate(knots):
        p = V(knot[:3])
        tangent = (V(knots[min(i+1, len(knots)-1)][:3])-V(knots[max(i-1, 0)][:3])).normalized()
        axis = (axis-tangent*axis.dot(tangent)).normalized()
        across = tangent.cross(axis)
        for dist in ([-1, 1] if 0 < i < 15 else [0]):
            rings.append([p+dist*tangent+knot[3]*(cos(t)*axis+sin(t)*across) for t in circle(10)])
            inks.append('groove' if dist < 0 else 'horn' if i < 16 else 'tip')
    m.loft(rings, inks[:-1])
    m.build(head, 'Spiral horn.'+side(s), (s*86, -40, 115), s)


def collar():
    m = Mesh()
    n = 48
    rings = [[], [], [], [], []]
    for i, t in enumerate(circle(n)):
        # Irregular points around one low mantle, with a longer centre at the throat.
        x, y = sin(t), -cos(t)
        v = abs(x)
        leaf = 1 if i % 3 == 0 else (.49 if i % 3 == 1 else .10)
        leaf += .17*sin(5*t+.4)
        fold = 1+.032*sin(9*t)
        z = 332-24*v+11*cos(t)**4
        pts = [(84*x, 54*y, 249), (142*x*fold, 113*y*fold, z-30),
               ((153+41*leaf)*x*fold, (133+25*leaf)*y*fold, z+leaf*(32-11*v)),
               ((150+41*leaf)*x*fold, (130+25*leaf)*y*fold, z+4+leaf*(32-11*v)),
               (86*x, 66*y, 286)]
        for ring, p in zip(rings, pts):
            ring.append(p)
    m.loft(rings, ['mantle', lambda i:'fray' if i % 3 == 0 else 'mantle', 'edge', 'ink'])
    m.build(body, 'Torn collar', (0, 0, 298))


def robe(s):
    m = Mesh()
    # Keep the folds clear of the wrists, then fan them out behind the hands.
    # The outer ridges travel farther than the hem's front and back edges.
    rows = [(287, 67, 76, 0, 7), (345, 91, 107, 7, 12), (414, 105, 125, 10, 18),
            (481, 116, 111, 25, 17), (542, 123, 105, 34, 15),
            (607, 119, 101, 47, 15), (665, 136, 96, 64, 18),
            (712, 176, 96, 90, 17), (754, 224, 96, 117, 12),
            (785, 251, 96, 141, 10)]
    tears = [8, 85, 46, 121, 78, 27, 5, 100, 54, 91, 18, 52, 113]
    rings = []
    for k, (z, w, r, y, f) in enumerate(rows):
        points = []
        for j in range(13):
            u = sin(j*pi/12)
            v = j/6-1
            fold = f*(.76*sin(j*1.53+k*.54)+.28*cos(j*3.1))
            cut = tears[j] * max(0, (z-600)/185)**1.28
            x = (w-.69*cut)*(.51+.49*u**.74)+fold + s*7*sin(k*.93)
            zz = longer(z-5*v)+s*5*sin(j+k)-cut
            # Sweep the torn edge along one slope, including the shorter
            # notches. Adjacent folds stay ordered through the flare.
            d = y+v*r if z < 665 else 64+v*r+.54*(zz-longer(665))
            points.append(V((x, d, zz)))
        back = [p+V((-5, 0, 0)) for p in points]
        rings.append(points+back[::-1])

    def stripe(j):
        if j in (12, 25):
            return 'piping'
        if j >= 13:
            return 'wine'
        return ['hood', 'wine', 'garnet', 'char', 'char', 'char', 'ink',
                'char', 'wine', 'hood', 'garnet', 'scarlet'][j]
    for a, b in zip(rings, rings[1:]):
        m.join(a, b, stripe)
    # Follow the torn outline at both borders instead of fanning a cap
    # across the hollow space between folds.
    for edge in (rings[0], rings[-1]):
        m.join(edge[:13], edge[13:][::-1], 'edge', loop=False)
    # Torn overlap strips, stitched to the outside of the drape high on the shoulder.

    def pennant(rows):
        rr = []
        for x, y, z, w, d in rows:
            # Keep each section planar even as the strip tapers to a point.
            h = longer(z)
            t = min(1, w/9)
            rr.append([(x-w, y-d, h), (x, y-7*t, h),
                       (x+w, y+d, h), (x, y+3*t, h)])
        m.loft(rr, [lambda j:['scarlet', 'hood', 'wine', 'garnet'][j]]*(len(rr)-1))
    pennant([(58, -78, 313, 18, 9), (72, -108, 364, 26, 13), (82, -108, 405, 27, 16),
             (91, -95, 444, 21, 17), (115, -75, 490, 1, 1)])
    pennant([(68, 77, 343, 18, -8), (86, 139, 403, 34, -8), (88, 137, 461, 25, -6),
             (121, 151, 501, 1, -1)])
    pennant([(69, -51, 561, 12, 6), (74, -58, 614, 17, 7), (85, -46, 664, 15, 9),
             (103, -17, 711, 11, 6), (145, 25, 754, 1, 1)])
    m.build(body, 'Mantle tails.'+side(s), (s*77, 0, 291), s)


def arm(s):
    # Distances from the shoulder scale with the same factor as the robe.
    def reach(x, y, z):
        return (122+(x-122)*STRETCH, y*STRETCH, longer(z))

    def path(points):
        return [(*reach(x, y, z), r) for x, y, z, r in points]

    def pivot(x, y, z):
        a, b, c = reach(x, y, z)
        return (s*a, b, c)
    m = Mesh()
    m.tube(path([(119, 0, 302, 30), (137, -3, 337, 35), (160, -5, 378, 30),
                 (163, -8, 403, 25), (166, -10, 416, 29), (176, -18, 436, 28),
                 (183, -31, 461, 25), (185, -38, 477, 24), (187, -38, 513, 19),
                 (188, -47, 535, 18)]),
           ['char', 'sleeve', 'char', 'sleeve', 'char', 'sleeve', 'char', 'ink', 'sleeve'], 9)
    m.build(arms, 'Sleeve.'+side(s), pivot(119, 0, 302), s)
    m = Mesh()
    rings = []
    for k, (z, w, y) in enumerate([(458, 24, -30), (484, 34, -40), (503, 40, -39),
                                   (531, 49, -38), (528, 42, -38), (482, 23, -39)]):
        ring = []
        for i, t in enumerate(circle(24)):
            leaf = .5+.5*cos(t*6+.15)
            radius = w+(leaf-.5)*k*1.85
            cut = leaf*21+sin(t)*11-cos(t)*4
            ring.append(reach(186+sin(t)*radius, y-radius*cos(t), z+(cut if k in [3, 4] else 0)))
        rings.append(ring)
    m.loft(rings, ['garnet', 'hood', lambda j:'scarlet' if j % 4 == 0 else 'hood', 'piping', 'wine'])
    m.tube(path([(182, -33, 452, 25), (182, -33, 454, 32), (184, -36, 458, 35),
                 (185, -38, 469, 35), (186, -39, 473, 30), (186, -40, 475, 26)]),
           ['earth', 'ivory', 'bone', 'ochre', 'ink'], 14)
    m.build(arms, 'Bell cuff.'+side(s), pivot(183, -34, 460), s)
    m = Mesh()
    m.tube(path([(188, -44, 511, 17), (190, -51, 547, 21), (187, -55, 565, 30),
                 (183, -58, 583, 29), (179, -61, 590, 21)]), 'sleeve', 9, (.74, -.4, 0), .69)
    # Three knuckles and a taper on each digit. The thumb opposes the others.
    for j in range(4):
        u = (j-1.5)/1.5
        length = [65, 85, 80, 61][j]
        x, y, z = 182+u*18, -60-u*12, 577+6*u*u
        m.tube(path([(x, y, z, 9), (x+u*7, y-7, z+16, 10),
                     (x+u*12-3, y-8, z+length*.50, 8),
                     (x+u*10-12, y-10, z+length*.79, 6.5),
                     (x+u*6-25, y-9, z+length*.96, 3), (x+u*6-31, y-7, z+length, 1)]),
               ['char', 'sleeve', 'char', 'claw', 'claw'], 6)
    m.tube(path([(175, -55, 557, 13), (157, -46, 575, 12), (141, -44, 595, 9),
                 (140, -49, 613, 6), (147, -59, 625, 1)]), ['sleeve', 'char', 'claw', 'claw'], 7)
    m.build(arms, 'Claw.'+side(s), pivot(188, -46, 531), s)


def smoke():
    # Optional geometry for judging volume before there is a runtime particle system.
    # Separate collection so the hollow silhouette can also be inspected on its own.
    m = Mesh()
    rings = []
    for k, (z, w) in enumerate([(319, 74), (399, 102), (489, 110), (549, 109),
                                (614, 87), (651, 74), (699, 58), (728, 29), (748, 8)]):
        ring = []
        for t in circle(20):
            r = w*(1+.103*sin(5*t+k*1.4)+.09*cos(3*t-k))
            ring.append((r*sin(t)+14*sin(k*1.6), 17+k*4-r*cos(t)*.85, longer(z)))
        rings.append(ring)
    m.loft(rings, ['shadow']*(len(rings)-1))
    m.build(mist, 'Shadow volume', (0, 0, 500))
    for i in range(6):
        m = Mesh()
        knots = []
        # Curls double back on themselves like smoke eddies.
        for j in range(30):
            u = j/29
            t = u*12.7+i*2.4
            z = 365+34*i+u*([708, 812, 754, 733, 780, 714][i]-365-34*i)+sin(t*1.7)*9
            r = (16+13*sin(u*pi)+7*cos(t*1.46))*(1-u**3)
            x = (i % 3-1)*19+(sin(t)*24+10*cos(t*2))*(.78+.22*u)
            y = (-1 if i < 3 else 1)*(79-56*u+sin(t*1.7)*11)+u*44
            knots.append((x, y, longer(z), r+.7))
        m.tube(knots, 'mist' if i % 2 else 'wisp', 6, (0, 1, 0))
        m.build(mist, 'Billow %02d' % i, (0, 0, 500))


def side(s):
    return 'L' if s == 1 else 'R'


bpy.ops.wm.read_factory_settings(use_empty=True)
parts = []
head = group('01 Mask and hood')
body = group('02 Mantle')
arms = group('03 Arms')
mist = group('04 Smoke study - optional')
hood()
skull()
for s in [-1, 1]:
    horns(s)
collar()
for s in [-1, 1]:
    robe(s)
    arm(s)
smoke()
bpy.context.view_layer.update()
bake(parts, longer(788))
scene = bpy.context.scene
scene.view_settings.view_transform = 'Standard'
scene.world = bpy.data.worlds.new('Midnight')
scene.world.color = (.014, .01, .026)
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.region_3d.view_location = (0, 0, 1.115)
            space.region_3d.view_distance = 3.85
            space.region_3d.view_rotation = V((.46, 1, -.16)).to_track_quat('-Z', 'Y')
            space.region_3d.view_perspective = 'ORTHO'
            space.overlay.show_overlays = False
            space.shading.light = 'FLAT'
            space.shading.color_type = 'TEXTURE'
            space.shading.show_object_outline = False
            space.shading.background_type = 'WORLD'
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'Hollow Host.blend'), compress=True)
bpy.ops.export_scene.gltf(filepath=str(OUT/'Hollow Host.glb'), export_format='GLB',
                          export_animations=False, export_cameras=False, export_lights=False)
