import { randomInt } from 'node:crypto';
import { flashlightRange } from '../shared/flashlight.js';
import { GAMEPLAY } from '../shared/gameplay-config.js';
import type { World } from '../shared/map/world.js';
import { segmentBlocked } from '../shared/raycast.js';
import { chooseLook, type Look } from '../shared/colours.js';
import { guestName } from '../shared/names.js';
import { DEFAULT_TUNING, defaultTuning, type Tuning } from '../shared/tuning.js';
import { constrainToWalls, distance3D, sphereInCone, spheresTouchDuringStep } from './spatial.js';
import type {
  CreatureSnapshot, GroundPoint, HunterId, HunterSnapshot, HunterView, InputState, Position, ProximityState, RoundResult, RoundState,
  RoundSummary,
} from '../shared/protocol.js';

// Server-side connection identity. Never sent to clients; roles are looked up from it.
export type PlayerId = string;

// Distinct Creature conditions, each its own countdown:
//   revealed  (revealTicks > 0)          every Hunter receives the Creature position
//   staggered (staggerTicks > 0)         the Creature cannot move or tag
//   cooldown  (staggerCooldownTicks > 0) a flashlight hit damages and reveals but cannot stagger;
//                                        counts down only while unlit, and any light restarts it
//   sprint cooldown (sprintCooldownTicks > 0) the held sprint button does nothing
//   attack cooldown (attackCooldownTicks > 0) contact cannot incapacitate another Hunter
//   burning   (burnTicks > 0)            a flashlight hit was recent: contact cannot incapacitate,
//                                        the Creature stays revealed and moves at sprint speed
// litTicks is the current run of consecutive lit steps (0 while unlit): a beam has effects
// beyond the reveal only once that run exceeds the tunable effect delay, or at once while the
// Creature is burning.
export type CreatureState = {
  hp: number;
  lit: boolean; // at least one flashlight reached the Creature during the last step
  sprinting: boolean; // the last step moved the Creature at sprint speed
  revealTicks: number;
  staggerTicks: number;
  staggerCooldownTicks: number;
  sprintCooldownTicks: number;
  attackCooldownTicks: number;
  burnTicks: number;
  litTicks: number;
};

// Team state is two flags per Hunter: `down` (incapacitated: no movement, turning, light,
// reviving, or being tagged again) and the revival work accumulated while down. `battery`
// is the authoritative flashlight energy: the client never reports or claims it.
export type Hunter = {
  id: HunterId;
  player: PlayerId;
  look: Look; // the player's mask and colour, fixed for the round
  name: string; // what the player goes by, fixed for the round
  position: Position;
  facing: number;
  input: InputState;
  battery: number;
  down: boolean;
  reviveTicks: number;
};

// `facing` is the last held movement direction, kept while a wall stops the body. `look` and `name` are
// its player's, told to nobody until the round has ended (roundSummary).
export type Creature = { player: PlayerId; look: Look; name: string; position: Position; facing: number; input: InputState };

// The single battery on the map: `at` is the spawn point holding it, or null while none
// is out, in which case `spawnTicks` counts down to the next one.
export type PickupState = { at: number | null; spawnTicks: number };

// Round-end playtest data, logged by the server and shown on the result screen (see
// roundSummary). Counters only: no storage, no identifiers, no analytics. exposureTicks counts the
// steps a flashlight was on the Creature.
export type RoundStats = {
  incapacitations: number;
  revives: number;
  pickupsCollected: number;
  exposureTicks: number;
  lightTicks: Record<HunterId, number>;
};

// The catch cutscene after a tag: `hunter` is the one caught, `ticks` how many steps of the
// cutscene are left out of `total`, and `endsRound` whether that catch downed the last Hunter
// (the round ends as 'caught' when the cutscene does). The whole round pauses meanwhile.
export type CatchState = { hunter: HunterId; ticks: number; total: number; endsRound: boolean };

// The exorcism cutscene after the Creature's HP reaches zero: `ticks` how many steps are left out of
// `total`. The whole round pauses meanwhile and ends as 'defeated' when it is over.
export type ExorcismState = { ticks: number; total: number };

export type Game = {
  // The map this room plays on: walls, spawn markers, battery points. Shared, read-only.
  world: World;
  // The room's gameplay values (see src/shared/tuning.ts): the defaults from
  // gameplay-config.ts unless the host changed them between rounds. Every rule below reads
  // from here, never from GAMEPLAY directly, except the structural constants.
  tuning: Tuning;
  hunters: Hunter[]; // empty in the lobby; H1, H2, ... in join order during a round
  creature: Creature | null;
  creatureState: CreatureState;
  pickup: PickupState;
  roundId: number;
  roundState: RoundState;
  revealTicks: number; // role-reveal countdown while roundState is 'reveal'
  timeTicks: number; // match clock; counts down only while roundState is 'running'
  result: RoundResult | null;
  stats: RoundStats;
  catch: CatchState | null; // set only while a catch cutscene plays
  exorcism: ExorcismState | null; // set only while the exorcism cutscene plays
};

