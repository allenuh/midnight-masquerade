import assert from 'node:assert/strict';
import test from 'node:test';
import { loadMapCatalog } from '../src/server/maps.js';
import { groundDistance, searchSpots, walkDistance, wayTo } from '../src/server/bots/navigate.js';
import { constrainToWalls } from '../src/server/spatial.js';
import { GAMEPLAY } from '../src/shared/gameplay-config.js';
import type { Position } from '../src/shared/protocol.js';
import { TEST_WORLD } from './helpers/game.js';

const STEP = GAMEPLAY.speed.hunter / GAMEPLAY.tickRate;

// A marker may stand where a player does not quite fit: the nearest cell to it is close enough.
const ARRIVED = 10;

const WORLDS = [['test-arena', TEST_WORLD] as const, ...loadMapCatalog().entries.map((entry) => [entry.id, entry.world] as const)];

for (const [id, world] of WORLDS) {
  test(`${id}: every marker and search spot can be walked to, without sticking`, () => {
    const goals = [...world.batterySpawns, ...world.hunterSpawns, ...world.creatureSpawns, ...searchSpots(world)];
    for (const start of [world.hunterSpawns[0], ...world.creatureSpawns, world.batterySpawns.at(-1)!]) {
      for (const goal of goals) {
        const expected = walkDistance(world, start, goal);
        assert.ok(Number.isFinite(expected), `a way from ${JSON.stringify(start)} to ${JSON.stringify(goal)}`);
        let at: Position = { ...start };
        // Half as long again as the path, and a second: a bot that sticks on a corner runs out.
        const limit = Math.ceil(expected * 1.5 / STEP) + GAMEPLAY.tickRate;
        let steps = 0;
        while (groundDistance(at, goal) > ARRIVED && steps++ < limit) {
          const way = wayTo(world, at, goal)!;
          const reach = groundDistance(at, way) || 1;
          const step = Math.min(STEP, reach);
          at = constrainToWalls(world, { ...at, x: at.x + (way.x - at.x) / reach * step, z: at.z + (way.z - at.z) / reach * step });
        }
        assert.ok(groundDistance(at, goal) <= ARRIVED, `${JSON.stringify(start)} → ${JSON.stringify(goal)} stopped at ${JSON.stringify(at)}`);
      }
    }
  });
}
