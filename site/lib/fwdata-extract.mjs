import fs from 'node:fs';

const WANTED_CLASSES = new Set([
  'LangProject',
  'PhPhonData',
  'MoMorphData',
  'MoMorphType',
  'PartOfSpeech',
  'MoInflClass',
  'MoStemName',
  'MoInflAffixSlot',
  'MoInflAffixTemplate',
  'PhCode',
  'PhPhoneme',
  'PhNCSegments',
  'PhNCFeatures',
  'PhSimpleContextSeg',
  'PhSimpleContextNC',
  'PhSimpleContextBdry',
  'PhSequenceContext',
  'PhIterationContext',
  'PhSegRuleRHS',
  'PhRegularRule',
  'PhMetathesisRule',
  'PhEnvironment',
  'MoMorphAdhocProhib',
  'MoAlloAdhocProhib',
  'MoEndoCompound',
  'MoExoCompound',
  'FsClosedFeature',
  'FsSymFeatVal',
  'FsClosedValue',
  'FsFeatStruc',
  'CmPossibility',
  'MoStemAllomorph',
  'MoAffixAllomorph',
  'MoAffixProcess',
  'MoStemMsa',
  'MoInflAffMsa',
  'MoDerivAffMsa',
  'LexSense',
  'LexEntry',
]);

// Also capture unknown classes if their guid is explicitly referenced by the Guide.
const ADJACENCY_LABELS = {
  0: 'anywhere',
  1: 'somewhere to left',
  2: 'somewhere to right',
  3: 'adjacent to left',
  4: 'adjacent to right',
};

const AFFIX_MORPH_TYPES = new Set([
  'prefix',
  'suffix',
  'infix',
  'circumfix',
  'simulfix',
  'suprafix',
  'prefixing interfix',
  'suffixing interfix',
  'infixing interfix',
]);

// These are not affixes, but each still gets its own detail card.
const OTHER_CARD_MORPH_TYPES = new Set([
  'proclitic',
  'enclitic',
  'bound stem',
  'bound root',
  'discontiguous phrase',
  'phrase',
]);

export function isAffixEntry(morphType, lexemeFormClass) {
  return (
    AFFIX_MORPH_TYPES.has((morphType || '').toLowerCase()) ||
    lexemeFormClass === 'MoAffixAllomorph' ||
    lexemeFormClass === 'MoAffixProcess'
  );
}

export function hasOwnCard(morphType, lexemeFormClass) {
  return isAffixEntry(morphType, lexemeFormClass) || OTHER_CARD_MORPH_TYPES.has((morphType || '').toLowerCase());
}

function decodeXml(str) {
  if (!str) return '';
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function getAttr(tag, name) {
  const re = new RegExp(`\\b${name}="([^"]*)"`);
  const m = re.exec(tag);
  return m ? m[1] : '';
}

function getFirstSection(xml, tag) {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const start = xml.indexOf(open);
  if (start === -1) return '';
  const end = xml.indexOf(close, start + open.length);
  return end === -1 ? '' : xml.slice(start + open.length, end);
}

function getAllAUni(section) {
  if (!section) return {};
  const map = {};
  const re = /<AUni\s+ws="([^"]+)">([\s\S]*?)<\/AUni>/g;
  let m;
  while ((m = re.exec(section))) {
    map[m[1]] = decodeXml(m[2]).trim();
  }
  return map;
}

function pickString(map, preferred = []) {
  if (!map) return '';
  for (const ws of preferred) {
    if (map[ws]) return map[ws];
  }
  for (const k of Object.keys(map)) {
    if (map[k]) return map[k];
  }
  return '';
}

function getRunText(section) {
  if (!section) return '';
  const parts = [];
  const re = /<Run\b[^>]*>([\s\S]*?)<\/Run>/g;
  let m;
  while ((m = re.exec(section))) {
    parts.push(decodeXml(m[1]));
  }
  return parts.join('').trim();
}

function getUni(section) {
  const m = /<Uni>([\s\S]*?)<\/Uni>/.exec(section || '');
  return m ? decodeXml(m[1]).trim() : '';
}

function getObjSurList(section) {
  if (!section) return [];
  const out = [];
  const re = /<objsur\s+guid="([^"]+)"/g;
  let m;
  while ((m = re.exec(section))) {
    out.push(m[1].toLowerCase());
  }
  return out;
}

function getBoolVal(xml, tag) {
  const re = new RegExp(`<${tag}\\s+val="(True|False|true|false)"\\s*/>`);
  const m = re.exec(xml);
  return m ? m[1].toLowerCase() === 'true' : false;
}

function getIntVal(xml, tag, fallback = 0) {
  const re = new RegExp(`<${tag}\\s+val="(-?\\d+)"\\s*/>`);
  const m = re.exec(xml);
  return m ? parseInt(m[1], 10) : fallback;
}

function getDateVal(xml, tag) {
  const re = new RegExp(`<${tag}\\s+val="([^"]+)"\\s*/>`);
  const m = re.exec(xml);
  return m ? m[1] : '';
}

/**
 * Stream through a FieldWorks `.fwdata` XML file and invoke `onRecord(cls, guid, ownerGuid, xml)`
 * without loading the whole file into RAM.
 */
