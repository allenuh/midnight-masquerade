"""One-shot actions, sampled at 30 fps. See the motion viewer for partner and FX."""
from math import sin, cos, sqrt, radians
from mathutils import Matrix, Quaternion, Vector

DURATION = {'Catch': 60, 'Stagger': 30, 'Exorcism': 180}


def ease(t, start, end):
    u = min(1, max(0, (t-start)/(end-start)))
    return u*u*(3-2*u)


def curve(t, *keys):
    value = keys[0][1]
    for (start, a), (end, b) in zip(keys, keys[1:]):
        if t <= end:
            return a+(b-a)*ease(t, start, end)
        value = b
    return value


def basis(forward, wide):
    f = Vector(forward).normalized()
    n = f.cross(Vector(wide)).normalized()
    return Matrix([f, n.cross(f), n]).transposed().to_quaternion()


def catch_arm(f, offset, chest, point, angles, game):
    # The partner faces -63 degrees. Keep the pad of the palm an unchanging
    # distance from the temple, below the bases of the ears and antlers.
    normal = Vector((cos(1.10), -sin(1.10), 0))
    facing = Vector((-sin(1.10), -cos(1.10), 0))
    grip = ease(f, 4, 11)
    let_go = ease(f, 47, 55)
    lift = (.62 if game else .54)*ease(f, 14, 31)
    hold = 1-let_go
    # At 1.10x the base game height, match the Hunter's mask and its
    # temple above the floor (see catchFrame in src/client/host-motion.ts).
    head = Vector((-.34, -1.105, 1.116+lift) if game else (-.30, -1.21, 1.24+lift))
    contact = head-normal*(.454 if game else .458)+facing*(.052 if game else .049)
    # Match the palm plane to the curved mask, with fingers around the rim.
    hand = basis(facing+.66*normal, (0, 0, -1)) @ basis((.13, -.25, -1), (-.83, -.55, 0)).inverted()
    wrist = contact - hand @ Vector((.027, -.061, -.122))
    shoulder = point(0, 0, 316)+offset+chest @ (point(-119, 0, 302)-point(0, 0, 316))
    # Analytic two-bone solve, with the elbow held outside the ribs.
    upper = point(-174, -11, 416)-point(-119, 0, 302)
    fore = point(-200, -53, 528)-point(-174, -11, 416)
    line = wrist-shoulder
    d = line.length
    if 11 <= f <= 47:
        assert d < upper.length+fore.length, (f, d)
    axis = line.normalized()
    pole = Vector((-1, .10, -.43))
    bend = (pole-axis*axis.dot(pole)).normalized()
    along = (upper.length_squared-fore.length_squared+d*d)/(2*d)
    elbow = shoulder+axis*along+bend*sqrt(max(0, upper.length_squared-along**2))
    # Sweep horizontally from outside the head. Retain the cuff's roll.
    swing = ease(f, 0, 5)
    wind = [angles(-58, 4, -10-22*swing), angles(-84, 0, -7-21*swing),
            angles(-102, -8, -18*swing)]
    end = [angles(-37, 12, -30), angles(-48, 0, -22), angles(-61, 3, -15)]
    solved = [upper.rotation_difference(elbow-shoulder),
              fore.rotation_difference(wrist-elbow), hand]
    return [a.slerp(b, grip).slerp(c, 1-hold).slerp(
            angles(5-i*4, 3), ease(f, 55, 60)) for i, (a, b, c) in enumerate(zip(wind, solved, end))]


