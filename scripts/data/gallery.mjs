#!/usr/bin/env node
/**
 * The gallery of one entry: find what exists, look at what was taken, and check
 * that the two agree.
 *
 *   node scripts/data/gallery.mjs find  <slug> "<Article>" ["<Commons category>" …]
 *   node scripts/data/gallery.mjs more  <slug>
 *   node scripts/data/gallery.mjs open  <slug> <number>
 *   node scripts/data/gallery.mjs wrong <slug> <number or range> … [--why "…"]
 *   node scripts/data/gallery.mjs look  <slug>
 *   node scripts/data/gallery.mjs seen  <slug> hero=K7Q2 gallery-1=M3XD …
 *   node scripts/data/gallery.mjs check <slug> … [--why "…"]
 *
 * `find` gathers every free photograph from the subject's article (in English and
 * in the other languages asked), its Commons category and the subcategories, sorts
 * them by the view their names suggest and tiles them on numbered sheets.
 *
 * `open` fetches one candidate large enough to read a plaque or a badge. `wrong`
 * sets candidates aside for good: another subject, or a picture not worth showing.
 * One whose name matches the subject needs a reason.
 *
 * `look` draws the entry's own pictures large on one sheet, each with a code in a
 * corner. The codes are written nowhere else, so `seen` can only be answered by
 * whoever opened the sheet. A picture that is replaced has to be seen again.
 *
 * `check` fails while a picture has not been seen, while a picture does not say
 * which view it shows, and while the gallery is short although `find` turned up
 * enough to fill it. `--why` records an honest reason for leaving it short, and is
 * believed only once every candidate has been used or set aside.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { get, getJson, withQuery } from './lib/http.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CACHE = path.join(ROOT, '.cache', 'gallery');
const SEEN = path.join(CACHE, 'seen.json');
const COMMONS = 'https://commons.wikimedia.org/w/api.php';

const DATA_DIRS = ['gunData', 'cartridgeData'];
const picturesOf = (data) => data.images ?? [];
/** A cartridge is often shown by one good photograph; an arm is not. */
const needsGallery = (data) => Array.isArray(data.chamberings);
/** Pictures wanted beside the first. */
const TARGET = 3;
/** Below this, every candidate has to be used or set aside before a reason counts. */
const PROVE_BELOW = 3;
const MIN_WIDTH = 800;
/** What a reader comes to see, whenever a free photograph of it exists. */
const MUST_SHOW = ['detail', 'in-use'];
/** Views, and the words in a file or category name that suggest them. */
const VIEWS = [
  ['disassembled', /disassembl|field[- ]?strip|parts\b|exploded|stripped|cutaway|zerlegt/i],
  [
    'in-use',
    /soldier|marine|troops|firing|fires?\b|shooting|training|exercise|army\b|navy\b|range\b|guard|parade|war\b|police/i,
  ],
  [
    'detail',
    /detail|close|receiver|bolt|muzzle|magazine|marking|stamp|sight|trigger|breech|action\b|cylinder|lock\b/i,
  ],
  ['right', /right/i],
  ['left', /left/i],
  ['variant', /carbine|variant|version|prototype|mk\.? ?[ivx\d]+|model \d/i],
];

const VIEW_NAMES = VIEWS.map(([view]) => view);
const LANGUAGES = ['en', 'de', 'fr', 'it', 'ja'];
const MAX_SUBCATEGORIES = 12;
const SHEET_SIZE = 12;
const MAX_SHOWN = 36;
/** From this many free photographs on, the must-have views are expected to exist. */
const PLENTY = 15;
/** How far down the list a search has to go before a gap can be called real. */
const ENOUGH_LOOKED = 72;
/** How many candidates a thin gallery has to account for one by one. */
const ACCOUNT_FOR = 40;

const readJson = (file, fallback) =>
  existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
