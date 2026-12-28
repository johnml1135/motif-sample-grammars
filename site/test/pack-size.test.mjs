import test from 'node:test';
import assert from 'node:assert/strict';
import { ASK_ABOVE_BYTES, sizeToConfirm } from '../assets/pack-size.js';

test('a large pack is loaded only after asking', () => {
  assert.equal(sizeToConfirm(2 * 1024 * 1024), '');
  assert.equal(sizeToConfirm(ASK_ABOVE_BYTES), '');
  assert.equal(sizeToConfirm(16 * 1024 * 1024), '16 MB');
});

test('a page that does not state the size loads as before', () => {
  assert.equal(sizeToConfirm(NaN), '');
  assert.equal(sizeToConfirm(0), '');
});
