"""Original menu and lobby studies. Run python -B art/audio/render_lobby.py."""
import wave
from pathlib import Path

import numpy as np
from scipy import signal

from render import RATE, TAU, Sound, fade, hz, time

ROOT = Path(__file__).resolve().parent / "round-05"


class Score(Sound):
    """A short cyclic score. Tails across the bar line belong at the top of the loop."""

    def __init__(self, bpm, beats, seed):
        self.beat = 60 / bpm
        self.frames = round(beats * self.beat * RATE)
        super().__init__(beats * self.beat + 9, seed)

    def note(self, name, b, m, length, level, pan=0):
        rng = self.rng
        at = b * self.beat + .018 + rng.uniform(-.009, .009)
        d = length * self.beat
        t = time(d)
        f = hz(m + rng.uniform(-.023, .023))
        p = TAU * f * t
        if name in ("pluck", "bass", "felt"):
            bass = name == "bass"
            felt = name == "felt"
            x = np.zeros_like(t)
            weights = ([1, .72, .44, .27, .17, .13, .1, .07] if bass else
                       [1, .56, .19, .23, .095, .09, .04, .02] if felt else
                       [1, .7, .26, .1, .25, .12, .046, .03, .08, .04])
            for i, w in enumerate(weights, 1):
                q = p * i * (1 + .000085 * i * i) + i * .18 * (1 - np.exp(-t * 150))
                mode = np.sin(q)
                if felt:
                    mode = .62 * mode + .38 * np.sin(q * 1.0021)
                x += w * mode * np.exp(-t * ((1.55 if felt else 2.55) / d + i * (1.3 if felt else 2.45)))
            x += self.noise(t, 650, 3800) * np.exp(-t * 115) * (.046 if felt else .115)
            x *= fade(t, .003, min(.17, .36*d))
        elif name in ("reed", "bow", "choir"):
            choir = name == "choir"
            reed = name == "reed"
            attack = min(d*.36, .04 if reed else .37 if choir else .14)
            bend = np.sin(t * TAU * rng.uniform(4.66, 5.2)) * .0035 * (1 - np.exp(-t*6))
            q = TAU * f / RATE * np.cumsum(1 + bend - .014 * np.exp(-t*66))
            x = np.zeros_like(t)
            for j in range(1, 13):
                if choir:
                    v = .45/j + .46*np.exp(-((f*j-605)/154)**2) + .16*np.exp(-((f*j-1120)/230)**2)
                elif reed:
                    v = (1 if j % 2 else .23) / j**1.2
                else:
                    v = (.5 + .4*np.sin(j*1.74)**2) / j**.91
                angle = q*j + rng.random()*TAU
                x += v * (np.sin(angle) if reed else
                          .65*np.sin(angle) + .48*np.sin(angle*1.003) + .43*np.sin(angle*.996))
            x += self.noise(t, 930, 3180) * .018
            x *= fade(t, attack, min(.62 if choir else .22, .4*d))**1.3
        else:  # vibraphone or a small tuned comb with its high, inharmonic partials
            x = np.zeros_like(t)
            vib = name == "vibe"
            for k, w in ([(1, 1), (3.99, .125), (9.97, .029)] if vib else
                         [(1, 1), (2.014, .33), (3.01, .084), (5.48, .14), (8.15, .038)]):
                x += w * np.sin(k*p) * np.exp(-t * (3.3/d + .76*(k-1)))
            if vib:
                x *= .88 + .12*np.cos(t*TAU*4.7)
            x *= fade(t, .002, min(d*.28, .17))
            x += self.noise(t, 1700, 8200) * np.exp(-t * 206) * .07
        self.layer(at, x, level*rng.uniform(.91, 1.06), pan)

    def kit(self, b, kind, level):
        s = b*self.beat + .021 + self.rng.uniform(-.008, .008)
        if kind == 'kick':
            self.thump(s, 59, level, .27, .07)
        elif kind == 'brush':
            self.air(s, .22, 950, 7100, level*.6, -.32, .38)
            self.hit(s, 185, level*.52, .14)
            self.hit(s+.013, 315, level*.35, .084)
        elif kind == 'tick':
            self.hit(s, 805, level, .071, .35, .21)
        else:
            t = time(.19)
            x = self.noise(t, 5500, 13200)*fade(t, .001, .08)*np.exp(-t*27)
            self.layer(s, x, level, .44)

    def write(self, name, room):
        n = self.frames
        x = self.mix[:n].copy()
        x[:len(self.mix)-n] += self.mix[n:]
        for j in range(2):
            t = time(2.65)
            h = self.noise(t, 210, 5200)*np.exp(-t*3.46)*fade(t, .04, .24)
            h *= room / np.linalg.norm(h)
            for delay in (.043, .069, .117):
                h[round((delay+self.rng.uniform(0, .016))*RATE)] += .087
            y = signal.fftconvolve(x[:, j], h)
            x[:, j] += y[:n]
            x[:len(y)-n, j] += y[n:]
        # Filter through both sides of the loop point and keep exactly one phrase.
        padded = np.pad(x, ((RATE, RATE), (0, 0)), mode="wrap")
        x = signal.sosfilt(signal.butter(2, 37, "highpass", fs=RATE, output="sos"), padded, axis=0)[RATE:-RATE]
        x = np.tanh(x * .085 / np.sqrt(np.mean(x*x)))
        path = ROOT / (name+".wav")
        path.parent.mkdir(parents=True, exist_ok=True)
        with wave.open(str(path), "wb") as w:
            w.setparams((2, 2, RATE, n, "NONE", "none"))
            w.writeframes(np.rint(x*32767).astype("<i2").tobytes())


