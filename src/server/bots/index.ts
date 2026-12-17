// The bots of one room. A bot is a player id with no connection: it sits in the round like anyone else,
// is sent nothing, and what it holds goes through setInput as a player's message does.
import { setInput, snapshotFor, type Game, type PlayerId } from '../game.js';
import { newMemory, think, type BotMemory } from './brain.js';

export type Bots = ReadonlyMap<PlayerId, BotMemory>;

// `count` bots with nothing on their minds, for a round about to start. Real ids are `p<n>`.
export const botId = (index: number): PlayerId => `bot-${index + 1}`;
export const createBots = (count: number, random?: () => number): Bots =>
  new Map(Array.from({ length: count }, (_, index) => [botId(index), newMemory(random)]));

// Lets every bot act on what it sees now; call it before each stepGame. Nobody can do anything while
// down, or during a cutscene, so then a bot does not think either.
export function stepBots(game: Game, bots: Bots): void {
  if (game.roundState !== 'running' || game.catch || game.exorcism) return;
  for (const [id, memory] of bots) {
    const snapshot = snapshotFor(game, id);
    if (snapshot.role !== 'hunter' || snapshot.hunters.find((hunter) => hunter.id === snapshot.self)!.down) continue;
    setInput(game, id, { type: 'input', roundId: game.roundId, ...think(memory, snapshot, game.world, game.tuning) });
  }
}
