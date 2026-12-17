import assert from 'node:assert/strict';
import test from 'node:test';
import { STATES, newMemory, think } from '../src/server/bots/brain.js';
import { createBots, stepBots, type Bots } from '../src/server/bots/index.js';
import { groundDistance } from '../src/server/bots/navigate.js';
import { createGame, isBurning, secondsToTicks, setInput, snapshotFor, startRound, stepGame, type Game } from '../src/server/game.js';
import { loadMapCatalog } from '../src/server/maps.js';
import { defaultTuning } from '../src/shared/tuning.js';
import type { GroundPoint, InputState } from '../src/shared/protocol.js';
import { CREATURES, playMatch, seeded } from './helpers/bot-match.js';
import { TEST_WORLD, groundPosition } from './helpers/game.js';

// A running round of bots on the test arena, with p1 as the Creature. Its top lane (Z 60) is clear from
// wall to wall, and no battery comes unless a test puts one out.
function stage(hunters: GroundPoint[], creature: GroundPoint): { game: Game; bots: Bots } {
  const game = createGame(TEST_WORLD, { ...defaultTuning(), firstBatterySeconds: 600 });
  const bots = createBots(hunters.length, seeded(1));
  startRound(game, ['p1', ...bots.keys()], new Map(), new Map(), new Set(bots.keys()));
  while (game.roundState === 'reveal') stepGame(game);
  game.hunters.forEach((hunter, index) => { hunter.position = groundPosition(hunters[index].x, hunters[index].z); hunter.facing = 0; });
  game.creature!.position = groundPosition(creature.x, creature.z);
  return { game, bots };
}

// Steps the round until `done`, or fails after `seconds`.
function run({ game, bots }: { game: Game; bots: Bots }, seconds: number, done: () => boolean, creature: Partial<InputState> = {}): void {
  for (let tick = 0; tick < seconds * 30; tick++) {
    if (done()) return;
    stepBots(game, bots);
    setInput(game, 'p1', { type: 'input', roundId: game.roundId, up: false, down: false, left: false, right: false, light: false, ...creature });
    stepGame(game);
  }
  assert.ok(done(), `not within ${seconds} s; states ${[...bots.values()].map(({ state }) => state).join()}`);
}
const stateOf = (bots: Bots, index = 0) => [...bots.values()][index].state;

test('a bot is never the Creature, and bots alone are not a party', () => {
  const game = createGame(TEST_WORLD);
  const drawn = new Set<string>();
  for (let round = 0; round < 200; round++) {
    startRound(game, ['bot-1', 'p1', 'bot-2', 'p2'], new Map(), new Map(), new Set(['bot-1', 'bot-2']));
    drawn.add(game.creature!.player);
    assert.equal(game.hunters.length, 3);
  }
  assert.deepEqual([...drawn].sort(), ['p1', 'p2']);
  assert.throws(() => startRound(game, ['bot-1', 'bot-2'], new Map(), new Map(), new Set(['bot-1', 'bot-2'])), /only ever Hunters/);
});

test('the states are in order: staying alive, the Creature, then teammates, then the rest', () => {
  assert.deepEqual(STATES.map(({ name }) => name), ['escape', 'fight', 'sweep', 'rescue', 'recharge', 'hunt']);
});

test('a bot roams until a Hunter goes down, then goes and revives them', () => {
  const round = stage([{ x: 100, z: 60 }, { x: 400, z: 60 }], { x: 900, z: 540 });
  const { game, bots } = round;
  game.creature!.position = groundPosition(TEST_WORLD.width - 40, TEST_WORLD.depth - 40);
  const start = game.hunters[0].position;
  run(round, 1, () => groundDistance(start, game.hunters[0].position) > 40);
  assert.equal(stateOf(bots), 'hunt');
  game.hunters[1].down = true;
  run(round, 1, () => stateOf(bots) === 'rescue');
  run(round, 25, () => !game.hunters[1].down);
  assert.equal(game.stats.revives, 1);
});

