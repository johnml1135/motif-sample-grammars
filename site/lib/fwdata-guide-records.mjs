// The one place the site parses a FieldWorks .fwdata file, and only for what PanGloss does not read:
// the Grammar Guide's records and the open issues (docs/adr/0007). Everything about the grammar
// comes from a PanGloss snapshot (grammar.mjs, phonology.mjs).
import fs from 'node:fs';

export function decodeXml(str) {
  if (!str) return '';
  return str
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export const section = (xml, tag) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? '';
export const refs = (xml) => [...xml.matchAll(/<objsur\s+guid="([^"]+)"/g)].map((m) => m[1].toLowerCase());

const attr = (tag, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? '';

/**
 * Stream through a `.fwdata` file and call `onRecord(cls, guid, xml)` for the records of the wanted
 * classes or guids, without loading the whole file.
 */
export async function streamFwdata(filePath, wantedClasses, wantedGuids, onRecord) {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
  let buffer = '';
  for await (const chunk of stream) {
    buffer += chunk;
    let searchFrom = 0;
    for (;;) {
      const start = buffer.indexOf('<rt ', searchFrom);
      if (start === -1) {
        // Keep a trailing fragment that might start `<rt `.
        buffer = buffer.slice(Math.max(0, buffer.length - 8));
        break;
      }
      const tagEnd = buffer.indexOf('>', start);
      if (tagEnd === -1) {
        buffer = buffer.slice(start);
        break;
      }
      const openTag = buffer.slice(start, tagEnd + 1);
      let end = tagEnd + 1;
      let body = '';
      if (!openTag.endsWith('/>')) {
        const close = buffer.indexOf('</rt>', end);
        if (close === -1) {
          buffer = buffer.slice(start);
          break;
        }
        body = buffer.slice(end, close);
        end = close + 5;
      }
      const cls = attr(openTag, 'class');
      const guid = attr(openTag, 'guid').toLowerCase();
      if (wantedClasses.has(cls) || wantedGuids?.has(guid)) onRecord(cls, guid, body);
      searchFrom = end;
    }
  }
}

const alternatives = (xml, tag) =>
  Object.fromEntries(
    [...section(xml, tag).matchAll(/<AUni\s+ws="([^"]+)">([\s\S]*?)<\/AUni>/g)].map((m) => [m[1], decodeXml(m[2]).trim()]),
  );
const pick = (map, preferred) => [...preferred, ...Object.keys(map)].map((ws) => map[ws]).find(Boolean) ?? '';

/**
 * Cards for the list records the Guide links to (its own sections and the sources it cites). They are
 * not part of the grammar, so a PanGloss snapshot has none of them. Other classes are never read.
 */
export async function readListRecords(filePath, guids, analysisWs = []) {
  const wanted = new Set(guids);
  const cards = {};
  if (!wanted.size) return cards;
  const preferred = [...analysisWs, 'en'];
  await streamFwdata(filePath, new Set(), wanted, (cls, guid, body) => {
    if (cls !== 'CmPossibility') return;
    const abbr = pick(alternatives(body, 'Abbreviation'), preferred);
    const name = pick(alternatives(body, 'Name'), preferred) || abbr || guid.slice(0, 8);
    cards[guid] = { guid, kind: 'Reference / Feature', name, subtitle: abbr, description: '', fields: [] };
  });
  return cards;
}
