// Whole rounds of bots against a scripted Creature, as fast as they can be stepped: for the tests and
// for `npm run bots:sim` (tools/bot-sim.ts). The Creature here may look at anything in the Game.
import { createBots, stepBots } from '../../src/server/bots/index.js';
import type { BotState } from '../../src/server/bots/brain.js';
import { groundDistance, searchSpots, walkDistance, wayTo } from '../../src/server/bots/navigate.js';
import { activeHunters, createGame, setInput, startRound, stepGame, type Game } from '../../src/server/game.js';
import { segmentBlocked } from '../../src/shared/raycast.js';
import type { World } from '../../src/shared/map/world.js';
import type { GroundPoint } from '../../src/shared/protocol.js';
import { defaultTuning, type Tuning } from '../../src/shared/tuning.js';

type Keys = { target?: GroundPoint; light: boolean };
export type CreatureScript = (game: Game, random: () => number) => Keys;

const closest = (game: Game) => {
  const at = game.creature!.position;
  return activeHunters(game).sort((a, b) => walkDistance(game.world, at, a.position) - walkDistance(game.world, at, b.position))[0];
};
const toward = (game: Game, to: GroundPoint): GroundPoint | undefined => wayTo(game.world, game.creature!.position, to) ?? undefined;
// The place furthest from every Hunter that it reaches before they do.
function refuge(game: Game): GroundPoint {
  const at = game.creature!.position;
  const worth = (spot: GroundPoint) => Math.min(...activeHunters(game).map((hunter) => walkDistance(game.world, hunter.position, spot)))
    - walkDistance(game.world, at, spot) * 0.6;
  return searchSpots(game.world).reduce((best, spot) => (worth(spot) > worth(best) ? spot : best));
}

export const CREATURES: Record<'idle' | 'chaser' | 'stalker' | 'hider', CreatureScript> = {
  idle: () => ({ light: false }),
  // Straight at the nearest Hunter, sprinting the last stretch; runs while it burns.
  chaser(game) {
    if (game.creatureState.burnTicks > 0) return { target: toward(game, refuge(game)), light: false };
    const prey = closest(game);
    return { target: toward(game, prey.position), light: groundDistance(prey.position, game.creature!.position) < 130 };
  },
  // Keeps out of the beams: only goes for a Hunter from behind, or while its light is off, and never
  // gives itself away by sprinting until it is close.
  stalker(game) {
    if (game.creatureState.burnTicks > 0 || game.creatureState.lit) return { target: toward(game, refuge(game)), light: game.creatureState.lit };
    const at = game.creature!.position;
    const prey = activeHunters(game).sort((a, b) => scoreOf(a) - scoreOf(b))[0];
    function scoreOf(hunter: Game['hunters'][number]): number {
      const to = Math.atan2(at.z - hunter.position.z, at.x - hunter.position.x);
      const facing = Math.cos(to - hunter.facing);
      return walkDistance(game.world, at, hunter.position) + (hunter.input.light ? 200 : 60) * Math.max(0, facing);
    }
    const distance = groundDistance(prey.position, at);
    return { target: toward(game, prey.position), light: distance < 75 && !segmentBlocked(at, prey.position, game.world.wallBoxes) };
  },
  // Only ever keeps away: the clock wins it the round.
  hider(game) {
    const near = Math.min(...activeHunters(game).map((hunter) => groundDistance(hunter.position, game.creature!.position)));
    return near < 260 ? { target: toward(game, refuge(game)), light: false } : { light: false };
  },
};

export type MatchReport = {
  result: Game['result']; seconds: number; hp: number; caught: number; revived: number; batteries: number;
  // Seconds all the bots together spent in each state, and walking without getting anywhere.
  states: Record<BotState, number>;
  stuck: number;
};

// A seeded random, so a test plays the same decisions each time (the spawns are the server's own).
export function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function playMatch(
  world: World, creature: CreatureScript, count: number, random: () => number = Math.random, tuning: Tuning = defaultTuning(),
): MatchReport {
  const game = createGame(world, tuning);
  const bots = createBots(count, random);
  startRound(game, ['p1', ...bots.keys()], new Map(), new Map(), new Set(bots.keys()));
  const states = { escape: 0, fight: 0, sweep: 0, rescue: 0, recharge: 0, hunt: 0 };
  let stuck = 0;
  const marks = new Map(game.hunters.map((hunter) => [hunter.id, hunter.position]));
  const second = 1 / 30;
  for (let tick = 0; game.roundState !== 'ended'; tick++) {
    stepBots(game, bots);
    if (game.roundState === 'running' && !game.catch && !game.exorcism) {
      for (const hunter of activeHunters(game)) states[bots.get(hunter.player)!.state] += second;
      const { light, target } = creature(game, random);
      setInput(game, 'p1', { type: 'input', roundId: game.roundId, up: false, down: false, left: false, right: false, light, ...(target ? { target } : {}) });
      if (tick % 60 === 0) {
        for (const hunter of game.hunters) {
          const state = bots.get(hunter.player)!.state;
          if (!hunter.down && hunter.input.target && state !== 'sweep' && state !== 'fight' && groundDistance(marks.get(hunter.id)!, hunter.position) < 8) stuck += 2;
          marks.set(hunter.id, hunter.position);
        }
      }
    }
    stepGame(game);
  }
  return {
    result: game.result, seconds: tuning.matchSeconds - game.timeTicks * second, hp: game.creatureState.hp,
    caught: game.stats.incapacitations, revived: game.stats.revives, batteries: game.stats.pickupsCollected, states, stuck,
  };
}
