"""Volume 03. Original synthetic foley, voices and score for the soundboard.

Run python -B art/audio/render_finale.py with NumPy and SciPy installed.
The voice takes use pulse trains, air and moving resonances. No sampled voices.
"""
from pathlib import Path

import numpy as np
from scipy import signal

from render import RATE, TAU, Sound, fade, hz, time
from render_rescue import key, sweep

DEST = Path(__file__).resolve().parent / "round-03"


def save(a, group, i, part, level, room=.18, mono=False):
    a.save(f"{group}/{'abc'[i]}-{part}", level, room, mono, root=DEST)


def wandering(a, t, rate):
    knots = np.arange(0, t[-1]+1/rate, 1/rate)
    return np.interp(t, knots, a.rng.normal(size=len(knots)))


def vowel(a, start, duration, contour, gain, openness=1, air=.2, rasp=.26, pan=0, tract=1):
    """A voiced, rough-edged vowel. The mouth opens later than the breath."""
    t = time(duration)
    u = t/duration
    scale = lambda knots: np.interp(u, np.linspace(0, 1, len(knots)), knots)
    f = scale(contour) * (1 + .019*wandering(a, t, 26) + rasp*.044*wandering(a, t, 106))
    phase = np.cumsum(f)/RATE
    p = phase % 1
    # Asymmetric vocal fold pulse with an airy onset and uneven closure.
    opening = np.where(p < .4, .5-.5*np.cos(np.pi*p/.4),
                       np.where(p < .56, np.cos(np.pi*(p-.4)/.32), 0))
    throat = np.gradient(opening)*RATE/1000
    throat *= (1 + .16*wandering(a, t, 48) + rasp*np.sin(np.pi*phase))
    breath = a.rng.normal(size=len(t))
    voicing = np.clip((u-.08)/.16, 0, 1) * np.clip((.97-u)/.26, 0, 1)
    source = throat*voicing + breath*(air + .49*(1-voicing))*(.58+.42*opening)
    # Formants are crossfaded between a rounded mouth and an open 'ah'.
    mouth = np.clip(scale([.05, .88, 1, .93, .79, .53, .19])*openness
                    + .04*wandering(a, t, 27), 0, 1)
    out = np.zeros_like(t)
    for shape in np.linspace(0, 1, 5):
        resonances = [(337+398*shape, 94, 1), (735+458*shape, 116, .64),
                      (1890+325*shape, 201, .27), (2780, 287, .12)]
        weight = np.maximum(0, 1-4*abs(mouth-shape))
        for fc, bw, level in resonances:
            b, c = signal.iirpeak(fc/tract, fc/bw, fs=RATE)
            out += signal.lfilter(b, c, source)*weight*level
    out += .095*voicing*np.sin(TAU*phase) + .009*breath
    env = np.sin(np.pi*u)**.58 * np.exp(-.46*u)
    a.layer(start, np.tanh(out*.78)*env*fade(t, .01, .026), gain, pan)


def echo(a, strength):
    direct = a.mix.copy()
    for ms, g in [(81, .46), (129, .32), (213, .29), (355, .16), (535, .07)]:
        delay = round(ms*RATE/1000)
        a.mix[delay:] += direct[:-delay, ::-1]*g*strength


def gas(a, start, d, level):
    # Low groan trailing into turbulent, unvoiced air and a whistling overtone.
    t = time(d)
    u = t/d
    for side in [-1, 1]:
        air = np.zeros_like(t)
        for j, band in enumerate([(60, 175), (220, 420), (630, 940), (1560, 3100), (4100, 6800)]):
            offset = np.clip((u-.12*j)*1.5, 0, 1)
            contour = (.26+.74*np.sin(np.pi*offset)) if j > 1 else 1-.73*u
            flux = np.clip(1+.3*wandering(a, t, 11+j*2), .16, 1.8)
            air += a.noise(t, *band)*[.37, .35, .27, .105, .04][j]*contour*flux
        env = fade(t, d*.12, d*.34)*(.92+.08*np.cos(28*t))
        a.layer(start, air*env, level, side*.61)
    sweep(a, start+d*.24, d*.72, 930, 381, level*.18, -.2)


