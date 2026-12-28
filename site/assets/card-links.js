// What app.js draws from data alone: the links a card carries to other cards, and no table column
// that is empty in every row.
const drawerBody = document.getElementById('drawer-body');
const rules = document.getElementById('rules-container');

let cards = null;
const loadCards = () => (cards ||= fetch('data/objects.json').then((res) => (res.ok ? res.json() : {})));

function linkList([label, links]) {
  const block = document.createElement('div');
  block.className = 'card-links';
  const head = document.createElement('h4');
  head.textContent = label;
  const list = document.createElement('ul');
  for (const [text, guid] of links) {
    const link = document.createElement('a');
    link.href = `#obj-${guid}`;
    link.className = 'fw-obj-link';
    link.dataset.guid = guid;
    link.textContent = text;
    const item = document.createElement('li');
    item.append(link);
    list.append(item);
  }
  block.append(head, list);
  return block;
}

async function addLinks() {
  const stamp = drawerBody.querySelector('.drawer-guid');
  if (!stamp || drawerBody.querySelector('.card-links')) return;
  const card = (await loadCards())[stamp.textContent.replace('GUID: ', '').toLowerCase()];
  // Another card may have been opened while the cards were loading.
  if (!card?.links || !stamp.isConnected || drawerBody.querySelector('.card-links')) return;
  stamp.before(...card.links.map(linkList));
}

function dropEmptyColumns() {
  for (const table of rules.querySelectorAll('table')) {
    const heads = [...table.querySelectorAll('thead th')];
    const rows = [...table.querySelectorAll('tbody tr')];
    for (let i = heads.length - 1; i >= 0 && rows.length; i--) {
      if (rows.some((row) => row.children[i]?.textContent.trim())) continue;
      heads[i].remove();
      for (const row of rows) row.children[i]?.remove();
    }
  }
}

if (drawerBody) new MutationObserver(addLinks).observe(drawerBody, { childList: true });
// The filter redraws the list inside the container, so watch all of it.
if (rules) new MutationObserver(dropEmptyColumns).observe(rules, { childList: true, subtree: true });
