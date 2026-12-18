import type { ColourId } from './colours.js';
import type { GameMap } from './map/schema.js';
import type { MaskId } from './masks.js';
import type { Tuning } from './tuning.js';

export type Role = 'hunter' | 'creature';
// Hunter slot labels, assigned in room join order when a round starts.
export type HunterId = 'H1' | 'H2' | 'H3' | 'H4';
export type ProximityState = 'SAFE' | 'UNEASY' | 'DANGER' | 'IMMEDIATE';
// 'lobby': no round; players wait in the room. 'reveal': roles are assigned and shown, nobody
// moves yet. 'running': the round is played. 'ended': a result is shown until the host starts again.
export type RoundState = 'lobby' | 'reveal' | 'running' | 'ended';
// 'caught': every Hunter is incapacitated at once (Creature wins).
// 'defeated': Creature HP reached zero under the flashlight (Hunters win).
// 'expired': the match clock ran out with the Creature alive (Creature wins).
export type RoundResult = 'caught' | 'defeated' | 'expired';
// Authoritative world-space sphere center. Y is height, not a screen coordinate.
export type Position = { x: number; y: number; z: number };
// What is held only. `light` is the Space / right mouse button held flag: the flashlight for the
// Hunter, the sprint for the Creature. `target` is there while the left mouse button is held: the point
// on the ground under the cursor, to walk toward. The server takes only a direction from it, and a held
// movement key comes first.
export type GroundPoint = { x: number; z: number };
export type InputState = { up: boolean; down: boolean; left: boolean; right: boolean; light: boolean; target?: GroundPoint };

// `mask` and `colour` on create and join are the ones this device wore last (kept in localStorage): the
// guest gets each if nobody else has it, else their seat's own (src/shared/masks.ts, colours.ts). `name`
// is kept there too; the server cleans it (src/shared/names.ts).
export type ClientMessage =
  | { type: 'create'; mask?: MaskId; colour?: ColourId; name?: string }
  | { type: 'join'; code: string; mask?: MaskId; colour?: ColourId; name?: string }
  // From a page inside Discord (src/client/discord.ts): the room of this Activity instance, which is made
  // for the first to ask. With no seat to give, the server answers 'waiting' and gives one when it can.
  | { type: 'enter'; instance: string; mask?: MaskId; colour?: ColourId; name?: string }
  // In the lobby only: wear this mask and colour, if nobody else has either.
  | { type: 'look'; mask: MaskId; colour: ColourId }
  // In the lobby only: go by this name, or by the seat's ("Guest 2") if it is empty.
  | { type: 'name'; name: string }
  // Host only: starts a round (or restarts the current one) once enough players are in the room.
  | { type: 'start' }
  // Host only, and only in the lobby: how many bots (src/server/bots/) sit after the guests. No more
  // than there are free seats.
  | { type: 'bots'; count: number }
  // Host only, and only between rounds: switch the room to another catalogued map.
  | { type: 'selectMap'; id: string }
  // Host only, and only between rounds: replace the room's gameplay tuning (every value,
  // validated and bounded on the server; see src/shared/tuning.ts).
  | { type: 'tune'; tuning: Tuning }
  | ({ type: 'input'; roundId: number } & InputState)
  // Host only, once a round has ended: drop it and return the room to the lobby.
  | { type: 'lobby' }
  // Leave the room, as a disconnect would (a host leaving closes it), but keep the connection
  // for the title screen. The server sends nothing back.
  | { type: 'leave' }
  // DEBUG-MENU: host only, while a round runs: set the match clock (0 ends the round as expired).
  | { type: 'setClock'; seconds: number }
  // DEBUG-MENU: host only, while a round runs: bring the Creature's HP to zero, as a kill would.
  | { type: 'exorcise' }
  // DEBUG-ROOM: a room that can start without a full party, and its start with the host's role.
  | { type: 'debugCreate'; mask?: MaskId; colour?: ColourId; name?: string }
  | { type: 'debugStart'; role: DebugRole };

// DEBUG-ROOM: the role the host takes in a debug room (src/server/debug-room.ts).
export type DebugRole = 'hunter' | 'creature' | 'random';

// What every player in a round learns about each Hunter: public position and facing,
// whether the server counts its flashlight as on, its remaining battery, and its team
// state. Never a proximity band or anything about the Creature.
export type HunterView = {
  id: HunterId;
  // What this Hunter's player goes by: their name, or their seat's ("Guest 2").
  name: string;
  // The mask this Hunter's player wears and the colour they are known by, chosen in the lobby.
  mask: MaskId;
  colour: ColourId;
  position: Position;
  // Facing angle in radians on the ground plane: direction = (cos, 0, sin). W (up) is -PI/2.
  facing: number;
  // False while down or out of battery: a beam that produces no gameplay effect is not drawn.
  light: boolean;
  // Remaining battery, 0..GAMEPLAY.battery.max. Public because the beam it powers is
  // visible in the world: every client derives this Hunter's cone length from it.
  battery: number;
  down: boolean;
  // Revival progress 0..1 while down; always 0 while active.
  revive: number;
};

// One entry of the server's map catalogue: enough for a picker, not the map itself.
export type MapSummary = { id: string; name: string };