def gesture(mode, f, pose, at, angles, point, game=False):
    catch, stun = mode == 'Catch', mode == 'Stagger'
    if catch:
        lunge = curve(f, (0, .7), (5, .4), (11, 1), (16, 1), (32, .75), (48, .75), (60, 0))
        lift = ease(f, 14, 31)-ease(f, 49, 60)
        sweep = sin(f*.31)*max(0, 1-f/12)
        offset = Vector((-.02*lunge, -.30*lunge-.052*lift, .08-.17*lunge+.495*lift))
        if game:
            offset += Vector((0, -.06*lunge, -.022*lunge))
        chest = angles(25*lunge-16*lift, 2*lunge, 16*lunge-18*sweep)
        head = (11*lunge-10*lift, 3*lunge, -9*lunge)
        guard = 0
        force = .85*lunge
        spread = 9*lunge
        right = catch_arm(f, offset, chest, point, angles, game)
    elif stun:
        # Sharp hit, a shield across the face, then a slower recovery.
        hit = curve(f, (0, 0), (4, 1), (10, .46), (16, .58), (25, -.08), (30, 0))
        guard = curve(f, (0, 0), (6, 1), (13, .92), (20, .61), (29, 0))
        offset = Vector((.094*hit, .25*hit, .08+.085*hit-.073*guard))
        chest = angles(-26*hit+13*guard, 13*hit, -22*hit)
        head = (-34*hit+28*guard, 16*hit, 30*guard)
        force = -.57*hit
        spread = 8*guard
    else:
        shock = curve(f, (0, 0), (5, 1), (14, 0))
        fold = curve(f, (4, 0), (17, 1), (25, .85), (36, 0))
        arch = curve(f, (22, 0), (39, 1), (48, .85), (64, 1), (95, .96), (128, .44), (159, 0))
        rise = ease(f, 19, 100)
        tremor = arch*(sin(f*1.73)+.43*cos(f*2.38))
        offset = Vector((.025*tremor, .1*shock+.12*arch, .08-.067*fold+.30*rise+.022*tremor))
        chest = angles(30*fold-21*shock-23*arch, 4*tremor, 9*fold+6*arch*sin(f*.23))
        head = (33*fold-26*shock-54*arch+4*tremor, 9*fold+5*tremor, 9*arch*sin(.33*f))
        force = .42*fold-.18*arch
        spread = 11*arch
    pose('Chest', chest, True)
    at('Head', *head)
    flutter = sin(f*.38)
    pose('HoodBend', angles(27*force+5*flutter, 4*cos(.3*f), 3*flutter))
    pose('HoodTip', angles(17*force+9*sin(.38*f-1.3), 7*flutter, 4*cos(.23*f)))
    at('Mist', 23*force, 3*flutter, 4*cos(f*.22))
    at('Wisp', 36*force+6*flutter, 6*cos(.27*f), 7*flutter)
    for s, side in [(-1, '.R'), (1, '.L')]:
        curl = 0
        if catch and s < 0:
            arm = right
            curl = ease(f, 9, 14)-ease(f, 45, 49)
        elif catch:
            arm = [angles(5+48*lunge-22*lift, -3-14*lunge, -9*lunge),
                   angles(40*lunge-28*lift, -2-9*lunge, -8*lunge),
                   angles(25*lunge-21*lift, 1, -10*lunge)]
        elif stun:
            if s < 0:
                arm = [angles(5-62*guard, 5+10*guard, -5*guard),
                       angles(-96*guard, 0, 26*guard), angles(-5-120*guard, -9*guard, 46*guard)]
            else:
                arm = [angles(5+29*hit, -4-38*guard, -5*guard),
                       angles(-27*guard, -3-27*guard), angles(-6-36*guard, -16*guard)]
        else:
            # Contraction before extension, followed by asymmetric spasms.
            throw = arch*(1+.05*s*sin(.27*f))
            arm = [angles(5-26*fold-20*throw, -s*(4+17*fold+69*throw), s*(6*fold-13*throw)),
                   angles(-65*fold-10*throw, -s*(3+118*throw+4*tremor), -s*35*fold),
                   angles(-5-83*fold-17*throw, -s*(124*throw+9*tremor), -s*28*fold)]
        for name, rotation in zip(['UpperArm', 'Forearm', 'Hand'], arm):
            pose(name+side, rotation, True)
        for j in range(4):
            finger = angles(3*sin(.37*f-.5*j), -s*(j-1.5)*(2+spread)*(1-.75*curl))
            if catch and s < 0:
                finger = Quaternion(Vector((-.83, -.55, 0)), radians(12-18*curl)) @ finger
            pose('Digit'+str(j)+side, finger)
        pose('Thumb'+side, angles(-4*curl, s*(3+spread-12*curl)))
        for i, name in enumerate(['Drape', 'Fold', 'Train', 'Fringe']):
            t = f-2*i
            lag = .29*t+.54*s
            if catch:
                trail = curve(t, (0, 32), (9, 39), (23, 6), (36, -4), (49, 8), (60, 1))
            elif stun:
                trail = curve(t, (0, 2), (6, -27), (18, 13), (25, 1))
            else:
                trail = 15*fold-7*arch+6*arch*sin(lag)
            at(name+side, trail*(1+.12*i)+(2+2*i)*sin(lag),
               s*(2+spread*.32)+(2+i)*cos(lag), (3+2*i)*sin(lag-.63))
    return offset
