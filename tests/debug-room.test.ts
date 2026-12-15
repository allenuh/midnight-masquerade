// DEBUG-ROOM: delete this file along with src/server/debug-room.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { debugRoster, dummyLooks, startDebugRound } from '../src/server/debug-room.js';
import { PLAYER_COUNT, createGame, roleOf, snapshotFor, stepGame } from '../src/server/game.js';
import { seatColour, type Look } from '../src/shared/colours.js';
import type { MaskId } from '../src/shared/masks.js';
import { TEST_WORLD } from './helpers/game.js';

test('a debug roster fills the empty slots with distinct dummies', () => {
  for (const players of [['p1'], ['p1', 'p2', 'p3'], ['p1', 'p2', 'p3', 'p4', 'p5']]) {
    const roster = debugRoster(players);
    assert.equal(roster.length, PLAYER_COUNT);
    assert.equal(new Set(roster).size, PLAYER_COUNT);
    assert.deepEqual(roster.slice(0, players.length), players);
  }
});

test('a debug round puts the host in the chosen role, however the roll fell', () => {
  for (let attempt = 0; attempt < 20; attempt++) {
    const asHunter = createGame(TEST_WORLD);
    startDebugRound(asHunter, ['p1'], 'p1', 'hunter');
    assert.equal(roleOf(asHunter, 'p1'), 'H1');
    assert.equal(snapshotFor(asHunter, 'p1').role, 'hunter');

    const asCreature = createGame(TEST_WORLD);
    startDebugRound(asCreature, ['p1', 'p2'], 'p1', 'creature');
    assert.equal(roleOf(asCreature, 'p1'), 'creature');
    assert.notEqual(roleOf(asCreature, 'p2'), null);
    assert.equal(snapshotFor(asCreature, 'p1').role, 'creature');
  }
});

test('a debug round runs like any other', () => {
  const game = createGame(TEST_WORLD);
  startDebugRound(game, ['p1'], 'p1', 'random');
  for (let step = 0; step < 200; step++) stepGame(game);
  assert.equal(game.roundState, 'running');
});

test('a test lobby\'s dummies have free masks and colours in the empty seats, and keep them into the round', () => {
  const guests = (...masks: MaskId[]): Look[] => masks.map((mask, seat) => ({ mask, colour: seatColour(seat) }));
  const dummyMasks = (...masks: MaskId[]) => dummyLooks(guests(...masks)).map((look) => look.mask);
  assert.deepEqual(dummyMasks('stag_c'), ['fox_a', 'owl_a', 'stag_a', 'lamb_a']);
  assert.deepEqual(dummyMasks('fox_a', 'hare_a'), ['owl_a', 'stag_a', 'lamb_a']);
  // A guest wearing a dummy's mask moves that dummy on to another.
  assert.deepEqual(dummyMasks('owl_a'), ['fox_a', 'hare_a', 'stag_a', 'lamb_a']);
  assert.deepEqual(dummyMasks('hare_a', 'fox_a', 'owl_a', 'stag_a', 'lamb_a'), []);
  // So does one with a dummy's colour.
  assert.deepEqual(dummyLooks([{ mask: 'hare_a', colour: 'orange' }]).map((look) => look.colour), ['yellow', 'powder', 'teal', 'pink']);

  const host: Look = { mask: 'stag_c', colour: 'purple' };
  for (let attempt = 0; attempt < 10; attempt++) {
    const game = createGame(TEST_WORLD);
    startDebugRound(game, ['p1'], 'p1', 'hunter', new Map([['p1', host]]));
    const looks = new Map(game.hunters.map((hunter) => [hunter.player, hunter.look]));
    assert.deepEqual(looks.get('p1'), host);
    const lobby = [host, ...dummyLooks([host])];
    for (const [player, look] of looks) {
      if (player === 'p1') continue;
      assert.deepEqual(look, lobby[Number(player.split('-').at(-1))], `${player} looks as it did in the lobby`);
    }
  }
});
