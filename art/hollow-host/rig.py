"""Build the standalone Hollow Host motion study in Blender 5.2.

blender -b --factory-startup --python-exit-code 1 --python art/hollow-host/rig.py
Run build.py first if the static source has changed. This leaves the source intact.
Append -- --game for the larger in-game Host and its lower grip target.
"""
from math import cos, radians, sin, tau
from pathlib import Path
import sys

import bpy
from mathutils import Euler, Vector

OUT = Path(__file__).resolve().parent
GAME = '--game' in sys.argv
sys.path.insert(0, str(OUT))
sys.dont_write_bytecode = True
from gestures import DURATION, gesture  # noqa: E402

bpy.ops.wm.open_mainfile(filepath=str(OUT / "Hollow Host.blend"), load_ui=False)
scene = bpy.context.scene
scene.render.fps = 30
scene.frame_start = 0
scene.frame_end = 119
objects = [obj for obj in scene.objects if obj.type == 'MESH']
data = bpy.data.armatures.new("Host")
rig = bpy.data.objects.new("Host", data)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
data.display_type = 'STICK'
rig.show_in_front = True
bpy.ops.object.mode_set(mode='EDIT')
SIDES = [(-1, '.R'), (1, '.L')]
BASE = 307 + (788-307)*1.18


def point(x, y, z):
    """Same design coordinates as build.py, with the body's length adjustment."""
    return Vector((x, y, BASE-z-max(0, z-307)*.18))/400


def bone(name, head, tail, parent):
    b = data.edit_bones.new(name)
    b.head, b.tail = head, tail
    if parent:
        b.parent = data.edit_bones[parent]
        b.use_connect = False
    return name


bone('Root', (0, 0, 0), (0, 0, .20), None)
bone('Chest', point(0, 0, 316), point(0, 0, 260), 'Root')
bone('Head', point(0, 0, 260), point(0, -22, 50), 'Chest')
bone('HoodBend', point(-46, 110, 92), point(-149, 141, 133), 'Head')
bone('HoodTip', point(-149, 141, 133), point(-228, 156, 280), 'HoodBend')
bone('Mist', point(0, 0, 322), point(0, 32, 553), 'Chest')
bone('Wisp', point(0, 32, 553), point(0, 56, 780), 'Mist')
for s, suffix in SIDES:
    shoulder = point(s*119, 0, 302)
    elbow = point(s*174, -11, 416)
    wrist = point(s*200, -53, 528)
    bone('UpperArm'+suffix, shoulder, elbow, 'Chest')
    bone('Forearm'+suffix, elbow, wrist, 'UpperArm'+suffix)
    bone('Hand'+suffix, wrist, point(s*189, -72, 582), 'Forearm'+suffix)
    for j in range(4):
        u = j-1.5
        bone('Digit'+str(j)+suffix, point(s*(193+21*u), -71-14*u, 579),
             point(s*(187+28*u), -85-14*u, 640), 'Hand'+suffix)
    bone('Thumb'+suffix, point(s*185, -65, 558), point(s*143, -73, 610), 'Hand'+suffix)
    prev = 'Chest'
    for name, a, b in [('Drape', (79, 0, 317), (110, 26, 478)),
                       ('Fold', (110, 26, 478), (122, 47, 607)),
                       ('Train', (122, 47, 607), (168, 90, 710)),
                       ('Fringe', (168, 90, 710), (243, 141, 785))]:
        prev = bone(name+suffix, point(s*a[0], *a[1:]), point(s*b[0], *b[1:]), prev)
bpy.ops.object.mode_set(mode='OBJECT')
bpy.context.view_layer.update()


def blend(value, stops):
    """Smooth overlap across each joint. End sections stay rigid."""
    last, prev = stops[0]
    for limit, name in stops[1:]:
        if value < limit:
            t = max(0, (value-last)/(limit-last))
            t = t*t*(3-2*t)
            return [(prev, 1-t), (name, t)]
        last, prev = limit, name
    return [(prev, 1)]


