// DEBUG-ROOM: a temporary, developer-only room (the test lobby) that starts a round without a full
// party. The empty slots are filled with dummy players: ids with no connection, so they never send
// input and stand still at their spawn all round. In the lobby they already sit in the empty seats,
// each in a free mask and colour, and a guest who joins takes the first one's seat. The round itself is an ordinary one (startRound is
// unchanged); only the host's role is chosen instead of rolled. To remove: delete this file,
// src/client/debug-room.ts and tests/debug-room.test.ts, then every line marked DEBUG-ROOM.
import type { DebugRole } from '../shared/protocol.js';
import { chooseLook, type Look } from '../shared/colours.js';
import { PLAYER_COUNT, startRound, type Game, type PlayerId } from './game.js';

export const DEBUG_ROLES: readonly DebugRole[] = ['hunter', 'creature', 'random'];
export const isDebugRole = (value: unknown): value is DebugRole => DEBUG_ROLES.includes(value as DebugRole);

// The real players, then dummies up to a full roster. Real ids are `p<n>`, so these never clash.
export function debugRoster(players: readonly PlayerId[]): PlayerId[] {
  const roster = [...players];
  for (let dummy = 1; roster.length < PLAYER_COUNT; dummy++) roster.push(`debug-dummy-${dummy}`);
  return roster;
}

// The looks of the dummies in the seats after the real players (`worn`, by seat): each the mask and
// colour a guest asking for none would get there. Recomputed whenever the room changes, so a guest may
// take a dummy's and the dummy gets another.
export function dummyLooks(worn: readonly Look[]): Look[] {
  const looks = [...worn];
  for (let seat = worn.length; seat < PLAYER_COUNT; seat++) looks.push(chooseLook({}, seat, looks));
  return looks.slice(worn.length);
}

// Starts a round for whoever is in the room plus dummies, then swaps the host into `role`: with
// the Creature for 'creature', with the first Hunter slot for 'hunter'. Positions stay with the
// slots, so the swap only changes who controls what.
export function startDebugRound(
  game: Game, players: readonly PlayerId[], host: PlayerId, role: DebugRole, looks: ReadonlyMap<PlayerId, Look> = new Map(),
): void {
  // The dummies look as the lobby showed them.
  const worn = new Map(looks);
  dummyLooks(players.flatMap((player) => looks.get(player) ?? [])).forEach((look, index) => worn.set(`debug-dummy-${index + 1}`, look));
  startRound(game, debugRoster(players), worn);
  const creature = game.creature!;
  const hostIsCreature = creature.player === host;
  if (role === 'creature' && !hostIsCreature) {
    const hunter = game.hunters.find((candidate) => candidate.player === host)!;
    hunter.player = creature.player;
    creature.player = host;
  } else if (role === 'hunter' && hostIsCreature) {
    creature.player = game.hunters[0].player;
    game.hunters[0].player = host;
    // The host keeps their own look; the dummy's goes with it to the Creature, unseen.
    game.hunters[0].look = worn.get(host) ?? game.hunters[0].look;
  }
}
