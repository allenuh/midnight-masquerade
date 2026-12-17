# Midnight Masquerade sound studies

The game uses 63 gameplay clips, 19 menu effects and six music loops.
The other takes are retained here for auditioning.

| Study | Selected takes |
| --- | --- |
| Round 01 | Study pulse A, Prism C |
| Replacement | Wood click A |
| Round 02 | Falling keys A, Starfall A, Spectral dash C, Porcelain A, Ghost fire C, First light A |
| Round 03 | Dress shoes A, Clock tower A, Porcelain rain C |
| Round 04 | Bell tower C, Last laugh A, Paper veil A, Cold rush A, Fallen keys A, Fine cracks C, Music box C, Empty hall A |
| Round 05 | Card stock A for hover and back, Woodblocks B for press, Typewriter A, Door knocks B, Carved oak B, Silver nib C, Cold breath C, all six music loops |

Run `python -B art/audio/pack.py` with NumPy and SoundFile 0.13.1 to
rebuild `src/client/assets/masquerade.ogg`, `src/client/sound-bank.ts` and
the individual tracks in `src/client/assets/music/` together. This is only
needed after editing a selection or its source WAV. Looping effects have
overlapping ends. The index stores seconds so browsers can decode the bank
at the device sample rate.

The speaker in the lower right mutes the mix. Hover or focus it to adjust
the master and music levels. The browser remembers both settings. Music
defaults to 62% of the master level. If the browser blocks autoplay, the
first click or key press unlocks Web Audio. Background tabs go silent.

## Selected flashlight

Use `selected/flashlight-on.wav` once when the Hunter activates the beam.
Release, fear flicker and failed activations stay silent. The board uses this
file for A (Wood click). The generated Soft click remains in the archive.

Source supplied by the user as `ui-button-small-wood-button-press-02.wav`.
The preview trims 100 ms of leading silence, keeps the original stereo
image and level, and converts to 44.1 kHz 16-bit PCM with short edge fades.
The synthesis scripts below leave this file untouched.

## Round 01 · Chase

Each of the four original groups has three independent takes.
The same letter within a group identifies parts designed to play together.

| Group | A | B | C |
| --- | --- | --- | --- |
| Heartbeat | Study pulse | Hollow chest | Clockwork |
| Flashlight | Brass switch | Heavy relay | Glass filament |
| Creature reveal | Veil break | Cold breath | Prism |
| Catch | Soul pull | Undertow | Broken doll |

## Audition notes

- Heartbeat uses mono `lub` and `dub` hits. Trigger at 6% and 26% of the
  beat with the second hit at 60% gain, following `FEAR_TIMING` in
  `src/client/fear.ts`. Keep both centered so they give no bearing.
- Flashlight has separate switch-on, switch-off, flicker and empty
  (`dry`) sounds. Fear flicker is private to the affected Hunter.
- The reveal sequence previews `appear`, `burn` and `hide`. Damage follows
  the actual burn transition. A reveal alone need not lead to damage.
  The board compresses the wait for invisibility in the isolated preview.
- For the default two-second catch, the original study played `swipe` at contact,
  `grip` at 0.367 s, `drain` at 0.55 s and `fall` at 1.98 s. The landing
  has a short tail after the animation. These stems can be repositioned
  separately for a different cutscene duration.

## Round 02 · Rescue

This set adds 51 clips. The original rescue mix also used the study pulse (A),
Prism reveal (C) and Undertow catch (B) from the first set. The flashlight
switch sounds were muted by default.

| Group | A | B | C |
| --- | --- | --- | --- |
| Battery | Falling keys | Voltage drop | Glass warning |
| Pickup | Starfall | Iron bell | Quickstep |
| Sprint | Torn silk | Night wind | Spectral dash |
| Stagger | Porcelain | Recoil | Bent chord |
| Burn | Cinders | Low embers | Ghost fire |
| Revival | First light | Choir | Music box |

- Battery previews compress the time between crossing half, low and empty.
  These are private cues. A pickup has a separate spawn and collection sound.
- Sprint has a launch, a sustained rush and a stop. Stagger has a hit and
  a recovery one second later. Recovery means movement can resume. The
  separate burn ending signals that contact can be dangerous again.
- The first set's reveal still supplies the initial damage sound. The new
  flames and extinguish cues cover the remaining burn. The sustained rush
  and fire recordings are finite examples for auditioning.
- Revival uses two-second phrases with 200 ms tails. The duet adds a
  second beam after 1.5 seconds and resolves at 3.75 seconds. A lone beam
  takes six seconds. The interrupted mix retains the first two seconds
  of progress and plays the remaining four after a short break.

## Round 03 · Finale

The third set contains 75 original WAVs. No part of the reference recording
is sampled. The voices use synthetic vocal fold pulses, moving vowel
resonances and shaped noise.