def voice(i):
    a = Sound([2.52, 2.26, 2.11][i], 806+i)
    if i == 0:
        # A broad call, three short open barks and a long, falling last laugh.
        for start, dur, pitch, amp, jaw in [
            (0, .53, [62, 91, 113, 151, 178, 151, 106], .97, 1.06),
            (.403, .308, [117, 216, 191, 122, 92], 1.16, 1.32),
            (.637, .24, [99, 199, 141, 97], .95, 1.27),
            (.857, .213, [101, 172, 119, 86], .76, .99),
            (1.063, .799, [116, 151, 131, 95, 72, 64, 50], .97, 1.15),
        ]:
            vowel(a, start, dur, pitch, amp, jaw, .07, .49)
            vowel(a, start+.029, dur*1.018, np.array(pitch)*.65, amp*.43, jaw*.71, .20, .49, -.13)
        echo(a, .49)
    elif i == 1:
        vowel(a, 0, 1.37, [60, 82, 71, 59, 53, 45], .62, .62, .53, .48)
        gas(a, .015, 1.84, .33)
        a.strings(.185, 36, .055, 1.55, -6)
        a.thump(.073, 51, .16, .52, .3)
        echo(a, .38)
    else:
        # A private, dry chuckle that unravels into the same mist.
        for start, dur, pitch, amp in [
            (.002, .26, [72, 96, 84, 62], .83),
            (.266, .214, [77, 108, 92, 72], .94),
            (.46, .467, [65, 92, 79, 60, 54], .81),
        ]:
            vowel(a, start, dur, pitch, amp, .56, .21, .49)
        gas(a, .60, 1.18, .175)
        a.chime(.71, 50, .042, 1.19, bronze=True)
        echo(a, .51)
    save(a, "voice", i, "vocal", .184, [.49, .31, .32][i])


def steps(i):
    """Four contacts for each shoe and floor pairing. Heel, sole, brush."""
    for surface in ["marble", "tile", "rug"]:
        hard = surface == "marble"
        soft = surface == "rug"
        for n in range(4):
            a = Sound(.39, 900 + 30*i + n + 10*["marble", "tile", "rug"].index(surface))
            rng = a.rng
            tone = [1.18, .78, 1.48][i]*rng.uniform(.92, 1.09)
            toe = [.064, .082, .048][i]*rng.uniform(.80, 1.15)
            for j, start in enumerate([.014, .014+toe]):
                t = time(.218)
                strength = [1, [.52, .65, .75][i]][j]
                # A sole compresses more gradually on a rug.
                d = (.048 if soft else .023)*rng.uniform(.8, 1.2)*(1+.4*j)
                body = a.noise(t, 85, 265*tone)
                texture = a.noise(t, 390, 1080 if soft else 2190)
                x = body * np.exp(-t/d) + texture * (.16 if soft else .35)*np.exp(-2*t/d)
                a.layer(start, x*fade(t, .009 if soft else .0019, .05), .46*strength)
                if not soft:
                    f = [770, 486, 980][i] * (.79 if j else 1) * rng.uniform(.92, 1.09)
                    a.hit(start, f, strength*(.32 if hard else .22), .057 if hard else .046)
                    a.hit(start+.002, 318*tone, .21*strength, .098)
                    a.hit(start+.011, 1320*tone, .12*strength, .047, metal=.09)
                    # Stone reflections remain in mono for later placement.
                    if hard:
                        a.hit(start+.037, f*.83, .066*strength, .096)
            a.air(.001, toe+.086, 380, 2400 if soft else 4100,
                  (.068 if soft else .026)*[.78, 1, 1.26][i], shape=.8)
            if i == 1:
                a.thump(.013, 104, .238, .16, .32)
            if soft or i == 2:
                a.air(toe, .118, 820, 3160, .037)
            gain = [.072, .084, .073][i] * (.66 if soft else 1) * rng.uniform(.93, 1.05)
            # Keep the quiet footsteps in the assets, including isolated auditions.
            save(a, "steps", i, surface+str(n+1), gain * 10**(-10/20), .32 if hard else .11, True)