const writeJson = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const clean = (html) =>
  String(html ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function draw(job) {
  const script = path.join(ROOT, 'scripts/data/lib/tiles.py');
  mkdirSync(path.dirname(job.out), { recursive: true });
  const out = execFileSync('python', [script], {
    input: JSON.stringify(job),
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
  return JSON.parse(out);
}

/** The entry and its pictures as `{ name, file, view, title }`, hero first. */
function entryOf(slug) {
  const file = DATA_DIRS.map((dir) => path.join(ROOT, 'src/content', dir, `${slug}.json`)).find(
    existsSync,
  );
  if (!file) throw new Error(`no entry "${slug}" in ${DATA_DIRS.join(', ')}`);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const pictures = picturesOf(data).map((image) => ({
    name: path.basename(image.src, path.extname(image.src)),
    file: path.join(ROOT, 'public', image.src),
    view: image.view,
    title: image.credit?.title,
    author: image.credit?.author,
    credit: image.credit,
    src: image.src.replace(/^\//, ''),
  }));
  return { data, pictures };
}

const digest = (file) => createHash('sha1').update(readFileSync(file)).digest('hex').slice(0, 16);

/* ------------------------------------------------------------------ find -- */

const wiki = (language) => `https://${language}.wikipedia.org/w/api.php`;
const query = (api, params) =>
  getJson(withQuery(api, { action: 'query', format: 'json', formatversion: '2', ...params }));

const isPhoto = (title) => /\.(jpe?g|png|webp|tiff?)$/i.test(title);

async function imagesOn(language, title) {
  const data = await query(wiki(language), { prop: 'images', titles: title, imlimit: '100' });
  return (data.query?.pages?.[0]?.images ?? [])
    .map((image) => `File:${image.title.replace(/^[^:]+:/, '')}`)
    .filter(isPhoto);
}

async function members(category, type) {
  const data = await query(COMMONS, {
    list: 'categorymembers',
    cmtitle: `Category:${category.replace(/^Category:/i, '')}`,
    cmtype: type,
    cmlimit: type === 'file' ? '200' : '50',
  });
  return (data.query?.categorymembers ?? []).map((member) => member.title);
}

/** A free licence, NonCommercial included; NoDerivatives and anything unclear are not. */
const usableLicence = (name) =>
  /^(cc0|cc[ -]by([ -](sa|nc|nc-sa))?\b|public domain|pd\b|gfdl|no restrictions)/i.test(name) &&
  !/\bnd\b|-nd/i.test(name);

const viewOf = (text) => VIEWS.find(([, pattern]) => pattern?.test(text))?.[0] ?? 'unsorted';

async function find(slug, article, extraCategories) {
  const { pictures } = entryOf(slug);
  const before = readJson(path.join(CACHE, `${slug}.json`), {});
  const wrongs = before.wrong ?? [];
  const used = new Set([...pictures.map((p) => p.title).filter(Boolean), ...wrongs]);
  const from = new Map();
  const add = (title, where) => {
    if (isPhoto(title) && !from.has(title)) from.set(title, where);
  };

  const page = (await query(wiki('en'), { prop: 'pageprops', titles: article, redirects: '1' }))
    .query?.pages?.[0];
  if (!page || page.missing) throw new Error(`no English article called "${article}"`);
  for (const title of await imagesOn('en', page.title)) add(title, 'article');

  const id = page.pageprops?.wikibase_item;
  const categories = [...extraCategories];
  if (id) {
    const entity = (
      await getJson(
        withQuery('https://www.wikidata.org/w/api.php', {
          action: 'wbgetentities',
          ids: id,
          props: 'claims|sitelinks',
          format: 'json',
        }),
      )
    ).entities?.[id];
    for (const language of LANGUAGES.slice(1)) {
      const title = entity?.sitelinks?.[`${language}wiki`]?.title;
      if (title)
        for (const file of await imagesOn(language, title)) add(file, `${language} article`);
    }
    const own = entity?.claims?.P373?.[0]?.mainsnak?.datavalue?.value;
    if (own) categories.unshift(own);
  }
  // Many subjects have a category of their own name that no article points to.
  const { data: entry } = entryOf(slug);
  for (const name of new Set([page.title, entry.name])) {
    if (!name || categories.includes(name)) continue;
    const there = (await query(COMMONS, { titles: `Category:${name}` })).query?.pages?.[0];
    if (there && !there.missing && !there.invalid) categories.push(name);
  }
  for (const category of categories) {
    const known = (
      await query(COMMONS, { titles: `Category:${category.replace(/^Category:/i, '')}` })
    ).query?.pages?.[0];
    if (!known || known.missing) console.log(`no Commons category called "${category}"`);
    for (const file of await members(category, 'file')) add(file, category);
    for (const sub of (await members(category, 'subcat')).slice(0, MAX_SUBCATEGORIES)) {
      for (const file of await members(sub, 'file')) add(file, sub.replace('Category:', ''));
    }
  }

  const titles = [...from.keys()].filter((title) => !used.has(title)).slice(0, 300);
  const usable = [];
  for (let i = 0; i < titles.length; i += 50) {
    const data = await query(COMMONS, {
      titles: titles.slice(i, i + 50).join('|'),
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: '330',
    });
    for (const file of data.query?.pages ?? []) {
      const info = file.imageinfo?.[0];
      const licence = clean(info?.extmetadata?.LicenseShortName?.value);
      if (!info || info.width < MIN_WIDTH || !usableLicence(licence)) continue;
      const where = from.get(file.title) ?? '';
      usable.push({
        title: file.title,
        view: viewOf(`${file.title} ${where}`),
        where,
        size: `${info.width}x${info.height}`,
        licence,
        thumb: info.thumburl ?? info.url,
      });
    }
  }

  // What an article chose comes first; then one of each view in turn, so that a
  // hundred front three-quarter shots cannot push the one interior off the sheet.
  // A category named on the command line is this very version, so it goes ahead too.
  const asked = new Set(extraCategories.map((name) => name.replace(/^Category:/i, '')));
  const rank = (c) =>
    asked.has(c.where) ? 0 : c.where === 'article' ? 1 : c.where.endsWith(' article') ? 2 : 3;
  const order = [...VIEWS.map(([view]) => view), 'unsorted'];
  const queues = order.map((view) =>
    usable.filter((c) => c.view === view).sort((a, b) => rank(a) - rank(b)),
  );
  const shown = usable
    .filter((c) => rank(c) <= 1)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 24);
  while (queues.some((queue) => queue.length)) {
    for (const queue of queues) {
      const next = queue.shift();
      if (next && !shown.includes(next)) shown.push(next);
    }
  }

  writeJson(path.join(CACHE, `${slug}.json`), {
    article: page.title,
    categories,
    usable: usable.length,
    ranked: shown,
    drawn: 0,
    wrong: wrongs,
    views: Object.fromEntries(
      order.map((view) => [view, usable.filter((c) => c.view === view).length]),
    ),
  });
  console.log(`${usable.length} free photograph(s) not yet on ${slug}`);
  await more(slug);
}

/** Draws the next sheets of what `find` ranked. */
async function more(slug) {
  const file = path.join(CACHE, `${slug}.json`);
  const found = readJson(file, null);
  if (!found?.ranked) throw new Error(`run \`find ${slug}\` first`);
  const batch = found.ranked.slice(found.drawn, found.drawn + MAX_SHOWN);
  if (batch.length === 0) return console.log('nothing more to show');
  const sheets = [];
  for (let i = 0; i < batch.length; i += SHEET_SIZE) {
    const tiles = [];
    for (const [j, candidate] of batch.slice(i, i + SHEET_SIZE).entries()) {
      const label = String(found.drawn + i + j + 1).padStart(2, '0');
      try {
        const bytes = Buffer.from(await (await get(candidate.thumb)).arrayBuffer());
        tiles.push({ label, bytes_b64: bytes.toString('base64') });
      } catch (error) {
        console.error(`  ${label} could not be fetched: ${error.message}`);
      }
    }
    const out = path.join(CACHE, `${slug}-candidates-${(found.drawn + i) / SHEET_SIZE + 1}.jpg`);
    draw({ out, edge: 300, columns: 3, tiles });
    sheets.push(out);
  }
  for (const [i, c] of batch.entries()) {
    console.log(
      `  ${String(found.drawn + i + 1).padStart(2, '0')}  ${c.view.padEnd(12)} ${c.size.padEnd(11)} ${c.licence.padEnd(14)} ${c.title}`,
    );
  }
  found.drawn += batch.length;
  writeJson(file, found);
  const left = found.ranked.length - found.drawn;
  console.log(`\nSheets, to read now:\n  ${sheets.join('\n  ')}`);
  if (left > 0)
    console.log(`${left} more: \`more ${slug}\` draws them, if a view is still missing.`);
  console.log(
    `The view is a guess from the file name: the sheet decides. Take ${TARGET} or more that\n` +
      `show different things, then run \`look ${slug}\`.`,
  );
}

/** `3`, `5-9` … as positions in the last `find`. */
function pick(slug, numbers) {
  const found = readJson(path.join(CACHE, `${slug}.json`), null);
  if (!found?.ranked) throw new Error(`run \`find ${slug}\` first`);
  const titles = numbers.flatMap((item) => {
    const [from, to = from] = item.split('-').map(Number);
    return Array.from({ length: to - from + 1 }, (_, i) => found.ranked[from + i - 1]?.title);
  });
  if (!titles.length || titles.includes(undefined))
    throw new Error(`numbers go from 1 to ${found.ranked.length}`);
  return { found, titles };
}

async function open(slug, number) {
  const { titles } = pick(slug, [number]);
  const data = await query(COMMONS, {
    titles: titles[0],
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiurlwidth: '1920',
  });
  const info = data.query?.pages?.[0]?.imageinfo?.[0];
  const out = path.join(CACHE, `${slug}-open-${number}.jpg`);
  writeFileSync(out, Buffer.from(await (await get(info.thumburl ?? info.url)).arrayBuffer()));
  console.log(`Open ${out}\n${titles[0]}\n${clean(info.extmetadata?.ImageDescription?.value)}`);
}

const wordsIn = (text) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !['file', 'the', 'and', 'jpg', 'png'].includes(word));

/** Does a file name say that it shows this subject? */
function namesSubject(article, title) {
  const wanted = wordsIn(article);
  const run = wordsIn(title).join('');
  return wanted.filter((word) => run.includes(word)).length >= Math.max(1, wanted.length * 0.6);
}

function wrong(slug, numbers, why) {
  const { found, titles } = pick(slug, numbers);
  const named = titles.filter((title) => namesSubject(found.article, title));
  if (named.length && !why)
    throw new Error(
      `${named.length} of these name the subject, so say with --why what is wrong with them:\n` +
        named
          .map((title) => `  ${found.ranked.findIndex((c) => c.title === title) + 1}  ${title}`)
          .join('\n'),
    );
  if (why) found.reasons = { ...found.reasons, ...Object.fromEntries(titles.map((t) => [t, why])) };
  const added = titles.filter((title) => !(found.wrong ?? []).includes(title));
  found.wrong = [...(found.wrong ?? []), ...added];
  found.usable -= added.length;
  writeJson(path.join(CACHE, `${slug}.json`), found);
  console.log(`${added.length} set aside as another subject, ${found.usable} left`);
}

/* ----------------------------------------------------------- look and seen -- */

// No letters or digits that look alike in a small label.
const ALPHABET = 'ACDEFHJKLMNPQRTUVWXY3479';
const code = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

function look(slug) {
  const { pictures } = entryOf(slug);
  if (pictures.length === 0) throw new Error(`${slug} has no pictures yet`);
  const codes = {};
  const tiles = pictures.map((picture) => {
    codes[picture.name] = { code: code(), digest: digest(picture.file) };
    return { label: codes[picture.name].code, path: picture.file };
  });
  const out = path.join(CACHE, `${slug}-look.jpg`);
  draw({ out, edge: 700, columns: 2, corner: 'random', tiles });
  writeJson(path.join(CACHE, `${slug}-codes.json`), codes);
  console.log(`Open ${out}`);
  console.log(`In reading order it shows: ${pictures.map((p) => p.name).join(', ')}`);
  const { data } = entryOf(slug);
  const years = data.productionYears;
  const credits = readJson(path.join(CACHE, 'credits.json'), {});
  console.log(
    `\nThe entry: ${data.name}${years ? `, made ${years.start} to ${years.end ?? 'today'}` : ''}. What the file pages say of each picture:`,
  );
  for (const p of pictures)
    console.log(
      `  ${p.name}: ${(p.title ?? 'no title').replace(/^File:/, '')}` +
        `${credits[p.src]?.description ? ` | ${credits[p.src].description.slice(0, 160)}` : ''}`,
    );
  console.log(
    '\nFor each: is it this subject and this version, and does its alt text describe what you see?\n' +
      `Then answer with the code on each: gallery.mjs seen ${slug} ` +
      pictures.map((p) => `${p.name}=____`).join(' '),
  );
}

function seen(slug, answers) {
  const codes = readJson(path.join(CACHE, `${slug}-codes.json`), null);
  if (!codes) throw new Error(`run \`look ${slug}\` first`);
  const record = readJson(SEEN, {});
  const wrong = [];
  for (const answer of answers) {
    const [name, said] = answer.split('=');
    if (codes[name]?.code === said?.toUpperCase()) record[`${slug}/${name}`] = codes[name].digest;
    else wrong.push(name);
  }
  writeJson(SEEN, record);
  if (wrong.length)
    throw new Error(`wrong code for ${wrong.join(', ')}: open the sheet and read it`);
  console.log(`${answers.length} picture(s) of ${slug} seen`);
}

/* ----------------------------------------------------------------- check -- */

function check(slug, given) {
  const { data, pictures } = entryOf(slug);
  // A reason is kept, so that a later check of the whole batch still knows it.
  const reasons = readJson(path.join(CACHE, 'short.json'), {});
  if (given) {
    reasons[slug] = given;
    writeJson(path.join(CACHE, 'short.json'), reasons);
  }
  const why = reasons[slug] ?? '';
  const problems = [];
  const record = readJson(SEEN, {});
  // What the download command read on each file page, to compare with what was typed.
  const credits = readJson(path.join(CACHE, 'credits.json'), {});
  for (const picture of pictures) {
    const source = credits[picture.src];
    // The unknown-author template prints its words twice; records kept before this hold both.
    if (source?.author) source.author = source.author.replace(/^(.+?) \1$/, '$1');
    for (const field of source ? ['author', 'title', 'sourceUrl', 'licenseType'] : [])
      if (source[field] && source[field] !== picture.credit?.[field])
        problems.push(
          `${picture.name}: credit.${field} is "${picture.credit?.[field] ?? ''}", the file page says "${source[field]}"`,
        );
    if (!existsSync(picture.file)) problems.push(`${picture.name}: the file is missing`);
    else if (record[`${slug}/${picture.name}`] !== digest(picture.file))
      problems.push(`${picture.name}: nobody has looked at it (run \`look\`, then \`seen\`)`);
    if (/^(undefined|null|todo\b.*|)$/i.test(picture.author ?? ''))
      problems.push(
        `${picture.name}: credit.author reads "${picture.author ?? ''}": open its file page and name the author`,
      );
    if (!VIEW_NAMES.includes(picture.view))
      problems.push(`${picture.name}: \`view\` must be one of ${VIEW_NAMES.join(', ')}`);
  }
  if (needsGallery(data)) {
    const gallery = pictures.length - 1;
    const found = readJson(path.join(CACHE, `${slug}.json`), null);
    const views = new Set(pictures.map((p) => p.view).filter(Boolean));
    if (!found) problems.push('nobody has searched for a gallery (run `find`)');
    else {
      const possible = Math.min(TARGET, gallery + found.usable);
      if (gallery < possible && !why)
        problems.push(
          `${Math.max(gallery, 0)} gallery picture(s), and ${found.usable} more free ones exist: ` +
            `take it to ${possible}, or say with --why what is wrong with them`,
        );
      // File names rarely say "interior", so a rich subject has to show these
      // views whether or not a name announced one.
      const missing = MUST_SHOW.filter(
        (view) =>
          !views.has(view) &&
          ((found.usable > 0 && found.views[view] > 0) || found.usable >= PLENTY),
      );
      if (missing.length && !why)
        problems.push(
          `no ${missing.join(' or ')} view: look for one on the sheets, or say with --why that there is none`,
        );
    }
    // "There is none" is only worth recording once the sheets have been looked through.
    const used = new Set(pictures.map((p) => p.title));
    const open = (found?.ranked ?? [])
      .slice(0, ACCOUNT_FOR)
      .map((c, i) => ({ ...c, n: i + 1 }))
      .filter((c) => !used.has(c.title) && !(found.wrong ?? []).includes(c.title));
    if (why && gallery < PROVE_BELOW && open.length)
      problems.push(
        `the reason is not proved yet: ${open.length} candidate(s) are neither used nor set aside with \`wrong\`:\n` +
          open
            .slice(0, 12)
            .map((c) => `         ${c.n}  ${c.title}`)
            .join('\n') +
          (open.length > 12 ? `\n         … and ${open.length - 12} more` : ''),
      );
    const unseen = Math.min(found?.ranked?.length ?? 0, ENOUGH_LOOKED) - (found?.drawn ?? 0);
    if (why && unseen > 0)
      problems.push(
        `${unseen} candidate(s) were never drawn: run \`more ${slug}\` before giving a reason`,
      );
    if (gallery >= 3 && views.size < 3 && !why)
      problems.push('the pictures all show the same one or two views');
  }
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${slug}  ${pictures.length} picture(s)`);
  for (const problem of problems) console.log(`     - ${problem}`);
  if (!problems.length && why) console.log(`     left short: ${why}`);
  return problems.length === 0;
}

const argv = process.argv.slice(2);
const at = argv.indexOf('--why');
const why = at === -1 ? '' : (argv.splice(at, 2)[1] ?? '');
const [command, slug, ...rest] = argv;
try {
  if (command === 'find' && slug && rest[0]) await find(slug, rest[0], rest.slice(1));
  else if (command === 'more' && slug) await more(slug);
  else if (command === 'open' && slug && rest[0]) await open(slug, rest[0]);
  else if (command === 'wrong' && slug && rest.length) wrong(slug, rest, why);
  else if (command === 'look' && slug) look(slug);
  else if (command === 'seen' && slug && rest.length) seen(slug, rest);
  else if (command === 'check' && slug) {
    if (why && rest.length) throw new Error('--why is about one entry: check that one alone');
    const results = [slug, ...rest].map((one) => check(one, why));
    if (results.includes(false)) process.exitCode = 1;
  } else {
    console.error(
      'usage: gallery.mjs find <slug> "<Article>" ["<Commons category>" …] | more <slug> |\n' +
        '       open <slug> <number> | wrong <slug> <numbers, ranges> | look <slug> |\n' +
        '       seen <slug> hero=CODE gallery-1=CODE … | check <slug> … [--why "…"]',
    );
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`error: ${error.message}`);
  process.exitCode = 1;
}