def weights(obj, v):
    name = obj.name
    suffix = name[-2:]
    down = BASE-(obj.matrix_world @ v.co).z*400
    z = 307+(down-307)/1.18
    if name.startswith(('Spiral horn', 'Split ivory')):
        return [('Head', 1)]
    if name == 'Oxblood hood':
        # The 24-vertex cross sections follow the curl even behind the horns.
        assert len(obj.data.vertices) == 554
        row = (v.index-121)//24
        return blend(row, [(4, 'Head'), (9, 'HoodBend'), (14, 'HoodTip')])
    if name == 'Torn collar':
        return [('Chest', 1)]
    if name.startswith('Mantle'):
        return blend(z, [(314, 'Chest'), (392, 'Drape'+suffix), (541, 'Fold'+suffix),
                         (659, 'Train'+suffix), (758, 'Fringe'+suffix)])
    if name.startswith(('Shadow', 'Billow')):
        return blend(z, [(318, 'Chest'), (443, 'Mist'), (685, 'Wisp')])
    if name.startswith('Sleeve'):
        return blend(z, [(393, 'UpperArm'+suffix), (439, 'Forearm'+suffix)])
    if name.startswith('Bell cuff'):
        return [('Forearm'+suffix, 1)]
    if name.startswith('Claw'):
        # The palm, four finger tubes and thumb are separate connected islands.
        assert len(obj.data.vertices) == 236
        i = v.index
        if i < 47:
            return [('Hand'+suffix, 1)]
        if i < 199:
            digit = 'Digit'+str((i-47)//38)+suffix
            return blend(z, [(580, 'Hand'+suffix), (597, digit)])
        return blend(z, [(555, 'Hand'+suffix), (578, 'Thumb'+suffix)])
    raise ValueError(name)


for obj in objects:
    obj.parent = rig
    mod = obj.modifiers.new('Skin', 'ARMATURE')
    mod.object = rig
    for v in obj.data.vertices:
        influences = weights(obj, v)
        assert abs(sum(w for _, w in influences)-1) < 1e-6
        for name, w in influences:
            if w < 1e-7:
                continue
            assert name in data.bones
            group = obj.vertex_groups.get(name) or obj.vertex_groups.new(name=name)
            group.add([v.index], w, 'REPLACE')


# Pose angles use the character's resting axes. Positive X pitches the torso
# forward and sweeps hanging cloth back. Bone local axes follow the anatomy.
rest = {b.name: b.matrix_local.to_quaternion() for b in data.bones}
rig.animation_data_create()


def angles(x, y=0, z=0):
    return Euler(tuple(map(radians, (x, y, z))), 'XYZ').to_quaternion()


def sample(mode, phase, frame):
    theta = tau*phase
    wave = sin(theta)
    pulse = cos(theta*2-.4)
    turn = sin(theta-.64)
    rotations = {'Root': angles(0)}

    def pose(name, q, absolute=False):
        b = rig.pose.bones[name]
        parent = rotations[b.parent.name]
        local = parent.inverted() @ q if absolute else q
        rotations[name] = q if absolute else parent @ q
        basis = rest[name]
        rot = basis.inverted() @ local @ basis
        if (rot.dot(b.rotation_quaternion) if frame else rot.w) < 0:
            rot.negate()
        b.rotation_quaternion = rot
        b.keyframe_insert('rotation_quaternion', frame=frame, group=name)

    def at(name, x, y=0, z=0):
        pose(name, angles(x, y, z), absolute=True)

    if mode in DURATION:
        offset = gesture(mode, frame, pose, at, angles, point, GAME)
        chest = rig.pose.bones['Chest']
        chest.location = rest['Chest'].inverted() @ Vector(offset)
        chest.keyframe_insert('location', frame=frame, group='Chest')
        return

    idle, sprint = mode == 'Idle', mode == 'Sprint'
    if idle:
        pitch, bank, twist = 1.3+1.55*turn, 1.65*wave, 2.5*sin(theta+.75)
        offset = (.017*turn, .013*cos(theta), .079+.043*wave+.008*pulse)
        nod = -1.2+2.3*sin(theta-.86)+.65*pulse
        look, tilt = 5.8*sin(theta+.24), -3.1*sin(theta-.84)
    elif sprint:
        pitch, bank, twist = 30+2.2*wave, 4+2.5*turn, 14+2.8*sin(theta+.92)
        offset = (.043*turn, -.24+.033*cos(theta), -.07+.044*wave+.006*pulse)
        nod, look, tilt = 8+1.4*turn, 1.6*wave, 2-1.7*turn
    else:
        pitch, bank, twist = 11+2.4*pulse, 3.7*turn, 5.8*sin(theta+.75)
        offset = (.048*wave, -.068+.014*sin(2*theta), .05+.038*sin(2*theta-.55))
        nod, look, tilt = 1.5+1.6*cos(2*theta-1.1), 2.3*turn, -2.2*wave
    chest = rig.pose.bones['Chest']
    chest.location = rest['Chest'].inverted() @ Vector(offset)
    chest.keyframe_insert('location', frame=frame, group='Chest')
    at('Chest', pitch, bank, twist)
    at('Head', nod, tilt, look)
    wind = 0 if idle else (1 if sprint else .45)
    pose('HoodBend', angles(32*wind+(4+5*wind)*sin(theta-1.2),
                            4*cos(theta-.3), 3*turn))
    pose('HoodTip', angles(17*wind+(9+6*wind)*sin(theta-2.47),
                           6*sin(theta-1.5), 4*cos(theta)))
    at('Mist', 1+wind*32+(2+3*wind)*turn, 3*wave, 4*sin(theta-.8))
    at('Wisp', 2+wind*42+(6+4*wind)*sin(theta-2.1), 6*sin(theta-1.7), 8*turn)

    for s, side in SIDES:
        a = theta + (0 if s < 0 else tau/2)
        drift = sin(a-.7)
        reach = sprint and s < 0
        if idle:
            upper = (6+4*drift, -s*(3+1.9*wave), 3*turn)
            fore = (-1+5*sin(a-1.4), -s*(2.5+2*turn), 2*wave)
            hand = (-5+7*sin(a-2.15), s*(1+3*turn), s*(5+5*sin(a-.4)))
        elif reach:
            # Aim the claws down the line of travel. Counter the chest's
            # lateral drift so the reach stays centered through the stride.
            upper = (-61+2*drift, 1+2*wave, 25-wave)
            fore = (-86+2*sin(a-.8), 2, 38-2*turn)
            hand = (-121+4*sin(a-1.65), -8+6*turn, 23-4*turn)
        elif sprint:
            upper = (58+7*drift, -14+3*wave, -12)
            fore = (51+9*sin(a-1.33), -12+3*wave, -10)
            hand = (38+11*sin(a-1.9), 3+4*turn, -12+6*turn)
        else:
            upper = (25+9*drift, -s*(8+3*wave), 2*turn)
            fore = (18+11*sin(a-1.13), -s*(7+3*turn), 4*turn)
            hand = (11+12*sin(a-1.78), s*(3+4*turn), s*(3+7*wave))
        at('UpperArm'+side, *upper)
        at('Forearm'+side, *fore)
        at('Hand'+side, *hand)
        for j in range(4):
            flex = sin(a-1.8-j*.43)
            spread = (j-1.5)*(12 if reach else 1.7)
            pose('Digit'+str(j)+side, angles((6 if reach else 2)+4*flex,
                                              -s*(spread+3*flex), 0))
        pose('Thumb'+side, angles(-6 if reach else 0, s*(13 if reach else 3)*(.9+.1*wave)))

        # Travel down the mantle in sequence. The hems lag the motion at the
        # shoulders, with different lateral timing on each side.
        for i, name in enumerate(['Drape', 'Fold', 'Train', 'Fringe']):
            lag = theta-.78*i+s*.53
            trail = ([1, 3, 2, -2] if idle else
                     [32, 44, 53, 42] if sprint else [11, 18, 24, 17])[i]
            flutter = (2+2.0*i)*(1+wind*.8)
            at(name+side, trail+flutter*(sin(lag)+.23*cos(2*lag+.5)),
               s*(1+wind*3)+(.95+1.65*i)*sin(lag-.85),
               (2+2*i)*cos(lag+.15)-s*wind*3)


actions = {}
clips = [('Idle', 120, 5), ('Walk', 54, 3), ('Sprint', 30, 2)]
clips.extend((name, frames, 1) for name, frames in DURATION.items())
for mode, duration, step in clips:
    action = bpy.data.actions.new(mode)
    action.use_fake_user = True
    rig.animation_data.action = action
    actions[mode] = action
    for frame in range(0, duration+1, step):
        sample(mode, frame/duration if mode in DURATION else (frame % duration)/duration, frame)
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                for curve in bag.fcurves:
                    if mode not in DURATION:
                        curve.modifiers.new('CYCLES')
    print(mode, list(action.frame_range))

rig.animation_data.action = actions['Idle']
scene.frame_set(0)
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.overlay.show_overlays = False
            space.region_3d.view_location = (0, 0, 1.155)
            space.region_3d.view_distance = 4.15
            space.region_3d.view_rotation = Vector((-.57, 1, -.16)).to_track_quat('-Z', 'Y')
            space.region_3d.view_perspective = 'ORTHO'
            space.shading.light = 'FLAT'
            space.shading.color_type = 'TEXTURE'
            space.shading.show_object_outline = False
            space.shading.background_type = 'WORLD'
bpy.context.preferences.filepaths.save_version = 0
if not GAME:
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'Hollow Host - Motion.blend'), compress=True)
target = OUT.parents[1] / 'src/client/assets/hollow-host.glb' if GAME else OUT / 'Hollow Host - Motion.glb'
bpy.ops.export_scene.gltf(
    filepath=str(target), export_format='GLB',
    export_animations=True, export_animation_mode='ACTIONS', export_anim_single_armature=True,
    export_force_sampling=True, export_frame_range=False, export_optimize_animation_size=True,
    export_skins=True, export_cameras=False, export_lights=False)
