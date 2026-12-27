/**
 * Openverse, the second image source, searched after Commons.
 *
 * An index over other people's collections, which shapes everything here:
 *
 *  - **Its licence tags can be wrong**, so nothing is credited from them.
 *    `assetMeta` reads the licence, creator and title from the page the file
 *    actually lives on, and refuses when that page cannot be read or does not
 *    grant a licence this site can use. Only the sources in `CONFIRMABLE` have
 *    a page we know how to read.
 *  - **A search matches every word**, so `Howa 1500` finds nothing where `Howa`
 *    finds dozens. Search one or two words and narrow with `match`.
 *  - **Commons is excluded**: it is already searched directly, with better
 *    metadata than the copy here.
 *
 * The museum sources are searched apart from Flickr, which is large enough to
 * push every museum object off the first page. DigitaltMuseum catalogues in
 * Swedish and Norwegian: `patron` (cartridge), `gevär` (rifle), `revolver`.
 */
import { openverseGet, sourceJson, sourceText } from './openverse-api.mjs';

/** NonCommercial is included: the site is free and carries no advertising. */
const LICENCES = 'by,by-sa,by-nc,cc0,pdm';
const PASSES = ['flickr', 'digitaltmuseum,europeana,met'];

/** Source pages the licence can be read from, by host. */
const CONFIRMABLE = [
  { host: /(^|\.)flickr\.com$/, confirm: confirmFlickr },
  { host: /(^|\.)digitaltmuseum\.(org|se|no)$/, confirm: confirmDigitaltMuseum },
  { host: /(^|\.)metmuseum\.org$/, confirm: confirmMet },
];

const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};
const readerFor = (url) => CONFIRMABLE.find((s) => s.host.test(hostOf(url)))?.confirm ?? null;

const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const decode = (text) =>
  String(text ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (all, name) => ENTITIES[name.toLowerCase()] ?? all)
    .replace(/\s+/g, ' ')
    .trim();

/** Some records carry a serialised empty name in place of a creator. */
const realName = (name) =>
  name && !/^(null|none|unknown)(\s*(x\s*)?null)*$/i.test(name) ? name : null;

// ---------------------------------------------------------------------------
// Licences
// ---------------------------------------------------------------------------

/**
 * A Creative Commons URL as `{ kind, shortName, url }`, or `null` when it is
 * not one. `kind` uses Openverse's names: by, by-sa, cc0, pdm, by-nc and so on.
 */
export function licenceFromUrl(value) {
  const match =
    /creativecommons\.org\/(licenses|publicdomain)\/([a-z-]+)\/(\d\.\d)(?:\/([a-z]{2})(?=\/|$))?/i.exec(
      String(value ?? ''),
    );
  if (!match) return null;
  const [, family, code, version, port] = match.map((part) => part?.toLowerCase());
  const kind = family === 'publicdomain' ? { zero: 'cc0', mark: 'pdm' }[code] : code;
  if (!kind) return null;
  const shortName =
    kind === 'cc0'
      ? `CC0 ${version}`
      : kind === 'pdm'
        ? `Public Domain Mark ${version}`
        : `CC ${kind.toUpperCase()} ${version}`;
  const url = `https://creativecommons.org/${family}/${code}/${version}/${port ? `${port}/` : ''}`;
  return { kind, shortName, url };
}

const USABLE = new Set(['by', 'by-sa', 'by-nc', 'cc0', 'pdm']);

/** The page's licence, or a refusal naming what the page says instead. */
function requireUsable(licence, pageUrl) {
  if (!licence) {
    throw new Error(`${pageUrl} states no Creative Commons licence, so the file cannot be used.`);
  }
  if (!USABLE.has(licence.kind)) {
    throw new Error(`${pageUrl} states ${licence.shortName}, which this site does not use.`);
  }
  return licence;
}

// ---------------------------------------------------------------------------
// Reading the source page
// ---------------------------------------------------------------------------

