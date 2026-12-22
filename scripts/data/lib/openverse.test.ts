/**
 * The Openverse index is not trusted for licences, and a failed request must
 * never read as an empty search. Both are negatives that rot quietly, so both
 * are asserted here. No network: `fetch` is replaced where a request is made,
 * and no real credential is needed.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { licenceFromUrl, namesAll, readDigitaltMuseum, searchImages } from './openverse.mjs';
import { sourceText } from './openverse-api.mjs';

const BY = 'https://creativecommons.org/licenses/by/4.0/deed.en';
const NC = 'https://creativecommons.org/licenses/by-nc/4.0/deed.en';
const PAGE = 'https://digitaltmuseum.org/000/patron';

const image = (identifier: string, url: string) => ({
  identifier,
  license_data: { licenses: [{ link: { url } }] },
});

const museumPage = (images: { identifier: string }[], extra = '') => `
  <meta property="og:title" content="6,5 mm patron m/1894"/>
  ${images
    .map(
      ({ identifier }) => `<img src="https://ems.dimu.org/image/${identifier}?dimension=1200">
  <div class="media-viewer__meta" data-identifier="${identifier}" hidden>
    <span class="media__credit"> Photo: ${identifier} Person /
      Armémuseum </span></div>`,
    )
    .join('')}
  <script>window.x = {"images":${JSON.stringify(images)}};</script>${extra}`;

test('a Creative Commons URL is read for its kind and version', () => {
  assert.equal(licenceFromUrl(BY)?.shortName, 'CC BY 4.0');
  assert.equal(licenceFromUrl(BY)?.url, 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(licenceFromUrl('https://creativecommons.org/licenses/by-sa/2.0/')?.kind, 'by-sa');
  assert.equal(licenceFromUrl('https://creativecommons.org/publicdomain/zero/1.0/')?.kind, 'cc0');
  assert.equal(licenceFromUrl('https://creativecommons.org/publicdomain/mark/1.0/')?.kind, 'pdm');
  assert.equal(licenceFromUrl('https://www.flickr.com/commons/usage/'), null);
  assert.equal(licenceFromUrl(undefined), null);
});

test('each image on a museum page is credited from its own record', () => {
  const html = museumPage([image('AAAAAAAA01', BY), image('BBBBBBBB02', NC)]);
  const read = readDigitaltMuseum(html, 'AAAAAAAA01', PAGE);
  assert.equal(read.licence.kind, 'by');
  assert.equal(read.author, 'AAAAAAAA01 Person / Armémuseum');
  assert.equal(read.title, '6,5 mm patron m/1894');
  assert.throws(() => readDigitaltMuseum(html, 'BBBBBBBB02', PAGE), /CC BY-NC 4\.0/);
});

test('an image the page no longer shows is refused', () => {
  const html = museumPage([image('AAAAAAAA01', BY)]);
  assert.throws(() => readDigitaltMuseum(html, 'CCCCCCCC03', PAGE), /no longer shows/);
});

test('a single-image page may state its licence once, credited to the institution', () => {
  const html = `<img src="https://ems.dimu.org/image/AAAAAAAA01?d=1">
    <script>window.x = {"images":[]};</script>
    <a href="${BY}" class="meta__link">Attribution (CC BY)</a>
    <b class="meta__label">Institution</b> <a href="/owners/x">Marinmuseum</a>`;
  const read = readDigitaltMuseum(html, 'AAAAAAAA01', PAGE);
  assert.equal(read.licence.kind, 'by');
  assert.equal(read.author, 'Marinmuseum');
});

test('a museum page with no licence is refused', () => {
  const html = '<img src="https://ems.dimu.org/image/AAAAAAAA01?d=1">';
  assert.throws(() => readDigitaltMuseum(html, 'AAAAAAAA01', PAGE), /no Creative Commons/);
});

test('matching ignores hyphens, spaces and decimal commas', () => {
  const record = { title: '6,5 mm patron', tags: [{ name: 'TEC 9' }] };
  assert.ok(namesAll(record, '6.5mm'));
  assert.ok(namesAll(record, 'TEC-9'));
  assert.ok(!namesAll(record, 'patron 7,5'));
});

test('a failed request throws; it is never an empty result', async (t) => {
  process.env.OPENVERSE_CLIENT_ID = 'test-id';
  process.env.OPENVERSE_CLIENT_SECRET = 'test-secret';
  // A wait this long is past what the client will sit through, so it gives up
  // at once instead of sleeping in the test.
  const limited = new Response('{}', { status: 429, headers: { 'retry-after': '3600' } });
  t.mock.method(globalThis, 'fetch', async () => limited.clone());

  await assert.rejects(searchImages('revolver'), /429/);
  await assert.rejects(sourceText('https://example.test/page'), /429/);
});
