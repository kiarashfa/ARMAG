#!/usr/bin/env node
/**
 * Store a picture that arrives as a file with its credit prepared beside it,
 * such as an illustration from a printed book.
 *
 *   node scripts/data/picture-file.mjs <credit.json> <folder>/<slug> <basename>
 *        [--reason "why no free photograph will do"]
 *
 * Writes the WebP under the usual caps and prints a ready `imageRef`. It never
 * enlarges a picture and never overwrites one.
 *
 * A copyrighted picture needs `--reason`. It is used only where no free
 * photograph shows the subject, or none is a clear side view of it, one to an
 * entry and at a reduced size. The reason is published with the credit as its
 * `licenseNote`, so the choice can be judged and undone.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const FOLDERS = ['guns', 'cartridges'];
const DATA = { guns: 'gunData', cartridges: 'cartridgeData' };
/** The largest edge of a copyrighted picture: enough to read, not a replacement. */
const REPRODUCTION_PX = 900;
const MIN_EDGE = 280;

const argv = process.argv.slice(2);
const at = argv.indexOf('--reason');
const reason = at === -1 ? '' : (argv[at + 1] ?? '').trim();
if (at !== -1) argv.splice(at, 2);
const [creditFile, target, basename] = argv;

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

if (!creditFile || !basename || !/^[a-z0-9-]+$/.test(basename)) {
  fail('usage: picture-file.mjs <credit.json> <folder>/<slug> <basename> [--reason "…"]');
}
const [folder, slug] = (target ?? '').split('/');
if (!FOLDERS.includes(folder) || !/^[a-z0-9-]+$/.test(slug ?? '')) {
  fail(`the target must be one of ${FOLDERS.join(', ')} and a slug, e.g. ${FOLDERS[0]}/some-slug`);
}

const prepared = JSON.parse(readFileSync(creditFile, 'utf8'));
const { book } = prepared;
if (!prepared.title || !book?.title || !book.publisher) {
  fail('the credit must name the picture, the book and its publisher');
}
if (prepared.nonfree && reason.split(/\s+/).length < 5) {
  fail(
    'this picture is copyrighted. Say in --reason why no free photograph will do: ' +
      'what was searched, and what this one shows that they do not',
  );
}
if (prepared.nonfree) {
  const entry = path.join(ROOT, 'src/content', DATA[folder], `${slug}.json`);
  const images = existsSync(entry) ? (JSON.parse(readFileSync(entry, 'utf8')).images ?? []) : [];
  const held = images.find((image) => image.credit?.licenseType === 'fair-use-editorial');
  if (held) fail(`${slug} already has a copyrighted picture (${held.src}): one to an entry`);
  if (images.length > 0 && basename === 'hero') {
    fail(`${slug} has free photographs: call this one "side" and list it after them`);
  }
}
if (Math.min(prepared.width, prepared.height) < MIN_EDGE) {
  fail(`${prepared.width}x${prepared.height} is too small to stand on a page`);
}

const caps = JSON.parse(readFileSync(path.join(ROOT, 'src/data/thresholds.json'), 'utf8')).assets;
const isHero = basename === 'hero';
const maxPx = Math.min(
  isHero ? caps.heroMaxPixels : caps.galleryMaxPixels,
  prepared.nonfree ? REPRODUCTION_PX : Infinity,
);
const relative = `images/${folder}/${slug}/${basename}.webp`;
const destination = path.join(ROOT, 'public', relative);
if (existsSync(destination)) fail(`${relative} already exists; choose another basename`);
mkdirSync(path.dirname(destination), { recursive: true });

const encoded = JSON.parse(
  execFileSync(
    'python',
    [
      path.join(ROOT, 'scripts/data/lib/webp.py'),
      prepared.file,
      destination,
      '--max-px',
      String(maxPx),
      '--max-bytes',
      String(isHero ? caps.heroMaxBytes : caps.galleryMaxBytes),
    ],
    { encoding: 'utf8' },
  ),
);

const place = [book.section && `“${book.section}”`, book.page && `p. ${book.page}`];
const credit = {
  ...(prepared.author ? { author: prepared.author } : {}),
  title: prepared.title,
  ...(book.url ? { sourceUrl: book.url } : {}),
  book: [book.title, book.author, book.edition, book.publisher, book.published, ...place]
    .filter(Boolean)
    .join(', '),
  licenseType: prepared.nonfree ? 'fair-use-editorial' : 'public-domain',
  ...(prepared.nonfree
    ? {
        licenseNote: `${reason.replace(/\.$/, '')}. Copyrighted, and reproduced at reduced size to identify and discuss its subject; not offered for reuse.`,
      }
    : {}),
};

console.error(
  `wrote ${relative}  ${encoded.width}x${encoded.height}  ${Math.round(statSync(destination).size / 1024)} kB`,
);
console.error('Replace both TODOs: alt describes what is visible, caption says what it shows.');
console.log(
  JSON.stringify(
    {
      src: `${relative}`,
      alt: 'TODO',
      caption: 'TODO',
      view: 'TODO',
      width: encoded.width,
      height: encoded.height,
      credit,
    },
    null,
    2,
  ),
);
