// A bot's brain. A bot plays one Hunter, and thirty times a second it goes round the same loop:
//
//   1. SENSE   Look at the snapshot: exactly what a human Hunter's own screen is sent.
//   2. DECIDE  Go down STATES, most urgent first, and take the first one that applies.
//   3. ACT     Let that state say which way to walk and whether to hold the light.
//
// So what a bot cares about most is simply the order of STATES, at the bottom of this file. To give it
// a new habit, write a state and put it in its place in the list.
//
// A bot is never handed the Game, only a HunterSnapshot: it cannot know where a hidden Creature is. It
// sees one that is lit or sprinting, and otherwise feels it through `dread` as a player does.
import { flashlightRange } from '../../shared/flashlight.js';
import { GAMEPLAY } from '../../shared/gameplay-config.js';
import type { World } from '../../shared/map/world.js';
import type { GroundPoint, HunterSnapshot, HunterView, InputState, Position } from '../../shared/protocol.js';
import { segmentBlocked } from '../../shared/raycast.js';
import { sphereInCone } from '../spatial.js';
import type { Tuning } from '../../shared/tuning.js';
import { groundDistance, searchSpots, walkDistance, wayTo } from './navigate.js';

// What to tune after a playtest. Distances are world units (a tile is 20, a player 28 across), times
// are seconds. Ranges, speeds and so on are not here: they come from the room's own tuning.
export const BOT = {
  // The light goes on this much before something is in reach (about a step or two of a sprint: further
  // off it only drains), and walking stops this far inside it.
  LIGHT_EARLY: 5,
  REACH_SLACK: 6,
  // Turning toward something, the light goes on once the edge of the beam is this close to it.
  LIGHT_MARGIN_DEGREES: 25,
  // Off by more than this, a bot turns before it holds still.
  AIM_DEGREES: 5,
  // A Creature in view that could sprint here within this time is faced, before its light can reach.
  REACT_SECONDS: 2.2,
  // How close it follows a Creature that cannot catch anyone.
  CHASE_GAP: 55,
  // A seen or felt Creature this close is worth running from with a dead flashlight.
  ESCAPE_WITHIN: 220,
  // A sweep starts with the Creature felt this far inside the light's reach: turning takes a small circle
  // (19 across), which from the very edge would carry the bot out of reach just as it faces the Creature.
  SWEEP_INSIDE: 22,
  // The rest after a full turn with the light that found nothing, cut short once it feels this much closer.
  SWEEP_REST_SECONDS: 1.5,
  SWEEP_CLOSER: 20,
  // A rescue is done from this share of the light's reach, by this many Hunters at once, each with at
  // least this share of a battery.
  RESCUE_REACH: 0.6,
  RESCUERS: 2,
  RESCUE_BATTERY: 0.08,
  // Under this share of a battery a bot fetches one even if another Hunter is nearer to it.
  DESPERATE_BATTERY: 0.2,
  // How long the last place the Creature was seen is worth a look.
  REMEMBER_SECONDS: 6,
  // Searching: a place someone has been near stays looked at for this long.
  SPOT_SEEN_WITHIN: 50,
  SPOT_FORGET_SECONDS: 40,
  // How much a place is worth searching less for each teammate near it (negative: search together).
  CROWD: 80,
  // The search turns round when the dread has dropped this many steps since it was strongest.
  COLDER_STEPS: 1,
  // Having picked somewhere to go, a bot walks this long before thinking better of it. Without this every
  // little change of the dread turns it round, and it dithers on the spot.
  COMMIT_SECONDS: 2,
  // Wanting to walk but not getting this far in a second is being stuck.
  STUCK_DISTANCE: 8,
};

const TICKS = GAMEPLAY.tickRate;
const CONTACT = GAMEPLAY.playerRadius + GAMEPLAY.creatureHitRadius;

export type BotState = 'escape' | 'fight' | 'sweep' | 'rescue' | 'recharge' | 'hunt';

