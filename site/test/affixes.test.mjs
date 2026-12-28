import test from 'node:test';
import assert from 'node:assert/strict';
import { hasOwnCard, isAffixEntry } from '../lib/fwdata-extract.mjs';

test('only affix morph types and affix forms count as affixes', () => {
  for (const type of ['prefix', 'suffix', 'infix', 'circumfix', 'Suffix']) {
    assert.equal(isAffixEntry(type, 'MoAffixAllomorph'), true, type);
  }
  assert.equal(isAffixEntry('', 'MoAffixProcess'), true);
  for (const type of ['stem', 'phrase', 'bound stem', 'bound root', 'enclitic', 'proclitic', '']) {
    assert.equal(isAffixEntry(type, 'MoStemAllomorph'), false, type);
  }
});

test('clitics, bound stems and phrases keep their detail cards', () => {
  for (const type of ['enclitic', 'proclitic', 'bound stem', 'phrase', 'prefix']) {
    assert.equal(hasOwnCard(type, 'MoStemAllomorph'), true, type);
  }
  assert.equal(hasOwnCard('stem', 'MoStemAllomorph'), false);
});
