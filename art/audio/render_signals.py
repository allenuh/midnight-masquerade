"""Round 04 audio. Run python -B art/audio/render_signals.py with NumPy and SciPy."""
from pathlib import Path

import numpy as np

from render import RATE, TAU, Sound, fade, hz, time
from render_finale import echo, vowel, wandering
from render_rescue import key, sweep

DEST = Path(__file__).resolve().parent / "round-04"


def save(a, group, i, part, level, room=.18, mono=False):
    a.save(f"{group}/{'abc'[i]}-{part}", level, room, mono, root=DEST)


def last_laugh():
    # The voice carries the whole catch. Open into a long, low 'wah', then
    # punch through the lift with three barks and let the final vowel fall.
    a = Sound(2.94, 1719)
    for start, d, pitch, gain, jaw in [
        (0, .692, [64, 76, 88, 115, 136, 130, 91, 82], 1.14, 1.08),
        (.574, .308, [107, 179, 165, 114, 74], 1.19, 1.28),
        (.864, .252, [104, 161, 146, 105, 64], 1.08, 1.16),
        (1.111, .216, [92, 138, 117, 67], .99, 1.04),
        (1.362, .836, [97, 134, 110, 93, 70, 58, 47], 1.11, 1.14),
    ]:
        vowel(a, start, d, pitch, gain, jaw, .044, .48, tract=1.085)
        vowel(a, start+.022, d*1.03, np.array(pitch)*.742, gain*.41, jaw*.94, .079, .52, -.12, 1.32)
        # Reinforce the throat resonance with a tracking fundamental.
        t = time(d)
        u = t/d
        phase = TAU*np.cumsum(np.interp(u, np.linspace(0, 1, len(pitch)), pitch))/RATE
        x = (.102*np.sin(phase)+.057*np.sin(phase*2))*np.sin(np.pi*u)**1.3
        a.layer(start, x, gain)
        if start > 0:
            a.air(start-.012, .114, 243, 1032, .093*gain, shape=.68)
            a.air(start, .093, 1078, 2652, .027*gain, shape=.68)
    echo(a, .415)
    save(a, "voice", 0, "vocal", .244, .41)


def click(i):
    # One spring contact with a short after-rattle. No off sound or sustained tone.
    a = Sound(.149, 1730+i)
    f = [875, 526, 1210][i]
    a.hit(.001, 1.63*f, .27, .02, metal=.13)
    a.hit(.009, f, .5, .046, metal=.11)
    a.hit(.012, .47*f, .44, .06, metal=.04)
    a.air(0, .042, 720, 4880, .077, shape=.57)
    a.hit([.021, .029, .017][i], f*.81, .149, .031)
    save(a, "flashlight", i, "on", .085, .057, True)


def score(a, i, notes, start, interval, d, level, dark=False):
    """The invitation motif on plucked strings, bowed strings or celesta."""
    for j, m in enumerate(notes):
        offset = start+j*interval
        pan = .19*(-1)**j
        if i == 0:
            key(a, offset, m, level, d*.72, pan)
            a.chime(offset+.014, m+12, .19*level, d*.8, -pan)
        elif i == 1:
            a.strings(offset, m-12, level*.8, d, -.8 if dark else .14, pan)
            a.hit(offset, hz(m), .41*level, .09, pan)
        else:
            a.chime(offset, m, level*.79, d, pan, bronze=dark)
            a.chime(offset+.012, m+12, level*.15, d*.54, -pan)


def entry(i):
    # Three seconds for the role card, then a separate, shared start signal.
    for j, part in enumerate(["hunter", "host"]):
        a = Sound(2.92, 1810+i*10+j)
        for n in range(4):
            a.air(n*.042, .128, 680, 3700, .041, -.45+.26*n)
            a.hit(.019+n*.042, 611+70*n, .069, .057)
        a.thump(.16, 62 if j else 119, .21, .32)
        motif = [62, 69, 68, 69, 65] if not j else [62, 55, 56, 55, 50]
        score(a, i, motif, .14, .231, 1.32, .25, j == 1)
        if j:
            a.strings(.14, 38, .145, 2.54, -1.13)
            a.air(.21, 1.32, 103, 493, .046, shape=.54)
        else:
            a.chime(.97, 74, .071, 1.91)
            a.strings(.27, 57, .062, 2.04)
        save(a, "role", i, part, .15, .27)
    a = Sound(1.14, 1840+i)
    a.hit(.004, 383, .24, .11)
    a.thump(.008, 88, .27, .27)
    a.chime(.009, [74, 57, 81][i], .124, 1.1, bronze=i == 1)
    save(a, "role", i, "start", .14, .27)