// What a bot remembers from one step to the next; everything else it reads from the snapshot.
export type BotMemory = {
  random: () => number;
  // Steps thought through so far: the bot's own clock.
  tick: number;
  state: BotState;
  // Where the Creature was last seen, and when.
  seen: { at: GroundPoint; tick: number } | null;
  // A sweep in progress (how far it has turned), when the next may start, and how near the Creature felt
  // at the end of the last.
  sweep: { turned: number; facing: number } | null;
  sweepAgain: number;
  sweptNear: number;
  // Where the search is going, since when, the strongest dread on the way, and when each spot was last looked at.
  goal: GroundPoint | null;
  goalSince: number;
  strongest: number;
  looked: number[];
  // The way out of a place it is stuck in, until when, and where it was when last checked (null: not
  // walking).
  detour: { to: GroundPoint; until: number } | null;
  check: { at: GroundPoint; tick: number } | null;
};

export const newMemory = (random: () => number = Math.random): BotMemory => ({
  random, tick: 0, state: 'hunt', seen: null, sweep: null, sweepAgain: 0, sweptNear: Infinity, goal: null, goalSince: 0, strongest: 0, looked: [],
  detour: null, check: null,
});

// ---------------------------------------------------------------------------------- 1. SENSE

type Senses = {
  memory: BotMemory;
  snapshot: HunterSnapshot;
  world: World;
  tuning: Tuning;
  me: HunterView;
  // Every Hunter standing, this one included, and every one down.
  active: HunterView[];
  down: HunterView[];
  creature: NonNullable<HunterSnapshot['creature']> | null;
  // Burning or staggered: it cannot catch anyone.
  harmless: boolean;
  // How far the light reaches now (0: the battery is dead), and the share of a battery left.
  range: number;
  charge: number;
  // The Creature's distance as far as it is known: exactly while visible, else from the dread.
  near: number;
  // Where the Creature is or was last seen, if that was not long ago.
  threat: GroundPoint | null;
  battery: GroundPoint | null;
};

function sense(memory: BotMemory, snapshot: HunterSnapshot, world: World, tuning: Tuning): Senses {
  const me = snapshot.hunters.find((hunter) => hunter.id === snapshot.self)!;
  const creature = snapshot.creature ?? null;
  if (creature) memory.seen = { at: creature.position, tick: memory.tick };
  else if (memory.seen && memory.tick - memory.seen.tick > BOT.REMEMBER_SECONDS * TICKS) memory.seen = null;
  const active = snapshot.hunters.filter((hunter) => !hunter.down);
  // A place any standing Hunter passes has been looked at.
  searchSpots(world).forEach((spot, index) => {
    if (active.some((hunter) => groundDistance(hunter.position, spot) <= BOT.SPOT_SEEN_WITHIN)) memory.looked[index] = memory.tick;
  });
  const felt = snapshot.dread > 0 ? (1 - snapshot.dread / GAMEPLAY.proximity.dreadSteps) * tuning.proximityUneasy : Infinity;
  return {
    memory, snapshot, world, tuning, me, active, creature,
    down: snapshot.hunters.filter((hunter) => hunter.down),
    harmless: creature !== null && (creature.burning || creature.staggered),
    range: flashlightRange(me.battery, tuning),
    charge: me.battery / tuning.batteryMax,
    near: creature ? groundDistance(me.position, creature.position) : felt,
    threat: memory.seen?.at ?? null,
    battery: snapshot.pickups.length > 0 ? world.batterySpawns[snapshot.pickups[0]] : null,
  };
}

// ------------------------------------------------------------------------------------ 3. ACT
// (the moves the states below are made of)

// Where to walk this step (null: stand still) and whether to hold the light.
type Move = { walk: GroundPoint | null; light: boolean };

const wrapAngle = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));
const sees = ({ me, world }: Senses, target: Position): boolean => !segmentBlocked(me.position, target, world.wallBoxes);

// Walk to a place, round whatever is in the way.
function goTo({ world, me }: Senses, to: GroundPoint, light = false): Move {
  return { walk: wayTo(world, me.position, to), light };
}