export async function streamFwdata(filePath, wantedClasses, extraGuids, onRecord) {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
  let buffer = '';

  for await (const chunk of stream) {
    buffer += chunk;
    let searchFrom = 0;

    while (true) {
      const start = buffer.indexOf('<rt ', searchFrom);
      if (start === -1) {
        // Keep trailing fragment that might start `<rt `
        buffer = buffer.slice(Math.max(0, buffer.length - 8));
        break;
      }
      const tagEnd = buffer.indexOf('>', start);
      if (tagEnd === -1) {
        buffer = buffer.slice(start);
        break;
      }
      const openTag = buffer.slice(start, tagEnd + 1);
      const isSelfClosing = openTag.endsWith('/>');
      let endIdx;
      if (isSelfClosing) {
        endIdx = tagEnd + 1;
      } else {
        const close = buffer.indexOf('</rt>', tagEnd + 1);
        if (close === -1) {
          buffer = buffer.slice(start);
          break;
        }
        endIdx = close + 5;
      }

      const cls = getAttr(openTag, 'class');
      const guid = getAttr(openTag, 'guid').toLowerCase();
      if (wantedClasses.has(cls) || (extraGuids && extraGuids.has(guid))) {
        const ownerGuid = getAttr(openTag, 'ownerguid').toLowerCase();
        const body = isSelfClosing ? '' : buffer.slice(tagEnd + 1, endIdx - 5);
        onRecord(cls, guid, ownerGuid, body);
      }

      searchFrom = endIdx;
    }
  }
}

function boundaryLabel(guid) {
  // Well-known FieldWorks LCM boundary GUIDs
  switch (guid) {
    case 'd7f713e5-e8cf-11d3-9764-00c04f186933':
      return '#';
    case 'd7f713e6-e8cf-11d3-9764-00c04f186933':
      return '+';
    default:
      return '#';
  }
}

/**
 * Extract structured grammar data from a `.fwdata` file in a streaming pass.
 */
