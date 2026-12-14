# Renders the masks for review, each on the Hunter it is made for, into art/masks/review/renders/;
# art/review_masks.py then lays them out as sheets. Developer-only, re-run by hand after a build:
#     blender -b art/masks.blend --python art/render_masks.py [-- mask ids...]
# Five turnaround views, like the concept sheets (left profile, left 3/4, front, right 3/4, right
# profile), and one from the game's camera at the size a Hunter is on a 1080p screen. Everything is
# drawn as the game draws the Hunters: unlit (emission only, shown with the Standard view transform,
# so the atlases' colours come out as painted) with a black inverted-hull outline. The Hunter's
# body is SELF_COLOR, the colour of the player's own Hunter.
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mask_layout import ANIMALS, MASK_IDS  # noqa: E402

ART = Path(__file__).resolve().parent
RENDERS = ART / 'masks' / 'review' / 'renders'
SELF_COLOR = '#dddfdb'
# (name, yaw): yaw 0 looks at the face, 90 at the Hunter's left side.
VIEWS = [('left_profile', 90), ('left_34', 38), ('front', 0), ('right_34', -38), ('right_profile', -90)]
PITCH = 6
CELL = (360, 440)
# The game's camera (src/client/camera-config.ts) looks down at 71.6 degrees. A Hunter (1.285 model
# units tall in the file) is scaled to 50.4 world units, and a 1080p screen shows about 1.7 pixels
# per world unit: 66.6 pixels per model unit. The view is rendered that small, unsmoothed, with the
# game's outline (1/600 of the screen's height), and enlarged GAME_ZOOM times without smoothing.
GAME_PITCH = 71.6
GAME_YAW = 28
GAME_PX = 112
GAME_ZOOM = 3
GAME_PX_PER_UNIT = 66.6
OUTLINE = 0.0055
GAME_OUTLINE = 1.7 / GAME_PX_PER_UNIT


