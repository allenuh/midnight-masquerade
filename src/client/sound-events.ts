import { flashlightStage } from '../shared/flashlight.js';
import { GAMEPLAY } from '../shared/gameplay-config.js';
import { FLOOR, TILE_SIZE } from '../shared/map/schema.js';
import type { World } from '../shared/map/world.js';
import type { CreatureSnapshot, HunterId, HunterSnapshot, HunterView, Position } from '../shared/protocol.js';
import type { Tuning } from '../shared/tuning.js';
import { EXORCISM } from './exorcism.js';
import { hunterFear } from './fear.js';
import type { Clip } from './sound-bank.js';

export interface Mixer {
  play(id: Clip, gain: number, pan?: number, delay?: number): void;
  loop(id: Clip, gain: number, pan?: number, key?: string): void;
  stopLoops(): void;
  reset(): void;
}

type Snapshot = HunterSnapshot | CreatureSnapshot;
const contacts = [1, 2, 3, 4, 3, 2, 1, 4, 3, 4, 1, 2] as const;

function floorAt(world: World, at: Position) {
  switch (world.map.floor[Math.floor(at.z / TILE_SIZE)]?.[Math.floor(at.x / TILE_SIZE)]) {
    case FLOOR.redCarpet: case FLOOR.beigeCarpet: case FLOOR.runner: case FLOOR.doorway: return 'rug';
    case FLOOR.starTile: case FLOOR.terracotta: case FLOOR.checker: return 'tile';
    default: return 'marble';
  }
}

// Only use positions public in this snapshot. The game camera has a fixed left/right axis.
function spatial(ear: Position, at: Position) {
  const dx = at.x - ear.x;
  const distance = Math.hypot(dx, at.z - ear.z);
  return { pan: .8 * dx / Math.max(120, distance), gain: 1 / (1 + (distance / 175) ** 2) };
}

function clock(mix: Mixer, before: number, left: number) {
  const crossed = (t: number) => before > t && left <= t;
  if (crossed(GAMEPLAY.round.finalWarningSeconds)) mix.play('clock/warning', .79);
  if (left <= 0 || left > 10) return;
  const second = Math.ceil(left);
  const countdownGain = .8;
  if (crossed(second)) mix.play(second % 2 ? 'clock/tock' : 'clock/tick', countdownGain * (.55 + (10 - second) * .032));
  if (second <= 5 && crossed(second - .5)) mix.play('clock/accent', countdownGain * (.35 + (5 - second) * .048));
}

function creatureSounds(mix: Mixer, prev: Snapshot, now: Snapshot, tuning: Tuning, ear: Position) {
  const old = prev.role === 'creature' ? prev : prev.creature;
  const host = now.role === 'creature' ? now : now.creature;
  const pos = now.role === 'hunter' ? now.creature?.position : undefined;
  const { gain, pan } = pos ? spatial(ear, pos) : { gain: 1, pan: 0 };
  const level = .32 + gain * .68;
  if (now.role === 'hunter' && prev.role === 'hunter') {
    if (host && !old) mix.play('reveal/appear', .74 * level, pan);
    if (!host && old) mix.play('reveal/hide', .55);
    const current = hunterFear(now, tuning);
    const last = prev.catch ? 0 : hunterFear(prev, tuning)?.stage ?? 0;
    const stage = current?.stage ?? 0;
    // No direction or distance beyond the private fear bands.
    if (stage > last) mix.play(stage === 3 ? 'fear/panic' : 'fear/lurch', .36 + stage * .10);
    if (last >= 2 && stage < 2 && !now.hunters.find(h => h.id === now.self)?.down) mix.play('fear/relief', .47);
  }
  if (now.role === 'creature' && prev.role === 'creature') {
    if (now.lit && !prev.lit) mix.play('vision/lit', .61);
    if (!now.revealed && prev.revealed) mix.play('vision/veil', .62);
    if (prev.attackCooldown > 0 && !now.attackCooldown) mix.play('condition/ready', .56);
    if (prev.sprintCooldown > 0 && !now.sprintCooldown && !now.sprinting) mix.play('condition/sprint', .43);
    const critical = tuning.creatureMaxHp * .25;
    if (prev.hp > critical && now.hp <= critical) mix.play('condition/critical', .78);
  }

  const sprintLevel = now.role === 'creature' ? level * .75 : level;
  if (host?.sprinting && !old?.sprinting) mix.play('sprint/launch', .71 * sprintLevel, pan);
  if (old?.sprinting && !host?.sprinting) mix.play('sprint/brake', .47 * sprintLevel, pan);
  if (host?.staggered && !old?.staggered) mix.play('stagger/hit', .82 * level, pan);
  if (old?.staggered && !host?.staggered) mix.play('stagger/recover', .55 * level, pan);
  const hp = (s: Snapshot) => s.role === 'hunter' ? s.creatureHp : s.hp;
  if ((host?.burning && !old?.burning) || (hp(now) < hp(prev) && !old?.burning && !old?.staggered && host?.staggered)) {
    mix.play('reveal/burn', .55 * level, pan);
  }
  if (old?.burning && !host?.burning) mix.play('burn/out', .62 * level, pan);
  mix.loop('sprint/rush', host?.sprinting ? .53 * sprintLevel : 0, pan);
  mix.loop('burn/flames', host?.burning ? .53 * level : 0, pan);
}

