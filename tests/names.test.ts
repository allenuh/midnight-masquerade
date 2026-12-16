import assert from 'node:assert/strict';
import test from 'node:test';
import { NAME_MAX_LENGTH, cleanName, guestName, typedName } from '../src/shared/names.js';

test('a name is plain letters, digits and single spaces, at most twelve characters', () => {
  assert.equal(NAME_MAX_LENGTH, 12);
  for (const name of ['Sam', 'sam 2', 'A', '007', 'Bartholomew1']) assert.equal(cleanName(name), name);
  assert.equal(cleanName('  Sam   the  3rd '), 'Sam the 3rd');
  assert.equal(cleanName('<b>Sam</b>'), 'bSamb');
  assert.equal(cleanName('Sa\u0000m\u202e\n\t\u200b'), 'Sam');
  assert.equal(cleanName('Jos\u00e9 \u00dc\u00f1'), 'Jose Un', 'an accented letter loses only its accent');
  assert.equal(cleanName('Maximilian the Third'), 'Maximilian t');
  assert.equal(cleanName('Maximiliana the Third'), 'Maximiliana', 'no space is left at the cut');
});

test('anything that is no name is none, and the seat stands in for it', () => {
  for (const value of ['', '   ', '!?', '\u{1f47b}', '\u0421\u0430\u043c', undefined, null, 3, ['Sam'], { name: 'Sam' }]) assert.equal(cleanName(value), '');
  assert.equal(guestName('', 1), 'Guest 2');
  assert.equal(guestName('Sam', 1), 'Sam');
});

test('a name still being typed keeps the space at its end', () => {
  assert.equal(typedName('Sam '), 'Sam ');
  assert.equal(typedName(' Sam'), 'Sam');
});