// Room membership, sent whenever it changes, whenever a round is dropped for the lobby, and
// whenever the host switches map. `host` and `seat` are per recipient: `seat` is its place in the
// join order, 0 for the host. `inRound`: someone left during a round, which goes on without them;
// otherwise the message means the lobby. `maps` lists every playable map on the server and
// `mapId` is the room's choice.
export type RoomMessage = {
  type: 'room';
  code: string;
  players: number;
  host: boolean;
  seat: number;
  inRound: boolean;
  maps: MapSummary[];
  mapId: string;
  // The room's gameplay values, the same for everyone in it: the defaults unless the host
  // changed them. Public room data, so every client draws cones and stages to match.
  tuning: Tuning;
  // Bots in the seats after the `players` real ones: they play Hunters, and give up a seat to a guest
  // who joins a full room. Always 0 in a test lobby.
  bots: number;
  // Each guest's mask, and each guest's colour, by seat, the bots' after them. No two are the same.
  masks: MaskId[];
  colours: ColourId[];
  // Each real guest's name by seat, '' for one who gave none. Two may be the same.
  names: string[];
  // DEBUG-ROOM: in a test lobby, the dummies sitting in the seats after the `players` real ones
  // (their masks and colours follow in `masks` and `colours`). 0 in any other room.
  dummies: number;
};

// The room's full map, sent on join and whenever the host switches. The client builds
// its scene from this and nothing else: it bundles no map of its own.
export type MapMessage = { type: 'map'; map: GameMap };

// The answer to 'enter' when every seat is taken, or a round is on. A seat follows as a join would.
export type WaitingMessage = { type: 'waiting'; reason: 'full' | 'started' };
export type ErrorMessage = { type: 'error'; reason: 'not-found' | 'full' | 'started' | 'host-left' };

// A finished round's tallies for the result screen, the same for every player. Seconds are to a
// tenth. `caught` counts every tag (a Hunter revived and caught again counts twice), `lit` is the
// time any flashlight was on the Creature, and `flashlight` each Hunter's time with its beam on.
// `culprit` is the guest who played the Creature: who they were, never where.
export type RoundSummary = {
  caught: number;
  revived: number;
  batteries: number;
  lit: number;
  flashlight: Record<HunterId, number>;
  culprit: { name: string; mask: MaskId; colour: ColourId };
};

type RoundSnapshot = {
  type: 'snapshot';
  roundId: number;
  roundState: Exclude<RoundState, 'lobby'>;
  result: RoundResult | null;
  hunters: HunterView[];
  // Authoritative seconds left on the match clock. It is full during the reveal, counts
  // down only while running, and holds its final value once the round ends. Clients display
  // it; they never decide expiration.
  timeRemaining: number;
  // Indices into the map's Battery Spawn markers (file order) that currently hold a pickup. The points
  // themselves are public map data both roles already have, so no coordinates are sent.
  pickups: number[];
  // Present only while a catch cutscene plays, for every player: the Hunter caught and the
  // seconds since the catch (the room's tuning has the cutscene's length). The round is paused
  // meanwhile. The Creature is revealed for it like any reveal, through `creature`.
  catch?: { hunter: HunterId; elapsed: number };
  // Present only while the exorcism cutscene plays, for every player: the seconds since the
  // Creature's HP reached zero (the room's tuning has the cutscene's length). The round is paused
  // meanwhile and ends as 'defeated' with it. Every Hunter receives `creature` throughout.
  exorcism?: { elapsed: number };
  // Present only once the round has ended (roundState 'ended').
  stats?: RoundSummary;
};

// Separate shapes make accidental hidden-state serialization harder to introduce.
export type HunterSnapshot = RoundSnapshot & {
  role: 'hunter';
  // Which entry of `hunters` is this client.
  self: HunterId;
  // This client's own band only; teammates' bands are never shared.
  proximity: ProximityState;
  // This client's own distance to the Creature, coarsely: whole steps of the UNEASY radius, from
  // 0 (SAFE) to GAMEPLAY.proximity.dreadSteps (touching). Never sent to teammates or the Creature.
  dread: number;
  creatureHp: number;
  // Present only while the Creature is revealed (lit or sprinting, or inside the visibility
  // linger). The key is absent otherwise: the Hunter never holds a hidden Creature transform.
  // `facing` is the Creature's last held movement direction, in the same angle as a Hunter's.
  // `revealRemaining` is how many seconds the reveal has left: the full linger while the Creature
  // is lit, sprinting or burning, counting down only through the linger after (clients fade it
  // out over that countdown).
  creature?: {
    position: Position; facing: number; staggered: boolean; sprinting: boolean; burning: boolean; revealRemaining: number;
  };
};
export type CreatureSnapshot = RoundSnapshot & {
  role: 'creature';
  creature: Position;
  // Your last held movement direction (as HunterView.facing), kept while a wall stops you.
  facing: number;
  hp: number;
  // lit: a flashlight reached you this tick. revealed: the Hunters are receiving your position.
  // staggered: you cannot move or tag. staggerCooldown: seconds out of the light until a
  // hit can stagger again; it stays at full while lit.
  // sprinting: you moved at sprint speed this tick. sprintCooldown: seconds until you can sprint.
  // attackCooldown: seconds until contact can incapacitate another Hunter.
  // burning: a recent flashlight hit; contact cannot incapacitate. burnRemaining: seconds left.
  lit: boolean;
  revealed: boolean;
  staggered: boolean;
  staggerCooldown: number;
  sprinting: boolean;
  sprintCooldown: number;
  attackCooldown: number;
  burning: boolean;
  burnRemaining: number;
};
export type ServerMessage = RoomMessage | MapMessage | HunterSnapshot | CreatureSnapshot | WaitingMessage | ErrorMessage;
