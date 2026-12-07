/**
 * `/profile-photos.json`: the photos the profile picture dialog offers, one list of entries with
 * the pictures each one has. Built from the same content the pages render from.
 *
 * Only photos under a licence that allows reuse with credit are listed (public domain, CC0, CC BY,
 * CC BY-SA, OGL, Licence Ouverte): a profile picture is a cropped copy kept in the visitor's own
 * save, so photos used here by fair use or a press grant, or under a no-derivatives or
 * non-commercial licence, are left out. The credit travels with each photo so the dialog can show
 * it.
 */
import type { APIRoute } from 'astro';

import { getGuns } from '../lib/content/entries.ts';
import { assetUrl, href } from '../lib/content/href.ts';
import { derivativeOf } from '../lib/content/srcset.ts';
import type { ImageRef } from '../schemas/primitives.ts';

const REUSABLE = new Set(['cc0', 'public-domain', 'cc-by', 'cc-by-sa', 'ogl', 'licence-ouverte']);
const LABEL: Record<string, string> = {
  cc0: 'CC0',
  'public-domain': 'Public domain',
  'cc-by': 'CC BY',
  'cc-by-sa': 'CC BY-SA',
  ogl: 'Open Government Licence',
  'licence-ouverte': 'Licence Ouverte',
};
const MAX_PER_ENTRY = 4;

/**
 * The five entries the dialog shows first, before anyone searches. Chosen by the owner for how
 * their first photo looks in a round crop (the list is not alphabetical on purpose). An id with no
 * reusable photo is skipped, so the list can be edited freely.
 */
export const PROFILE_PICKS = ['colt-canada-c7', 'iwi-galil', 'sa80', 'm60-machine-gun', 'famas'];

const creditOf = ({ credit }: ImageRef): string => {
  const licence = `${LABEL[credit.licenseType] ?? credit.licenseType}${
    credit.licenseVersion && /^cc-/.test(credit.licenseType) ? ` ${credit.licenseVersion}` : ''
  }`;
  return credit.author ? `${credit.author}, ${licence}` : licence;
};

export const GET: APIRoute = async () => {
  const guns = await getGuns();
  const entries = guns
    .map((gun) => {
      const images = gun.data.images.filter((image: ImageRef) =>
        REUSABLE.has(image.credit.licenseType),
      );
      return {
        id: gun.id,
        name: gun.data.name,
        url: href('guns', gun.id),
        photos: images.slice(0, MAX_PER_ENTRY).map((image) => {
          const url = assetUrl(image.src);
          const wide = (image.width ?? 0) > 1000 && /\.webp$/i.test(url);
          return {
            src: url,
            thumb: wide ? derivativeOf(url) : url,
            alt: image.alt,
            credit: creditOf(image),
          };
        }),
      };
    })
    .filter((entry) => entry.photos.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));

  const known = new Set(entries.map((entry) => entry.id));
  const featured = PROFILE_PICKS.filter((id) => known.has(id));

  return new Response(JSON.stringify({ version: 2, featured, entries }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=0, must-revalidate',
    },
  });
};