test('with a Hunter down and the Creature in view, the Creature comes first', () => {
  const round = stage([{ x: 100, z: 60 }, { x: 60, z: 60 }], { x: 190, z: 60 });
  const { game, bots } = round;
  game.hunters[1].down = true;
  game.creatureState.revealTicks = 30;
  run(round, 2, () => isBurning(game.creatureState));
  assert.equal(stateOf(bots), 'fight');
  game.creature!.position = groundPosition(TEST_WORLD.width - 40, TEST_WORLD.depth - 40);
  Object.assign(game.creatureState, { burnTicks: 0, revealTicks: 0 });
  run(round, 2, () => stateOf(bots) === 'rescue');
});

test('a bot stands still in front of a sprinting Creature and burns it before it arrives', () => {
  const round = stage([{ x: 100, z: 60 }], { x: 420, z: 60 });
  const { game } = round;
  run(round, 0.5, () => stateOf(round.bots) === 'fight' || game.creature!.position.x < 330, { left: true, light: true });
  run(round, 4, () => isBurning(game.creatureState), { left: true, light: true });
  assert.equal(game.stats.incapacitations, 0);
});

test('one light is enough for a burning Creature: the fullest battery holds it', () => {
  const round = stage([{ x: 100, z: 50 }, { x: 100, z: 80 }], { x: 170, z: 60 });
  const { game } = round;
  game.hunters[0].battery = 70;
  run(round, 3, () => isBurning(game.creatureState));
  let both = 0;
  for (let tick = 0; tick < 60; tick++) {
    stepBots(game, round.bots);
    stepGame(game);
    if (tick > 10 && game.hunters.every((hunter) => hunter.input.light)) both++;
    assert.ok(isBurning(game.creatureState), 'and it never slips');
  }
  assert.equal(both, 0);
  assert.ok(game.hunters[1].input.light);
});

test('a bot that feels something close in the dark turns its light round and finds it', () => {
  const round = stage([{ x: 400, z: 60 }], { x: 320, z: 60 });
  const { game, bots } = round;
  run(round, 0.2, () => stateOf(bots) === 'sweep');
  run(round, 1.5, () => stateOf(bots) === 'fight');
  run(round, 2, () => isBurning(game.creatureState));
});

test('a weak light is refilled when there is a battery, and a dead one runs from the Creature', () => {
  const far = { x: TEST_WORLD.width - 40, z: TEST_WORLD.depth - 40 };
  const low = stage([{ x: 100, z: 60 }], far);
  low.game.hunters[0].battery = 40;
  const spots = TEST_WORLD.batterySpawns;
  low.game.pickup = { at: spots.indexOf(spots.reduce((best, spot) => (groundDistance(spot, { x: 100, z: 60 }) < groundDistance(best, { x: 100, z: 60 }) ? spot : best))), spawnTicks: 0 };
  run(low, 1, () => stateOf(low.bots) === 'recharge');
  run(low, 20, () => low.game.stats.pickupsCollected === 1);
  assert.equal(low.game.hunters[0].battery, 100);

  const dead = stage([{ x: 400, z: 60 }], { x: 300, z: 60 });
  dead.game.hunters[0].battery = 0;
  dead.game.creatureState.revealTicks = secondsToTicks(5);
  run(dead, 3, () => groundDistance(dead.game.hunters[0].position, dead.game.creature!.position) > 200);
  assert.equal(dead.game.hunters[0].input.light, false);
});

test('a bot cannot tell where a hidden Creature is, only how near', () => {
  // As far off to either side, so the snapshots are the same; so must be everything the bot does.
  const inputs = [{ x: 280, z: 60 }, { x: 520, z: 60 }].map((creature) => {
    const { game } = stage([{ x: 400, z: 60 }], creature);
    const snapshot = snapshotFor(game, 'bot-1');
    assert.ok(snapshot.role === 'hunter' && snapshot.dread > 0 && !('creature' in snapshot));
    const memory = newMemory(seeded(5));
    return Array.from({ length: 30 }, () => think(memory, snapshot, game.world, game.tuning));
  });
  assert.deepEqual(inputs[0], inputs[1]);
});

for (const { id, world } of loadMapCatalog().entries) {
  test(`${id}: four bots find and defeat a Creature that stands still, without getting stuck`, () => {
    for (let seed = 0; seed < 5; seed++) {
      const report = playMatch(world, CREATURES.idle, 4, seeded(seed));
      assert.equal(report.result, 'defeated');
      assert.equal(report.caught, 0);
      assert.ok(report.stuck <= 10, `stuck for ${report.stuck} s`);
    }
  });
}