export async function extractFwdata(filePath, options = {}) {
  const referencedGuids = new Set(
    (options.referencedGuids || []).map((g) => String(g).toLowerCase()),
  );

  const project = { vernacularWs: [], analysisWs: [], curVernWs: [], curAnalysisWs: [] };
  let phonRuleOrder = [];
  let adhocOrder = [];
  let compoundOrder = [];

  const morphTypes = new Map();
  const posMap = new Map();
  const inflClasses = new Map();
  const stemNames = new Map();
  const slots = new Map();
  const templates = new Map();
  const phCodes = new Map();
  const phonemes = new Map();
  const ncSegments = new Map();
  const ncFeatures = new Map();
  const ctxSegs = new Map();
  const ctxNCs = new Map();
  const ctxBdrys = new Map();
  const ctxSeqs = new Map();
  const ctxIters = new Map();
  const ruleRHS = new Map();
  const phonRules = new Map();
  const environments = new Map();
  const adhocRules = new Map();
  const compounds = new Map();
  const features = new Map();
  const featVals = new Map();
  const closedVals = new Map();
  const featStrucs = new Map();
  const possibilities = new Map();
  const allomorphs = new Map();
  const msas = new Map();
  const senses = new Map();
  const entries = new Map();
  const extraObjects = new Map();

  await streamFwdata(filePath, WANTED_CLASSES, referencedGuids, (cls, guid, owner, body) => {
    switch (cls) {
      case 'LangProject': {
        const a = getUni(getFirstSection(body, 'AnalysisWss'));
        const v = getUni(getFirstSection(body, 'VernWss'));
        const ca = getUni(getFirstSection(body, 'CurAnalysisWss'));
        const cv = getUni(getFirstSection(body, 'CurVernWss'));
        if (a) project.analysisWs = a.split(/\s+/).filter(Boolean);
        if (v) project.vernacularWs = v.split(/\s+/).filter(Boolean);
        if (ca) project.curAnalysisWs = ca.split(/\s+/).filter(Boolean);
        if (cv) project.curVernWs = cv.split(/\s+/).filter(Boolean);
        break;
      }
      case 'PhPhonData': {
        phonRuleOrder = getObjSurList(getFirstSection(body, 'PhonRules'));
        break;
      }
      case 'MoMorphData': {
        adhocOrder = getObjSurList(getFirstSection(body, 'AdhocCoProhibitions'));
        compoundOrder = getObjSurList(getFirstSection(body, 'CompoundRules'));
        break;
      }
      case 'MoMorphType': {
        morphTypes.set(guid, {
          guid,
          name: getAllAUni(getFirstSection(body, 'Name')),
          abbr: getAllAUni(getFirstSection(body, 'Abbreviation')),
          prefix: getUni(getFirstSection(body, 'Prefix')),
          postfix: getUni(getFirstSection(body, 'Postfix')),
        });
        break;
      }
      case 'PartOfSpeech': {
        posMap.set(guid, {
          guid,
          owner,
          name: getAllAUni(getFirstSection(body, 'Name')),
          abbr: getAllAUni(getFirstSection(body, 'Abbreviation')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          templates: getObjSurList(getFirstSection(body, 'AffixTemplates')),
          inflClasses: getObjSurList(getFirstSection(body, 'InflectionClasses')),
          stemNames: getObjSurList(getFirstSection(body, 'StemNames')),
          subPoss: getObjSurList(getFirstSection(body, 'SubPossibilities')),
        });
        break;
      }
      case 'MoInflClass': {
        inflClasses.set(guid, {
          guid,
          owner,
          name: getAllAUni(getFirstSection(body, 'Name')),
          abbr: getAllAUni(getFirstSection(body, 'Abbreviation')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          subclasses: getObjSurList(getFirstSection(body, 'Subclasses')),
        });
        break;
      }
      case 'MoStemName': {
        stemNames.set(guid, {
          guid,
          owner,
          name: getAllAUni(getFirstSection(body, 'Name')),
          abbr: getAllAUni(getFirstSection(body, 'Abbreviation')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          regions: getObjSurList(getFirstSection(body, 'Regions')),
        });
        break;
      }
      case 'MoInflAffixSlot': {
        slots.set(guid, {
          guid,
          owner,
          name: getAllAUni(getFirstSection(body, 'Name')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          optional: getBoolVal(body, 'Optional'),
        });
        break;
      }
      case 'MoInflAffixTemplate': {
        templates.set(guid, {
          guid,
          owner,
          name: getAllAUni(getFirstSection(body, 'Name')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          final: getBoolVal(body, 'Final'),
          disabled: getBoolVal(body, 'Disabled'),
          prefixSlots: getObjSurList(getFirstSection(body, 'PrefixSlots')),
          suffixSlots: getObjSurList(getFirstSection(body, 'SuffixSlots')),
        });
        break;
      }
      case 'PhCode': {
        phCodes.set(guid, {
          guid,
          owner,
          rep: getAllAUni(getFirstSection(body, 'Representation')),
        });
        break;
      }
      case 'PhPhoneme': {
        phonemes.set(guid, {
          guid,
          owner,
          name: getAllAUni(getFirstSection(body, 'Name')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          codes: getObjSurList(getFirstSection(body, 'Codes')),
        });
        break;
      }
      case 'PhNCSegments': {
        ncSegments.set(guid, {
          guid,
          kind: 'segments',
          name: getAllAUni(getFirstSection(body, 'Name')),
          abbr: getAllAUni(getFirstSection(body, 'Abbreviation')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          segments: getObjSurList(getFirstSection(body, 'Segments')),
        });
        break;
      }
      case 'PhNCFeatures': {
        ncFeatures.set(guid, {
          guid,
          kind: 'features',
          name: getAllAUni(getFirstSection(body, 'Name')),
          abbr: getAllAUni(getFirstSection(body, 'Abbreviation')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          features: getObjSurList(getFirstSection(body, 'Features')),
        });
        break;
      }
      case 'PhSimpleContextSeg': {
        ctxSegs.set(guid, getObjSurList(getFirstSection(body, 'FeatureStructure'))[0] || '');
        break;
      }
      case 'PhSimpleContextNC': {
        ctxNCs.set(guid, getObjSurList(getFirstSection(body, 'FeatureStructure'))[0] || '');
        break;
      }
      case 'PhSimpleContextBdry': {
        ctxBdrys.set(guid, getObjSurList(getFirstSection(body, 'FeatureStructure'))[0] || '');
        break;
      }
      case 'PhSequenceContext': {
        ctxSeqs.set(guid, getObjSurList(getFirstSection(body, 'Members')));
        break;
      }
      case 'PhIterationContext': {
        ctxIters.set(guid, {
          member: getObjSurList(getFirstSection(body, 'Member'))[0] || '',
          min: getIntVal(body, 'Minimum', 0),
          max: getIntVal(body, 'Maximum', -1),
        });
        break;
      }
      case 'PhSegRuleRHS': {
        ruleRHS.set(guid, {
          guid,
          owner,
          strucChange: getObjSurList(getFirstSection(body, 'StrucChange')),
          left: getObjSurList(getFirstSection(body, 'LeftContext'))[0] || '',
          right: getObjSurList(getFirstSection(body, 'RightContext'))[0] || '',
          reqPOS: getObjSurList(getFirstSection(body, 'ReqPOSes')),
        });
        break;
      }
      case 'PhRegularRule':
      case 'PhMetathesisRule': {
        phonRules.set(guid, {
          guid,
          cls,
          name: getAllAUni(getFirstSection(body, 'Name')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          direction: getIntVal(body, 'Direction', 0),
          disabled: getBoolVal(body, 'Disabled'),
          strucDesc: getObjSurList(getFirstSection(body, 'StrucDesc')),
          rhs: getObjSurList(getFirstSection(body, 'RightHandSides')),
        });
        break;
      }
      case 'PhEnvironment': {
        environments.set(guid, {
          guid,
          name: getAllAUni(getFirstSection(body, 'Name')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          rep: getRunText(getFirstSection(body, 'StringRepresentation')),
        });
        break;
      }
      case 'MoMorphAdhocProhib':
      case 'MoAlloAdhocProhib': {
        adhocRules.set(guid, {
          guid,
          cls,
          adjacency: getIntVal(body, 'Adjacency', 0),
          disabled: getBoolVal(body, 'Disabled'),
          first: getObjSurList(
            getFirstSection(body, cls === 'MoAlloAdhocProhib' ? 'FirstAllomorph' : 'FirstMorpheme'),
          )[0] || '',
          rest: getObjSurList(
            getFirstSection(body, cls === 'MoAlloAdhocProhib' ? 'RestOfAllos' : 'RestOfMorphs'),
          ),
        });
        break;
      }
      case 'MoEndoCompound':
      case 'MoExoCompound': {
        compounds.set(guid, {
          guid,
          cls,
          name: getAllAUni(getFirstSection(body, 'Name')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          disabled: getBoolVal(body, 'Disabled'),
          headLast: getBoolVal(body, 'HeadLast'),
          leftMsa: getObjSurList(getFirstSection(body, 'LeftMsa'))[0] || '',
          rightMsa: getObjSurList(getFirstSection(body, 'RightMsa'))[0] || '',
          overridingMsa: getObjSurList(getFirstSection(body, 'OverridingMsa'))[0] || '',
        });
        break;
      }
      case 'FsClosedFeature': {
        features.set(guid, {
          guid,
          name: getAllAUni(getFirstSection(body, 'Name')),
          abbr: getAllAUni(getFirstSection(body, 'Abbreviation')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
          values: getObjSurList(getFirstSection(body, 'Values')),
        });
        break;
      }
      case 'FsSymFeatVal': {
        featVals.set(guid, {
          guid,
          name: getAllAUni(getFirstSection(body, 'Name')),
          abbr: getAllAUni(getFirstSection(body, 'Abbreviation')),
        });
        break;
      }
      case 'FsClosedValue': {
        closedVals.set(guid, {
          guid,
          feature: getObjSurList(getFirstSection(body, 'Feature'))[0] || '',
          value: getObjSurList(getFirstSection(body, 'Value'))[0] || '',
        });
        break;
      }
      case 'FsFeatStruc': {
        featStrucs.set(guid, getObjSurList(getFirstSection(body, 'FeatureSpecs')));
        break;
      }
      case 'CmPossibility': {
        possibilities.set(guid, {
          guid,
          owner,
          name: getAllAUni(getFirstSection(body, 'Name')),
          abbr: getAllAUni(getFirstSection(body, 'Abbreviation')),
          desc: getAllAUni(getFirstSection(body, 'Description')),
        });
        break;
      }
      case 'MoStemAllomorph':
      case 'MoAffixAllomorph':
      case 'MoAffixProcess': {
        allomorphs.set(guid, {
          guid,
          cls,
          owner,
          form: getAllAUni(getFirstSection(body, 'Form')),
          morphType: getObjSurList(getFirstSection(body, 'MorphType'))[0] || '',
          isAbstract: getBoolVal(body, 'IsAbstract'),
          environments: getObjSurList(getFirstSection(body, 'PhoneEnv')),
        });
        break;
      }
      case 'MoStemMsa':
      case 'MoInflAffMsa':
      case 'MoDerivAffMsa': {
        msas.set(guid, {
          guid,
          cls,
          owner,
          pos: getObjSurList(getFirstSection(body, 'PartOfSpeech'))[0] || '',
          fromPos: getObjSurList(getFirstSection(body, 'FromPartOfSpeech'))[0] || '',
          toPos: getObjSurList(getFirstSection(body, 'ToPartOfSpeech'))[0] || '',
          inflClass: getObjSurList(getFirstSection(body, 'InflectionClass'))[0] || '',
          slots: getObjSurList(getFirstSection(body, 'Slots')),
          inflFeats: getObjSurList(getFirstSection(body, 'InflFeats'))[0] || '',
          excFeats: getObjSurList(getFirstSection(body, 'ExceptionFeatures')),
        });
        break;
      }
      case 'LexSense': {
        senses.set(guid, {
          guid,
          owner,
          gloss: getAllAUni(getFirstSection(body, 'Gloss')),
          msa: getObjSurList(getFirstSection(body, 'MorphoSyntaxAnalysis'))[0] || '',
        });
        break;
      }
      case 'LexEntry': {
        entries.set(guid, {
          guid,
          lexemeForm: getObjSurList(getFirstSection(body, 'LexemeForm'))[0] || '',
          altForms: getObjSurList(getFirstSection(body, 'AlternateForms')),
          msas: getObjSurList(getFirstSection(body, 'MorphoSyntaxAnalyses')),
          senses: getObjSurList(getFirstSection(body, 'Senses')),
          doNotUse: getBoolVal(body, 'DoNotUseForParsing'),
          homograph: getIntVal(body, 'HomographNumber', 0),
          modified: getDateVal(body, 'DateModified'),
        });
        break;
      }
      default: {
        if (referencedGuids.has(guid)) {
          extraObjects.set(guid, {
            guid,
            cls,
            name: getAllAUni(getFirstSection(body, 'Name')),
            abbr: getAllAUni(getFirstSection(body, 'Abbreviation')),
            desc: getAllAUni(getFirstSection(body, 'Description')),
          });
        }
      }
    }
  });

  const vernWs = project.curVernWs.length ? project.curVernWs : project.vernacularWs;
  const analWs = project.curAnalysisWs.length ? project.curAnalysisWs : project.analysisWs;

  const pickVern = (m) => pickString(m, vernWs);
  const pickAnal = (m) => pickString(m, analWs.concat(['en']));

  const getMorphTypeName = (mtGuid) => {
    const mt = morphTypes.get(mtGuid);
    return mt ? pickAnal(mt.name) || pickAnal(mt.abbr) || 'stem' : '';
  };

  const getPosLabel = (posGuid) => {
    const p = posMap.get(posGuid);
    return p ? pickAnal(p.name) || pickAnal(p.abbr) : '';
  };

  const getPosAbbr = (posGuid) => {
    const p = posMap.get(posGuid);
    return p ? pickAnal(p.abbr) || pickAnal(p.name) : '';
  };

  const getPhonemeLabel = (phGuid) => {
    const ph = phonemes.get(phGuid);
    if (!ph) return '?';
    for (const cGuid of ph.codes) {
      const code = phCodes.get(cGuid);
      const rep = code ? pickVern(code.rep) : '';
      if (rep) return rep;
    }
    return pickVern(ph.name) || pickAnal(ph.name) || '?';
  };

  const getNCLabel = (ncGuid) => {
    const seg = ncSegments.get(ncGuid);
    if (seg) return `[${pickAnal(seg.abbr) || pickAnal(seg.name) || 'NC'}]`;
    const feat = ncFeatures.get(ncGuid);
    if (feat) {
      const label = pickAnal(feat.abbr) || pickAnal(feat.name) || '';
      if (label && !/^change-[0-9a-f]{16,}$/i.test(label)) return `[${label}]`;
      const fDesc = feat.features.map(formatFeatStruc).filter(Boolean).join('; ');
      return `[${fDesc || 'NC'}]`;
    }
    return '[NC]';
  };

  const formatFeatStruc = (fsGuid) => {
    const specIds = featStrucs.get(fsGuid);
    if (!specIds || !specIds.length) return '';
    const parts = [];
    for (const sid of specIds) {
      const cv = closedVals.get(sid);
      if (!cv) continue;
      const f = features.get(cv.feature);
      const v = featVals.get(cv.value);
      const fn = f ? pickAnal(f.abbr) || pickAnal(f.name) : '';
      const vn = v ? pickAnal(v.abbr) || pickAnal(v.name) : '';
      if (fn && vn) parts.push(`${fn}=${vn}`);
      else if (vn) parts.push(vn);
    }
    return parts.join(', ');
  };

  const formatContext = (guid, depth = 0) => {
    if (!guid || depth > 5) return '';
    if (ctxSegs.has(guid)) return getPhonemeLabel(ctxSegs.get(guid));
    if (ctxNCs.has(guid)) return getNCLabel(ctxNCs.get(guid));
    if (ctxBdrys.has(guid)) return boundaryLabel(ctxBdrys.get(guid));
    if (ctxSeqs.has(guid)) {
      return ctxSeqs
        .get(guid)
        .map((m) => formatContext(m, depth + 1))
        .filter(Boolean)
        .join(' ');
    }
    if (ctxIters.has(guid)) {
      const it = ctxIters.get(guid);
      const inner = formatContext(it.member, depth + 1);
      if (it.min === 0 && it.max === 1) return `(${inner})`;
      if (it.min === 0 && it.max < 0) return `${inner}*`;
      if (it.min === 1 && it.max < 0) return `${inner}+`;
      return `${inner}{${it.min},${it.max < 0 ? '' : it.max}}`;
    }
    return '';
  };

  const formatPhonRuleNotation = (r) => {
    const lhs = r.strucDesc.map((id) => formatContext(id)).filter(Boolean).join(' ') || '∅';
    if (!r.rhs.length) return `${lhs} → ∅`;
    const subrules = r.rhs.map((rhsId) => {
      const rhs = ruleRHS.get(rhsId);
      if (!rhs) return '';
      const chg = rhs.strucChange.map((id) => formatContext(id)).filter(Boolean).join(' ') || '∅';
      const left = formatContext(rhs.left);
      const right = formatContext(rhs.right);
      const env = left || right ? ` / ${left} _ ${right}`.replace(/\s+/g, ' ').trim() : '';
      return env ? `${chg} ${env}` : chg;
    }).filter(Boolean);
    return `${lhs} → ${subrules.join(' ; ')}`;
  };

  const formatEntrySummary = (entryGuid) => {
    const e = entries.get(entryGuid);
    if (!e) return null;
    const lexForm = allomorphs.get(e.lexemeForm);
    const form = lexForm ? pickVern(lexForm.form) : '';
    const morphType = lexForm ? getMorphTypeName(lexForm.morphType) : 'stem';
    const glosses = e.senses
      .map((sg) => senses.get(sg))
      .filter(Boolean)
      .map((s) => pickAnal(s.gloss))
      .filter(Boolean);
    const posIds = [...new Set(e.msas.map((mg) => msas.get(mg)?.pos).filter(Boolean))];
    const pos = posIds.map(getPosLabel).filter(Boolean).join(', ');
    const posAbbr = posIds.map(getPosAbbr).filter(Boolean).join(', ');
    return {
      form: form || '(unnamed)',
      gloss: glosses[0] || '',
      allGlosses: glosses,
      pos,
      posAbbr,
      morphType: morphType || 'stem',
      isAffix: isAffixEntry(morphType, lexForm?.cls),
      ownCard: hasOwnCard(morphType, lexForm?.cls),
    };
  };

  // Resolve ordered phonological rules
  const orderedRuleGuids = [
    ...phonRuleOrder.filter((g) => phonRules.has(g)),
    ...[...phonRules.keys()].filter((g) => !phonRuleOrder.includes(g)),
  ];
  const phonRuleList = orderedRuleGuids.map((guid, idx) => {
    const r = phonRules.get(guid);
    const notation = formatPhonRuleNotation(r);
    const subrules = r.rhs
      .map((rhsId) => {
        const rhs = ruleRHS.get(rhsId);
        if (!rhs) return null;
        return {
          change: rhs.strucChange.map((id) => formatContext(id)).filter(Boolean).join(' ') || '∅',
          left: formatContext(rhs.left),
          right: formatContext(rhs.right),
          reqPOS: rhs.reqPOS.map(getPosLabel).filter(Boolean),
        };
      })
      .filter(Boolean);
    return {
      guid,
      order: idx + 1,
      kind: r.cls === 'PhMetathesisRule' ? 'metathesis' : 'rewrite',
      name: pickAnal(r.name) || `Rule ${idx + 1}`,
      description: pickAnal(r.desc),
      direction: r.direction === 1 ? 'R→L' : 'L→R',
      disabled: r.disabled,
      notation,
      subrules,
    };
  });

  // Resolve natural classes
  const naturalClassList = [];
  for (const nc of ncSegments.values()) {
    naturalClassList.push({
      guid: nc.guid,
      kind: 'segments',
      name: pickAnal(nc.name) || pickAnal(nc.abbr) || 'NC',
      abbreviation: pickAnal(nc.abbr),
      description: pickAnal(nc.desc),
      segments: nc.segments.map(getPhonemeLabel),
    });
  }
  for (const nc of ncFeatures.values()) {
    naturalClassList.push({
      guid: nc.guid,
      kind: 'features',
      name: pickAnal(nc.name) || pickAnal(nc.abbr) || 'NC',
      abbreviation: pickAnal(nc.abbr),
      description: pickAnal(nc.desc),
      features: nc.features.map(formatFeatStruc).filter(Boolean),
    });
  }
  naturalClassList.sort((a, b) => a.name.localeCompare(b.name));

  // Resolve phonemes
  const phonemeList = [...phonemes.values()]
    .map((ph) => ({
      guid: ph.guid,
      symbol: getPhonemeLabel(ph.guid),
      name: pickVern(ph.name) || pickAnal(ph.name),
      codes: ph.codes.map((c) => pickVern(phCodes.get(c)?.rep)).filter(Boolean),
    }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));

  // Resolve templates
  const templateList = [...templates.values()]
    .map((t) => {
      const resolveSlot = (sg) => {
        const s = slots.get(sg);
        if (!s) return null;
        return {
          guid: sg,
          name: pickAnal(s.name) || 'slot',
          optional: s.optional,
        };
      };
      return {
        guid: t.guid,
        name: pickAnal(t.name) || 'Template',
        description: pickAnal(t.desc),
        pos: getPosLabel(t.owner),
        posGuid: t.owner,
        final: t.final,
        disabled: t.disabled,
        prefixSlots: t.prefixSlots.map(resolveSlot).filter(Boolean),
        suffixSlots: t.suffixSlots.map(resolveSlot).filter(Boolean),
      };
    })
    .sort((a, b) => a.pos.localeCompare(b.pos) || a.name.localeCompare(b.name));

  // Resolve inflection classes
  const inflClassList = [...inflClasses.values()]
    .map((ic) => ({
      guid: ic.guid,
      name: pickAnal(ic.name) || pickAnal(ic.abbr) || 'Class',
      abbreviation: pickAnal(ic.abbr),
      description: pickAnal(ic.desc),
      pos: getPosLabel(ic.owner) || getPosLabel(inflClasses.get(ic.owner)?.owner || ''),
    }))
    .sort((a, b) => a.pos.localeCompare(b.pos) || a.name.localeCompare(b.name));

  // Resolve ad hoc prohibitions
  const describeAdhocMember = (guid) => {
    if (entries.has(guid)) {
      const s = formatEntrySummary(guid);
      return { guid, label: s.form, gloss: s.gloss, kind: 'entry' };
    }
    if (allomorphs.has(guid)) {
      const a = allomorphs.get(guid);
      const ownerSum = entries.has(a.owner) ? formatEntrySummary(a.owner) : null;
      return { guid, label: pickVern(a.form) || ownerSum?.form || guid.slice(0, 8), gloss: ownerSum?.gloss || '', kind: 'allomorph' };
    }
    if (msas.has(guid)) {
      const m = msas.get(guid);
      const ownerSum = entries.has(m.owner) ? formatEntrySummary(m.owner) : null;
      return { guid: m.owner || guid, label: ownerSum?.form || guid.slice(0, 8), gloss: ownerSum?.gloss || '', kind: 'msa' };
    }
    return { guid, label: guid.slice(0, 8), gloss: '', kind: 'ref' };
  };

  const orderedAdhocGuids = [
    ...adhocOrder.filter((g) => adhocRules.has(g)),
    ...[...adhocRules.keys()].filter((g) => !adhocOrder.includes(g)),
  ];
  const adhocList = orderedAdhocGuids.map((guid) => {
    const r = adhocRules.get(guid);
    return {
      guid,
      kind: r.cls === 'MoAlloAdhocProhib' ? 'allomorph' : 'morpheme',
      adjacency: ADJACENCY_LABELS[r.adjacency] || `mode-${r.adjacency}`,
      disabled: r.disabled,
      first: describeAdhocMember(r.first),
      rest: r.rest.map(describeAdhocMember),
    };
  });

  // Resolve stem names
  const stemNameList = [...stemNames.values()]
    .map((sn) => ({
      guid: sn.guid,
      name: pickAnal(sn.name) || 'Stem name',
      pos: getPosLabel(sn.owner),
      regions: sn.regions.map(formatFeatStruc).filter(Boolean),
    }))
    .sort((a, b) => a.pos.localeCompare(b.pos) || a.name.localeCompare(b.name));

  // Resolve compounds
  const orderedCompoundGuids = [
    ...compoundOrder.filter((g) => compounds.has(g)),
    ...[...compounds.keys()].filter((g) => !compoundOrder.includes(g)),
  ];
  const compoundList = orderedCompoundGuids.map((guid) => {
    const c = compounds.get(guid);
    const lPos = getPosLabel(msas.get(c.leftMsa)?.pos || '');
    const rPos = getPosLabel(msas.get(c.rightMsa)?.pos || '');
    const oPos = getPosLabel(msas.get(c.overridingMsa)?.pos || '');
    return {
      guid,
      kind: c.cls === 'MoExoCompound' ? 'exocentric' : 'endocentric',
      name: pickAnal(c.name) || `${lPos || '?'} + ${rPos || '?'}`,
      description: pickAnal(c.desc),
      headLast: c.headLast,
      disabled: c.disabled,
      leftPos: lPos,
      rightPos: rPos,
      resultPos: oPos,
    };
  });

  // Resolve POS list
  const posList = [...posMap.values()]
    .map((p) => ({
      guid: p.guid,
      name: pickAnal(p.name) || pickAnal(p.abbr) || 'POS',
      abbreviation: pickAnal(p.abbr),
      templateCount: p.templates.length,
      inflClassCount: p.inflClasses.length,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // Build compact lexicon.json AND morph-index.json (for fast Try-a-Word GUID resolution)
  const lexiconRows = [];
  const morphForms = {};
  const morphMsas = {};
  let affixCount = 0;

  for (const e of entries.values()) {
    const sum = formatEntrySummary(e.guid);
    if (!sum) continue;
    if (sum.isAffix) affixCount++;
    lexiconRows.push([e.guid, sum.form, sum.gloss, sum.posAbbr || sum.pos, sum.morphType]);

    // Compact index: map formGuid -> entryGuid (or [entryGuid, altText] when spelling differs from lexeme form)
    const formIds = [e.lexemeForm, ...e.altForms].filter(Boolean);
    for (const fg of formIds) {
      const a = allomorphs.get(fg);
      if (!a) continue;
      const aText = pickVern(a.form);
      morphForms[fg] = aText && aText !== sum.form ? [e.guid, aText] : e.guid;
    }
    for (const mg of e.msas) {
      const m = msas.get(mg);
      if (!m) continue;
      const slotName = m.slots.length ? pickAnal(slots.get(m.slots[0])?.name) : '';
      morphMsas[mg] = [getPosAbbr(m.pos) || getPosLabel(m.pos), slotName, m.cls.replace(/^Mo/, '').replace(/Msa$/, '').toLowerCase()];
    }
  }
  lexiconRows.sort((a, b) => a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]));

  // Build rich objects.json covering:
  // - every Guide-referenced GUID
  // - every rule, template, slot, inflClass, natural class, POS, stem name, ad hoc rule, compound, environment, feature
  // - every affix LexEntry
  const objects = {};

  const addObject = (guid, card) => {
    if (guid && card) objects[guid] = card;
  };

  for (const r of phonRuleList) {
    addObject(r.guid, {
      guid: r.guid,
      kind: 'Phonological Rule',
      name: r.name,
      subtitle: `${r.direction} · #${r.order}${r.disabled ? ' · disabled' : ''}`,
      description: r.description,
      notation: r.notation,
      fields: [
        ['Kind', r.kind],
        ['Direction', r.direction],
        ['Order', String(r.order)],
        ...(r.disabled ? [['Status', 'Disabled']] : []),
      ],
    });
  }

  for (const t of templateList) {
    addObject(t.guid, {
      guid: t.guid,
      kind: 'Affix Template',
      name: t.name,
      subtitle: [t.pos, t.final ? 'final' : 'non-final', t.disabled ? 'disabled' : ''].filter(Boolean).join(' · '),
      description: t.description,
      fields: [
        ...(t.pos ? [['Part of speech', t.pos]] : []),
        ['Prefix slots', t.prefixSlots.map((s) => `${s.name}${s.optional ? '?' : ''}`).join(' + ') || 'none'],
        ['Suffix slots', t.suffixSlots.map((s) => `${s.name}${s.optional ? '?' : ''}`).join(' + ') || 'none'],
      ],
    });
  }

  for (const s of slots.values()) {
    addObject(s.guid, {
      guid: s.guid,
      kind: 'Affix Slot',
      name: pickAnal(s.name) || 'Slot',
      subtitle: s.optional ? 'optional' : 'obligatory',
      description: pickAnal(s.desc),
      fields: [['Optional', s.optional ? 'Yes' : 'No']],
    });
  }

  for (const ic of inflClassList) {
    addObject(ic.guid, {
      guid: ic.guid,
      kind: 'Inflection Class',
      name: ic.name,
      subtitle: [ic.abbreviation, ic.pos].filter(Boolean).join(' · '),
      description: ic.description,
      fields: [
        ...(ic.pos ? [['Part of speech', ic.pos]] : []),
        ...(ic.abbreviation ? [['Abbreviation', ic.abbreviation]] : []),
      ],
    });
  }

  for (const nc of naturalClassList) {
    addObject(nc.guid, {
      guid: nc.guid,
      kind: 'Natural Class',
      name: nc.name,
      subtitle: nc.abbreviation || nc.kind,
      description: nc.description,
      fields: nc.segments
        ? [['Segments', nc.segments.join(', ')]]
        : [['Features', (nc.features || []).join('; ')]],
    });
  }

  for (const p of posMap.values()) {
    addObject(p.guid, {
      guid: p.guid,
      kind: 'Part of Speech',
      name: pickAnal(p.name) || 'POS',
      subtitle: pickAnal(p.abbr),
      description: pickAnal(p.desc),
      fields: [
        ['Templates', String(p.templates.length)],
        ['Inflection classes', String(p.inflClasses.length)],
        ['Stem names', String(p.stemNames.length)],
      ],
    });
  }

  for (const sn of stemNameList) {
    addObject(sn.guid, {
      guid: sn.guid,
      kind: 'Stem Name',
      name: sn.name,
      subtitle: sn.pos,
      description: '',
      fields: [
        ...(sn.pos ? [['Part of speech', sn.pos]] : []),
        ...(sn.regions.length ? [['Regions', sn.regions.join('; ')]] : []),
      ],
    });
  }

  for (const ah of adhocList) {
    const restText = ah.rest.map((x) => `${x.label}${x.gloss ? ` (${x.gloss})` : ''}`).join(', ');
    addObject(ah.guid, {
      guid: ah.guid,
      kind: 'Ad Hoc Prohibition',
      name: `${ah.first.label} ↛ ${ah.rest.map((x) => x.label).join(', ')}`,
      subtitle: `${ah.kind} · ${ah.adjacency}${ah.disabled ? ' · disabled' : ''}`,
      description: '',
      fields: [
        ['First', `${ah.first.label}${ah.first.gloss ? ` — ${ah.first.gloss}` : ''}`],
        ['Blocked with', restText],
        ['Adjacency', ah.adjacency],
      ],
    });
  }

  for (const c of compoundList) {
    addObject(c.guid, {
      guid: c.guid,
      kind: 'Compound Rule',
      name: c.name,
      subtitle: `${c.kind} · ${c.headLast ? 'head-last' : 'head-first'}`,
      description: c.description,
      fields: [
        ['Left POS', c.leftPos || 'any'],
        ['Right POS', c.rightPos || 'any'],
        ['Result POS', c.resultPos || 'inherited'],
      ],
    });
  }

  for (const env of environments.values()) {
    addObject(env.guid, {
      guid: env.guid,
      kind: 'Environment',
      name: pickAnal(env.name) || env.rep || 'Environment',
      subtitle: env.rep,
      description: pickAnal(env.desc),
      notation: env.rep,
      fields: env.rep ? [['Pattern', env.rep]] : [],
    });
  }

  for (const f of features.values()) {
    const vals = f.values
      .map((vg) => {
        const v = featVals.get(vg);
        return v ? pickAnal(v.abbr) || pickAnal(v.name) : '';
      })
      .filter(Boolean);
    addObject(f.guid, {
      guid: f.guid,
      kind: 'Feature',
      name: pickAnal(f.name) || pickAnal(f.abbr) || 'Feature',
      subtitle: pickAnal(f.abbr),
      description: pickAnal(f.desc),
      fields: vals.length ? [['Values', vals.join(', ')]] : [],
    });
  }

  const addEntryCard = (entryGuid) => {
    const e = entries.get(entryGuid);
    if (!e) return;
    const sum = formatEntrySummary(entryGuid);
    const alts = e.altForms
      .map((fg) => allomorphs.get(fg))
      .filter(Boolean)
      .map((a) => {
        const envStr = a.environments.map((eg) => environments.get(eg)?.rep).filter(Boolean).join(', ');
        return `${pickVern(a.form)}${envStr ? ` (${envStr})` : ''}`;
      })
      .filter(Boolean);
    const slotNames = [
      ...new Set(
        e.msas
          .flatMap((mg) => msas.get(mg)?.slots || [])
          .map((sg) => pickAnal(slots.get(sg)?.name))
          .filter(Boolean),
      ),
    ];
    addObject(entryGuid, {
      guid: entryGuid,
      kind: sum.isAffix ? 'Affix Entry' : 'Lexical Entry',
      name: sum.form,
      subtitle: [sum.morphType, sum.pos].filter(Boolean).join(' · '),
      description: sum.allGlosses.join('; '),
      fields: [
        ['Morph type', sum.morphType],
        ...(sum.pos ? [['Part of speech', sum.pos]] : []),
        ...(sum.allGlosses.length ? [['Gloss', sum.allGlosses.join('; ')]] : []),
        ...(alts.length ? [['Allomorphs', alts.join(', ')]] : []),
        ...(slotNames.length ? [['Slots', slotNames.join(', ')]] : []),
        ...(e.doNotUse ? [['Parsing', 'Excluded (DoNotUseForParsing)']] : []),
      ],
    });
  };

  // Add affixes, clitics, bound stems and phrases + any Guide-referenced entries
  for (const e of entries.values()) {
    const sum = formatEntrySummary(e.guid);
    if ((sum && sum.ownCard) || referencedGuids.has(e.guid)) {
      addEntryCard(e.guid);
    }
  }

  // Add Guide-referenced allomorphs (e.g. MoAffixProcess!)
  for (const g of referencedGuids) {
    if (objects[g]) continue;
    if (allomorphs.has(g)) {
      const a = allomorphs.get(g);
      const ownerSum = entries.has(a.owner) ? formatEntrySummary(a.owner) : null;
      addObject(g, {
        guid: g,
        kind: a.cls === 'MoAffixProcess' ? 'Affix Process' : 'Allomorph',
        name: pickVern(a.form) || ownerSum?.form || g.slice(0, 8),
        subtitle: [getMorphTypeName(a.morphType), ownerSum?.gloss].filter(Boolean).join(' · '),
        description: ownerSum?.allGlosses?.join('; ') || '',
        fields: [
          ...(ownerSum?.form ? [['Entry', ownerSum.form]] : []),
          ...(ownerSum?.pos ? [['Part of speech', ownerSum.pos]] : []),
          ...(a.environments.length
            ? [['Environments', a.environments.map((eg) => environments.get(eg)?.rep).filter(Boolean).join(', ')]]
            : []),
        ],
      });
    } else if (possibilities.has(g)) {
      const p = possibilities.get(g);
      addObject(g, {
        guid: g,
        kind: 'Reference / Feature',
        name: pickAnal(p.name) || pickAnal(p.abbr) || g.slice(0, 8),
        subtitle: pickAnal(p.abbr),
        description: pickAnal(p.desc),
        fields: [],
      });
    } else if (extraObjects.has(g)) {
      const x = extraObjects.get(g);
      addObject(g, {
        guid: g,
        kind: x.cls,
        name: pickAnal(x.name) || pickAnal(x.abbr) || g.slice(0, 8),
        subtitle: pickAnal(x.abbr),
        description: pickAnal(x.desc),
        fields: [],
      });
    }
  }

  const summary = {
    vernacularWs: vernWs,
    analysisWs: analWs,
    entries: entries.size,
    stems: entries.size - affixCount,
    affixes: affixCount,
    phonRules: phonRuleList.length,
    templates: templateList.length,
    inflClasses: inflClassList.length,
    adHocRules: adhocList.length,
    naturalClasses: naturalClassList.length,
    phonemes: phonemeList.length,
    stemNames: stemNameList.length,
    compounds: compoundList.length,
    partsOfSpeech: posList.length,
  };

  return {
    summary,
    rules: {
      phonRules: phonRuleList,
      templates: templateList,
      inflClasses: inflClassList,
      adHocRules: adhocList,
      naturalClasses: naturalClassList,
      stemNames: stemNameList,
      compounds: compoundList,
      partsOfSpeech: posList,
      phonemes: phonemeList,
    },
    lexicon: {
      cols: ['g', 'f', 'gl', 'p', 't'],
      rows: lexiconRows,
    },
    morphIndex: {
      f: morphForms,
      m: morphMsas,
    },
    objects,
  };
}