def cloak(i):
    # Free of heel strikes. Intended for the Host itself and a visible Host.
    for j, (part, duration) in enumerate([("hover", 2.4), ("drift", 2.22), ("turn", .83)]):
        a = Sound(duration, 1060+i*10+j)
        t = time(duration)
        for side in [-1, 1]:
            slow = 1+.18*wandering(a, t, 3)
            cloth = a.noise(t, 290, 1580) + .27*a.noise(t, 1590, 5200)
            gust = a.noise(t, 58, [295, 165, 371][i])
            air = gust*.2 + cloth*[.123, .039, .062][i]
            env = fade(t, duration*.15, duration*.19)
            env *= .35+.65*np.sin(np.pi*t/duration*[1, 2, 1][j]+side*.31)**2
            a.layer(0, air*env*slow, .6, .52*side)
        if i == 0:
            # Several drifting layers of fabric, separated from the sprint snap.
            for k in range([2, 5, 3][j]):
                start = [.76, .34, .109][j]*k
                a.air(start, [1.16, .72, .46][j], 490, 2700, .065, .32*(-1)**k, 1.2)
                a.air(start+.11, [.77, .52, .29][j], 1110, 4300, .025, -.18*(-1)**k)
        elif i == 1:
            vowel(a, 0, duration*.91, [52, 64, 56, 47] if j == 0 else [56, 83, 59],
                  .186, .36, .71, .56)
            a.strings(.01, 38, .073, duration*.95, [1.2, -3, -5][j])
        else:
            for k, m in enumerate([62, 69, 74]):
                a.chime(k*duration*.14, m, .052, duration*.61, k*.26-.26, reverse=j != 2)
            a.strings(.01, 50, .087, duration*.93, [0, 2, -4][j])
        save(a, "cloak", i, part, [.041, .061, .078][j], .29)


def clock(i):
    a = Sound(2.17, 1100+i)
    a.thump(.01, 87, .33, .446)
    if i == 0:
        a.chime(0, 57, .21, 2.08, bronze=True)
        a.chime(.39, 62, .162, 1.7, bronze=True)
    elif i == 1:
        a.hit(0, 291, .41, .202)
        for k, m in enumerate([50, 45, 38]):
            key(a, k*.179, m, .31, .94)
        a.strings(0, 44, .175, 1.64, -5)
    else:
        for k, m in enumerate([74, 81, 80, 81, 77]):
            key(a, .168*k, m-12, .29, .533, -.31+.15*k)
            a.chime(.168*k, m, .14, 1.16, .31-.15*k)
    save(a, "clock", i, "warning", .16, .32)
    for j, part in enumerate(["tick", "tock", "accent"]):
        a = Sound(.435, 1120+i*4+j)
        if i == 0:
            a.hit(.002, [1431, 989, 1251][j], .31, .06)
            a.hit(.019, [563, 417, 612][j], .23, .108)
            a.hit(.046, 864, .061, .073)
        elif i == 1:
            a.thump(.001, [89, 68, 78][j], .38, .31)
            a.hit(.002, 247-24*j, .24, .11)
            a.hit(.008, 690-67*j, .093, .101)
        else:
            key(a, 0, [69, 68, 74][j], .31, .31)
            a.chime(.009, [81, 80, 86][j], .074, .4)
        if j == 2:
            a.thump(.012, 74, .25)
            a.chime(.004, [69, 49, 74][i], .085, .41, bronze=True)
        save(a, "clock", i, part, [.091, .092, .123][j], .18, True)
    a = Sound(3.86, 1140+i)
    a.thump(.008, [54, 45, 67][i], .34, .87)
    a.hit(.009, [312, 151, 564][i], .32, .2)
    if i == 0:
        a.chime(0, 50, .27, 3.74, bronze=True)
        a.chime(.077, 57, .098, 2.96, .22, bronze=True)
    elif i == 1:
        a.chime(.012, 42, .224, 3.77, bronze=True)
        a.strings(.013, 38, .22, 3.31, -1.9)
        a.strings(.323, 45, .15, 2.72, -4.6)
    else:
        a.chime(.015, 50, .246, 3.78, bronze=True)
        for k, m in enumerate([81, 77, 74]):
            a.chime(.36+.31*k, m, .126, 2.58-k*.31)
            key(a, .354+.31*k, m-12, .119, .642)
    echo(a, .29)
    save(a, "clock", i, "midnight", .212, .43)


