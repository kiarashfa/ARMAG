#!/usr/bin/env node
/**
 * `npm run check:notices` — the counts in THIRD_PARTY.md must match the content.
 *
 * The notice states how many images, references and identifiers come from each
 * third party. Hand-kept figures drift as content is added, so every one of
 * them is recounted here and the build fails on a difference.
 *
 *   node scripts/integrity/third-party.mjs            # check
 *   node scripts/integrity/third-party.mjs --write    # rewrite the figures
 *
 * Only the figures are rewritten; the wording is the file's own. A photo source
 * or licence with no name below fails in both modes, so that nothing new is
 * published without being listed.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const NOTICE = 'THIRD_PARTY.md';

/** Where a photograph can come from. Commons has its own row, with no count. */
const SOURCES = [
  { name: 'Wikimedia Commons', match: /^https?:\/\/commons\.wikimedia\.org\// },
  {
    name: 'DVIDS',
    match: /^https?:\/\/(www\.)?dvidshub\.net\//,
    row: '| [DVIDS](',
    url: 'https://www.dvidshub.net',
  },
  {
    name: 'the Smithsonian',
    match: /^https?:\/\/(([a-z]+\.)?si\.edu\/|n2t\.net\/ark:\/65665\/)/,
    row: '| Smithsonian Open Access',
  },
  {
    name: 'Flickr',
    match: /^https?:\/\/(www\.)?flickr\.com\//,
    row: '| [Flickr](',
    url: 'https://www.flickr.com',
  },
  {
    name: 'DigitaltMuseum',
    match: /^https?:\/\/(www\.)?digitaltmuseum\.(org|se|no)\//,
    row: '| [DigitaltMuseum](',
    url: 'https://digitaltmuseum.org',
  },
  {
    name: 'The Metropolitan Museum of Art',
    match: /^https?:\/\/(www\.)?metmuseum\.org\//,
    row: '| [The Metropolitan Museum of Art](',
    url: 'https://www.metmuseum.org',
  },
];

/** A picture reproduced from a printed book, credited on the picture by book. */
const BOOKS = {
  name: 'reference books',
  row: '| Reference books (pictures)',
};

/** Licence rows, in table order. `versions` breaks the row down by version. */
const LICENCES = [
  { type: 'cc-by-sa', label: 'CC BY-SA', versions: true },
  { type: 'cc-by', label: 'CC BY', versions: true },
  { type: 'cc0', label: 'CC0' },
  { type: 'public-domain', label: 'Public domain' },
  { type: 'gfdl', label: 'GFDL' },
  { type: 'ogl', label: 'Open Government Licence' },
  { type: 'licence-ouverte', label: 'Licence Ouverte' },
  { type: 'cc-by-nc', label: 'CC BY-NC', versions: true },
  { type: 'fair-use-editorial', label: 'Copyrighted, reproduced for reference' },
];

const LISTED_REFERENCES = [
  'wikipedia',
  'standards-body',
  'manufacturer-spec',
  'military-manual',
  'periodical',
  'book',
  'web',
];
/** Covered elsewhere in the notice: image pages under Media, ids under Wikidata. */
const UNCOUNTED_REFERENCES = ['commons', 'wikidata'];

const bump = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const number = (n) => n.toLocaleString('en-US');
const list = (items) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? '');

/** Every `{ src, credit }` object in a record, however deeply it sits. */
function* images(value) {
  if (!value || typeof value !== 'object') return;
  if (value.src && (value.credit?.sourceUrl || value.credit?.book)) yield value;
  for (const child of Object.values(value)) yield* images(child);
}

/** The figures the notice states, from the parsed content records. */
export function tally(records) {
  const counts = {
    photos: new Map(),
    licences: new Map(),
    marks: { total: 0, commons: 0, wikipedia: 0, maker: 0 },
    references: new Map(),
    wikidata: 0,
    problems: [],
  };
  for (const record of records) {
    if (record.wikidataId) counts.wikidata += 1;
    for (const reference of record.references ?? []) bump(counts.references, reference.type);
    for (const { src, credit } of images(record)) {
      if (credit.licenseType === 'trademark-nominative-use') {
        counts.marks.total += 1;
        const host = new URL(credit.sourceUrl).hostname;
        if (host === 'commons.wikimedia.org') counts.marks.commons += 1;
        else if (host.endsWith('.wikipedia.org')) counts.marks.wikipedia += 1;
        else counts.marks.maker += 1;
        continue;
      }
      const source = credit.book ? BOOKS : SOURCES.find((s) => s.match.test(credit.sourceUrl));
      const licence = LICENCES.find((l) => l.type === credit.licenseType);
      if (!source) counts.problems.push(`${src}: unlisted photo source ${credit.sourceUrl}`);
      if (!licence) counts.problems.push(`${src}: unlisted licence ${credit.licenseType}`);
      if (!source || !licence) continue;
      bump(counts.photos, source.name);
      if (!counts.licences.has(licence.type)) counts.licences.set(licence.type, new Map());
      const version = licence.versions
        ? (/^\d\.\d/.exec(credit.licenseVersion ?? '')?.[0] ?? '')
        : '';
      bump(counts.licences.get(licence.type), version);
    }
  }
  for (const type of counts.references.keys()) {
    if (![...LISTED_REFERENCES, ...UNCOUNTED_REFERENCES].includes(type)) {
      counts.problems.push(`reference type "${type}" is not listed in ${NOTICE}`);
    }
  }
  return counts;
}