def waltz(lobby):
    a = Score(108 if lobby else 116, 48, 2811 + lobby)
    # Each six-slot line is a bar of 3/4. The invitation's D, A, G#, A returns on the downbeat.
    chords = [(38, 53, 57, 62), (33, 52, 55, 61), (38, 53, 57, 62), (41, 53, 57, 60),
              (43, 55, 58, 62), (38, 53, 57, 62), (40, 52, 55, 58), (33, 52, 55, 61),
              (34, 53, 58, 62), (41, 53, 57, 60), (36, 52, 55, 60), (38, 53, 57, 62),
              (43, 55, 58, 62), (34, 53, 58, 62), (33, 52, 55, 61), (33, 52, 55, 61)]
    tune = [
        [74, 0, 81, 80, 81, 0], [76, 0, 0, 73, 69, 0], [77, 0, 76, 74, 69, 0], [72, 0, 0, 0, 69, 72],
        [70, 0, 74, 77, 79, 0], [81, 0, 0, 77, 74, 0], [76, 0, 70, 67, 64, 0], [69, 0, 0, 0, 0, 73],
        [74, 0, 77, 81, 82, 0], [81, 0, 0, 77, 72, 0], [79, 0, 76, 72, 67, 0], [69, 0, 0, 74, 77, 0],
        [79, 0, 82, 81, 79, 77], [74, 0, 0, 70, 65, 0], [69, 0, 73, 76, 79, 0], [77, 76, 0, 0, 69, 73]]
    for i, (root, *chord) in enumerate(chords):
        b = i*3
        a.note("bass", b, root, 1.35, .64, -.1)
        if i % 2:
            a.note("pluck", b+2.5, root+7, .58, .24, -.2)
        for k in (1, 2):
            for j, m in enumerate(chord):
                a.note("felt" if lobby else "pluck", b+k+.009*j, m, .74 if lobby else .47,
                       (.17 if k == 1 else .125), [-.54, .09, .46][j])
        if i >= 8 or not lobby:
            a.note("bow", b, chord[1]-12, 3.18, .127, .31)
            a.note("bow", b+.03, chord[2], 3, .09, -.57)
        if lobby:
            for k, m in enumerate([chord[2], chord[1], chord[0], chord[1]]):
                a.note("felt", b+[0, .5, 1.5, 2][k], m+12, 1.9, [.26,.17,.16,.18][k], .26)
            if i % 4 != 3:
                a.note("bell", b, tune[i][0]+(12 if i%4==0 else 0), 3.7, .19, -.38)
            if i % 4 not in (2, 3):
                continue
        for j, m in enumerate(tune[i]):
            if not m:
                continue
            long = j < 5 and not tune[i][j+1]
            a.note("felt" if lobby else "reed", b+j*.5, m-(12 if lobby else 0),
                   1.8 if lobby else (.94 if long else .49), .33 if lobby else .41, -.12)
            if j == 0 or (i in (0, 8, 12, 15) and not lobby):
                a.note("bell", b+j*.5, m+12, 1.95, .14, .33)
    a.write(("lobby" if lobby else "title") + "/a-loop", .24)