async function confirmFlickr(record, fetchers) {
  const page = record.foreign_landing_url;
  const embed = await fetchers.json(
    `https://www.flickr.com/services/oembed/?format=json&url=${encodeURIComponent(page)}`,
  );
  const photoId = (url) => /\/(\d+)_[0-9a-z]+(?:_[a-z0-9]+)?\.\w+$/i.exec(url ?? '')?.[1];
  if (!photoId(record.url) || photoId(record.url) !== photoId(embed.url)) {
    throw new Error(`${page} does not show the file Openverse offers, so neither can be trusted.`);
  }
  return {
    licence: requireUsable(licenceFromUrl(embed.license_url), page),
    author: decode(embed.author_name) || null,
    title: decode(embed.title) || null,
  };
}

/** The bracketed array that follows `"images":` in the page's script block. */
function embeddedImages(html) {
  const start = html.indexOf('"images":[');
  if (start === -1) return [];
  const open = html.indexOf('[', start);
  let depth = 0;
  let inString = false;
  for (let i = open; i < html.length; i += 1) {
    const char = html[i];
    if (inString) {
      if (char === '\\') i += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;
      if (depth === 0) return JSON.parse(html.slice(open, i + 1));
    }
  }
  return [];
}

/** 'Photo: Jane Doe / Armémuseum' → 'Jane Doe / Armémuseum'; repeats collapsed. */
function photoCredit(raw) {
  const names = decode(raw)
    .replace(/^(photo|foto)\s*:\s*/i, '')
    .split('/')
    .map((n) => n.trim())
    .filter(Boolean);
  return [...new Set(names)].join(' / ') || null;
}

/**
 * The licence, photographer and title of ONE image on a DigitaltMuseum page.
 *
 * An object can carry several photographs under different terms, so the record
 * is matched on the image's own identifier. A page with a single photograph
 * may state its licence only once, for the page.
 */
export function readDigitaltMuseum(html, imageId, pageUrl) {
  const shown = new Set([...html.matchAll(/\/image\/([0-9A-Za-z]{8,})/g)].map((m) => m[1]));
  if (!shown.has(imageId)) {
    throw new Error(`${pageUrl} no longer shows image ${imageId}, so its licence cannot be read.`);
  }

  const record = embeddedImages(html).find((image) => image.identifier === imageId);
  let stated;
  if (record) {
    stated = (record.license_data?.licenses ?? record.licenses ?? []).map((l) => l.link?.url);
  } else if (shown.size === 1) {
    stated = [...html.matchAll(/<a\s+href="([^"]*creativecommons\.org[^"]*)"/g)].map((m) => m[1]);
  } else {
    throw new Error(`${pageUrl} has several images and no licence record for ${imageId}.`);
  }
  const licences = new Map(
    stated
      .map((url) => licenceFromUrl(url))
      .filter(Boolean)
      .map((l) => [l.url, l]),
  );
  if (licences.size > 1) {
    throw new Error(`${pageUrl} states more than one licence for this image; read it by hand.`);
  }

  // The viewer holds one block per image, keyed by identifier.
  const block = new RegExp(`data-identifier="${imageId}"[\\s\\S]*?</div>`).exec(html)?.[0] ?? '';
  const credit = /class="media__credit">([^<]*)</.exec(block)?.[1];
  const institution = /meta__label">\s*Institution\s*<\/b>\s*<a[^>]*>([^<]*)</.exec(html)?.[1];
  const title = /property="og:title"\s+content="([^"]*)"/.exec(html)?.[1];

  return {
    licence: requireUsable([...licences.values()][0] ?? null, pageUrl),
    author: photoCredit(credit) ?? (decode(institution) || null),
    title: decode(title) || null,
  };
}

async function confirmDigitaltMuseum(record, fetchers) {
  const page = record.foreign_landing_url.replace(/^http:/, 'https:');
  const imageId = /dimu\.org\/image\/([0-9A-Za-z]+)/.exec(record.url)?.[1];
  if (!imageId) throw new Error(`${record.url} is not a DigitaltMuseum image address.`);
  return readDigitaltMuseum(await fetchers.text(page), imageId, page);
}

