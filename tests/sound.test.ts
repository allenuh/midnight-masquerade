import assert from 'node:assert/strict';
import test from 'node:test';
import { snapshotFor } from '../src/server/game.js';
import { createFear } from '../src/client/fear.js';
import { createSoundEvents } from '../src/client/sound-events.js';
import { createMenuSounds } from '../src/client/menu-sounds.js';
import { chooseTrack, type MusicScreen } from '../src/client/music.js';
import type { Clip } from '../src/client/sound-bank.js';
import type { CreatureSnapshot, HunterSnapshot, RoomMessage } from '../src/shared/protocol.js';
import { DEFAULT_TUNING } from '../src/shared/tuning.js';
import { TEST_WORLD, creatureId, hunterId, startedGame } from './helpers/game.js';

test('menu music only changes on screen entry, guest sounds only follow membership changes', () => {
  const tracks: (MusicScreen | null)[] = [];
  const effects: Clip[] = [];
  const update = createMenuSounds({
    mix: { play: id => effects.push(id) },
    showMusic: screen => tracks.push(screen),
  });
  const lobby = { code: 'ABCD', mapId: 'ballroom', players: 3, bots: 0 } as RoomMessage;
  update(null, null);
  update(lobby, null);
  update({ ...lobby, names: ['Guest', 'Host', 'Nocturne'] }, null);
  update({ ...lobby, players: 4 }, null);
  update({ ...lobby, players: 5 }, null);
  update({ ...lobby, players: 4 }, null);
  update({ ...lobby, players: 4, mapId: 'manor' }, null);
  update(lobby, 1);
  update(lobby, 1);
  update(lobby, null);
  update(null, null);
  assert.deepEqual(tracks, ['title', 'lobby', null, 'lobby', 'title']);
  assert.deepEqual(effects, ['doors/enter', 'guests/join', 'guests/full', 'guests/leave',
    'paper/map', 'doors/begin', 'doors/enter', 'doors/return']);
  for (const track of ['a', 'b', 'c'] as const) assert.notEqual(chooseTrack(track), track);
});

test('a bot sounds like a guest as it comes and goes, and a guest who takes its seat still arrives', () => {
  const effects: Clip[] = [];
  const update = createMenuSounds({ mix: { play: id => effects.push(id) }, showMusic: () => {} });
  const lobby = { code: 'ABCD', mapId: 'ballroom', players: 1, bots: 0 } as RoomMessage;
  update(lobby, null);
  update({ ...lobby, bots: 3 }, null);
  update({ ...lobby, bots: 2 }, null);
  update({ ...lobby, bots: 4 }, null);
  update({ ...lobby, players: 2, bots: 3 }, null);
  assert.deepEqual(effects, ['doors/enter', 'guests/join', 'guests/leave', 'guests/full', 'guests/full']);
});

function setup() {
  const game = startedGame();
  const hunter = snapshotFor(game, hunterId(game)) as HunterSnapshot;
  const host = snapshotFor(game, creatureId(game)) as CreatureSnapshot;
  delete hunter.creature;
  hunter.proximity = 'SAFE';
  hunter.dread = 0;
  const shots: Clip[] = [];
  const pans: number[] = [];
  const loops = new Set<string>();
  const events = createSoundEvents({
    play(id, _, pan = 0) { shots.push(id); pans.push(pan); },
    loop(id, gain, _, key = id) { if (gain > 0) loops.add(key); else loops.delete(key); },
    stopLoops() { loops.clear(); },
    reset() { loops.clear(); },
  });
  function send(s: HunterSnapshot | CreatureSnapshot) {
    events.update(structuredClone(s), DEFAULT_TUNING, TEST_WORLD, 38.5);
  }
  return { hunter, host, shots, pans, loops, send, events };
}

test('private fear stays centred, a hidden Host is silent, the pulse follows the visual beat', () => {
  const { hunter, shots, pans, send } = setup();
  send(hunter);
  hunter.proximity = 'DANGER';
  send(hunter);
  hunter.proximity = 'IMMEDIATE';
  send(hunter);
  send(hunter);
  assert.deepEqual(shots, ['fear/lurch', 'fear/panic']);
  assert.deepEqual(pans, [0, 0]);
  const animator = createFear();
  const beats = Array.from({ length: 120 }, () => animator.update({ stage: 3, t: 1 }, 1 / 60).heartbeat);
  assert.deepEqual(beats.filter(Boolean).slice(0, 4), ['lub', 'dub', 'lub', 'dub']);
  assert.equal(animator.update({ stage: 0, t: 0 }, .1).heartbeat, null);
});

