export const SITE_REPO = 'johnml1135/pangloss-public-grammars';

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function safeExternalUrl(url) {
  const s = String(url ?? '').trim();
  return /^https?:\/\//i.test(s) ? s : '#';
}

export function extLink(url, label, cls = '') {
  return `<a${cls ? ` class="${cls}"` : ''} href="${esc(safeExternalUrl(url))}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
}

export function newIssueUrl(code, name) {
  const params = new URLSearchParams({
    title: `${code}: `,
    body: `Language: ${name} (${code})\n\nWord or text:\n\nWhat happened:\n\nWhat you expected:\n`,
  });
  return `https://github.com/${SITE_REPO}/issues/new?${params}`;
}
