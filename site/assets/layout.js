// What the layout in layout.css cannot do alone. The pages work without it.

// Tabs that scroll sideways: arrows show that there are more, and the chosen tab stays in sight.
const tabs = document.querySelector('.tabs');
if (tabs) {
  const wrap = document.createElement('div');
  wrap.className = 'tabs-wrap';
  tabs.before(wrap);
  wrap.append(tabs);
  const arrow = (side, sign, label, direction) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `tabs-more tabs-more-${side}`;
    button.textContent = sign;
    button.title = label;
    // The keyboard reaches every tab directly, which scrolls it into view.
    button.tabIndex = -1;
    button.setAttribute('aria-hidden', 'true');
    // A click on an arrow leaves focus where it was.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => tabs.scrollBy({ left: direction * tabs.clientWidth * 0.6, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
    wrap.append(button);
  };
  arrow('left', '\u2039', 'Earlier tabs', -1);
  arrow('right', '\u203a', 'More tabs', 1);

  const hints = () => {
    const rest = tabs.scrollWidth - tabs.clientWidth - tabs.scrollLeft;
    wrap.classList.toggle('more-left', tabs.scrollLeft > 1);
    wrap.classList.toggle('more-right', rest > 1);
  };
  const reveal = () => {
    const chosen = tabs.querySelector('.tab-btn.active');
    if (chosen) {
      const box = tabs.getBoundingClientRect();
      const item = chosen.getBoundingClientRect();
      tabs.scrollLeft += item.left + item.width / 2 - (box.left + box.width / 2);
    }
    hints();
  };
  tabs.addEventListener('scroll', hints, { passive: true });
  new ResizeObserver(reveal).observe(tabs);
  new MutationObserver(reveal).observe(tabs, { subtree: true, attributeFilter: ['aria-selected'] });
}

// On a narrow screen the contents list of the Guide and the Issues folds behind a button.
for (const sidebar of document.querySelectorAll('.guide-sidebar')) {
  const links = sidebar.querySelectorAll('.toc-link');
  if (!links.length) continue;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn toc-toggle';
  button.textContent = `Contents (${links.length})`;
  button.setAttribute('aria-expanded', 'false');
  const lists = [...sidebar.querySelectorAll(':scope > .toc-list, :scope > .closed-issues')];
  lists.forEach((list, i) => (list.id ||= `${sidebar.getAttribute('aria-label')}-${i}`.toLowerCase().replace(/\W+/g, '-')));
  button.setAttribute('aria-controls', lists.map((list) => list.id).join(' '));
  const show = (open) => {
    sidebar.classList.toggle('toc-open', open);
    button.setAttribute('aria-expanded', String(open));
  };
  button.addEventListener('click', () => show(!sidebar.classList.contains('toc-open')));
  sidebar.addEventListener('click', (event) => {
    // Folding before the browser follows the link keeps the target where it scrolls to.
    if (event.target.closest('.toc-link')) show(false);
  });
  // Typing a search shows its matches; the button still folds them.
  sidebar.querySelector('.guide-search')?.addEventListener('input', (event) => show(Boolean(event.target.value.trim())));
  sidebar.prepend(button);
  sidebar.classList.add('toc-folds');
}

// The phoneme's details stand beside the chart, so they need to know how wide it is.
const phonology = document.querySelector('.phonology');
if (phonology) {
  const charts = [...phonology.querySelectorAll('.ph-scroll')];
  const measure = () => {
    const width = Math.max(0, ...charts.map((chart) => chart.offsetWidth));
    if (width) phonology.style.setProperty('--ph-chart-w', `${width}px`);
  };
  const observer = new ResizeObserver(measure);
  for (const chart of charts) observer.observe(chart);
}

// Where the Guide and the Lexicon keep a place for the drawer, it starts level with that place.
const drawer = document.getElementById('obj-drawer');
if (drawer) {
  const level = () => {
    const place = document.querySelector('.tab-panel.active .guide-layout, [data-tab-panel="lexicon"].active');
    if (place) drawer.style.setProperty('--slot-top', `${Math.max(72, place.getBoundingClientRect().top)}px`);
  };
  window.addEventListener('scroll', level, { passive: true });
  window.addEventListener('resize', level);
  document.addEventListener('drawer-change', level);
}

// The header's Download menu and status note close on Escape, on a click elsewhere (a tab, too)
// and when the address changes.
const pops = [...document.querySelectorAll('details.pop')];
if (pops.length) {
  const closeAllBut = (keep) => {
    for (const pop of pops) if (pop !== keep) pop.open = false;
  };
  // Ahead of every other listener: the box lies over the page, so one Escape closes it alone.
  window.addEventListener(
    'keydown',
    (event) => {
      const pop = event.key === 'Escape' && pops.find((p) => p.open);
      if (!pop) return;
      event.preventDefault();
      event.stopPropagation();
      pop.open = false;
      pop.querySelector('summary').focus();
    },
    true,
  );
  document.addEventListener('click', (event) => closeAllBut(pops.find((p) => p.contains(event.target))), true);
  window.addEventListener('hashchange', () => closeAllBut());
}

// Paper has no way to open a closed part, so the decision records print open.
let printOpened = [];
window.addEventListener('beforeprint', () => {
  printOpened = [...document.querySelectorAll('.guide-records:not([open])')];
  for (const group of printOpened) group.open = true;
});
window.addEventListener('afterprint', () => {
  for (const group of printOpened) group.open = false;
});