def swing(lobby):
    a = Score(104 if lobby else 116, 48, 4080+lobby)
    # Four to the bar with a late offbeat, walking up to the next chord.
    bars = [
        ([38,41,45,44], [53,57,60,64], [69,72,0,74,0,77,76,0]),
        ([43,46,50,44], [53,58,62,69], [0,74,70,0,67,0,0,65]),
        ([38,41,45,48], [53,57,60,64], [69,0,0,72,74,76,77,0]),
        ([45,40,37,33], [55,58,61,64], [76,0,73,0,69,0,0,0]),
        ([43,46,50,49], [53,58,62,69], [70,74,0,77,79,0,77,0]),
        ([36,40,43,40], [52,58,60,62], [0,76,72,0,70,0,67,0]),
        ([41,45,48,47], [52,57,60,65], [69,72,0,76,77,0,0,81]),
        ([34,38,41,39], [53,57,62,65], [82,0,81,0,77,0,74,0]),
        ([40,43,46,44], [55,58,62,65], [76,77,0,76,74,0,70,0]),
        ([33,37,40,37], [55,58,61,64], [69,0,0,73,76,0,0,79]),
        ([38,41,45,44], [53,57,60,64], [77,0,74,0,0,69,72,74]),
        ([40,43,33,37], [55,58,61,64], [0,0,0,0,0,64,67,68])]
    for i, (bass, chord, line) in enumerate(bars):
        b = 4*i
        for j, m in enumerate(bass):
            if not lobby or j % 2 == 0 or i in (3, 7, 11):
                a.note("bass", b+j, m, 1.44 if lobby else 1.05, .64, -.12)
            a.kit(b+j, 'hat', .037 if lobby else .068)
            if j%2:
                a.kit(b+j+.65, 'hat', .038)
                a.kit(b+j, 'brush', .078 if lobby else .14)
            else:
                a.kit(b+j, 'kick', .19 if lobby else .28)
        for k in ([.65, 2.65] if i%2 == 0 else [0, 1.65, 3]):
            for j, m in enumerate(chord):
                a.note("felt", b+k+j*.009, m, .94 if lobby else .55, .143, -.54+j*.14)
        for j, m in enumerate(line):
            if m and (not lobby or (i % 4 in (0, 3) or j in (0, 4))):
                at = b+j//2+(j%2)*.65
                a.note("vibe", at, m, 2.49 if lobby else 1.55, .33, .25)
                if not lobby and i in (0, 2, 4, 6, 8, 9, 10):
                    a.note("reed", at, m-12, .36 if j%2 else .69, .29, -.21)
                if lobby and j == 0:
                    a.note("felt", at, m+12, 2.2, .089, -.49)
        if i in (3, 7, 11):
            for j in range(3):
                a.kit(b+3+j/3, 'tick', .039+.025*j)
    a.write(("lobby" if lobby else "title") + "/b-loop", .18)


def chapel(lobby):
    a = Score(72 if lobby else 76, 32, 6114+lobby)
    # Parallel open fifths under a music box. The upper line slips a semitone above the tonic.
    bars = [
        (38, [53,57,64], [74,81,80,81,77,0,76,0]),
        (34, [53,57,62], [74,0,69,0,65,0,0,0]),
        (43, [55,58,62], [67,74,73,74,70,0,74,0]),
        (33, [52,55,61], [69,0,0,0,73,0,76,0]),
        (38, [53,57,62], [81,0,77,81,86,0,0,85]),
        (36, [52,55,60], [84,0,79,0,76,0,0,0]),
        (34, [53,58,62], [77,0,74,0,70,69,65,0]),
        (33, [52,55,61], [64,0,0,0,69,0,73,0])]
    for i, (root, chord, line) in enumerate(bars):
        b = 4*i
        for j, m in enumerate(chord):
            a.note("choir", b+j*.085, m, 4.63, .17 if lobby else .24, (j-1)*.57)
            if not lobby:
                a.note("bow", b+j*.05, m-12, 4.49, .092, .41-j*.4)
        a.note("felt", b, root, 4.5, .55, 0)
        a.note("choir", b, root-12 if root>=38 else root, 4.42, .35, 0)
        for j, m in enumerate(line):
            if m and (not lobby or j%2 == 0):
                a.note("bell", b+j*.5, m, 2.7, .16 if lobby else .29, -.37 if j%2 else .26)
                if j%2 == 0:
                    a.note("felt", b+j*.5, m-12, 2.5, .3, -.23)
            if lobby or i>=4:
                a.note("pluck" if lobby else "felt", b+.25+.5*j, chord[[0,1,2,1,0,1,2,1][j]], 1.3, .092, .42)
            if not lobby and j % 2 == 0:
                a.kit(b+j*.5, 'tick', .041 if j%4 else .064)
        if not lobby:
            a.air(b*a.beat, 3.9*a.beat, 160, 1210, .025, (-1)**i*.42)
        if i in (3,7):
            a.chime((b+2)*a.beat, 81, .105, a.beat*2, -.26, reverse=True)
    a.write(("lobby" if lobby else "title") + "/c-loop", .51)


