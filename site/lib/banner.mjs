// The header of a grammar's page, and the badge of its status. Status and owner come from the
// grammar's SOURCES.yaml (docs/adr/0005).
import { esc, extLink, newIssueUrl } from './html.mjs';

// What each status says (GLOSSARY.md, docs/adr/0005).
const STATUSES = {
  Demo: { badge: 'badge-warn', note: 'AI-generated. No native speaker has reviewed it yet.' },
  Reviewed: { badge: 'badge-ok', note: 'A named person, with their consent, has checked a stated part of this grammar.' },
  Maintained: { badge: 'badge-ok', note: 'Its owner looks after it and answers reports.' },
};

export function statusBadge(status) {
  return STATUSES[status] ? `<span class="badge ${STATUSES[status].badge}">${status}</span>` : '';
}

/** The status badge as a button that opens a short note on what the status means. */
function statusNote(status) {
  if (!STATUSES[status]) return '';
  const { badge, note } = STATUSES[status];
  return (
    `<details class="pop pop-status"><summary><span class="badge ${badge}"><span class="sr-only">Status: </span>${status}</span></summary>` +
    `<p class="pop-box">${esc(note)}</p></details>`
  );
}

export function renderBanner({ code, name, licence, status, owner, stats, downloads }) {
  const maintainer = owner ? `<span>Maintainer: ${extLink(`https://github.com/${encodeURIComponent(owner)}`, owner)}</span>` : '';
  return (
    `<section class="grammar-banner">` +
    `<h1>${esc(name)} <span class="lang-code">${esc(code)}</span></h1>` +
    `<div class="gb-facts">` +
    `<div class="gb-who"><span class="badge badge-licence">${esc(licence)}</span>${statusNote(status)}${maintainer}</div>` +
    `<div class="gb-stats">${stats.map((s) => `<span>${esc(s)}</span>`).join('')}${extLink(newIssueUrl(code, name), 'Report a problem')}</div>` +
    `</div>` +
    downloads +
    `</section>`
  );
}
