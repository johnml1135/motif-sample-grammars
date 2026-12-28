import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleEditor, licenceOf } from '../lib/editor-bundle.mjs';

const modules = path.join(path.dirname(fileURLToPath(import.meta.url)), '../node_modules');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'site-bundle-'));
test.after(() => fs.rmSync(out, { recursive: true, force: true }));

test('the editor bundles, with the licences and third-party notices of its packages', async () => {
  await bundleEditor(out);
  const served = fs.readFileSync(path.join(out, 'editor.LICENSE.txt'), 'utf8');
  const notices = fs.readFileSync(path.join(modules, 'markdown-it-fwmd/THIRD-PARTY-LICENSES.md'), 'utf8');
  assert.ok(served.includes(notices.trim()), 'markdown-it-fwmd third-party notices');
});

test('a bundled package without a licence file stops the build', () => {
  fs.writeFileSync(path.join(out, 'package.json'), '{"name":"bare","version":"1.0.0","license":"MIT"}');
  assert.throws(() => licenceOf(out), /ships no licence file/);
});
