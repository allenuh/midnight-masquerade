"""Render the first Midnight Masquerade SFX audition set. Requires NumPy and SciPy.

Run with python art/audio/render.py. Each take uses its own random seed.
Levels are relative to the other parts of a cue. Leave the heartbeat centered.
"""
from pathlib import Path
import wave

import numpy as np
from scipy import signal

ROOT = Path(__file__).resolve().parent / "round-01"
RATE = 44100
TAU = 2 * np.pi


def time(seconds):
    return np.arange(round(seconds * RATE)) / RATE


def fade(t, attack=.002, release=.02):
    return np.clip(t / attack, 0, 1) * np.clip((t[-1] - t) / release, 0, 1)


def hz(midi):
    return 440 * 2 ** ((midi - 69) / 12)


class Sound:
    def __init__(self, duration, seed):
        self.mix = np.zeros((len(time(duration)), 2))
        self.rng = np.random.default_rng(seed)

    def layer(self, start, x, gain, pan=0):
        i = round(start * RATE)
        n = min(len(self.mix) - i, len(x))
        if n > 0:
            self.mix[i:i+n] += (x[:n, None] * gain
                                * np.sqrt([1 - .9 * pan, 1 + .9 * pan]))

    def noise(self, t, lo, hi):
        sos = signal.butter(2, (lo, hi), fs=RATE, btype="band", output="sos")
        x = signal.sosfilt(sos, self.rng.standard_normal(len(t)))
        return x / max(np.std(x), .00001)

    def air(self, start, d, lo, hi, gain, pan=0, shape=1):
        t = time(d)
        x = self.noise(t, lo, hi) * np.sin(np.pi * (t/d)**shape)**2
        self.layer(start, x * fade(t), gain, pan)

    def hit(self, start, f, gain, d=.09, pan=0, metal=.3):
        # A short impact exciting a handful of resonant modes.
        t = time(d)
        x = .44 * self.noise(t, f*.48, min(f*3.5, 13000)) * np.exp(-13*t/d)
        for k, a in [(1, .85), (1.59, .41), (2.71, metal), (3.8, metal*.4)]:
            x += a * np.sin(TAU*f*k*t) * np.exp(-(5.2+.3*k)*t/d)
        self.layer(start, x * fade(t, .00045, .004), gain, pan)

    def thump(self, start, f, gain, d=.26, grit=.2):
        t = time(d)
        phase = TAU * f * (t + .012 * (1 - np.exp(-t*65)))
        x = np.sin(phase) + .38*np.sin(2*phase) + grit*self.noise(t, 65, 300)
        self.layer(start, x * np.exp(-5.8*t/d) * fade(t, .003, .03), gain)

    def chime(self, start, m, gain, d, pan=0, reverse=False, bronze=False):
        t = time(d)
        ratios = ([(.5, .58), (1, 1), (1.193, .58), (1.5, .14), (2.01, .57),
                   (2.71, .19), (3.054, .27), (4.1, .13), (5.28, .115)] if bronze
                  else [(1, 1), (2, .21), (3.002, .04), (4.07, .14), (5.41, .08)])
        x = np.zeros_like(t)
        for k, a in ratios:
            phase = TAU * hz(m) * k * t
            x += a * (np.sin(phase) + .35*np.sin(phase + TAU*.85*t)) * np.exp(-(3.7+1.23*k)*t/d)
        x *= fade(t, .005, .08)
        self.layer(start, x[::-1] if reverse else x, gain, pan)

    def strings(self, start, m, gain, d, slide=0, pan=0):
        t = time(d)
        for side in [-1, 1]:
            bend = side*.05 + slide*(t/d)**2 + .056*np.sin(TAU*(4.7+side*.21)*t)
            phase = TAU * hz(m) * np.cumsum(2**(bend/12)) / RATE
            x = sum(a*np.sin(phase*i + self.rng.random()*TAU)
                    for i, a in enumerate([0, .7, .35, .37, .18, .06, .11, .07, .04, .07, .03]))
            x += .045 * self.noise(t, 420, 2450)
            self.layer(start, x * fade(t, .13, .24), gain*.58, pan+side*.24)

    def breath(self, start, d, gain, shift=0):
        # Sweep the resonances like a mouth closing around a sharp intake of air.
        t = time(d)
        u = t/d
        phase = TAU * np.cumsum(105 * 2**((shift*u+.42*np.sin(32*t))/12)) / RATE
        src = signal.sawtooth(phase, .78) * .62 + self.rng.normal(size=len(t))*.37
        banks = [(300, 490), (630, 860), (1040, 1290), (2320, 2820)]
        x = np.zeros_like(src)
        for (lo, hi), weight in zip(banks, [1-u, u, .56*u, .19]):
            sos = signal.butter(2, (lo, hi), btype="band", fs=RATE, output="sos")
            x += weight * signal.sosfilt(sos, src)
        self.layer(start, x * np.sin(np.pi*u)**.8 * fade(t), gain)

    def save(self, name, level, room=.12, mono=False, *, root=ROOT):
        # Diffuse early reflections and a short, dark tail. Center private cues.
        for ch in range(2):
            t = time(.86)
            h = self.noise(t, 165, 4600) * np.exp(-7.7*t) * fade(t, .024, .15)
            h *= room / np.linalg.norm(h)
            for delay in [.013, .029, .043]:
                h[int((delay + self.rng.random()*.007)*RATE)] += room*.35
            self.mix[:, ch] += signal.fftconvolve(self.mix[:, ch], h)[:len(self.mix)]
        x = signal.sosfilt(signal.butter(2, 31, "highpass", fs=RATE, output="sos"), self.mix, axis=0)
        if mono:
            x = x.mean(axis=1, keepdims=True)
        x *= fade(np.arange(len(x))/RATE, .00035, .035)[:, None]
        # Match the loudest 80 ms across variations while preserving transient headroom.
        p = np.mean(x*x, axis=1)
        window = min(len(p), round(.08*RATE))
        energy = np.cumsum(np.r_[0, p])
        loud = np.sqrt(np.max(energy[window:] - energy[:-window]) / window)
        x = np.tanh(x * level / loud)
        x *= min(1, .86 / np.max(abs(x)))
        path = root / (name + ".wav")
        path.parent.mkdir(exist_ok=True, parents=True)
        with wave.open(str(path), "wb") as file:
            file.setparams((x.shape[1], 2, RATE, len(x), "NONE", "none"))
            file.writeframes((x*32767).round().astype("<i2").tobytes())


