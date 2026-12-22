/**
 * The notice check has to bite: a stale figure must be rewritten, and a source
 * or licence nobody has listed must be reported rather than left out quietly.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { tally, update } from './third-party.mjs';

const image = (sourceUrl: string, licenseType = 'cc-by', licenseVersion = '2.0') => ({
  src: 'images/x.webp',
  credit: { sourceUrl, licenseType, licenseVersion },
});

const NOTICE = `| cited at a permanent revision link (0 references) |
| identifiers (0 entries carry an identifier) |
| [Openverse](https://openverse.org) | search index |
| cited per figure (0 references) |
| cited per entry (0 manufacturer specification, 0 web references) |

0 images carry a credit: 0 photographs and 0 manufacturer marks.

**Photographs (0)** come from nowhere, each under the license recorded on the image:

| License | Count |
| --- | --- |
| CC0 | 9 |

**Manufacturer marks (0)** are marks. The source page of each is recorded: none.
`;

const records = [
  {
    wikidataId: 'Q1',
    references: [{ type: 'wikipedia' }, { type: 'web' }],
    images: [image('https://www.flickr.com/photos/a/1')],
  },
  { images: [image('https://commons.wikimedia.org/wiki/File:A.jpg', 'cc0')] },
];

test('every figure is brought up to date, and a new source gets a row', () => {
  const { text, problems } = update(NOTICE, tally(records));
  assert.deepEqual(problems, []);
  assert.match(text, /revision link \(1 references\)/);
  assert.match(text, /1 entries carry/);
  assert.match(text, /\[Flickr\]\(https:\/\/www\.flickr\.com\) \| 1 photograph \|/);
  assert.match(text, /2 images carry a credit: 2 photographs and 0 manufacturer marks/);
  assert.match(text, /come from Wikimedia Commons \(1\) and Flickr \(1\), each under/);
  assert.match(text, /\| CC BY \(2\.0: 1\) \| 1 \|\n\| CC0 \| 1 \|\n/);
  // Running it on its own output changes nothing.
  assert.equal(update(text, tally(records)).text, text);
});

test('an unlisted photo source or licence is reported', () => {
  const { problems } = tally([
    { images: [image('https://example.test/a'), image('https://flickr.com/b', 'cc-by-nc')] },
  ]);
  assert.match(problems.join('\n'), /unlisted photo source https:\/\/example\.test\/a/);
  assert.match(problems.join('\n'), /unlisted licence cc-by-nc/);
});

test('a sentence that has gone missing is reported', () => {
  const { problems } = update('nothing here', tally(records));
  assert.match(problems.join('\n'), /no longer has the licence table/);
});
