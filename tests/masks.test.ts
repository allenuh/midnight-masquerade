import assert from 'node:assert/strict';
import test from 'node:test';
import { MASK_IDS, chooseMask, isMaskId, maskName, seatMask, type MaskId } from '../src/shared/masks.js';

test('fifteen masks: five animals in three styles, the Classics first', () => {
  assert.equal(MASK_IDS.length, 15);
  assert.equal(new Set(MASK_IDS).size, 15);
  assert.deepEqual(MASK_IDS.slice(0, 5), ['hare_a', 'fox_a', 'owl_a', 'stag_a', 'lamb_a']);
  assert.ok(isMaskId('owl_c'));
  for (const value of ['owl_d', 'cat_a', '', null, 3, { mask: 'hare_a' }]) assert.equal(isMaskId(value), false);
  assert.equal(maskName('owl_b'), 'The Snow Owl');
});

test('each seat defaults to its Classic, in the order hare, fox, snow owl, stag, lamb', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(seatMask), ['hare_a', 'fox_a', 'owl_a', 'stag_a', 'lamb_a']);
});

test('a guest gets the mask they want if free, else their seat\'s Classic, else the first free mask', () => {
  const worn = (...masks: MaskId[]) => new Set<MaskId>(masks);
  assert.equal(chooseMask('lamb_b', 1, worn()), 'lamb_b');
  assert.equal(chooseMask('lamb_b', 1, worn('lamb_b')), 'fox_a');
  assert.equal(chooseMask(undefined, 2, worn()), 'owl_a');
  assert.equal(chooseMask('nonsense', 2, worn()), 'owl_a');
  assert.equal(chooseMask(undefined, 2, worn('owl_a', 'hare_a')), 'fox_a');
  assert.equal(chooseMask(undefined, 0, worn(...MASK_IDS.slice(0, 5))), 'hare_b');
});