def srgb(hex_colour):
    """A hex sRGB colour as linear RGBA, for Blender's colour sockets."""
    out = []
    for i in (1, 3, 5):
        c = int(hex_colour[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


def emission_material(name, colour=None, image=None, closest=True):
    material = bpy.data.materials.new(name)
    if material.node_tree is None:
        material.use_nodes = True
    nodes = material.node_tree.nodes
    nodes.clear()
    output = nodes.new('ShaderNodeOutputMaterial')
    emission = nodes.new('ShaderNodeEmission')
    emission.inputs['Strength'].default_value = 1.0
    if image is not None:
        texture = nodes.new('ShaderNodeTexImage')
        texture.image = image
        texture.interpolation = 'Closest' if closest else 'Linear'
        material.node_tree.links.new(texture.outputs['Color'], emission.inputs['Color'])
    else:
        emission.inputs['Color'].default_value = srgb(colour)
    material.node_tree.links.new(emission.outputs['Emission'], output.inputs['Surface'])
    return material


def find_image(material):
    for node in material.node_tree.nodes:
        if node.type == 'TEX_IMAGE' and node.image:
            return node.image
    return None


class Hull:
    """An object's outline: its surface pushed out along smoothed normals, faces turned inside
    out and drawn only from behind (so only the rim round the silhouette shows)."""

    def __init__(self, obj, material):
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bm.normal_update()
        self.base = [v.co.copy() for v in bm.verts]
        self.normals = [v.normal.copy() for v in bm.verts]
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(obj.name + '.hull')
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(material)
        self.obj = bpy.data.objects.new(obj.name + '.hull', mesh)
        self.obj.matrix_world = obj.matrix_world
        for collection in obj.users_collection:
            collection.objects.link(self.obj)
        self.source = obj

    def width(self, w):
        verts = self.obj.data.vertices
        for v, base, normal in zip(verts, self.base, self.normals):
            v.co = base + normal * w
        self.obj.data.update()
        self.obj.matrix_world = self.source.matrix_world


def setup():
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.film_transparent = True
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    layers = bpy.context.view_layer.layer_collection.children
    layers['Hunter'].exclude = False
    outline = emission_material('review_outline', '#000000')
    outline.use_backface_culling = True
    hulls = []
    # The Hunter, as the game draws the player's own: its body one flat colour, eyes and
    # flashlight their textures.
    body = emission_material('review_body', SELF_COLOR)
    for obj in list(bpy.data.collections['Hunter'].objects):
        source = obj.material_slots[0].material
        image = find_image(source)
        obj.material_slots[0].material = emission_material('review_' + source.name, image=image) if image else body
        hulls.append(Hull(obj, outline))
    masks = {}
    for mask_id in MASK_IDS:
        name = f'mask_{mask_id}'
        if name not in bpy.data.objects:
            continue
        obj = bpy.data.objects[name]
        # Set directly, so it holds at once (a location waits for the next scene update).
        obj.matrix_world = Matrix.Identity(4)
        obj.material_slots[0].material = emission_material('review_' + name, image=find_image(obj.material_slots[0].material))
        for other in obj.users_collection[0].objects:
            if other.type == 'EMPTY':
                other.hide_render = True
        masks[mask_id] = (obj, Hull(obj, outline))
        layers[name].exclude = True
    camera_data = bpy.data.cameras.new('review_camera')
    camera_data.type = 'ORTHO'
    camera = bpy.data.objects.new('review_camera', camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    return scene, camera, hulls, masks


def look_from(camera, target, yaw, pitch, distance=6.0):
    yaw, pitch = math.radians(yaw), math.radians(pitch)
    d = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    camera.location = target + d * distance
    camera.rotation_euler = (target - camera.location).to_track_quat('-Z', 'Y').to_euler()
    return camera


def projected(points, yaw, pitch):
    """Screen extents (x0, x1, y0, y1) of `points` seen from (yaw, pitch), orthographically."""
    yaw, pitch = math.radians(yaw), math.radians(pitch)
    forward = -Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    right = forward.cross(Vector((0, 0, 1))).normalized()
    up = right.cross(forward).normalized()
    xs = [p.dot(right) for p in points]
    ys = [p.dot(up) for p in points]
    return min(xs), max(xs), min(ys), max(ys), right, up


def framing(objects, floor=0.62):
    """One frame for every view of every mask, so the sheets and the overview share a scale: an
    orthographic scale that fits the head and the tallest and widest masks in all five views, and
    a target that puts the foot of the frame just under the chin."""
    points = [obj.matrix_world @ v.co for obj in objects for v in obj.data.vertices]
    points = [p for p in points if p.z > floor]
    width = height = 0.0
    for _, yaw in VIEWS:
        x0, x1, y0, y1, right, up = projected(points, yaw, PITCH)
        width = max(width, x1 - x0)
        height = max(height, y1 - y0)
    scale = max(height + 0.14, width * CELL[1] / CELL[0] * 1.08)
    target = Vector((0, 0, min(p.z for p in points) - 0.07 + scale / 2))
    return target, scale


def render(scene, path, resolution, samples, filter_size):
    scene.render.resolution_x, scene.render.resolution_y = resolution
    scene.render.resolution_percentage = 100
    scene.eevee.taa_render_samples = samples
    scene.render.filter_size = filter_size
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def main():
    only = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    scene, camera, hulls, masks = setup()
    layers = bpy.context.view_layer.layer_collection.children
    RENDERS.mkdir(parents=True, exist_ok=True)
    hunter_objects = list(bpy.data.collections['Hunter'].objects)
    head = [o for o in hunter_objects if o.name.endswith('Cube.005') and not o.name.endswith('hull')]
    target, scale = framing([masks[i][0] for i in MASK_IDS if i in masks] + head)
    for animal in ANIMALS:
        ids = [i for i in MASK_IDS if i.startswith(animal + '_') and i in masks and (not only or i in only)]
        if not ids:
            continue
        for mask_id in ids:
            obj, hull = masks[mask_id]
            layers[f'mask_{mask_id}'].exclude = False
            for h in hulls + [hull]:
                h.width(OUTLINE)
            camera.data.ortho_scale = scale
            for view, yaw in VIEWS:
                look_from(camera, target, yaw, PITCH)
                render(scene, RENDERS / f'{mask_id}_{view}.png', CELL, 16, 1.5)
            # The game's camera, small and unsmoothed.
            for h in hulls + [hull]:
                h.width(GAME_OUTLINE)
            camera.data.ortho_scale = GAME_PX / GAME_PX_PER_UNIT
            look_from(camera, Vector((0, 0, 0.78)), GAME_YAW, GAME_PITCH)
            render(scene, RENDERS / f'{mask_id}_game.png', (GAME_PX, GAME_PX), 1, 0.0)
            layers[f'mask_{mask_id}'].exclude = True
            print('MASK rendered', mask_id)


main()
