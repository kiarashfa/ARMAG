/**
 * What a photograph says about itself: the licence in words, and the flat record the full-screen
 * viewer is handed. The viewer is an island, so everything it shows is resolved here at build time.
 */
import { ATTRIBUTION_REQUIRED, type ImageCredit, type ImageRef } from '../../schemas/primitives.ts';
import { assetUrl } from './href.ts';
import { srcsetFor } from './srcset.ts';

const LICENSE_LABEL: Record<string, string> = {
  cc0: 'CC0, public domain dedication',
  'public-domain': 'Public domain',
  'cc-by': 'CC BY',
  'cc-by-sa': 'CC BY-SA',
  'cc-by-nc': 'CC BY-NC',
  'cc-by-nd': 'CC BY-ND',
  gfdl: 'GFDL',
  ogl: 'Open Government Licence',
  'licence-ouverte': 'Licence Ouverte',
  'manufacturer-press-grant': 'Manufacturer press grant',
  'fair-use-editorial': 'Copyrighted, reproduced for reference',
  'trademark-nominative-use': 'Trademark, nominative use',
};

export function licenseLabel(credit: ImageCredit): string {
  const name = LICENSE_LABEL[credit.licenseType] ?? credit.licenseType;
  return credit.licenseVersion ? `${name} ${credit.licenseVersion}` : name;
}

export interface ViewerPhoto {
  src: string;
  srcset?: string;
  alt: string;
  caption?: string;
  width?: number;
  height?: number;
  title?: string;
  author?: string;
  attributionRequired: boolean;
  license: string;
  licenseUrl?: string;
  sourceUrl?: string;
  book?: string;
  licenseNote?: string;
}

export function viewerPhoto(image: ImageRef): ViewerPhoto {
  const { credit } = image;
  const src = assetUrl(image.src);
  return {
    src,
    srcset: srcsetFor(src, image.width),
    alt: image.alt,
    caption: image.caption,
    width: image.width,
    height: image.height,
    // Wikimedia titles arrive as file names.
    title: credit.title?.replace(/^File:/, '').replace(/\.(jpe?g|png|svg|tiff?|gif|webp)$/i, ''),
    author: credit.author,
    attributionRequired: ATTRIBUTION_REQUIRED.has(credit.licenseType),
    license: licenseLabel(credit),
    licenseUrl: credit.licenseUrl,
    sourceUrl: credit.sourceUrl,
    book: credit.book,
    licenseNote: credit.licenseNote,
  };
}