// Hold the light on something. A Hunter turns only by walking, so it steps toward the target until the
// beam is on it and then stands still: walking into a charging Creature would leave the light too
// little time to burn it. `closer` walks on regardless.
function shineOn({ me, tuning }: Senses, target: GroundPoint, light: boolean, closer = false): Move {
  const off = wrapAngle(Math.atan2(target.z - me.position.z, target.x - me.position.x) - me.facing);
  const degrees = Math.abs(off) * (180 / Math.PI);
  // Facing well away from it the light would only drain the battery.
  return {
    walk: closer || degrees > BOT.AIM_DEGREES ? { x: target.x, z: target.z } : null,
    light: light && degrees <= tuning.flashlightConeAngle / 2 + BOT.LIGHT_MARGIN_DEGREES,
  };
}

// --------------------------------------------------------------------------------- 2. DECIDE

type State = { name: BotState; applies(senses: Senses): boolean; act(senses: Senses): Move };

// The battery is dead and the Creature is close: get away, best of all to a battery. If it is hidden and
// nobody knows where it is, keep going one way for as long as the dread does not grow.
const escape: State = {
  name: 'escape',
  applies: ({ range, near }) => range === 0 && near <= BOT.ESCAPE_WITHIN,
  act(senses) {
    const { world, me, battery, threat, active, memory, snapshot } = senses;
    // The best place is far from the Creature on foot and nearer to this Hunter than to it.
    const worth = (place: GroundPoint): number =>
      (threat ? walkDistance(world, threat, place) : 0) - walkDistance(world, me.position, place);
    if (battery && (!threat || worth(battery) > 0)) return goTo(senses, battery);
    const friends = active.filter((hunter) => hunter.id !== me.id && hunter.battery > 0).map((hunter) => hunter.position);
    const places = [...friends, ...searchSpots(world)];
    if (threat) return goTo(senses, places.reduce((best, place) => (worth(place) > worth(best) ? place : best)));
    const warmer = snapshot.dread > memory.strongest && committed(memory);
    if (memory.goal === null || warmer || groundDistance(me.position, memory.goal) <= BOT.SPOT_SEEN_WITHIN / 2) {
      // Away from where it was heading, if that was the wrong way.
      const before = memory.goal;
      const away = (place: GroundPoint): number => (before ? groundDistance(place, before) : 0) + memory.random() * 200;
      const ranked = places.map((place) => [away(place), place] as const).sort((a, b) => b[0] - a[0]);
      setGoal(senses, ranked[0][1]);
    }
    return goTo(senses, memory.goal!);
  },
};
function setGoal({ memory, snapshot }: Senses, goal: GroundPoint): void {
  memory.goal = goal;
  memory.goalSince = memory.tick;
  memory.strongest = snapshot.dread;
}
const committed = (memory: BotMemory): boolean => memory.tick - memory.goalSince >= BOT.COMMIT_SECONDS * TICKS;

// The Creature is in view and this Hunter has light: burn it. One that cannot catch anyone is chased;
// any other is waited for, with the light already on the corner it will come round.
const fight: State = {
  name: 'fight',
  applies: (senses) => senses.creature !== null && senses.range > 0
    && !(covered(senses) && needsBattery(senses, senses.me) && senses.battery)
    && (senses.harmless || walkDistance(senses.world, senses.me.position, senses.creature.position) <= threatRange(senses)),
  act(senses) {
    const { creature, near, harmless, world, me } = senses;
    const at = creature!.position;
    const inReach = near <= reachOf(senses) + BOT.LIGHT_EARLY;
    if (!sees(senses, at)) {
      const corner = wayTo(world, me.position, at);
      return harmless || !corner ? goTo(senses, at) : shineOn(senses, corner, inReach);
    }
    // Its facing is the way it walks. One that backs out of the light is followed, or it could dance on
    // the edge of the beam until the battery is dead; only one that comes on is waited for.
    const coming = Math.cos(creature!.facing - Math.atan2(me.position.z - at.z, me.position.x - at.x)) > 0;
    const gap = Math.min(BOT.CHASE_GAP, reachOf(senses) - BOT.REACH_SLACK);
    return shineOn(senses, at, inReach && !covered(senses), near > (harmless || !coming ? gap : reachOf(senses)));
  },
};
// How close a Creature in view has to be to matter now.
const threatRange = ({ tuning }: Senses): number => CONTACT + tuning.sprintSpeed * BOT.REACT_SECONDS;
// Whether teammates' lights already hold the Creature. Lights do not add up on it, so one is enough once
// it burns (two until then, as it catches fire only if the light never slips): the fullest batteries
// shine, and the others stay aimed, ready to take over.
function covered({ creature, active, me, tuning, world }: Senses): boolean {
  if (!creature) return false;
  const holding = active.filter((hunter) => hunter.id !== me.id && hunter.light
    && (hunter.battery > me.battery || !me.light || (hunter.battery === me.battery && hunter.id < me.id))
    && sphereInCone(hunter.position, hunter.facing, creature.position, GAMEPLAY.creatureHitRadius,
      flashlightRange(hunter.battery, tuning), tuning.flashlightConeAngle)
    && !segmentBlocked(hunter.position, creature.position, world.wallBoxes));
  return holding.length >= (creature.burning ? 1 : 2);
}
const reachOf = ({ range }: Senses): number => range + GAMEPLAY.creatureHitRadius;