def heartbeat(i, tag):
    # The two hits are individually schedulable at .06 and .26 of a fear beat.
    for j, part in enumerate(["lub", "dub"]):
        a = Sound(.30, 10*i+j)
        if i == 0:
            a.thump(0, [77, 94][j], 1, [.215, .158][j])
        elif i == 1:
            a.thump(0, [54, 69][j], 1, .286, .13)
            a.air(0, .16, 120, 245, .23, shape=.52)
            a.hit(.022, 128 + j*40, .33, .151)
        else:
            a.thump(0, [83, 110][j], .77, .19, .1)
            a.hit(.007, [325, 534][j], .48, .078)
            a.hit(.025, [790, 950][j], .19, .043)
            a.chime(.009, [50, 57][j], .14, .25)
        a.save(f"heartbeat/{tag}-{part}", .203, .07, mono=True)


def flashlight(i, tag):
    for j, part in enumerate(["on", "off", "dry", "flicker"]):
        a = Sound([.45, .38, .22, .45][j], 100+i*10+j)
        f = [695, 385, 1270][i]
        if j == 3:
            for k, offset in enumerate([0, .031, .146, .232, .251]):
                a.hit(offset, f*(1.2+.2*k), .32, .04)
                a.air(offset, .045, 1800, 6400, .23)
                a.air(offset, .087, 130+i*190, 250+i*250, .17)
                if i == 2:
                    a.chime(offset, 83-k, .12, .132)
        else:
            # The spring returns sooner on release. A dead cell never rings up.
            gap = [.032, .065, .023][i] * [1, .65, .45][j]
            a.hit(0, f*1.36, .47, .043)
            a.hit(gap, f*[.89, .67, 1.19][j], 1, [.09, .155, .051][i])
            a.hit(gap+.013, f*.32, .54, .107)
            a.air(0, gap+.05, 500, 4000, .093)
            if j != 2:
                if i == 0:
                    a.hit(gap+.026, 1190, .19, .08)
                    a.air(gap, .145, 370, 560, .085)
                elif i == 1:
                    a.thump(gap, 134, .44, .185, .41)
                    a.hit(gap+.035, 1915, .175, .128, metal=.07)
                else:
                    a.chime(gap, 81 if j == 0 else 74, .185, .31)
                    a.chime(gap+.044, 93 if j == 0 else 69, .1, .244)
        a.save(f"flashlight/{tag}-{part}", [.151, .127, .098, .086][j], .12, mono=True)


