"""Render the second set of original Midnight Masquerade sound effects.

Run python -B art/audio/render_rescue.py with NumPy and SciPy installed.
"""
from pathlib import Path

import numpy as np

from render import RATE, TAU, Sound, fade, hz, time

DEST = Path(__file__).resolve().parent / "round-02"


def save(a, group, i, part, level, room=.18, mono=False):
    a.save(f"{group}/{'abc'[i]}-{part}", level, room, mono, root=DEST)


def key(a, start, m, gain, d=.46, pan=0):
    """Damped pizzicato with a slightly sharp attack and a wooden key."""
    t = time(d)
    phase = TAU * hz(m) * (t+.00033*(1-np.exp(-96*t)))
    x = sum(v * np.sin(phase*k*(1+.00011*k*k)) * np.exp(-(3.4+.62*k)*t/d)
            for k, v in enumerate([0, 1, .52, .21, .18, .16, .063, .04]))
    a.layer(start, x*fade(t, .0015, .04), gain, pan)
    a.hit(start, 940, gain*.24, .036, pan)


def sweep(a, start, d, f0, f1, gain, pan=0):
    t = time(d)
    phase = TAU * np.cumsum(f0 * (f1/f0)**(t/d)) / RATE
    x = np.sin(phase) + .23*np.sin(2*phase) + .13*np.sin(3*phase)
    a.layer(start, x*fade(t, .019, .06)*np.sin(np.pi*t/d)**.54, gain, pan)


def battery(i):
    # Half, low and empty descend within the same key. No recurring alarm.
    for j, part in enumerate(["half", "low", "empty"]):
        a = Sound([.47, .70, .82][j], 401+10*i+j)
        if i == 0:
            for k, note in enumerate([[74], [69, 65], [62, 57, 50]][j]):
                key(a, k*.132, note, .38, .35)
                a.chime(k*.132+.012, note+12, .066, .32)
        elif i == 1:
            a.hit(0, 434, .22, .092)
            for k in range(2 if j == 1 else 1):
                sweep(a, k*.2, [.18, .16, .49][j], [486, 385, 302][j], [387, 257, 61][j], .22)
                a.air(k*.2, .15, 520, 1400, .041, shape=.52)
            if j == 2:
                a.hit(.46, 219, .28, .107)
        else:
            for k, note in enumerate([[86], [81, 81], [77, 73, 69]][j]):
                a.chime(k*.143, note, .25, .39)
                a.chime(k*.143+.009, note-12, .112, .39)
                a.hit(k*.143, 1200, .083, .073)
        save(a, "battery", i, part, [.077, .108, .132][j], .095, mono=True)


def pickup(i):
    a = Sound(1.44, 450+i)
    a.air(0, .33, 780, 4200, .04, shape=1.3)
    if i == 0:
        for k, m in enumerate([74, 81, 86]):
            a.chime(.05+k*.10, m, .24-.03*k, 1.04, .22*(k-1))
    elif i == 1:
        a.thump(0, 130, .16, .20)
        a.chime(.02, 69, .15, 1.37, bronze=True)
        a.chime(.142, 76, .105, 1.19)
    else:
        for k, m in enumerate([62, 65, 69, 74, 76, 77]):
            key(a, k*.066, m, .20, .59, -.35+.14*k)
        a.chime(.33, 89, .071, .98)
    save(a, "pickup", i, "spawn", .124, .29)

    a = Sound(1.03, 470+i)
    a.hit(0, 472, .35, .08)
    a.hit(.058, 264, .56, .124)
    if i == 0:
        a.hit(.074, 1320, .26, .08)
        sweep(a, .063, .163, 259, 594, .176)
        a.chime(.18, 86, .125, .71)
    elif i == 1:
        a.thump(.059, 121, .47, .227)
        a.air(.01, .33, 360, 1800, .061)
        a.hit(.115, 778, .18, .22)
        key(a, .17, 62, .19)
    else:
        for k, m in enumerate([74, 81, 86]):
            key(a, .063+k*.057, m, .23, .44)
            a.chime(.068+k*.057, m, .14, .78)
    save(a, "pickup", i, "collect", .165)