def paper(a, start, d, gain, pan=0, reverse=False):
    # Several tiny folds after the initial sheet slips across the desk.
    a.air(start, d, 780, 6250, .21*gain, pan, 1.6 if reverse else .57)
    a.air(start+.14*d, .65*d, 221, 1040, .31*gain, pan, .81)
    for j in range(15):
        r = a.rng.uniform(.03, .85)
        a.air(start+r*d, a.rng.uniform(.006,.032), 1510, 8610, gain*a.rng.uniform(.05,.27), pan+.19*r)


def button(a, i, start, gain, pitch=1, pan=0):
    if i == 0:
        a.hit(start, 526*pitch, .48*gain, .063, pan, .06)
        paper(a, start, .086, gain*.43, pan)
        a.hit(start+.017, 261*pitch, .39*gain, .082, pan, .025)
    elif i == 1:
        a.hit(start, 829*pitch, .66*gain, .094, pan, .13)
        a.hit(start+.023, 388*pitch, .54*gain, .126, pan, .09)
        a.thump(start+.012, 202*pitch, .39*gain, .122, .04)
    else:
        a.hit(start, 1717*pitch, .34*gain, .052, pan, .59)
        a.hit(start+.009, 693*pitch, .46*gain, .156, pan, .55)
        a.air(start, .103, 2130, 6100, .066*gain, pan, .44)


def flourish(a, i, at, notes, dt, gain, d):
    for j, m in enumerate(notes):
        t = at+j*dt
        pan = .27*(-1)**j
        v = gain*(1-.075*j)
        if i == 0:
            a.hit(t, hz(m), v, min(.36, d), pan, .04)
            a.chime(t+.01, m, v*.37, d*.75, pan)
        elif i == 1:
            a.thump(t, hz(m-12), v, d*.65, .016)
            a.hit(t, hz(m), v*.61, .17, pan, .02)
        else:
            a.chime(t, m+12, v*.64, d, pan)
            a.chime(t+.015, m, v*.27, d*.9, -pan)


def turn(a, i, at, d, close=False):
    if i == 0:
        paper(a, at, d, .64, -.3, close)
        paper(a, at+d*.24, d*.7, .36, .3)
    elif i == 1:
        for j in range(6):
            a.hit(at+j*d*.13, (420+72*j) if not close else (836-77*j), .18, .088, -.5+.2*j)
        # Keep the wooden ratchet audible above the panel movement.
        a.air(at, d, 220, 1340, .022)
    else:
        a.air(at, d, 141, 670, .009, -.22, 1.33)
        a.air(at+.07, d, 1090, 3700, .002, .28)
        a.chime(at, 81 if close else 76, .076, d, reverse=False)


