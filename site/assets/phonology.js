// Interaction for the Phonology tab. The tables and lists are complete without it.
const panel = document.querySelector('.phonology');
const source = document.getElementById('phonology-data');

if (panel && source) {
  const data = JSON.parse(source.textContent);
  const byId = (list) => new Map(list.map((x) => [x.id, x]));
  const phonemes = byId(data.phonemes);
  const classes = byId(data.classes);
  const features = byId(data.features);

  const status = panel.querySelector('.ph-status');
  const detail = panel.querySelector('.ph-detail');
  const valueSelect = panel.querySelector('[data-highlight="value"]');
  const classSelect = panel.querySelector('[data-highlight="class"]');
  const views = [...panel.querySelectorAll('.ph-view')];
  const viewButtons = [...panel.querySelectorAll('[data-show-view]')];

  for (const el of panel.querySelectorAll('.js-only')) el.hidden = false;
  panel.classList.add('ph-js');

  function showView(name) {
    if (!viewButtons.length) return;
    for (const view of views) view.hidden = view.dataset.view !== name;
    for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.showView === name));
  }
  showView('features');

  function el(tag, text, attrs = {}) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }

  function mark(ids, column) {
    for (const row of panel.querySelectorAll('tr[data-ph]')) row.classList.toggle('ph-hit', ids.has(row.dataset.ph));
    for (const cell of panel.querySelectorAll('[data-col]')) cell.classList.toggle('ph-col-hit', cell.dataset.col === column);
  }

  function say(label, ids, unset = []) {
    const forms = [...panel.querySelector('.ph-view').querySelectorAll('tr[data-ph]')]
      .filter((row) => ids.has(row.dataset.ph))
      .map((row) => phonemes.get(row.dataset.ph));
    const spelled = forms.map((p) => `${p.form}${unset.includes(p.id) ? '\u25CB' : ''}`);
    const note = unset.length ? ' \u25CB belongs only because it leaves a required feature unset.' : '';
    status.textContent = `${label}: ${forms.length} of ${data.phonemes.length} phonemes${forms.length ? `: ${spelled.join(' ')}.${note}` : ''}`;
  }

  function clear() {
    mark(new Set(), null);
    detail.hidden = true;
    for (const card of panel.querySelectorAll('.ph-current')) card.classList.remove('ph-current');
  }

  function chooseValue(value) {
    clear();
    if (classSelect) classSelect.value = '';
    if (!value) {
      status.textContent = 'Nothing is highlighted.';
      return;
    }
    const [featureId, valueId] = value.split(' ');
    const ids = new Set(data.phonemes.filter((p) => p.values.some(([f, v]) => f === featureId && v === valueId)).map((p) => p.id));
    showView('features');
    mark(ids, featureId);
    const feature = features.get(featureId);
    say(`${feature.label}: ${feature.values.find((v) => v.id === valueId).label}`, ids);
  }

  function chooseClass(id) {
    clear();
    if (valueSelect) valueSelect.value = '';
    if (classSelect) classSelect.value = id;
    const cls = classes.get(id);
    if (cls?.outputOnly) {
      if (classSelect) classSelect.value = '';
      mark(new Set(), null);
      document.getElementById(`ph-${id}`)?.classList.add('ph-current');
      status.textContent = `[${cls.label}] is used only as a rule's output, so no phoneme is highlighted.`;
      return;
    }
    if (!cls) {
      status.textContent = 'Nothing is highlighted.';
      return;
    }
    const ids = new Set(cls.members);
    mark(ids, id);
    document.getElementById(`ph-${id}`)?.classList.add('ph-current');
    say(`Class [${cls.label}]`, ids, cls.unset);
  }

  function links(title, items, note) {
    const wrap = el('div');
    wrap.append(el('h5', `${title} (${items.length})`));
    const list = el('ul');
    for (const [id, text] of items) {
      const item = el('li');
      item.append(el('a', text, { href: `#ph-${id}` }));
      list.append(item);
    }
    if (!items.length) list.append(el('li', 'none'));
    wrap.append(list);
    if (note) wrap.append(el('p', note, { class: 'muted' }));
    return wrap;
  }

  function choosePhoneme(id) {
    clear();
    if (valueSelect) valueSelect.value = '';
    if (classSelect) classSelect.value = '';
    const p = phonemes.get(id);
    mark(new Set([id]), null);
    const rules = byId(data.rules);
    const ruleItems = (ids) => ids.map((rule) => [rule, `#${rules.get(rule).order} ${rules.get(rule).name}`]);
    const own = p.roles.classes.map((c) => [c.id, `[${classes.get(c.id).label}]${c.unset ? ' \u25CB' : ''}`]);
    const note = p.roles.classes.some((c) => c.unset) ? '\u25CB belongs only because this phoneme leaves a required feature unset.' : '';

    const head = el('div', '', { class: 'ph-detail-head' });
    head.append(el('h4', p.name && p.name !== p.form ? `${p.form} (${p.name})` : p.form));
    const close = el('button', 'Close', { type: 'button', class: 'btn btn-sm' });
    close.addEventListener('click', () => {
      clear();
      status.textContent = 'Nothing is highlighted.';
      panel.querySelector(`[data-pick="${CSS.escape(id)}"]`)?.focus();
    });
    head.append(close);

    const grid = el('div', '', { class: 'ph-detail-grid' });
    if (data.features.length) {
      const wrap = el('div');
      wrap.append(el('h5', `Features (${p.values.length})`));
      const list = el('ul');
      for (const [f, v] of p.values) {
        const feature = features.get(f);
        if (feature) list.append(el('li', `${feature.label}: ${feature.values.find((x) => x.id === v)?.label || '?'}`));
      }
      if (!p.values.length) list.append(el('li', 'none set'));
      wrap.append(list);
      grid.append(wrap);
    }
    grid.append(
      links('Natural classes', own, note),
      links('Rules whose input it matches', ruleItems(p.roles.input)),
      links('Rules whose environment names it or its class', ruleItems(p.roles.env)),
      links('Rules whose output names it', ruleItems(p.roles.output)),
    );
    detail.replaceChildren(head, grid);
    detail.hidden = false;
    status.textContent = `${p.form} is selected; its details follow.`;
  }

  valueSelect?.addEventListener('change', () => chooseValue(valueSelect.value));
  classSelect?.addEventListener('change', () => chooseClass(classSelect.value));
  for (const button of viewButtons) button.addEventListener('click', () => showView(button.dataset.showView));
  // The value list offers the same features as the table shows.
  const asideGroups = valueSelect ? [...valueSelect.querySelectorAll('optgroup[data-aside]')] : [];
  const asideNote = panel.querySelector('[data-aside-note]');
  function listAside(show) {
    if (asideNote) asideNote.hidden = show;
    const chosen = valueSelect.selectedOptions[0]?.parentElement;
    for (const group of asideGroups) {
      if (show) valueSelect.append(group);
      else group.remove();
    }
    if (!show && asideGroups.includes(chosen)) {
      valueSelect.value = '';
      chooseValue('');
    }
  }
  if (asideGroups.length) listAside(false);
  for (const box of panel.querySelectorAll('[data-show-aside]')) {
    box.addEventListener('change', () => {
      box.closest('.ph-view').classList.toggle('ph-show-aside', box.checked);
      if (valueSelect && box.closest('[data-view="features"]')) listAside(box.checked);
    });
  }

  panel.addEventListener('click', (event) => {
    const pick = event.target.closest('[data-pick]');
    if (pick) {
      if (phonemes.has(pick.dataset.pick)) {
        choosePhoneme(pick.dataset.pick);
        status.scrollIntoView({ block: 'nearest' });
      } else {
        chooseClass(pick.dataset.pick);
      }
      return;
    }
    // A pointer shortcut for the menu: choosing a cell highlights its value.
    const cell = event.target.closest('td[data-value]');
    if (cell && valueSelect) {
      valueSelect.value = `${cell.dataset.col} ${cell.dataset.value}`;
      chooseValue(valueSelect.value);
    }
  });

  // A link to one item, from this tab, the Guide or a shared address.
  document.addEventListener('show-section', (event) => {
    const target = event.target;
    if (!panel.contains(target)) return;
    const details = target.closest('details');
    if (details) details.open = true;
    const view = target.closest('.ph-view');
    if (view) showView(view.dataset.view);
    if (target.matches('tr[data-ph]')) choosePhoneme(target.dataset.ph);
    else if (target.matches('[data-class]')) chooseClass(target.dataset.class);
    else {
      clear();
      target.classList.add('ph-current');
    }
  });
}