function licenceRows(licences) {
  return LICENCES.filter((l) => licences.has(l.type)).map(({ type, label, versions }) => {
    const byVersion = licences.get(type);
    const total = [...byVersion.values()].reduce((a, b) => a + b, 0);
    if (!versions) return `| ${label} | ${number(total)} |`;
    // Newest first, with the unrecorded ones last ('' sorts below any digit).
    const detail = [...byVersion]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([v, n]) => `${v || 'version not recorded'}: ${number(n)}`);
    return `| ${label} (${detail.join(', ')}) | ${number(total)} |`;
  });
}

/** `markdown` with every figure brought up to date, plus anything it cannot place. */
export function update(markdown, counts) {
  const problems = [...counts.problems];
  let text = markdown;
  const set = (what, pattern, replacement) => {
    if (!pattern.test(text)) problems.push(`${NOTICE} no longer has the ${what}`);
    else text = text.replace(pattern, replacement);
  };
  const references = (type) => number(counts.references.get(type) ?? 0);
  const { marks, photos } = counts;
  const photoTotal = [...photos.values()].reduce((a, b) => a + b, 0);

  set(
    'Wikipedia reference count',
    /(permanent revision link \()[\d,]+(?= references\))/,
    `$1${references('wikipedia')}`,
  );
  set('Wikidata entry count', /[\d,]+(?= entries carry an identifier)/, number(counts.wikidata));
  set(
    'standards reference count',
    /(cited per figure \()[\d,]+(?= references\))/,
    `$1${references('standards-body')}`,
  );
  set(
    'other reference counts',
    /\([\d,]+ manufacturer specification, .*? web references\)/,
    `(${references('manufacturer-spec')} manufacturer specification, ` +
      `${references('military-manual')} military manual, ${references('periodical')} periodical, ` +
      `${references('book')} book and ${references('web')} web references)`,
  );

  for (const { name, row, url } of [...SOURCES, BOOKS]) {
    if (!row) continue;
    const count = photos.get(name) ?? 0;
    const lines = text.split('\n');
    const at = lines.findIndex((line) => line.startsWith(row));
    const stated = `${number(count)} photograph${count === 1 ? '' : 's'}`;
    if (at !== -1 && count) lines[at] = lines[at].replace(/[\d,]+ photographs?/, stated);
    else if (at !== -1) lines.splice(at, 1);
    else if (count) {
      const anchor = lines.findIndex((line) => line.startsWith('| [Openverse]('));
      if (name === BOOKS.name && anchor !== -1) {
        lines.splice(
          anchor,
          0,
          `${row} | ${stated} | each names its book, edition and maker; a copyrighted one stays the property of its owner, is reproduced at reduced size for reference, and is not offered for reuse |`,
        );
      } else if (anchor === -1 || !url)
        problems.push(`${NOTICE} needs a row for ${name} (${stated})`);
      else {
        lines.splice(anchor, 0, `${row}${url}) | ${stated} | the license recorded on each image |`);
      }
    }
    text = lines.join('\n');
  }

  set(
    'image totals sentence',
    /[\d,]+ images carry a credit: [\d,]+ photographs and [\d,]+ manufacturer marks/,
    `${number(photoTotal + marks.total)} images carry a credit: ${number(photoTotal)} ` +
      `photographs and ${number(marks.total)} manufacturer marks`,
  );
  const bySource = [...SOURCES, BOOKS]
    .filter((s) => photos.has(s.name))
    .sort((a, b) => photos.get(b.name) - photos.get(a.name))
    .map((s) => `${s.name} (${number(photos.get(s.name))})`);
  set(
    'photograph sources sentence',
    /\*\*Photographs \([\d,]+\)\*\* come from .*?(?=, each under)/,
    `**Photographs (${number(photoTotal)})** come from ${list(bySource)}`,
  );
  set(
    'licence table',
    /(\| License \| Count \|\n\| --- \| --- \|\n)(\|.*\n)+/,
    (_, head) => `${head}${licenceRows(counts.licences).join('\n')}\n`,
  );
  set(
    'manufacturer mark count',
    /(\*\*Manufacturer marks \()[\d,]+(?=\)\*\*)/,
    `$1${number(marks.total)}`,
  );
  set(
    'manufacturer mark sources',
    /The source page of each is recorded: [^.]*\./,
    `The source page of each is recorded: Wikimedia Commons (${number(marks.commons)}), ` +
      `Wikipedia (${number(marks.wikipedia)}) and the manufacturer's own site ` +
      `(${number(marks.maker)}).`,
  );
  return { text, problems };
}

async function contentRecords() {
  const content = path.join(ROOT, 'src', 'content');
  const records = [];
  for (const dir of (await readdir(content)).filter((d) => d.endsWith('Data'))) {
    for (const file of await readdir(path.join(content, dir))) {
      if (!file.endsWith('.json')) continue;
      records.push(JSON.parse(await readFile(path.join(content, dir, file), 'utf8')));
    }
  }
  return records;
}

async function main(write) {
  const file = path.join(ROOT, NOTICE);
  const raw = await readFile(file, 'utf8');
  const current = raw.replace(/\r\n/g, '\n');
  const { text, problems } = update(current, tally(await contentRecords()));

  if (problems.length) {
    console.error(`[check:notices] failed:\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  } else if (text === current) {
    console.log(`[check:notices] passed: ${NOTICE} matches the content.`);
  } else if (write) {
    await writeFile(file, raw.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text);
    console.log(`[check:notices] rewrote the figures in ${NOTICE}.`);
  } else {
    const had = new Set(current.split('\n'));
    const wanted = text.split('\n').filter((line) => !had.has(line));
    console.error(
      `[check:notices] failed: ${NOTICE} is out of date. It should read:\n  ` +
        `${wanted.join('\n  ')}\nFix with: npm run check:notices -- --write`,
    );
    process.exitCode = 1;
  }
}

if (import.meta.main) await main(process.argv.includes('--write'));
