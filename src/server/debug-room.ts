// DEBUG-ROOM: a temporary, developer-only room (the test lobby) that starts a round without a full
// party. The empty slots are filled with dummy players: ids with no connection, so they never send
// input and stand still at their spawn all round. In the lobby they already sit in the empty seats,
// each in a free mask, and a guest who joins takes the first one's seat. The round itself is an ordinary one (startRound is
// unchanged); only the host's role is chosen instead of rolled. To remove: delete this file,
// src/client/debug-room.ts and tests/debug-room.test.ts, then every line marked DEBUG-ROOM.
import type { DebugRole } from '../shared/protocol.js';
import { chooseMask, type MaskId } from '../shared/masks.js';
import { PLAYER_COUNT, startRound, type Game, type PlayerId } from './game.js';

export const DEBUG_ROLES: readonly DebugRole[] = ['hunter', 'creature', 'random'];
export const isDebugRole = (value: unknown): value is DebugRole => DEBUG_ROLES.includes(value as DebugRole);

// The real players, then dummies up to a full roster. Real ids are `p<n>`, so these never clash.
export function debugRoster(players: readonly PlayerId[]): PlayerId[] {
  const roster = [...players];
  for (let dummy = 1; roster.length < PLAYER_COUNT; dummy++) roster.push(`debug-dummy-${dummy}`);
  return roster;
}

// The masks of the dummies in the seats after the real players (`worn`, by seat): each the mask a
// guest asking for none would get there. Recomputed whenever the room changes, so a guest may wear
// a dummy's mask and the dummy takes another.
export function dummyMasks(worn: readonly MaskId[]): MaskId[] {
  const taken = new Set(worn);
  const masks: MaskId[] = [];
  for (let seat = worn.length; seat < PLAYER_COUNT; seat++) {
    const mask = chooseMask(undefined, seat, taken);
    taken.add(mask);
    masks.push(mask);
  }
  return masks;
}

// Starts a round for whoever is in the room plus dummies, then swaps the host into `role`: with
// the Creature for 'creature', with the first Hunter slot for 'hunter'. Positions stay with the
// slots, so the swap only changes who controls what.
export function startDebugRound(
  game: Game, players: readonly PlayerId[], host: PlayerId, role: DebugRole, masks: ReadonlyMap<PlayerId, MaskId> = new Map(),
): void {
  // The dummies wear the masks the lobby showed them in.
  const worn = new Map(masks);
  dummyMasks(players.flatMap((player) => masks.get(player) ?? [])).forEach((mask, index) => worn.set(`debug-dummy-${index + 1}`, mask));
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
    // The host wears their own mask; the dummy's goes with it to the Creature, unseen.
    game.hunters[0].mask = worn.get(host) ?? game.hunters[0].mask;
  }
}
