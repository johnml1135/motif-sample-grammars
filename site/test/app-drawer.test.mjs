// app.js on just enough of a page to open an object card and draw the inflection class table.
import test from 'node:test';
import assert from 'node:assert/strict';

let runs = 0;

async function page({ hash = '', data = {} }) {
  const listeners = [];
  const byId = new Map();
  const element = (dataset = {}) => {
    const el = {
      dataset,
      innerHTML: '',
      value: '',
      on: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener: (type, fn) => (el.on[type] = fn),
      setAttribute() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      contains: () => false,
      focus() {},
    };
    return el;
  };
  const byIdOf = (id) => byId.get(id) || byId.set(id, element()).get(id);
  const subtab = element({ view: 'inflClasses' });
  byIdOf('rules-container').querySelectorAll = () => [subtab];
  globalThis.document = {
    getElementById: byIdOf,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (type, fn) => listeners.push([type, fn]),
  };
  const tab = element({ tab: 'rules' });
  if (hash) globalThis.document.querySelectorAll = (s) => (s === '.tab-btn' ? [tab] : []);
  globalThis.window = { addEventListener() {} };
  globalThis.location = { hash };
  globalThis.history = { replaceState() {} };
  globalThis.fetch = async (url) => ({ ok: true, json: async () => data[url] });
  const app = await import(`../assets/app.js?run=${++runs}`);
  const settle = () => new Promise((done) => setTimeout(done, 10));
  await settle();
  return {
    ...app,
    byId: byIdOf,
    subtab,
    async openObject(guid) {
      const link = { dataset: { guid } };
      const event = { target: { closest: (s) => (s.startsWith('.fw-obj-link') ? link : null) }, preventDefault() {} };
      for (const [type, fn] of listeners) if (type === 'click') fn(event);
      await settle();
    },
  };
}

test('an object card lists what it links to, and only then', async () => {
  const card = { guid: 'g1', name: 'Slot', fields: [], links: [['Affixes in this slot', [['-a <b>', 'g2']]]] };
  const app = await page({
    data: { 'data/objects.json': { g1: card, g2: { guid: 'g2', name: '-a', fields: [] } }, 'data/lexicon.json': { rows: [] } },
  });
  await app.openObject('g1');
  const html = app.byId('drawer-body').innerHTML;
  assert.match(html, /<h4>Affixes in this slot<\/h4><ul><li><a href="#obj-g2" class="fw-obj-link" data-guid="g2">-a &lt;b&gt;</);
  assert.ok(html.indexOf('card-links') < html.indexOf('drawer-guid'));
  await app.openObject('g2');
  assert.doesNotMatch(app.byId('drawer-body').innerHTML, /card-links/);
});

test('the inflection class table has a Description column only when a class has one', async () => {
  const classes = (description) => ({ templates: [], inflClasses: [{ guid: 'c', name: 'Class', abbreviation: 'c', pos: 'v', description }], adHocRules: [], compounds: [], stemNames: [] });
  for (const description of ['', 'ends in a vowel']) {
    const app = await page({ hash: '#rules', data: { 'data/rules.json': classes(description) } });
    app.subtab.on.click();
    const table = app.byId('rules-list').innerHTML;
    assert.match(table, /<td><button type="button" class="row-open"><strong>Class<\/strong>/);
    assert.equal(table.includes('<th>Description</th>'), Boolean(description));
    assert.equal((table.match(/<td/g) || []).length, description ? 4 : 3);
  }
});

test('the Scratchpad gloss line never cuts the words a variant names', async () => {
  const app = await page({});
  assert.equal(app.shortenGloss('variant of abakahanon, abaka'), 'var. of abakahanon, abaka');
  assert.equal(app.shortenGloss('a gloss that is much too long to fit; more'), 'a gloss that is m…');
});