def fear(i):
    # Private, mono and sparse. The pulse still carries the main warning.
    a = Sound(.74, 1900+i)
    a.thump(0, [70, 52, 94][i], .41, .31)
    if i == 0:
        a.air(0, .4, 124, 880, .058, shape=.51)
        a.air(.048, .22, 1050, 2890, .029)
    elif i == 1:
        a.strings(0, 49, .2, .65, -9)
        a.strings(.035, 55, .175, .57, -6)
    else:
        key(a, 0, 68, .29, .29)
        key(a, .037, 69, .27, .32)
        a.chime(.004, 81, .055, .65)
    save(a, "fear", i, "lurch", .115, .133, True)

    a = Sound(1.65, 1910+i)
    if i == 0:
        for j in range(2):
            t = j*.74
            a.air(t, .29, 474, 1740, .117, shape=1.4)
            a.air(t+.24, .49, 265, 1050, .105, shape=.62)
            a.air(t+.18, .35, 1580, 3670, .041)
    elif i == 1:
        t = time(1.63)
        x = .31*a.noise(t, 110, 425)+.087*a.noise(t, 912, 4200)
        a.layer(0, x*fade(t, .08, .32)*(.68+.28*wandering(a, t, 16)), .6)
        a.strings(0, 45, .19, 1.59, 4)
    else:
        for k in range(9):
            at = k*.154
            a.air(at, .206, 1010, 4120, .076, shape=.65)
            a.hit(at+.018, 710+44*k, .078, .044)
        a.strings(0, 69, .085, 1.49, 2)
    save(a, "fear", i, "panic", .044, .092, True)

    a = Sound(1.1, 1920+i)
    a.air(0, .95, 246, 936, .135, shape=.57)
    if i == 1:
        sweep(a, .024, .76, 288, 108, .072)
    if i == 2:
        a.chime(.018, 69, .068, 1.05)
    save(a, "fear", i, "relief", .043, .12, True)


def team(i):
    for j, part in enumerate(["down", "last", "self"]):
        a = Sound([.89, 1.74, 1.68][j], 2000+i*10+j)
        if j == 2:
            # For the fallen player's perspective, after the voice fades.
            a.thump(.018, 64, .23, .59, .31)
            a.air(.017, 1.39, 76, 393, .054, shape=.42)
            if i == 0:
                a.chime(.011, 66, .037, 1.58)
            elif i == 1:
                a.strings(.018, 45, .12, 1.32, -7)
            else:
                a.chime(.062, 81, .049, 1.46)
                a.chime(.062, 80, .029, 1.46)
        else:
            a.hit(.001, 296, .21, .18)
            score(a, i, [69, 65, 61, 57] if j else [69, 62], .015,
                  .184 if j else .132, 1.06 if j else .69, .218, True)
            if j:
                a.thump(.025, 61, .274, .443)
                a.strings(.26, 38, .073, 1.41)
        save(a, "team", i, part, [.094, .145, .086][j], .18, True)


def vision(i):
    # Host-only warning when light first reaches the body and a softer
    # transition on disappearing. There is no bearing on either cue.
    for j, part in enumerate(["lit", "veil"]):
        a = Sound(.86 if j else .53, 2100+10*i+j)
        a.air(.001, .475 if j else .24, 155, 1230, .076, shape=1.48 if j else .47)
        start, end = [(189, 547), (73, 238), (378, 821)][i]
        if i == 0:
            a.hit(.008 if not j else .321, 640, .173, .077)
            a.air(0, .58 if j else .25, 1530, 4600, .067, shape=1.56 if j else .53)
        elif i == 1:
            a.thump(.021, 75, .24, .264)
            a.strings(.0, 45, .173, .68 if j else .47, -6 if j else 4)
        else:
            a.chime(.006, 69 if j else 81, .117, .44, reverse=bool(j))
        sweep(a, .0, .398 if j else .18, end if j else start,
              start if j else end, .076)
        save(a, "vision", i, part, .071 if j else .108, .122, True)