def sprint(i):
    a = Sound(.71, 510+i)
    a.thump(.02, [83, 54, 102][i], .37, .28)
    a.air(0, .42, 95, 786, .16, shape=.6)
    if i == 0:
        for j in range(4):
            a.air(.05*j, .21, 680, 3900, .078, -.34+.19*j)
    elif i == 1:
        a.breath(0, .48, .81, -9)
        a.strings(.015, 40, .18, .65, 6)
    else:
        sweep(a, 0, .31, 178, 550, .22)
        a.chime(.008, 69, .112, .58, bronze=True)
        a.chime(.045, 81, .082, .46, reverse=True)
    save(a, "sprint", i, "launch", .17)

    # Let the rush undulate without a hard rhythmic footfall.
    a = Sound(1.82, 530+i)
    t = time(1.82)
    for side in [-1, 1]:
        low = a.noise(t, 80, [422, 210, 570][i])
        high = a.noise(t, 560, [2200, 900, 1450][i])
        wind = .12*low + .044*high
        gust = .77 + .14*np.sin(11*t+side) + .09*np.sin(17*t)
        a.layer(0, wind*fade(t, .125, .225)*gust, .82, side*.54)
    if i == 0:
        for k in range(7):
            a.air(k*.23, .24, 650, 3200, .082, (-1)**k*.29)
    elif i == 1:
        a.strings(.012, 37, .11, 1.7, -2)
        a.breath(.33, 1.03, .34, 2)
    else:
        for k in range(5):
            a.chime(.3*k, [69, 76, 81, 76, 69][k], .037, .56, .26*(-1)**k)
    save(a, "sprint", i, "rush", .075, .15)

    a = Sound(.78, 550+i)
    a.air(.01, .47, 137, 935, .146, shape=.5)
    if i == 0:
        a.air(0, .24, 670, 3350, .09)
        a.hit(.19, 318, .093)
    elif i == 1:
        a.breath(0, .56, .52, -12)
        a.thump(.06, 53, .24, .4)
    else:
        sweep(a, .012, .31, 490, 159, .11)
        a.chime(.135, 62, .07, .61)
    save(a, "sprint", i, "brake", .105)


def stagger(i):
    a = Sound(.96, 600+i)
    a.thump(0, [74, 51, 112][i], .69, .345)
    if i == 0:
        # Porcelain tap and a spray of increasingly small fragments.
        a.hit(.008, 689, .67, .151)
        for k in range(12):
            t = .018+.45*(k/12)**1.6
            a.hit(t, a.rng.uniform(1080, 2750), .21*(1-k/14), .139, a.rng.uniform(-.55, .55))
        a.chime(.012, 81, .092, .86)
    elif i == 1:
        a.hit(.009, 178, .62, .25)
        a.breath(.013, .539, 1.48, -11)
        a.strings(.014, 51, .38, .85, -8)
    else:
        for k, m in enumerate([50, 56, 62, 68]):
            key(a, .009*k, m, .42, .39)
        a.chime(.018, 62, .26, .84, bronze=True)
        a.air(.01, .226, 440, 2600, .12, shape=.45)
    save(a, "stagger", i, "hit", .216, .26)

    a = Sound(.58, 620+i)
    a.air(0, .28, 182, 1500, .095)
    if i == 0:
        a.hit(.08, 884, .24, .17)
        a.hit(.105, 562, .27, .129)
    elif i == 1:
        a.breath(.01, .39, .52, 5)
    else:
        key(a, .05, 57, .15)
        key(a, .108, 62, .12)
    save(a, "stagger", i, "recover", .081)