// Something is close in the dark: turn once all the way round with the light on. Any light on the
// Creature reveals it, and then `fight` applies. Behind a wall it is not found, hence the rest after. A
// turn once begun is finished, or a bot just within reach would begin one every other step.
const sweep: State = {
  name: 'sweep',
  applies: (senses) => senses.creature === null && senses.range > 0 && (senses.memory.sweep !== null
    || (senses.near <= Math.max(reachOf(senses) - BOT.SWEEP_INSIDE, CONTACT + BOT.SWEEP_CLOSER)
      && (senses.memory.tick >= senses.memory.sweepAgain || senses.near <= senses.memory.sweptNear - BOT.SWEEP_CLOSER))),
  act({ memory, me, near }) {
    memory.sweep ??= { turned: 0, facing: me.facing };
    memory.sweep.turned += Math.abs(wrapAngle(me.facing - memory.sweep.facing));
    memory.sweep.facing = me.facing;
    if (memory.sweep.turned >= 2 * Math.PI) {
      memory.sweep = null;
      memory.sweepAgain = memory.tick + BOT.SWEEP_REST_SECONDS * TICKS;
      memory.sweptNear = near;
    }
    // Always walking a quarter turn to the side of where it faces turns it in a tight circle.
    const side = me.facing + Math.PI / 2;
    return { walk: { x: me.position.x + Math.cos(side) * 40, z: me.position.z + Math.sin(side) * 40 }, light: true };
  },
};

// A teammate is down, and this Hunter is one of the best placed to help: hold the light on them.
const rescue: State = {
  name: 'rescue',
  applies: (senses) => patient(senses) !== null,
  act(senses) {
    const { me, range } = senses;
    const body = patient(senses)!;
    const distance = groundDistance(me.position, body.position);
    const reach = range + GAMEPLAY.playerRadius;
    // Once at work it stays put, even if it has drifted a little further off.
    const closeEnough = reach * BOT.RESCUE_REACH + (me.light ? BOT.REACH_SLACK : 0);
    if (distance > closeEnough || !sees(senses, body.position)) return goTo(senses, body.position);
    return shineOn(senses, body.position, true);
  },
};
// Whom this Hunter should go to: the nearest of those it is among the RESCUERS nearest to.
function patient({ world, me, active, down, tuning, charge }: Senses): HunterView | null {
  if (charge < BOT.RESCUE_BATTERY) return null;
  const able = active.filter((hunter) => hunter.battery / tuning.batteryMax >= BOT.RESCUE_BATTERY);
  const mine = down.filter((body) => {
    const distance = walkDistance(world, me.position, body.position);
    return able.filter((hunter) => hunter.id !== me.id && walkDistance(world, hunter.position, body.position) < distance).length < BOT.RESCUERS;
  });
  return nearest(world, me.position, mine, (body) => body.position);
}
function nearest<T>(world: World, from: GroundPoint, all: readonly T[], place: (one: T) => GroundPoint): T | null {
  return all.reduce<T | null>((best, one) =>
    (best === null || walkDistance(world, from, place(one)) < walkDistance(world, from, place(best)) ? one : best), null);
}