def reveal(i, tag):
    a = Sound(1.46, 200+i)
    a.thump(0, [85, 52, 111][i], .48, .36)
    if i == 0:
        a.chime(0, 62, .26, 1.26, bronze=True)
        a.hit(.011, 1360, .15, .14)
        a.air(0, .48, 960, 4930, .055, shape=.48)
        a.chime(.073, 81, .115, .82, .29)
    elif i == 1:
        a.breath(.003, .625, .95, -10)
        a.air(0, .57, 205, 970, .092, shape=.55)
        a.strings(.02, 44, .19, 1.11, -6)
        a.strings(.05, 51, .11, .99, -5)
    else:
        for k, m in enumerate([86, 81, 80, 74]):
            a.chime(.046*k, m, .175, .84, (-1)**k*.36)
            a.hit(.039*k, hz(m)*1.37, .14, .094)
        a.strings(.025, 62, .093, .81, .5)
    a.save(f"reveal/{tag}-appear", .185, .33)

    a = Sound(.93, 220+i)
    a.thump(.011, [90, 65, 123][i], .31, .21)
    a.air(0, .66, [670, 125, 768][i], [2900, 660, 4400][i], .12, shape=.48)
    for k in range(17):
        a.hit(a.rng.uniform(.018, .43), a.rng.uniform(725, 2540), .1, .026, a.rng.uniform(-.6, .6))
    if i == 0:
        a.strings(0, 62, .14, .62, 3)
    elif i == 1:
        a.breath(0, .49, .43, 6)
    else:
        a.chime(.035, 78, .13, .58)
        a.chime(.055, 87, .09, .47)
    a.save(f"reveal/{tag}-burn", .145, .16)

    a = Sound(1.02, 240+i)
    a.air(0, .56, 145, 1040, .09, shape=.64)
    if i == 1:
        a.breath(.015, .53, .57, -14)
    else:
        a.chime(.005, [55, 0, 74][i], .094, .39, reverse=True, bronze=i == 0)
        a.chime(.39, [50, 0, 69][i], .073, .56)
    a.save(f"reveal/{tag}-hide", .092, .28, mono=True)


def catch(i, tag):
    a = Sound(.49, 300+i)
    a.air(0, .38, [210, 90, 475][i], [3050, 960, 3900][i], .107, -.28, 1.6)
    a.air(.09, .37, 98, 530, .12, .19)
    if i == 1:
        a.breath(0, .38, .61, 7)
    if i == 2:
        for k in range(5):
            a.air(.064*k, .105, 570, 3900, .071, -.56+k*.23)
            a.hit(.064*k, 525+55*k, .07, .057, -.56+k*.23)
    a.save(f"catch/{tag}-swipe", .121)

    a = Sound(.86, 320+i)
    a.thump(0, [73, 55, 92][i], .58, .33)
    a.hit(.01, [424, 238, 716][i], .27, .154, .12)
    a.hit(.025, [1190, 464, 1547][i], .14, .093, .1)
    if i == 0:
        a.chime(.01, 75, .083, .81, .27)
    elif i == 1:
        a.breath(.015, .37, .68, -7)
    else:
        for k in range(4):
            a.chime(.018*k, 86-3*k, .064, .55, (-1)**k*.37)
    a.save(f"catch/{tag}-grip", .248, .24)

    a = Sound(1.37, 340+i)
    a.air(0, 1.16, 150, 1150, .076)
    a.air(.10, .89, 1050, 4300, .019)
    if i == 0:
        a.strings(0, 49, .19, 1.21, 11)
        a.strings(0, 61, .107, 1.11, 11)
    elif i == 1:
        a.breath(.05, 1.06, .85, 14)
        a.strings(0, 38, .24, 1.17, -8)
        a.strings(.07, 56, .11, 1.12, 9)
    else:
        for k, m in enumerate([62, 69, 68, 69, 77]):
            a.chime(.144*k, m, .136, .54, (-1)**k*.3, reverse=True)
        a.strings(0, 62, .11, 1.27, 12)
    a.save(f"catch/{tag}-drain", .156, .32)

    a = Sound(.81, 360+i)
    a.thump(0, [58, 49, 82][i], .53, .51)
    a.hit(.015, [193, 114, 288][i], .17, .13)
    for k in range(5):
        a.air(.015+.035*k, .11, 680, 4200, .024*(1-.08*k), -.45+.2*k)
        a.hit(.015+.04*k, 420+a.rng.random()*420, .032, .062, .2*k-.5)
    if i == 1:
        a.hit(.082, 176, .19, .334)
        a.air(0, .34, 180, 720, .11, shape=.48)
    if i == 2:
        a.chime(.065, 74, .048, .69, bronze=True)
        a.hit(.102, 776, .073, .122)
    a.save(f"catch/{tag}-fall", .226, .22)


if __name__ == "__main__":
    for index, letter in enumerate("abc"):
        heartbeat(index, letter)
        flashlight(index, letter)
        reveal(index, letter)
        catch(index, letter)
    print(f"Rendered 39 original cues in {ROOT}")
