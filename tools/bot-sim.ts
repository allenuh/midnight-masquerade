// How good are the bots? Plays many rounds on every map against each scripted Creature
// (tests/helpers/bot-match.ts) and prints what happened, to compare before and after changing BOT or
// STATES in src/server/bots/brain.ts.  npm run bots:sim -- [rounds] [bots]
import { loadMapCatalog } from '../src/server/maps.js';
import { CREATURES, playMatch, type CreatureScript, type MatchReport } from '../tests/helpers/bot-match.js';

const rounds = Number(process.argv[2]) || 20;
const counts = process.argv[3] ? [Number(process.argv[3])] : [1, 2, 4];
const mean = (reports: MatchReport[], of: (report: MatchReport) => number): string =>
  (reports.reduce((sum, report) => sum + of(report), 0) / reports.length).toFixed(1);

for (const { id, world } of loadMapCatalog().entries) {
  for (const count of counts) {
    console.log(`\n${id}, ${count} bot${count === 1 ? '' : 's'}, ${rounds} rounds each`);
    const table: Record<string, Record<string, string>> = {};
    for (const [name, script] of Object.entries(CREATURES) as [string, CreatureScript][]) {
      const start = performance.now();
      const reports = Array.from({ length: rounds }, () => playMatch(world, script, count));
      const total = reports.reduce((sum, { states }) => sum + Object.values(states).reduce((a, b) => a + b), 0);
      const share = (state: keyof MatchReport['states']) => `${Math.round(100 * reports.reduce((sum, { states }) => sum + states[state], 0) / total)}%`;
      table[name] = {
        'bots win': `${Math.round(100 * reports.filter(({ result }) => result === 'defeated').length / rounds)}%`,
        'caught all': `${Math.round(100 * reports.filter(({ result }) => result === 'caught').length / rounds)}%`,
        seconds: mean(reports, (r) => r.seconds), 'HP left': mean(reports, (r) => r.hp),
        caught: mean(reports, (r) => r.caught), revived: mean(reports, (r) => r.revived), batteries: mean(reports, (r) => r.batteries),
        'stuck s': mean(reports, (r) => r.stuck),
        'time in escape/fight/sweep/rescue/recharge/hunt': (['escape', 'fight', 'sweep', 'rescue', 'recharge', 'hunt'] as const).map(share).join(' '),
        'ms/round': ((performance.now() - start) / rounds).toFixed(0),
      };
    }
    console.table(table);
  }
}