// A battery is out, and of those whose light has weakened this Hunter is the nearest, or nearly empty.
const recharge: State = {
  name: 'recharge',
  applies(senses) {
    const { battery, charge, active, world, me } = senses;
    if (!battery || !needsBattery(senses, me)) return false;
    const rivals = active.filter((hunter) => needsBattery(senses, hunter));
    return charge < BOT.DESPERATE_BATTERY || nearest(world, battery, rivals, (hunter) => hunter.position)?.id === me.id;
  },
  act: (senses) => goTo(senses, senses.battery!),
};
// Below the FULL stage a light no longer reaches far enough to burn a Creature that comes sprinting.
const needsBattery = ({ tuning }: Senses, hunter: HunterView): boolean =>
  hunter.battery / tuning.batteryMax < tuning.fullBatteryFraction;

// Nothing is happening, and the Hunters lose if nothing does: look for the Creature. First where it was
// last seen, then from one place to the next, staying on course while the dread grows.
const hunt: State = {
  name: 'hunt',
  applies: () => true,
  act(senses) {
    const { memory, world, me, snapshot, threat, active } = senses;
    if (threat && senses.range > 0) {
      if (groundDistance(me.position, threat) > BOT.SPOT_SEEN_WITHIN) return goTo(senses, threat);
      memory.seen = null;
    }
    memory.strongest = Math.max(memory.strongest, snapshot.dread);
    const colder = memory.strongest - snapshot.dread >= BOT.COLDER_STEPS && committed(memory);
    if (memory.goal === null || colder || groundDistance(me.position, memory.goal) <= BOT.SPOT_SEEN_WITHIN / 2) {
      const ahead = memory.goal;
      // Long unseen is good, near is good, and near a teammate is bad: they will look there.
      const worth = (spot: GroundPoint, index: number): number => {
        const unseen = Math.min(BOT.SPOT_FORGET_SECONDS, (memory.tick - (memory.looked[index] ?? -Infinity)) / TICKS);
        const crowd = active.filter((hunter) => hunter.id !== me.id && groundDistance(hunter.position, spot) < 150).length;
        // Getting colder: anywhere but further the same way.
        const back = colder && ahead ? Math.min(300, groundDistance(spot, ahead)) : 0;
        return unseen * 10 - walkDistance(world, me.position, spot) * 0.5 - crowd * BOT.CROWD + back + memory.random() * 60;
      };
      const spots = searchSpots(world);
      const worths = spots.map(worth);
      setGoal(senses, spots[worths.indexOf(Math.max(...worths))]);
    }
    return goTo(senses, memory.goal!);
  },
};

// Most urgent first: the first state that applies is the one a bot is in.
export const STATES: readonly State[] = [escape, fight, sweep, rescue, recharge, hunt];

// One step of a bot: what it holds, given what it sees. `memory` is updated in place.
export function think(memory: BotMemory, snapshot: HunterSnapshot, world: World, tuning: Tuning): InputState {
  memory.tick += 1;
  const senses = sense(memory, snapshot, world, tuning);
  const state = STATES.find((candidate) => candidate.applies(senses))!;
  if (state.name !== 'sweep') memory.sweep = null;
  if (state.name !== memory.state) memory.goal = null;
  memory.state = state.name;
  const { walk, light } = unstick(senses, state.act(senses));
  return { up: false, down: false, left: false, right: false, light, ...(walk ? { target: { x: walk.x, z: walk.z } } : {}) };
}

// A bot that has been walking for a second and got nowhere goes somewhere else for a moment.
function unstick({ memory, me, world }: Senses, move: Move): Move {
  if (move.walk === null || memory.state === 'sweep' || groundDistance(me.position, move.walk) <= CONTACT) {
    memory.check = null;
    return move;
  }
  memory.check ??= { at: me.position, tick: memory.tick };
  if (memory.tick - memory.check.tick >= TICKS) {
    if (groundDistance(me.position, memory.check.at) < BOT.STUCK_DISTANCE) {
      const spots = searchSpots(world);
      memory.detour = { to: spots[Math.floor(memory.random() * spots.length)], until: memory.tick + TICKS };
      memory.goal = null;
    }
    memory.check = { at: me.position, tick: memory.tick };
  }
  return memory.detour && memory.tick <= memory.detour.until
    ? { ...move, walk: wayTo(world, me.position, memory.detour.to) } : move;
}