| Group | A | B | C |
| --- | --- | --- | --- |
| Catch voice | Last laugh | Black breath | Low chuckle |
| Footsteps | Dress shoes | Heavy soles | Quick heels |
| Host movement | Silk folds | Hollow drift | Night choir |
| Countdown | Clock tower | Death knell | Last waltz |
| Exorcism | Cathedral | Banshee | Porcelain rain |

- In Round 03 the catch voice was a separate layer over the Round 01 grab.
  The laugh and chuckle enter at 0.425 s. The exhale starts at 0.53 s as
  the victim rises. The original drain is quieter while a voice plays.
- Each shoe has four mono contacts per surface. The mixed preview goes
  from marble to carpet to terracotta. At the default Hunter speed, the
  one-second Walk clip plays at 60/38.5 speed, with two contacts per cycle.
- Hover, drift and turn are short studies for the Host's own movement and
  visible appearances. Keep a hidden Host's direction private.
- The complete countdown leaves space between the warning at 30 seconds
  and the alternating ticks at 10. Half-beat accents enter at five. The
  midnight bell belongs only to timeout. The short preview skips ahead.
- The six-second exorcism uses rise at 0, dissolve at 1.62, mask break at
  3.48 and ash at 3.96 seconds, following the animation in exorcism.ts.
  The two finale mixes preview mutually exclusive endings.

## Round 04 · Signals and revisions

The board now uses 189 effects across 20 groups. The 58 new files include
seven groups of signals, three switch clicks and the new Last laugh.

| Group | A | B | C |
| --- | --- | --- | --- |
| Round start | Invitation | Red velvet | Bell tower |
| Host visibility | Paper veil | Undertone | Glimmer |
| Fear | Cold rush | Nerves | Static |
| Hunter down | Fallen keys | Last call | Faint bell |
| Host status | Clasp | Undercurrent | Fine cracks |
| Round result | Curtain call | Dark strings | Music box |
| Mansion | Empty hall | Cold rain | Distant ball |
| Flashlight | Soft click | Low click | Fine click |

- The Hunter and Host mixes preview the same encounter from each role.
  Fear and teammate cues belong to Hunters. Visibility, cooldowns and
  critical health belong to the Host. The mansion clips are short ambience
  studies. The result menu previews all caught, time expired and exorcised.
- The Revisions tab shares its picks with Chase and Finale. Flashlight
  activation plays one click. Normal Host movement is silent. Sprint
  retains its own launch, rush and brake.
- On capture, play just the selected voice at contact. A uses
  `round-04/voice/a-vocal.wav`, with a lower second voice and stronger
  opening. B and C still use the Round 03 performances. The old physical
  grab, flashlight sequence, base movement and original A are archived.
- All 36 Round 03 footstep files already include the 10 dB reduction.
  Preserve this level when importing them.

## Round 05 · Menu and lobby

Run `python -B art/audio/render_lobby.py` to regenerate the 63 original
WAV files in `round-05/`. The selected mask, stationery and transition
effects have quieter air, paper and breath layers than the initial previews.

| Group | A | B | C |
| --- | --- | --- | --- |
| Title music | Velvet Waltz | Crooked Swing | Glass Chapel |
| Lobby music | Last Dance | Side Table | Pale Lanterns |
| Buttons | Card stock | Woodblocks | Crystal |
| Invitation | Typewriter | Keycaps | Glass keys |
| Guest list | Place cards | Door knocks | Handbells |
| Mask picker | Papier-mâché | Carved oak | Porcelain |
| Stationery | Quill | Rubber stamp | Silver nib |
| Transitions | Paper fan | Stage door | Cold breath |

Each music file loops from the last sample back to the first. Sustained
notes and room reflections wrap across the bar line. Entering the title or
lobby picks a track from that screen's three options, excluding its last
choice during this visit. Only the selected song is fetched. Edits to the
guest list, house, name or appearance keep it playing. Music fades out
as the round starts.

The effects cover hover, press and cancel, entering an invitation code,
copying a link, rejected invitations, guest arrivals and departures, a
full room, opening the mask picker, trying a mask or colour, wearing it,
saving a name, changing the house, turning a Gazette page, entering and
leaving the room, and beginning the evening.

## Rendering the gameplay studies

From the repository root, use Python with NumPy and SciPy installed.

```sh
python -B art/audio/render.py
python -B art/audio/render_rescue.py
python -B art/audio/render_finale.py
python -B art/audio/render_signals.py
```

These commands regenerate `round-01/`, `round-02/`, `round-03/` and `round-04/`
respectively. The renderer writes 44.1 kHz 16-bit PCM from oscillators,
filtered noise and seeded room responses. Only the synthesized studies
are regenerated by these scripts.
