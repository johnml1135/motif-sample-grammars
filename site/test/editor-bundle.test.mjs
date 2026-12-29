import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bundleEditor, licenceOf } from '../lib/editor-bundle.mjs';

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'site-bundle-'));
test.after(() => fs.rmSync(out, { recursive: true, force: true }));

test('the editor bundles CodeMirror 6 with the licences of its packages', async () => {
  await bundleEditor(out);
  assert.ok(fs.existsSync(path.join(out, 'editor.js')), 'editor.js');
  assert.equal(fs.existsSync(path.join(out, 'editor.css')), false, 'no editor.css');
  const served = fs.readFileSync(path.join(out, 'editor.LICENSE.txt'), 'utf8');
  for (const name of ['@codemirror/state', '@codemirror/view', '@codemirror/commands']) {
    assert.ok(served.includes(name), `${name} licence`);
  }
});

test('a bundled package without a licence file stops the build', () => {
  fs.writeFileSync(path.join(out, 'package.json'), '{"name":"bare","version":"1.0.0","license":"MIT"}');
  assert.throws(() => licenceOf(out), /ships no licence file/);
});