def burn(i):
    # The initial flash is already in round 01. These layers sustain and extinguish it.
    a = Sound(3.05, 670+i)
    t = time(3.05)
    for side in [-1, 1]:
        flicker = 1+.22*np.sin(12*t+side)+.17*np.sin(26*t+side)+.2*np.sin(5*t-side)
        flame = .09*a.noise(t, 66, [305, 174, 292][i]) + .038*a.noise(t, 380, [2400, 1120, 3440][i])
        a.layer(0, flame*flicker*fade(t, .16, .2), .79, .57*side)
    for k in range([76, 25, 46][i]):
        start = a.rng.uniform(.05, 2.89)
        a.hit(start, a.rng.uniform(330, 2220), a.rng.uniform(.04, .19), a.rng.uniform(.009, .044), a.rng.uniform(-.64, .64))
    if i == 1:
        a.strings(.05, 38, .16, 2.89, 1.8)
        a.strings(.14, 45, .09, 2.69, -1.5)
    elif i == 2:
        for k in range(11):
            a.chime(.22*k, [86, 81, 77, 74][k%4], .053, .77, .48*np.sin(k), reverse=True)
    save(a, "burn", i, "flames", .074, .132)

    a = Sound(.883, 680+i)
    a.thump(.039, 75, .35, .27)
    a.air(0, .38, 160, 2080, .102, shape=.55)
    if i == 0:
        a.air(.11, .47, 1900, 5920, .041, shape=.54)
    elif i == 1:
        a.breath(0, .61, .84, -6)
    else:
        a.chime(0, 74, .125, .25, reverse=True)
        a.chime(.244, 57, .09, .55, bronze=True)
    save(a, "burn", i, "out", .13)


def revival(i):
    a = Sound(.76, 710+i)
    a.air(0, .26, 475, 2100, .052)
    if i == 0:
        a.chime(.02, 74, .137, .73)
    elif i == 1:
        sweep(a, .02, .31, 145, 294, .13)
        a.breath(.04, .45, .28, 5)
    else:
        key(a, .012, 62, .17)
        key(a, .112, 69, .16)
    save(a, "revival", i, "start", .107)

    # A second beam adds the fifth above the first. Each stem is a two-second
    # phrase with soft overlaps, so neither needs to speed up or change pitch.
    for j, part in enumerate(["voice", "harmony"]):
        a = Sound(2.2, 730+10*i+j)
        root = 62+7*j
        t = time(2.2)
        if i == 0:
            for k in range(4):
                a.chime(.494*k+.08*j, root+12*(k%2), .097, .63, .15*(-1)**k)
        elif i == 1:
            a.strings(.012, root-12, .126, 2.18, .08)
            a.air(.037, 2.14, 408, 1152, .023)
        else:
            for k in range(6):
                key(a, .06+k/3, root+[0, 7, 12, 7, 12, 7][k], .092, .372, .12*(-1)**k)
        phase = TAU*hz(root)*t + .22*np.sin(TAU*4*t)
        pad = np.sin(phase) + .41*np.sin(2*phase) + .21*np.sin(3*phase)
        a.layer(0, pad*fade(t, .2, .2)*(.77-.19*np.cos(TAU*2*t)), .076, j*.4-.2)
        save(a, "revival", i, part, .071 if j == 0 else .051, .207)

    a = Sound(.6, 770+i)
    a.air(0, .36, 250, 1050, .071)
    sweep(a, .015, .23, [583, 292, 440][i], [290, 142, 218][i], .115)
    save(a, "revival", i, "pause", .067)

    a = Sound(1.72, 790+i)
    a.air(0, .592, 540, 2610, .05, shape=.49)
    a.thump(.012, 123, .163, .308)
    if i == 0:
        for k, m in enumerate([62, 69, 74, 77, 81]):
            a.chime(.06*k, m, .15, 1.28, -.26+.13*k)
    elif i == 1:
        a.breath(0, .47, .44, 7)
        for k, m in enumerate([50, 57, 65, 74]):
            a.strings(.042*k, m, .156, 1.4, 0, -.28+.15*k)
    else:
        for k, m in enumerate([62, 69, 74, 81]):
            key(a, k*.095, m, .265, .68)
            a.chime(k*.095+.03, m, .1, 1.24)
    save(a, "revival", i, "finish", .168, .32)


if __name__ == "__main__":
    for take in range(3):
        for group in (battery, pickup, sprint, stagger, burn, revival):
            group(take)
    print(f"Rendered 51 original cues in {DEST}")
