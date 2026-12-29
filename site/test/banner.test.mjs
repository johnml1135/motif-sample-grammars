import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderBanner, statusBadge } from '../lib/banner.mjs';

const banner = (more) =>
  renderBanner({ code: 'xx', name: 'Made <up>', licence: 'CC BY 4.0', status: 'Demo', owner: 'someone', stats: ['2 entries', '1 templates'], downloads: '<i>menu</i>', ...more });

test('the header names the grammar, its licence, status, maintainer and figures, then the downloads', () => {
  const html = banner();
  const at = ['<h1>Made &lt;up&gt;', 'CC BY 4.0', '>Demo<', 'Maintainer: <a href="https://github.com/someone"', '2 entries', '1 templates', 'Report a problem', '<i>menu</i>'].map((s) => html.indexOf(s));
  assert.ok(at.every((n) => n >= 0), `missing: ${at}`);
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  assert.match(html, /\/issues\/new\?title=xx/);
});

test('each status opens a note that says what it means', () => {
  assert.match(banner(), /<details class="pop pop-status"><summary>.*?Status: <\/span>Demo<.*?AI-generated\. No native speaker has reviewed it yet\./);
  assert.match(banner({ status: 'Reviewed' }), />Reviewed<.*has checked a stated part of this grammar\./);
  assert.match(banner({ status: 'Maintained' }), />Maintained<.*looks after it and answers reports\./);
});

test('a grammar that states no status or owner shows neither', () => {
  const html = banner({ status: undefined, owner: undefined });
  assert.doesNotMatch(html, /pop-status|Maintainer/);
  assert.equal(statusBadge(undefined), '');
  assert.match(statusBadge('Reviewed'), /class="badge badge-ok">Reviewed</);
});