test('one wood click on activation, stage changes on drain only, a single refill and quiet on release', () => {
  const { hunter, shots, send } = setup();
  send(hunter);
  const self = hunter.hunters[0];
  self.light = true;
  send(hunter);
  send(hunter);
  self.battery = 50;
  send(hunter);
  self.battery = 10;
  send(hunter);
  self.light = false;
  self.battery = 0;
  send(hunter);
  hunter.pickups = [0];
  send(hunter);
  self.battery = 100;
  hunter.pickups = [];
  send(hunter);
  assert.deepEqual(shots, ['flashlight', 'battery/half', 'battery/low', 'battery/empty', 'pickup/spawn', 'pickup/collect']);
});

test('Host cooldowns, beam contact, sprint, fire and stagger follow edges, and loops stop on leaving', () => {
  const { host, shots, loops, send, events } = setup();
  send(host);
  host.sprinting = host.revealed = true;
  send(host);
  assert.ok(loops.has('sprint/rush'));
  host.sprinting = false;
  host.lit = host.burning = host.staggered = true;
  host.hp = 22;
  host.attackCooldown = host.sprintCooldown = .1;
  send(host);
  send(host);
  assert.ok(loops.has('burn/flames') && !loops.has('sprint/rush'));
  host.lit = host.burning = host.staggered = host.revealed = false;
  host.attackCooldown = host.sprintCooldown = 0;
  send(host);
  assert.deepEqual(shots, ['sprint/launch', 'vision/lit', 'condition/critical', 'sprint/brake',
    'stagger/hit', 'reveal/burn', 'vision/veil', 'condition/ready', 'condition/sprint', 'stagger/recover', 'burn/out']);
  events.reset();
  assert.equal(loops.size, 0);
});

test('the voice alone marks contact, the clock pauses and two beams harmonize until rescue', () => {
  const { hunter, shots, loops, send } = setup();
  send(hunter);
  const other = hunter.hunters[1];
  other.down = true;
  hunter.catch = { hunter: other.id, elapsed: 0 };
  send(hunter);
  hunter.catch.elapsed = 1.2;
  send(hunter);
  assert.deepEqual(shots, ['voice/vocal']);
  assert.equal(loops.size, 0);
  delete hunter.catch;
  send(hunter);
  other.revive = 1 / 180;
  send(hunter);
  assert.ok(loops.has('beamH2'));
  other.revive = 3 / 180;
  send(hunter);
  assert.ok(loops.has('harmonyH2'));
  send(hunter);
  assert.deepEqual([...loops], ['house/room']);
  other.revive = 0;
  other.down = false;
  send(hunter);
  assert.deepEqual(shots, ['voice/vocal', 'team/down', 'revival/start', 'revival/pause', 'revival/finish']);
});

test('ticks use the game clock and only timeout rings midnight, once', () => {
  const { hunter, shots, loops, send } = setup();
  hunter.roundState = 'reveal';
  send(hunter);
  send(hunter);
  hunter.roundState = 'running';
  for (const left of [240, 30, 29.97, 10, 9.99, 5, 4.5, 4.5, 4.49]) {
    hunter.timeRemaining = left;
    send(hunter);
  }
  hunter.roundState = 'ended';
  hunter.result = 'expired';
  send(hunter);
  send(hunter);
  assert.deepEqual(shots, ['role/hunter', 'role/start', 'clock/warning', 'clock/tick',
    'clock/tock', 'clock/accent', 'clock/midnight', 'outcome/expired']);
  assert.equal(loops.size, 0);
});

test('exorcism follows the animation milestones and does not trigger timeout', () => {
  const { host, shots, send } = setup();
  send(host);
  for (const elapsed of [0, 1.5, 1.66, 3.5, 4, 5.97]) {
    host.exorcism = { elapsed };
    send(host);
  }
  delete host.exorcism;
  host.roundState = 'ended';
  host.result = 'defeated';
  send(host);
  assert.deepEqual(shots, ['exorcism/rise', 'exorcism/dissolve', 'exorcism/break', 'exorcism/ash', 'outcome/defeated']);
});