// The game sends one snapshot per simulation tick. Derive edges here, independent of render FPS.
export function createSoundEvents(mix: Mixer) {
  let previous: Snapshot | null = null;
  const strides = new Map<HunterId, { distance: number; step: number }>();
  const reviving = new Set<HunterId>();

  function reset() {
    // A lobby refresh must not interrupt a button or guest cue.
    if (!previous) return;
    previous = null;
    strides.clear();
    reviving.clear();
    mix.reset();
  }

  function hunterSounds(world: World, tuning: Tuning, old: HunterView, h: HunterView,
    ear: Position, self: boolean, stride: number) {
    const { gain, pan } = spatial(ear, h.position);
    if (h.light && !old.light) mix.play('flashlight', self ? .91 : gain * .42, pan);
    if (self && h.battery < old.battery) {
      const stage = flashlightStage(h.battery, tuning);
      if (stage !== flashlightStage(old.battery, tuning) && stage !== 'FULL') {
        mix.play(stage === 'HALF' ? 'battery/half' : stage === 'LOW' ? 'battery/low' : 'battery/empty', .75);
      }
    }
    // Accumulate actual travel so walking into a wall stays quiet. Never play a burst after a gap.
    const distance = Math.hypot(h.position.x - old.position.x, h.position.z - old.position.z);
    if (!old.down && !h.down && distance > .001) {
      const gait = strides.get(h.id) ?? { distance: stride * .72, step: strides.size * 3 };
      gait.distance += distance;
      if (gait.distance >= stride) {
        const variant = contacts[gait.step++ % contacts.length];
        mix.play(`steps/${floorAt(world, h.position)}${variant}`, self ? .83 : gain * .45, pan);
        gait.distance %= stride;
      }
      strides.set(h.id, gait);
    }

    // Progress is retained when the beam breaks. Its per-tick increase tells us how many beams
    // are working on this Hunter, even on clients that aren't holding one of the flashlights.
    if (!old.down && !h.down) return;
    const beams = Math.round((h.revive - old.revive) * Math.ceil(tuning.reviveSeconds * GAMEPLAY.tickRate));
    const level = self ? 1 : .27 + .6 * gain;
    if (beams > 0 && !reviving.has(h.id)) mix.play('revival/start', .74 * level, pan);
    if (old.down && !h.down) mix.play('revival/finish', .94 * level, pan);
    else if (beams <= 0 && reviving.has(h.id)) mix.play('revival/pause', .66 * level, pan);
    if (beams > 0) reviving.add(h.id);
    else reviving.delete(h.id);
    mix.loop('revival/voice', beams > 0 ? .67 * level : 0, pan, 'beam' + h.id);
    mix.loop('revival/harmony', beams > 1 ? .6 * level : 0, pan, 'harmony' + h.id);
  }

  function update(now: Snapshot, tuning: Tuning, world: World, walkRateSpeed: number) {
    if (previous && previous.roundId !== now.roundId) reset();
    const prev = previous;
    previous = now;
    if (now.roundState === 'reveal') {
      if (!prev) mix.play(now.role === 'hunter' ? 'role/hunter' : 'role/host', .85);
      return;
    }
    if (prev?.roundState === 'ended') return;
    if (now.roundState === 'ended') {
      mix.stopLoops();
      if (!prev || !now.result) return;
      if (now.result === 'expired') mix.play('clock/midnight', .82);
      if (now.result === 'caught' && !prev.catch) mix.play('voice/vocal', 1);
      const delay = now.result === 'expired' ? 1.2 : now.result === 'caught' && !prev.catch ? 2 : .25;
      mix.play(`outcome/${now.result}`, .83, 0, delay);
      return;
    }

    if (now.exorcism) {
      if (!prev?.exorcism) {
        mix.stopLoops();
        mix.play('exorcism/rise', .94);
      }
      const before = prev?.exorcism?.elapsed ?? -1;
      const crossed = (fraction: number) => {
        const t = fraction * tuning.exorcismSeconds;
        return before < t && now.exorcism!.elapsed >= t;
      };
      if (crossed(EXORCISM.DISSOLVE_FROM)) mix.play('exorcism/dissolve', .93);
      if (crossed(EXORCISM.DISSOLVE_TO)) mix.play('exorcism/break', 1);
      if (crossed(EXORCISM.DIE_FROM)) mix.play('exorcism/ash', .88);
      return;
    }
    if (now.catch) {
      if (!prev?.catch) {
        mix.stopLoops();
        reviving.clear();
        mix.play('voice/vocal', 1);
      }
      return;
    }

    mix.loop('house/room', .42);
    if (!prev) return;
    const start = prev.roundState === 'reveal';
    if (start) mix.play('role/start', .82);
    clock(mix, start ? Infinity : prev.timeRemaining, now.timeRemaining);

    const self = now.role === 'hunter' ? now.self : null;
    const ear = now.role === 'creature' ? now.creature : now.hunters.find(h => h.id === self)!.position;
    const down = now.hunters.find(h => h.down && prev.hunters.some(p => p.id === h.id && !p.down));
    if (down) mix.play('voice/vocal', 1); // A room with zero catch duration has no cutscene snapshot.
    const victim = prev.catch?.hunter ?? down?.id;
    if (victim && self) {
      const last = now.hunters.filter(h => !h.down);
      const delay = down ? 1.6 : .12;
      mix.play(victim === self ? 'team/self' : last.length === 1 && last[0].id === self ? 'team/last' : 'team/down',
        .65, 0, delay);
    }

    const added = now.pickups.find(i => !prev.pickups.includes(i));
    const removed = prev.pickups.find(i => !now.pickups.includes(i));
    if (added !== undefined) mix.play('pickup/spawn', .65, spatial(ear, world.batterySpawns[added]).pan);
    // A battery may also spawn under a Hunter and get collected within a single step.
    const refill = now.hunters.find(h => prev.hunters.some(p => p.id === h.id && h.battery > p.battery));
    const pickup = removed === undefined ? refill?.position : world.batterySpawns[removed];
    if (pickup) {
      const { gain, pan } = spatial(ear, pickup);
      mix.play('pickup/collect', .4 + .5 * gain, pan);
    }
    for (const h of now.hunters) {
      const old = prev.hunters.find(p => p.id === h.id);
      if (old) hunterSounds(world, tuning, old, h, ear, h.id === self, walkRateSpeed / 2);
    }
    creatureSounds(mix, prev, now, tuning, ear);
  }
  return { update, reset };
}
