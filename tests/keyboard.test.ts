import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptSuggestion, ALPHABETS, letterGroups, suggestions, SYMBOLS, wordsIn } from '../src/ui/keyboard/model';

test('every alphabet and symbol can be reached through its groups', () => {
  for (const language of ['RU', 'KZ', 'EN'] as const) {
    const letters = letterGroups(language).flat();
    assert.equal(letters.join(''), ALPHABETS[language]);
    assert.equal(new Set(letters).size, letters.length);
    assert.ok(letterGroups(language).every((group) => group.length <= 7));
  }
  for (const letter of 'ӘҒҚҢӨҰҮҺІ') assert.ok(ALPHABETS.KZ.includes(letter), letter);
  for (const symbol of ['0', '9', '.', ',', '?', '!', '-']) assert.ok(SYMBOLS.includes(symbol));
});

test('local prefix suggestions and learned first-order successors are usable', () => {
  assert.ok(suggestions('hel', 'EN', []).includes('hello'));
  assert.ok(suggestions('ра', 'KZ', []).includes('рақмет'));
  assert.equal(suggestions('hello ', 'EN', ['hello', 'doctor', 'hello', 'doctor'])[0], 'doctor');
  assert.deepEqual(wordsIn('Сәлем, дәрігер! 42', 'KZ'), ['сәлем', 'дәрігер']);
  assert.equal(acceptSuggestion('I need doc', 'doctor'), 'I need doctor ');
  assert.equal(acceptSuggestion('', 'hello'), 'hello ');
});