// The most players a room holds, and the fewest a round starts with.
export const PLAYER_COUNT = GAMEPLAY.players.hunters + 1;
export const MIN_PLAYERS = GAMEPLAY.players.minimum;
export const HUNTER_IDS: readonly HunterId[] = ['H1', 'H2', 'H3', 'H4'];
if (HUNTER_IDS.length !== GAMEPLAY.players.hunters) throw new Error('HunterId labels must match players.hunters');

// One fixed simulation step. Movement, damage, and countdowns all use it, so
// gameplay is measured in simulation seconds rather than frames or client clocks.
export const STEP_SECONDS = 1 / GAMEPLAY.tickRate;
export const secondsToTicks = (seconds: number): number => Math.round(seconds * GAMEPLAY.tickRate);
// Radians on the ground plane: direction = (cos, 0, sin). -PI/2 is -Z, "up" on screen.
export const SPAWN_FACING = -Math.PI / 2;
// The Creature starts facing +Z, toward the camera.
export const CREATURE_SPAWN_FACING = Math.PI / 2;

// Tick counts under the DEFAULT tuning, kept for tests and tooling that reason about a
// default round. The simulation never reads them: each derives from game.tuning below.
// Beam-ticks of exposure that complete a revival; each valid beam adds one per step.
export const REVIVE_TICKS = secondsToTicks(DEFAULT_TUNING.reviveSeconds);
export const MATCH_SECONDS = DEFAULT_TUNING.matchSeconds;
export const MATCH_TICKS = secondsToTicks(MATCH_SECONDS);
// The wait before a round's first battery, and the wait after each one is collected.
export const PICKUP_FIRST_SPAWN_TICKS = secondsToTicks(DEFAULT_TUNING.firstBatterySeconds);
export const PICKUP_RESPAWN_TICKS = secondsToTicks(DEFAULT_TUNING.batteryRespawnSeconds);
// The same counts for a given room's tuning.
export const reviveTicks = (tuning: Tuning): number => secondsToTicks(tuning.reviveSeconds);
export const matchTicks = (tuning: Tuning): number => secondsToTicks(tuning.matchSeconds);
// The catch cutscene's length in steps for a room's tuning (0: no cutscene).
export const catchTicks = (tuning: Tuning): number => secondsToTicks(tuning.catchSeconds);
// The exorcism cutscene's length in steps for a room's tuning (0: no cutscene).
export const exorcismTicks = (tuning: Tuning): number => secondsToTicks(tuning.exorcismSeconds);
// Center-to-center distance at which an active Hunter picks a battery up. Not tunable:
// it is the geometry of two blockout shapes touching.
export const PICKUP_REACH = GAMEPLAY.playerRadius + GAMEPLAY.batteryPickup.radius;
// Where a battery is allowed to appear: the room's map's Battery Spawn markers, in file
// order, which is what the pickup index on the wire refers to. The map only declares the
// eligible points; the spawn delay, the random choice, and collection stay in stepGame.
export const pickupPositions = (game: Game): readonly Position[] => game.world.batterySpawns;

export const emptyInput = (): InputState => ({ up: false, down: false, left: false, right: false, light: false });
// A Hunter's beam exists only while it is active, holding the button, and has battery left.
export const hasBeam = (hunter: Hunter): boolean => !hunter.down && hunter.input.light && hunter.battery > 0;
// The public pickup list: the one point holding a battery, or nothing at all.
export const activePickups = (game: Game): number[] => (game.pickup.at === null ? [] : [game.pickup.at]);
export const isRevealed = (state: CreatureState): boolean => state.revealTicks > 0;
export const isStaggered = (state: CreatureState): boolean => state.staggerTicks > 0;
export const isOnStaggerCooldown = (state: CreatureState): boolean => state.staggerCooldownTicks > 0;
export const isBurning = (state: CreatureState): boolean => state.burnTicks > 0;
export const activeHunters = (game: Game): Hunter[] => game.hunters.filter((hunter) => !hunter.down);
export const downedHunters = (game: Game): Hunter[] => game.hunters.filter((hunter) => hunter.down);
export const allHuntersDown = (game: Game): boolean => game.hunters.length > 0 && game.hunters.every((hunter) => hunter.down);

const freshCreatureState = (tuning: Tuning): CreatureState => ({
  hp: tuning.creatureMaxHp, lit: false, sprinting: false,
  revealTicks: 0, staggerTicks: 0, staggerCooldownTicks: 0, sprintCooldownTicks: 0, attackCooldownTicks: 0, burnTicks: 0,
  litTicks: 0,
});

// A round starts with an empty map: Hunters are on a full charge, so the first battery
// waits out the long delay before it appears.
const freshPickup = (tuning: Tuning): PickupState => ({ at: null, spawnTicks: secondsToTicks(tuning.firstBatterySeconds) });

const freshStats = (): RoundStats => ({
  incapacitations: 0,
  revives: 0,
  pickupsCollected: 0,
  exposureTicks: 0,
  lightTicks: { H1: 0, H2: 0, H3: 0, H4: 0 },
});