def condition(i):
    for j, part in enumerate(["ready", "sprint", "critical"]):
        a = Sound([.46, .243, 1.543][j], 2130+i*10+j)
        if j < 2:
            f = [680, 376, 1150][i]*(1 if j else .75)
            a.hit(.004, f, .24, .06)
            a.hit(.027 if j else .07, f*1.28, .13, .07)
            if i == 1:
                a.air(0, .157, 163, 711, .036)
            if i == 2:
                a.chime(.017, 81 if j else 69, .068, .19 if j else .33)
        else:
            for n in range(8):
                a.hit(a.rng.uniform(0, .32), a.rng.uniform(693, 2108),
                      .122, .136)
            a.thump(.024, 57, .328, .52)
            if i == 0:
                a.chime(.106, 62, .084, 1.248, bronze=True)
            elif i == 1:
                a.strings(.006, 38, .172, 1.43, -5)
                a.strings(.021, 50, .142, 1.37, .75)
            else:
                a.chime(.082, 80, .129, 1.33)
                a.chime(.133, 74, .11, 1.18)
        save(a, "condition", i, part, [.051, .036, .117][j], .147, True)


def outcome(i):
    # Short result buttons. The countdown already owns the midnight bell.
    for j, part in enumerate(["caught", "expired", "defeated"]):
        a = Sound(3.42, 2200+i*10+j)
        phrase = [[62, 69, 68, 69, 65, 61, 50], [62, 57, 53, 57, 56, 50],
                  [62, 69, 74, 78, 81, 86]][j]
        score(a, i, phrase, .012, [.197, .273, .206][j], 1.22, .27, j != 2)
        for k, m in enumerate([[38, 45, 41], [38, 45, 50], [50, 57, 66]][j]):
            a.strings(.169*k+1.04, m, .147, 2.01-.095*k, -1 if j == 0 else 0, .24*k-.24)
        if i == 0:
            for t, n in [(0, 38), (.48, 45), (.96, 50)]:
                key(a, t, n, .308, .72)
        a.chime(1.29, [50, 57, 74][j], .141, 2.09, bronze=j != 2)
        save(a, "outcome", i, part, .15, .31)


def house(i):
    # Short room-tone studies, always unlinked to character positions.
    a = Sound(7.2, 2300+i)
    t = time(7.2)
    for side in [-1, 1]:
        wind = a.noise(t, 77, 210)*.22 + .06*a.noise(t, 220, 689)
        a.layer(0, wind*fade(t, .35, .74)*(.82+.23*wandering(a, t, 2)), .71, .67*side)
    if i == 0:
        a.air(.12, 4.31, 319, 416, .068, -.22)
        a.air(2.62, 3.77, 151, 271, .096, .26)
        a.chime(1.2, 88, .027, 2.93, -.56)
        a.chime(1.76, 86, .036, 3.07, .2)
    elif i == 1:
        for p in [-.6, .6]:
            a.layer(0, a.noise(t, 890, 6820)*fade(t, .37, .76), .093, p)
        a.air(1.03, 3.87, 39, 95, .26, .17, shape=.54)
        for k in range(68):
            a.hit(a.rng.uniform(.39, 6.76), a.rng.uniform(390, 2380),
                  .045, a.rng.uniform(.008, .062), a.rng.uniform(-.72, .72))
    else:
        for k, m in enumerate([62, 69, 68, 69, 65, 62, 58, 61, 64, 57]):
            a.strings(.4+k*.56, m, .092, 1.05, 0, .25*np.sin(k))
        for k in range(4):
            a.strings(.18+k*1.59, [38, 34, 33, 38][k], .116, 2.19)
    save(a, "house", i, "room", .024, .44)


if __name__ == "__main__":
    last_laugh()
    for index in range(3):
        for render in (click, entry, fear, team, vision, condition, outcome, house):
            render(index)
    print(f"Rendered 58 sounds in {DEST}")
