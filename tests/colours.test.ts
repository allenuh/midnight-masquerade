import assert from 'node:assert/strict';
import test from 'node:test';
import { COLOUR_IDS, chooseColour, chooseLook, isColourId, seatColour, type ColourId } from '../src/shared/colours.js';

test('eight colours, the seats\' own five among them', () => {
  assert.equal(COLOUR_IDS.length, 8);
  assert.equal(new Set(COLOUR_IDS).size, 8);
  assert.deepEqual([0, 1, 2, 3, 4].map(seatColour), ['yellow', 'orange', 'powder', 'teal', 'pink']);
  for (const value of ['blue', '', null, 3, { colour: 'red' }]) assert.equal(isColourId(value), false);
});

test('a guest gets the colour they want if free, else their seat\'s, else the first free one', () => {
  const taken = (...colours: ColourId[]) => new Set<ColourId>(colours);
  assert.equal(chooseColour('purple', 1, taken()), 'purple');
  assert.equal(chooseColour('purple', 1, taken('purple')), 'orange');
  assert.equal(chooseColour('nonsense', 2, taken()), 'powder');
  assert.equal(chooseColour(undefined, 2, taken('powder', 'yellow')), 'orange');
});

test('a look\'s mask and colour are settled separately', () => {
  assert.deepEqual(chooseLook({ mask: 'fox_a', colour: 'red' }, 1, [{ mask: 'hare_a', colour: 'red' }]), { mask: 'fox_a', colour: 'orange' });
  assert.deepEqual(chooseLook({ mask: 'hare_a', colour: 'green' }, 1, [{ mask: 'hare_a', colour: 'red' }]), { mask: 'fox_a', colour: 'green' });
});