def cues(i):
    # Buttons, code and guest events share a material within a column.
    seq = 0

    def new(d):
        nonlocal seq
        seq += 1
        return Sound(d, 9120 + 100*i + seq)

    def write(group, part, level, room=.09):
        a.save(f"{group}/{'abc'[i]}-{part}", level, room, root=ROOT)

    a = new(.135)
    button(a, i, 0, 1, 1.36)
    write("button", "hover", .031)

    a = new(.238)
    button(a, i, 0, .84)
    a.hit(.034, [175,312,452][i], .37, .146, metal=.085)
    write("button", "press", .076)

    a = new(.35)
    button(a, i, 0, .57, 1.16, .18)
    button(a, i, .077, .73, .68, -.16)
    write("button", "back", .062)

    a = new(.16)
    button(a, i, .002, .81, .93)
    a.hit(.043, 1070, .19, .074, metal=.15)
    write("invite", "type", .044)

    a = new(.89)
    button(a, i, .01, .49, .81)
    flourish(a, i, .051, [69, 76], .092, .21, .67)
    write("invite", "copy", .077)

    a = new(.78)
    flourish(a, i, .003, [65, 61], .155, .36, .46)
    a.thump(.152, 118, .13, .28, .13)
    write("invite", "error", .087)

    for part, motif in [('join', [62, 69, 74]), ('leave', [69, 65, 57]), ('full', [62, 65, 69, 76, 74])]:
        full = part == 'full'
        a = new(1.93 if full else 1.18)
        if i == 0:
            paper(a, 0, .25, .27)
            a.hit(.09, 166, .14, .26, metal=.08)
        if i == 1:
            a.hit(0, 139, .24, .19, -.18)
            a.hit(.098, 181, .28, .23, .09)
        if i == 2:
            a.chime(0, 50, .091, .66, bronze=True)
        flourish(a, i, .112, motif, .114, .29, 1.21 if full else .77)
        if full:
            a.chime(.582, 81, .105, 1.25)
            a.chime(.599, 86, .071, 1.22)
        write("guests", part, .099 if full else .078, .20)

    a = new(.64)
    turn(a, i, .003, .32)
    button(a, i, .265, .44, .76)
    write("wardrobe", "open", .065)

    a = new(.38)
    a.hit(.002, [310,513,948][i], .35, .12, -.15)
    a.hit(.026, [503,324,1210][i], .28, .18, .18, [.08,.12,.6][i])
    a.hit(.077, 181, .18, .2, metal=.1)
    write("wardrobe", "mask", .063)

    a = new(.305)
    a.thump(.002, [158,235,325][i], .32, .155, .057)
    button(a, i, .029, .46, 1.42)
    write("wardrobe", "colour", .06)

    a = new(1.05)
    a.air(0, .21, 490, 4480, .007 if i == 1 else .072)
    a.thump(.117, 108, .4, .22)
    button(a, i, .114, .58, .79)
    flourish(a, i, .149, [65,69,77], .072, .19, .65)
    write("wardrobe", "wear", .095, .165)

    a = new(.58)
    if i == 0:
        for j, length in enumerate([.087, .113, .135]):
            a.air(.096*j, length, 1160, 5350, .12, -.19+.21*j)
        a.hit(.324, 431, .17, .073)
    elif i == 1:
        button(a, i, .005, .56, .66)
        a.thump(.047, 121, .44, .27)
        a.air(.057, .13, 140, 1960, .05)
    else:
        flourish(a, i, .011, [74,81], .069, .23, .49)
    write("paper", "name", .062)

    a = new(.81)
    turn(a, i, 0, .36, True)
    a.hit(.262, 198, .23, .234)
    button(a, i, .272, .33, .66)
    write("paper", "map", .074)

    a = new(.77)
    turn(a, i, 0, .28)
    if i == 2:
        paper(a, .143, .13, .045)
        a.hit(.284, 322, .143, .117, metal=.06)
    else:
        paper(a, .143, .36, .55)
        a.air(.256, .23, 99, 587, .093)
    write("paper", "page", .069)

    for part in ['enter', 'return', 'begin']:
        start = part == 'begin'
        back = part == 'return'
        a = new(1.39 if start else .97)
        turn(a, i, .001, .36, back)
        if i == 0:
            for j in range(4):
                paper(a, .09+.039*j, .28, .23, -.5+.28*j)
        elif i == 1:
            a.hit(.06, 140, .24, .35)
            a.hit(.38, 109, .38, .38)
        else:
            a.chime(.002, 74, .026, .405, reverse=True)
            a.breath(.03, .49, .003)
        a.thump(.33, [83, 61, 52][i], .31, .42)
        if start:
            flourish(a, i, .245, [62,69,68,69], .089, .19, .75)
            a.chime(.57, 50, .087, .79, bronze=True)
        else:
            button(a, i, .322, .43, .7 if back else 1.09)
        write("doors", part, .118 if start else .089, .22)


if __name__ == "__main__":
    for take in range(3):
        cues(take)
    for compose in (waltz, swing, chapel):
        for room in (False, True):
            compose(room)