def exorcism(i):
    # Start, dissolve at 27%, mask gone at 58%, dying embers from 66%.
    a = Sound(2.48, 1200+i)
    a.thump(.015, 56, .54, .8)
    a.hit(.002, 204+i*159, .29, .194)
    a.air(.001, .401, 165, 2420, .136, shape=.68)
    if i == 0:
        for k, m in enumerate([38, 45, 50, 53]):
            a.strings(.171*k, m, .148, 2.36-.18*k, .72, .16*k-.25)
        a.chime(.039, 62, .139, 2.15, bronze=True)
    elif i == 1:
        vowel(a, .06, 2.24, [57, 78, 87, 131, 169, 157], .74, .94, .26, .54)
        a.strings(.1, 37, .208, 2.16, 8)
        gas(a, .14, 1.68, .157)
    else:
        for k, m in enumerate([62, 69, 68, 69, 65, 62]):
            a.chime(.31*k, m+12, .149, 1.8-k*.19, .3*(-1)**k)
            key(a, .31*k, m-12, .214, .71)
        a.strings(.332, 50, .124, 2.08, 5)
    save(a, "exorcism", i, "rise", .172, .3)

    a = Sound(2.27, 1230+i)
    a.air(.06, 2.19, 94, 577, .139, shape=1.52)
    a.air(.39, 1.69, 840, 3700, .043, shape=1.96)
    for k in range(64):
        a.hit(a.rng.uniform(.22, 1.89), a.rng.uniform(420, 2094),
              a.rng.uniform(.05, .156), a.rng.uniform(.02, .069), a.rng.uniform(-.7, .7))
    if i == 0:
        for k, m in enumerate([50, 57, 65, 69]):
            vowel(a, .034*k, 2.09, [hz(m)*.966, hz(m), hz(m)], .175, .91, .038, .08, .36-.24*k)
        a.chime(.03, 81, .167, 1.78, reverse=True)
    elif i == 1:
        vowel(a, 0, 1.97, [153, 211, 275, 310, 181, 82], .52, 1, .25, .48)
        a.strings(0, 62, .27, 2.01, 12)
        a.strings(.135, 50, .24, 1.86, -10)
    else:
        for k, m in enumerate([62, 65, 69, 74, 77, 81, 86]):
            a.chime(.205*k, m, .19, .643, .55*np.sin(k), reverse=True)
        a.strings(.02, 62, .189, 2.04, 6)
    save(a, "exorcism", i, "dissolve", .158, .28)

    a = Sound(1.98, 1260+i)
    a.thump(.001, [67, 43, 89][i], .61, .59)
    a.hit(0, 540, .384, .19)
    a.air(0, .93, 80, 1020, .145, shape=.38)
    for k in range([18, 8, 39][i]):
        a.hit(.006+.79*a.rng.random()**2, a.rng.uniform(940, 3690),
              a.rng.uniform(.061, .19), a.rng.uniform(.048, .262), a.rng.uniform(-.83, .83))
    if i == 0:
        a.chime(.006, 62, .189, 1.96, bronze=True)
        a.chime(.05, 69, .11, 1.87)
    elif i == 1:
        a.thump(.089, 77, .36, .62)
        a.strings(.021, 45, .246, 1.63, -10)
    else:
        for k, m in enumerate([86, 81, 77, 74, 69]):
            a.chime(.111*k, m, .141, 1.32, .46*(-1)**k)
    echo(a, .33)
    save(a, "exorcism", i, "break", .217, .41)

    a = Sound(2.04, 1290+i)
    a.air(0, 1.71, 219, 2110, .052, shape=.43)
    if i == 0:
        for k, m in enumerate([50, 57, 66]):
            a.strings(.03*k, m, .097, 1.92, 0, -.29+.29*k)
        a.chime(.31, 86, .067, 1.67)
    elif i == 1:
        gas(a, 0, 1.87, .108)
        a.chime(.04, 50, .058, 1.86, bronze=True)
    else:
        for k, m in enumerate([81, 77, 74]):
            a.chime(.297*k, m, .081, 1.34)
    save(a, "exorcism", i, "ash", .077, .35)


if __name__ == "__main__":
    for index in range(3):
        for render in (voice, steps, cloak, clock, exorcism):
            render(index)
    print(f"Rendered 75 original cues in {DEST}")