async function confirmMet(record, fetchers) {
  const page = record.foreign_landing_url;
  const objectId = /\/(\d+)(?:[/?#]|$)/.exec(page)?.[1];
  if (!objectId) throw new Error(`${page} carries no Met object number.`);
  const object = await fetchers.json(
    `https://collectionapi.metmuseum.org/public/collection/v1/objects/${objectId}`,
  );
  const name = (url) =>
    String(url ?? '')
      .split('/')
      .pop();
  const files = [object.primaryImage, ...(object.additionalImages ?? [])].map(name);
  if (object.isPublicDomain !== true || !files.includes(name(record.url))) {
    throw new Error(`The Met does not release this image of object ${objectId} as Open Access.`);
  }
  return {
    licence: licenceFromUrl('https://creativecommons.org/publicdomain/zero/1.0/'),
    author: decode(object.artistDisplayName) || null,
    title: decode(object.title) || null,
  };
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** Case, accents, spaces, hyphens and decimal commas do not decide a match. */
const squash = (text) =>
  String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/[^\p{L}\p{N}.]+/gu, '');

/** True when every word of `match` appears in the title or the tags. */
export function namesAll(record, match) {
  const words = String(match ?? '')
    .split(/\s+/)
    .map(squash)
    .filter(Boolean);
  const haystack = squash([record.title, ...(record.tags ?? []).map((t) => t.name)].join(' '));
  return words.every((word) => haystack.includes(word));
}

/**
 * Photographs matching `query`.
 *
 * Returns the rows plus what was fetched and set aside, so that "nothing names
 * the model" and "every result was from an unreadable source" are never
 * reported as "no results". A failed request throws.
 */
export async function searchImages(query, { match = null, page = 1, source = null } = {}) {
  const rows = [];
  let total = 0;
  let fetched = 0;
  let unreadable = 0;

  for (const sources of source ? [source] : PASSES) {
    const payload = await openverseGet('images/', {
      q: query,
      license: LICENCES,
      page_size: match ? 50 : 20,
      page,
      source: sources,
    });
    if (!Array.isArray(payload.results)) {
      throw new Error('Openverse answered without a result list');
    }
    total += payload.result_count ?? payload.results.length;
    fetched += payload.results.length;
    for (const record of payload.results) {
      if (!readerFor(record.foreign_landing_url)) unreadable += 1;
      else if (!match || namesAll(record, match)) rows.push(row(record));
    }
  }
  return { rows, total, fetched, unreadable };
}

const row = (record) => ({
  id: record.id,
  title: record.title ?? '',
  creator: realName(record.creator),
  licence: record.license,
  source: record.source,
  width: record.width ?? null,
  height: record.height ?? null,
  tags: (record.tags ?? []).map((t) => t.name),
  page: record.foreign_landing_url,
});

// ---------------------------------------------------------------------------
// One image
// ---------------------------------------------------------------------------

async function imageRecord(rawId) {
  const id = String(rawId).trim().toLowerCase();
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
    throw new Error(`"${rawId}" is not an Openverse image id; copy one from the search listing.`);
  }
  return openverseGet(`images/${id}/`);
}

/** The file's address alone, for a triage sheet. Says nothing about its licence. */
export async function previewUrl(rawId) {
  return (await imageRecord(rawId)).url;
}

/**
 * One image as the `SourceMeta` shape `buildImageRef` consumes, with the
 * licence, creator and title taken from the source page.
 */
export async function assetMeta(rawId, fetchers = { json: sourceJson, text: sourceText }) {
  const record = await imageRecord(rawId);
  const read = readerFor(record.foreign_landing_url);
  if (!read) {
    throw new Error(
      `the licence cannot be confirmed on ${record.foreign_landing_url}: only Flickr, ` +
        'DigitaltMuseum and Met pages can be read. Choose another file.',
    );
  }
  const { licence, author, title } = await read(record, fetchers);
  if (licence.kind !== record.license) {
    console.error(
      `note: Openverse tags this "${record.license}" but the source page says ` +
        `${licence.shortName}. Recording what the page says.`,
    );
  }
  return {
    pageUrl: record.foreign_landing_url,
    licenseShortName: licence.shortName,
    licenseUrl: licence.url,
    licenseNote: 'Found through Openverse; the licence is the one stated on the source page.',
    author: author ?? realName(record.creator),
    title: title ?? record.title ?? null,
    description: (record.tags ?? []).map((t) => t.name).join(', ') || null,
    downloadUrl: record.url,
  };
}