export function createGame(world: World, tuning: Tuning = defaultTuning()): Game {
  return {
    world,
    tuning,
    hunters: [],
    creature: null,
    creatureState: freshCreatureState(tuning),
    pickup: freshPickup(tuning),
    roundId: 0,
    roundState: 'lobby',
    revealTicks: 0,
    timeTicks: matchTicks(tuning),
    result: null,
    stats: freshStats(),
    catch: null,
    exorcism: null,
  };
}

// Where players start comes from the map's spawn markers, chosen here with private server
// randomness so neither Hunter coordinates nor public round ids determine the Creature's
// start. Pure over its inputs so it can be tested against any world. The Creature takes
// one Creature Spawn at random; each Hunter takes a distinct Hunter Spawn from a shuffled
// copy, so a round with fewer Hunters than markers simply leaves the rest empty, and one
// with more Hunters than markers fails outright rather than stacking two on one tile.
export function chooseSpawns(
  creatureSpawns: readonly Position[], hunterSpawns: readonly Position[], hunterCount: number,
): { creature: Position; hunters: Position[] } {
  if (creatureSpawns.length === 0) throw new Error('Map has no Creature Spawn marker to start the Creature on');
  if (hunterCount > hunterSpawns.length) {
    throw new Error(`Map has ${hunterSpawns.length} Hunter Spawn marker(s) but the round needs ${hunterCount}`);
  }
  const creature = { ...creatureSpawns[randomInt(creatureSpawns.length)] };
  // Fisher-Yates over a copy; the first hunterCount entries are the assignment.
  const shuffled = hunterSpawns.map((spawn) => ({ ...spawn }));
  for (let index = shuffled.length - 1; index > 0; index--) {
    const swap = randomInt(index + 1);
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  return { creature, hunters: shuffled.slice(0, hunterCount) };
}

export function roleOf(game: Game, player: PlayerId): 'creature' | HunterId | null {
  if (game.creature?.player === player) return 'creature';
  return game.hunters.find((hunter) => hunter.player === player)?.id ?? null;
}

// Starts a round for MIN_PLAYERS to PLAYER_COUNT distinct players: one becomes the Creature by
// private server randomness, the rest become H1, H2, ... in the given order. Every start,
// including a restart of a running round, rolls the Creature again. `looks` are the players'
// lobby choices; anyone without one (a debug dummy) gets a free one as if seated there. Anyone
// without one of the `names` goes by their seat's. `bots` are the players the server plays (bots/): they
// are only ever Hunters, so a party needs someone who is not one.
export function startRound(
  game: Game, players: readonly PlayerId[], looks: ReadonlyMap<PlayerId, Look> = new Map(), names: ReadonlyMap<PlayerId, string> = new Map(),
  bots: ReadonlySet<PlayerId> = new Set(),
): void {
  if (players.length < MIN_PLAYERS || players.length > PLAYER_COUNT || new Set(players).size !== players.length) {
    throw new Error(`A round needs ${MIN_PLAYERS} to ${PLAYER_COUNT} distinct players`);
  }
  const candidates = players.filter((player) => !bots.has(player));
  if (candidates.length === 0) throw new Error('A round needs someone to be the Creature: bots are only ever Hunters');
  const creatureIndex = players.indexOf(candidates[randomInt(candidates.length)]);
  // Rolled fresh on every start, including restarts: no player keeps a spawn between rounds.
  const spawns = chooseSpawns(game.world.creatureSpawns, game.world.hunterSpawns, players.length - 1);
  const worn = [...looks.values()];
  const lookOf = players.map((player, seat) => {
    const chosen = looks.get(player);
    if (chosen) return chosen;
    const look = chooseLook({}, seat, worn);
    worn.push(look);
    return look;
  });
  const guests = players.map((player, seat) => ({ player, look: lookOf[seat], name: guestName(names.get(player) ?? '', seat) }));
  game.creature = { ...guests[creatureIndex], position: spawns.creature, facing: CREATURE_SPAWN_FACING, input: emptyInput() };
  game.hunters = guests
    .filter((_, index) => index !== creatureIndex)
    .map((guest, slot) => ({
      id: HUNTER_IDS[slot], ...guest, position: spawns.hunters[slot], facing: SPAWN_FACING,
      input: emptyInput(), battery: game.tuning.batteryMax, down: false, reviveTicks: 0,
    }));
  // Every resource is rebuilt here, so nothing leaks from the previous round: HP and the
  // Creature countdowns, full batteries, an empty map with the first-battery delay reset,
  // a full match clock, and empty statistics. The room's current tuning is read here and
  // in every step, so a change the host made between rounds applies from this start.
  game.creatureState = freshCreatureState(game.tuning);
  game.pickup = freshPickup(game.tuning);
  game.roundId += 1;
  game.roundState = 'reveal';
  game.revealTicks = secondsToTicks(GAMEPLAY.roleRevealSeconds);
  game.timeTicks = matchTicks(game.tuning);
  game.result = null;
  game.stats = freshStats();
  game.catch = null;
  game.exorcism = null;
}

// Disconnect policy: a round cannot continue without everyone who started it, so it is
// dropped entirely and the room returns to the lobby. Roles are forgotten.
export function abandonRound(game: Game): void {
  game.hunters = [];
  game.creature = null;
  game.creatureState = freshCreatureState(game.tuning);
  game.pickup = freshPickup(game.tuning);
  game.roundState = 'lobby';
  game.revealTicks = 0;
  game.timeTicks = matchTicks(game.tuning);
  game.result = null;
  game.stats = freshStats();
  game.catch = null;
  game.exorcism = null;
}

function clearInputs(game: Game): void {
  for (const hunter of game.hunters) hunter.input = emptyInput();
  if (game.creature) game.creature.input = emptyInput();
}

export function expireInput(game: Game, player: PlayerId): void {
  if (game.creature?.player === player) game.creature.input = emptyInput();
  const hunter = game.hunters.find((candidate) => candidate.player === player);
  if (hunter) hunter.input = emptyInput();
}

// Bounded far beyond any map, so that no arithmetic on it can overflow.
function isGroundPoint(raw: unknown): raw is GroundPoint {
  if (typeof raw !== 'object' || raw === null) return false;
  const { x, z } = raw as Record<string, unknown>;
  return Object.keys(raw).length === 2 && [x, z].every((value) => typeof value === 'number' && Math.abs(value) <= 1e6);
}

export function setInput(game: Game, player: PlayerId, raw: unknown): boolean {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
  const message = raw as Record<string, unknown>;
  const allowedKeys = ['type', 'roundId', 'up', 'down', 'left', 'right', 'light', ...('target' in message ? ['target'] : [])];
  if (
    Object.keys(message).length !== allowedKeys.length ||
    Object.keys(message).some((key) => !allowedKeys.includes(key)) ||
    message.type !== 'input' || message.roundId !== game.roundId ||
    game.roundState !== 'running' ||
    typeof message.up !== 'boolean' || typeof message.down !== 'boolean' ||
    typeof message.left !== 'boolean' || typeof message.right !== 'boolean' ||
    typeof message.light !== 'boolean' ||
    ('target' in message && !isGroundPoint(message.target))
  ) return false;

  // A message only replaces held keys. It never advances time or trusts a position.
  // The same `light` flag is the Hunter's flashlight and the Creature's sprint button.
  // An incapacitated Hunter has no input at all until it is revived. During a catch cutscene
  // or the exorcism every input is accepted and dropped: nothing changes until the next message after it.
  if (game.catch || game.exorcism) return true;
  const input: InputState = {
    up: message.up, down: message.down, left: message.left, right: message.right, light: message.light,
  };
  if (isGroundPoint(message.target)) input.target = { x: message.target.x, z: message.target.z };
  if (game.creature?.player === player) {
    game.creature.input = input;
    return true;
  }
  const hunter = game.hunters.find((candidate) => candidate.player === player);
  if (!hunter || hunter.down) return false;
  hunter.input = input;
  return true;
}

function move(world: World, position: Position, input: InputState, speed: number): Position {
  const way = heldWay(input, position);
  if (!way) return constrainToWalls(world, position);
  const step = Math.min(speed * STEP_SECONDS, way.reach);
  return constrainToWalls(world, { x: position.x + way.x * step, y: position.y, z: position.z + way.z * step });
}

// Which way the held input points, the same for both ways of steering: a direction one unit long, so
// neither a diagonal nor a far-off cursor is faster, and how far there is to go that way. Keys come first
// and have no end; the mouse leads to its target. Null with nothing held, or standing at the target: within
// TARGET_REACH of it nobody turns or moves, so a cursor resting on a player does not spin it about.
const TARGET_REACH = 4;
function heldWay(input: InputState, position: GroundPoint): { x: number; z: number; reach: number } | null {
  const dx = Number(input.right) - Number(input.left);
  const dz = Number(input.down) - Number(input.up);
  const length = Math.hypot(dx, dz);
  if (length > 0) return { x: dx / length, z: dz / length, reach: Infinity };
  if (!input.target) return null;
  const [toX, toZ] = [input.target.x - position.x, input.target.z - position.z];
  const reach = Math.hypot(toX, toZ);
  return reach <= TARGET_REACH ? null : { x: toX / reach, z: toZ / reach, reach };
}

// Wrap to [-PI, PI).
function wrapAngle(angle: number): number {
  return angle - 2 * Math.PI * Math.floor((angle + Math.PI) / (2 * Math.PI));
}

// The held movement direction as a facing angle, or null with no direction held.
function heldDirection(input: InputState, position: GroundPoint): number | null {
  const way = heldWay(input, position);
  return way && Math.atan2(way.z, way.x);
}

// The facing chases the held movement direction at a fixed angular speed. It
// turns even when a wall stops the body, and keeps its value with no input. `position` is where the
// player stands, which the way to a mouse target depends on.
export function turnToward(
  facing: number, input: InputState, turnSpeed: number = DEFAULT_TUNING.hunterTurnSpeed, position: GroundPoint = { x: 0, z: 0 },
): number {
  const desired = heldDirection(input, position);
  if (desired === null) return facing;
  const maxStep = turnSpeed * (Math.PI / 180) * STEP_SECONDS;
  let difference = wrapAngle(desired - facing);
  // An exact reversal has no shorter side; always turn in the positive direction.
  if (difference < -Math.PI + 1e-9) difference = Math.PI;
  if (Math.abs(difference) <= maxStep) return desired;
  return wrapAngle(facing + Math.sign(difference) * maxStep);
}

export function proximityForDistance(value: number, tuning: Tuning = DEFAULT_TUNING): ProximityState {
  if (value <= tuning.proximityImmediate) return 'IMMEDIATE';
  if (value <= tuning.proximityDanger) return 'DANGER';
  if (value <= tuning.proximityUneasy) return 'UNEASY';
  return 'SAFE';
}

// How close the Creature is, coarsely: a whole number of steps from 0 (at or beyond the UNEASY
// radius, so always 0 while SAFE) to GAMEPLAY.proximity.dreadSteps (touching). An integer, so the
// wire carries no long float, and only to the step, so it tells "warmer / colder" and no more.
export function dreadForDistance(value: number, tuning: Tuning = DEFAULT_TUNING): number {
  if (tuning.proximityUneasy <= 0) return 0;
  const closeness = Math.min(1, Math.max(0, 1 - value / tuning.proximityUneasy));
  return Math.round(closeness * GAMEPLAY.proximity.dreadSteps);
}

// One Hunter's own band and dread. Keeping the distance behind these functions means nothing
// outside this module has to touch the Creature's position to ask how close a Hunter is.
export function hunterProximity(game: Game, hunter: Hunter): ProximityState {
  if (!game.creature) return 'SAFE';
  return proximityForDistance(distance3D(hunter.position, game.creature.position), game.tuning);
}

export function hunterDread(game: Game, hunter: Hunter): number {
  if (!game.creature) return 0;
  return dreadForDistance(distance3D(hunter.position, game.creature.position), game.tuning);
}

// The flashlight originates at the Hunter's center, which collision keeps out of
// every wall. A target sphere (the Creature, or a downed teammate) is lit when it
// overlaps the cone and the straight line from the origin to its center crosses no
// wall box. The same test decides Creature hits and revival exposure. `range` is the
// battery stage's reach and `coneAngle` the cone's full width; both default to the
// full-battery, default-tuning values. `radius` is the target sphere's: the Creature's hit
// radius by default, playerRadius for a downed teammate.
export function flashlightReaches(
  world: World, hunter: Position, facing: number, target: Position,
  range: number = DEFAULT_TUNING.flashlightRange, coneAngle: number = DEFAULT_TUNING.flashlightConeAngle,
  radius: number = GAMEPLAY.creatureHitRadius,
): boolean {
  return sphereInCone(hunter, facing, target, radius, range, coneAngle) && !segmentBlocked(hunter, target, world.wallBoxes);
}

function endRound(game: Game, result: RoundResult): void {
  game.roundState = 'ended';
  game.result = result;
  clearInputs(game);
}

// Step order: the role reveal counts down; the match clock and every countdown expire;
// the battery spawn countdown runs; active Hunters turn and move; the Creature moves (at sprint speed while
// sprinting or burning); one tag is resolved; batteries are collected; the flashlights and the sprint
// reveal are applied (a beam damages, staggers and burns only once it has stayed on the
// Creature for the effect delay, or at once while it burns); revival exposure accumulates; batteries drain; the round result is
// evaluated. A tag that occurs this step therefore still downs the Hunter even when the
// same step would have revealed the Creature or set it burning, and that Hunter's beam is
// void from this step on.
export function stepGame(game: Game): void {
  if (game.roundState === 'reveal') {
    game.revealTicks = Math.max(0, game.revealTicks - 1);
    if (game.revealTicks === 0) game.roundState = 'running';
    return;
  }
  const creature = game.creature;
  if (game.roundState !== 'running' || !creature) return;
  const state = game.creatureState;
  const { tuning } = game;

  // A catch cutscene pauses the whole round, like the role reveal: no clock, no countdowns, no
  // battery spawn, no movement, beams, drain or revival. When it is over, play resumes from the
  // next step, or the round ends if that catch downed the last Hunter.
  if (game.catch) {
    game.catch.ticks -= 1;
    if (game.catch.ticks > 0) return;
    const { endsRound } = game.catch;
    game.catch = null;
    if (endsRound) endRound(game, 'caught');
    return;
  }

  // The exorcism pauses the round the same way, and the round ends when it is over.
  if (game.exorcism) {
    game.exorcism.ticks -= 1;
    if (game.exorcism.ticks > 0) return;
    game.exorcism = null;
    endRound(game, 'defeated');
    return;
  }

  // The match clock only runs here, so it starts when gameplay starts and stops the
  // moment a round ends: an ended round never reaches this line again.
  game.timeTicks = Math.max(0, game.timeTicks - 1);

  // The map holds at most one battery. While none is out a countdown runs — the long
  // first-spawn delay at the start of a round, the shorter respawn after each collection —
  // and reaching zero puts one at a point chosen by private server randomness. Repeats are
  // allowed: the same point can come up twice in a row.
  if (game.pickup.at === null) {
    game.pickup.spawnTicks = Math.max(0, game.pickup.spawnTicks - 1);
    if (game.pickup.spawnTicks === 0) game.pickup.at = randomInt(pickupPositions(game).length);
  }

  state.revealTicks = Math.max(0, state.revealTicks - 1);
  state.staggerTicks = Math.max(0, state.staggerTicks - 1);
  state.sprintCooldownTicks = Math.max(0, state.sprintCooldownTicks - 1);
  state.attackCooldownTicks = Math.max(0, state.attackCooldownTicks - 1);
  state.burnTicks = Math.max(0, state.burnTicks - 1);

  // Incapacitated Hunters neither turn nor move; their input is empty and rejected.
  const huntersBefore = game.hunters.map((hunter) => hunter.position);
  for (const hunter of game.hunters) {
    if (hunter.down) continue;
    hunter.facing = turnToward(hunter.facing, hunter.input, tuning.hunterTurnSpeed, hunter.position);
    hunter.position = move(game.world, hunter.position, hunter.input, tuning.hunterSpeed);
  }

  // The sprint is re-evaluated every step from the held button: it cannot run while
  // staggered or burning, or during the cooldown that follows every sprint, and a button held
  // through that cooldown resumes sprinting on the step the cooldown expires.
  const sprinting = creature.input.light && !isStaggered(state) && !isBurning(state) && state.sprintCooldownTicks === 0;
  if (state.sprinting && !sprinting) state.sprintCooldownTicks = secondsToTicks(tuning.sprintCooldownSeconds);
  state.sprinting = sprinting;
  const creatureBefore = creature.position;
  // The Creature faces the held direction at once (the clients ease the model round), even
  // into a wall that stops it. A staggered Creature is frozen: it neither turns nor moves. A
  // burning one moves at sprint speed without sprinting (no ring, no cooldown, button or not).
  if (!isStaggered(state)) creature.facing = heldDirection(creature.input, creature.position) ?? creature.facing;
  creature.position = isStaggered(state)
    ? constrainToWalls(game.world, creature.position)
    : move(game.world, creature.position, creature.input,
      sprinting || isBurning(state) ? tuning.sprintSpeed : tuning.creatureSpeed);

  // Tag: a staggered or burning Creature cannot attack, and every tag starts the attack
  // cooldown, so at most one Hunter goes down per cooldown. With two active Hunters in
  // contact in the same step, the lower slot (H1 first) is the one downed. Contact with a
  // Hunter that is already down does nothing.
  if (!isStaggered(state) && !isBurning(state) && state.attackCooldownTicks === 0) {
    const target = game.hunters.find((hunter, index) =>
      !hunter.down && spheresTouchDuringStep(huntersBefore[index], hunter.position, creatureBefore, creature.position));
    if (target) {
      target.down = true;
      target.reviveTicks = 0;
      target.input = emptyInput();
      state.attackCooldownTicks = secondsToTicks(tuning.attackCooldownSeconds);
      game.stats.incapacitations += 1;
      const cutscene = catchTicks(tuning);
      if (cutscene > 0) {
        // The catch cutscene: the two turn to face each other (so the Hunter later lies with its
        // head away from the Creature), the Creature is revealed for the whole of it and the
        // linger after, a sprint in progress ends, every held key is dropped, and the round
        // pauses from the next step until the cutscene is over (see the top of stepGame). The
        // rest of this step does not run.
        target.facing = Math.atan2(creature.position.z - target.position.z, creature.position.x - target.position.x);
        creature.facing = Math.atan2(target.position.z - creature.position.z, target.position.x - creature.position.x);
        state.revealTicks = secondsToTicks(tuning.visibilityLingerSeconds);
        if (state.sprinting) state.sprintCooldownTicks = secondsToTicks(tuning.sprintCooldownSeconds);
        state.sprinting = false;
        clearInputs(game);
        game.catch = { hunter: target.id, ticks: cutscene, total: cutscene, endsRound: allHuntersDown(game) };
        return;
      }
      if (allHuntersDown(game)) {
        endRound(game, 'caught');
        return;
      }
    }
  }

  // Battery collection: server-authoritative in every respect. The client never claims a
  // collection, an amount, or a disappearance. An incapacitated Hunter collects nothing;
  // with two Hunters on the battery the lower slot (H1 first) takes it, and a Hunter
  // already at full battery still consumes it. Taking it clears the map and starts the
  // respawn countdown, so a battery spawning on the step a Hunter is already standing
  // there is simply collected that same step.
  if (game.pickup.at !== null) {
    const point = pickupPositions(game)[game.pickup.at];
    const collector = game.hunters.find((hunter) =>
      !hunter.down && distance3D(hunter.position, point) <= PICKUP_REACH);
    if (collector) {
      collector.battery = Math.min(tuning.batteryMax, collector.battery + tuning.batteryRestores);
      game.pickup = { at: null, spawnTicks: secondsToTicks(tuning.batteryRespawnSeconds) };
      game.stats.pickupsCollected += 1;
    }
  }

  // The beams for this step: an active Hunter holding the button with battery left, each
  // reaching as far as its own battery stage allows. Creature hits and revival exposure
  // share this list, so an empty flashlight does neither.
  const beams = game.hunters
    .filter(hasBeam)
    .map((hunter) => ({ hunter, range: flashlightRange(hunter.battery, tuning) }));

  // Flashlights: the Creature is lit when any active Hunter's beam reaches it. Damage,
  // the linger, and the stagger are evaluated once per step regardless of how many
  // beams overlap, so extra Hunters neither multiply damage nor bypass the cooldown.
  state.lit = beams.some(({ hunter, range }) =>
    flashlightReaches(game.world, hunter.position, hunter.facing, creature.position, range, tuning.flashlightConeAngle));
  // Exposure is the run of consecutive lit steps; one unlit step ends it. Every lit step
  // refreshes the linger, but the beam has effects only once the run has outlasted the
  // effect delay (a delay of 0 means the first lit step), so a Hunter must hold the light
  // on the Creature, not merely sweep across it. A burning Creature has already been
  // exposed: until the burn (counted down above) wears off, every lit step is a hit.
  state.litTicks = state.lit ? state.litTicks + 1 : 0;
  // One stagger per exposure: the cooldown a stagger starts runs only while no beam reaches the
  // Creature, and any light, hit or not, sets it back to full. It is at least one tick, so even a
  // cooldown of 0 needs the light to leave first.
  const staggerCooldown = Math.max(1, secondsToTicks(tuning.staggerCooldownSeconds));
  if (state.lit) {
    state.revealTicks = secondsToTicks(tuning.visibilityLingerSeconds);
    if (isOnStaggerCooldown(state)) state.staggerCooldownTicks = staggerCooldown;
    game.stats.exposureTicks += 1;
  } else {
    state.staggerCooldownTicks = Math.max(0, state.staggerCooldownTicks - 1);
  }
  if (state.lit && (isBurning(state) || state.litTicks > secondsToTicks(tuning.lightEffectDelaySeconds))) {
    state.hp = Math.max(0, state.hp - tuning.flashlightDamagePerSecond * STEP_SECONDS);
    // Only a hit outside the cooldown staggers, and that hit also starts the cooldown, so
    // light held on the Creature staggers it once, however long it is held.
    if (!isOnStaggerCooldown(state)) {
      state.staggerTicks = secondsToTicks(tuning.staggerSeconds);
      state.staggerCooldownTicks = staggerCooldown;
    }
    // Every hit, in or out of the stagger cooldown, restarts the burn in full: it counts
    // down only from the last lit step, and there is no cooldown gating it.
    state.burnTicks = secondsToTicks(tuning.burnSeconds);
  }
  // A sprinting or burning Creature is revealed exactly like a lit one and shares its linger,
  // so tapping the button cannot flicker it in and out of the Hunters' view, and a burning one
  // stays in view for the whole burn and the linger after it. Sprinting itself never damages
  // or staggers.
  if (state.sprinting || isBurning(state)) state.revealTicks = secondsToTicks(tuning.visibilityLingerSeconds);

  // Revival: every active teammate whose beam reaches a downed Hunter adds one tick of
  // work per step (beams stack). Progress is kept while no beam reaches the Hunter.
  for (const downed of game.hunters) {
    if (!downed.down) continue;
    const reaching = beams.filter(({ hunter, range }) =>
      flashlightReaches(game.world, hunter.position, hunter.facing, downed.position, range, tuning.flashlightConeAngle,
        GAMEPLAY.playerRadius)).length;
    if (reaching === 0) continue;
    downed.reviveTicks += reaching;
    if (downed.reviveTicks >= reviveTicks(tuning)) {
      downed.down = false;
      downed.reviveTicks = 0;
      game.stats.revives += 1;
    }
  }

  // Drain, in simulation time, after the effects: a Hunter gets the reveal, damage, or
  // revival work the battery it just spent paid for. Nothing recharges it.
  for (const { hunter } of beams) {
    hunter.battery = Math.max(0, hunter.battery - tuning.batteryDrainPerSecond * STEP_SECONDS);
    game.stats.lightTicks[hunter.id] += 1;
  }

  // Result priority: HP first, so a kill on the final tick is still a Hunter victory.
  // An expired clock is a Creature victory; `caught` already returned above.
  if (state.hp <= 0) {
    const cutscene = exorcismTicks(tuning);
    if (cutscene === 0) {
      endRound(game, 'defeated');
      return;
    }
    // The exorcism cutscene: the Creature stops, loses any stagger or sprint, and is revealed to
    // everyone. Only its input is dropped: a Hunter's beam stays on it, frozen where it was, because
    // their light is what is burning it. The beams go out with endRound, and the pause means they
    // drain nothing. See the top of stepGame.
    state.staggerTicks = 0;
    state.sprinting = false;
    state.revealTicks = secondsToTicks(tuning.visibilityLingerSeconds);
    creature.input = emptyInput();
    game.exorcism = { ticks: cutscene, total: cutscene };
  } else if (game.timeTicks === 0) endRound(game, 'expired');
}

const copyPosition = (position: Position): Position => ({ x: position.x, y: position.y, z: position.z });

// Steps as seconds, to a tenth: the result screen shows no finer, and the wire carries no long float.
const tenths = (ticks: number): number => Math.round(ticks * STEP_SECONDS * 10) / 10;

// The round's tallies for the result screen. Sent only once the round has ended, so nothing in it
// can tell a Hunter where the Creature was while it played.
export function roundSummary(game: Game): RoundSummary {
  const { stats } = game;
  const { name, look } = game.creature!;
  return {
    caught: stats.incapacitations,
    revived: stats.revives,
    batteries: stats.pickupsCollected,
    lit: tenths(stats.exposureTicks),
    flashlight: {
      H1: tenths(stats.lightTicks.H1), H2: tenths(stats.lightTicks.H2),
      H3: tenths(stats.lightTicks.H3), H4: tenths(stats.lightTicks.H4),
    },
    culprit: { name, mask: look.mask, colour: look.colour },
  };
}

export function snapshotFor(game: Game, player: PlayerId): HunterSnapshot | CreatureSnapshot {
  const role = roleOf(game, player);
  const roundState = game.roundState;
  if (!role || !game.creature || roundState === 'lobby') throw new Error('Cannot create a snapshot for a player without a role');
  const state = game.creatureState;
  // The team view is public to every player in the round: positions, facings, lights,
  // and down / revival state. It carries no proximity band and nothing about the Creature.
  const hunters: HunterView[] = game.hunters.map((hunter) => ({
    id: hunter.id,
    name: hunter.name,
    mask: hunter.look.mask,
    colour: hunter.look.colour,
    position: copyPosition(hunter.position),
    facing: hunter.facing,
    // An empty battery reads as no light at all: the beam does nothing and is not drawn.
    light: hasBeam(hunter),
    battery: hunter.battery,
    down: hunter.down,
    revive: hunter.down ? hunter.reviveTicks / reviveTicks(game.tuning) : 0,
  }));
  const round = {
    type: 'snapshot' as const,
    roundId: game.roundId,
    roundState,
    result: game.result,
    hunters,
    // Both roles share the clock and the public pickup state; neither carries a position.
    // The clock is rounded to hundredths: it is a countdown to display, and the raw
    // tick quotient would put a long float on the wire thirty times a second.
    timeRemaining: Math.round(game.timeTicks * STEP_SECONDS * 100) / 100,
    pickups: activePickups(game),
    // Every player watches a catch: which Hunter, and how far into the cutscene. The key is
    // present only while one plays.
    ...(game.catch ? { catch: { hunter: game.catch.hunter, elapsed: (game.catch.total - game.catch.ticks) * STEP_SECONDS } } : {}),
    // The same for the exorcism: every player watches it, and the key is present only while it plays.
    ...(game.exorcism ? { exorcism: { elapsed: (game.exorcism.total - game.exorcism.ticks) * STEP_SECONDS } } : {}),
    // The result screen's tallies, present only once the round has ended.
    ...(roundState === 'ended' ? { stats: roundSummary(game) } : {}),
  };

  // SECURITY: construct an allowlist for each role. Never serialize game.creature,
  // spread private simulation state, or reveal the Creature after a catch.
  if (role !== 'creature') {
    const self = game.hunters.find((hunter) => hunter.id === role)!;
    const snapshot: HunterSnapshot = {
      ...round,
      role: 'hunter',
      self: role,
      // This Hunter's own distance only; each Hunter is told a different band and dread.
      proximity: hunterProximity(game, self),
      dread: hunterDread(game, self),
      creatureHp: state.hp,
    };
    // The two public cutscenes show the Creature even in a zero-linger room.
    // Otherwise the position is sent only while revealed.
    if (isRevealed(state) || game.catch || game.exorcism) {
      snapshot.creature = {
        position: copyPosition(game.creature.position), facing: game.creature.facing,
        staggered: isStaggered(state), sprinting: state.sprinting, burning: isBurning(state),
        revealRemaining: state.revealTicks * STEP_SECONDS,
      };
    }
    return snapshot;
  }
  return {
    ...round,
    role: 'creature',
    creature: copyPosition(game.creature.position),
    facing: game.creature.facing,
    hp: state.hp,
    lit: state.lit,
    revealed: isRevealed(state),
    staggered: isStaggered(state),
    staggerCooldown: state.staggerCooldownTicks * STEP_SECONDS,
    sprinting: state.sprinting,
    sprintCooldown: state.sprintCooldownTicks * STEP_SECONDS,
    attackCooldown: state.attackCooldownTicks * STEP_SECONDS,
    burning: isBurning(state),
    burnRemaining: state.burnTicks * STEP_SECONDS,
  };
}
