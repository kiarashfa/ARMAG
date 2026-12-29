/**
 * The `cartridges` collection.
 *
 * First-class entities, not tags. A cartridge is **the input to every ballistic
 * calculation on the site**, so it is sourced once here rather than re-typed on
 * every gun that chambers it — which is also why a wrong figure in this file is
 * more expensive than a wrong figure anywhere else.
 *
 * The cartridge page is also the caliber taxonomy page: the deliberate
 * exception to "taxonomy pages own no content".
 *
 * ── What is deliberately NOT here ──────────────────────────────────────────
 * There is no powder-charge field, and there never will be. Charge weights are
 * handloading data, puts fabrication instructions of any kind
 * outside the editorial line. Published velocity per barrel length is a
 * measurement; a charge weight is a recipe.
 */
import { z } from 'zod';

import {
  imageRef,
  introducedYear,
  nativeName,
  propertyValue,
  slug,
  trustFields,
  wikidataId,
  yearRange,
} from './primitives.ts';

/** Head and rim geometry — what a bolt face has to deal with. */
export const caseType = z.enum([
  'rimmed',
  'semi-rimmed',
  'rimless',
  'rebated-rim',
  'belted',
  'shotshell',
  /** Combustible paper case with no head or rim, as in the needle guns. */
  'paper',
  /** No case at all: there is no head or rim to describe. */
  'caseless',
  /** A sealed charge that is loaded and discharged as part of a barrel pack. */
  'barrel-pack',
  /** A conventional case whose head no source describes. */
  'not-recorded',
]);
export type CaseType = z.infer<typeof caseType>;

/**
 * Body profile. Not in the original field list; added because bottleneck
 * versus straight-wall is a real, filterable, sourceable fact that readers
 * search on, and because it is one enum rather than a new subsystem.
 */
export const caseShape = z.enum(['straight', 'tapered', 'bottleneck']);
export type CaseShape = z.infer<typeof caseShape>;

/** The body whose dimensions and pressures this entry transcribes. */
export const standardsBody = z.enum(['saami', 'cip', 'nato', 'none']);
export type StandardsBody = z.infer<typeof standardsBody>;

/**
 * A cartridge alias.
 *
 * Not in the original field list, and added deliberately: `.308 Winchester` and
 * `7.62×51mm NATO` are the same cartridge under two names, `9×19mm` answers to
 * four, and "9mm vs .45" is the site's highest-traffic query class. Without
 * aliases in the index, the most-searched terms on the site find nothing.
 */
export const cartridgeAlias = z.object({
  name: z.string().min(1),
  kind: z.enum(['commercial', 'military', 'metric', 'imperial', 'nickname', 'native']),
  note: z.string().optional(),
});
export type CartridgeAlias = z.infer<typeof cartridgeAlias>;

/**
 * One sourced velocity measurement: this load, out of this barrel length.
 *
 * The pair is the whole point. A gun's velocity is
 * **interpolated between two sourced points** and rendered labelled as
 * interpolated; extrapolation beyond the sourced range is forbidden, and the
 * "≈25 fps per inch" rule of thumb never appears in this codebase. It is a
 * fabrication with a lab coat on, and a unit test asserts no such constant
 * exists.
 */
export const velocityPoint = z.object({
  barrelLength: propertyValue('mm'),
  velocity: propertyValue('m/s'),
});
export type VelocityPoint = z.infer<typeof velocityPoint>;

export const cartridgeLoad = z
  .object({
    id: slug,
    name: z.string().min(1),
    manufacturer: z.string().optional(),
    bulletMass: propertyValue('g'),
    /**
     * Mass of the COMPLETE loaded round, not the bullet.
     *
     * Needed by `lib/math/mass.ts`: loaded mass is
     * empty + magazine + n x cartridge, and using the bullet
     * mass there would understate a full magazine by more than the magazine
     * itself weighs. Rarely published, so usually absent — which is an honest
     * gap, not a licence to derive one.
     */
    cartridgeMass: propertyValue('g').optional(),
    /** Bullet construction as published, e.g. 'FMJ', 'JHP', 'soft point'. */
    bulletType: z.string().optional(),
    /** Ballistic coefficients. G7 is the honest one for boat-tail rifle bullets. */
    bcG1: propertyValue('').optional(),
    bcG7: propertyValue('').optional(),
    velocityByBarrel: z.array(velocityPoint).default([]),
  })
  .superRefine((load, ctx) => {
    const lengths = load.velocityByBarrel
      .map((p) => p.barrelLength.value)
      .filter((v): v is number => v !== null);
    const duplicates = lengths.filter((v, i) => lengths.indexOf(v) !== i);
    if (duplicates.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['velocityByBarrel'],
        message: `two velocity points share barrel length ${duplicates[0]} mm — interpolation would be ambiguous. Merge them, or record the conflict with status 'conflicting-sources'`,
      });
    }
  });
export type CartridgeLoad = z.infer<typeof cartridgeLoad>;

// ---------------------------------------------------------------------------
// Narrative frontmatter — src/content/cartridges/<slug>.mdx
// ---------------------------------------------------------------------------

export const cartridgeNarrativeSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
  })
  .strict();
export type CartridgeNarrative = z.infer<typeof cartridgeNarrativeSchema>;

// ---------------------------------------------------------------------------
// Structured data — src/content/cartridgeData/<slug>.json
// ---------------------------------------------------------------------------

export const cartridgeDataSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    nativeName: nativeName.optional(),
    wikidataId: wikidataId.optional(),
    aliases: z.array(cartridgeAlias).default([]),

    /** Often a person rather than a company, so free text, not a maker ref. */
    designedBy: z.string().optional(),
    /**
     * Optional, unlike a firearm model's. A 12-gauge shell is a lineage rather
     * than a product launch: the gauge predates the metallic cartridge and the
     * modern 12/70 shell has no single introduction date anybody publishes.
     * Requiring the field would have guaranteed an invented year on exactly
     * the entries where nobody could check it. Found authoring the shotshells
     * in the first entries.
     */
    introduced: introducedYear.optional(),
    productionYears: yearRange.optional(),

    standard: standardsBody,
    caseType,
    caseShape: caseShape.optional(),

    /**
     * Optional because a shotshell has no single projectile: it may leave the
     * barrel as nine 00 pellets, one slug or a sabot, and picking one of those
     * to call "the bullet" would be inventing a fact. A shotshell records
     * `boreDiameter` instead, and the refinement below enforces the choice
     * rather than leaving it to an author's memory. Discovered authoring the
     * Remington 870 in the first entries.
     */
    bulletDiameter: propertyValue('mm').optional(),
    /** Bore diameter — the meaningful calibre figure for a shotshell. */
    boreDiameter: propertyValue('mm').optional(),
    caseLength: propertyValue('mm'),
    overallLength: propertyValue('mm'),
    /** Rim, neck and base diameters, where the datasheet gives them. */
    rimDiameter: propertyValue('mm').optional(),
    neckDiameter: propertyValue('mm').optional(),
    baseDiameter: propertyValue('mm').optional(),

    maxPressure: propertyValue('MPa').optional(),
    /**
     * Which body's pressure figure this is. SAAMI and C.I.P. measure
     * differently and their numbers are not interchangeable, so an unlabelled
     * pressure is worse than none.
     */
    pressureStandard: z.enum(['saami', 'cip', 'nato']).optional(),

    /**
     * Loads are rows, not a collection: they are not independently interesting
     * enough for URLs, and as entities they would multiply into thousands of
     * orphans. An identity-only cartridge simply has none.
     */
    loads: z.array(cartridgeLoad).default([]),

    images: z.array(imageRef).default([]),

    ...trustFields,
  })
  .strict()
  .superRefine((cartridge, ctx) => {
    if (
      cartridge.maxPressure &&
      cartridge.maxPressure.value !== null &&
      !cartridge.pressureStandard
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['pressureStandard'],
        message:
          'a maximum pressure must say which body measured it — SAAMI and C.I.P. use different methods and their figures are not interchangeable',
      });
    }
    const isShotshell = cartridge.caseType === 'shotshell';
    if (isShotshell) {
      if (cartridge.bulletDiameter) {
        ctx.addIssue({
          code: 'custom',
          path: ['bulletDiameter'],
          message: 'a shotshell has no single projectile diameter — record `boreDiameter` instead',
        });
      }
      if (!cartridge.boreDiameter) {
        ctx.addIssue({
          code: 'custom',
          path: ['boreDiameter'],
          message: 'a shotshell must record its `boreDiameter`',
        });
      }
    } else if (!cartridge.bulletDiameter) {
      ctx.addIssue({
        code: 'custom',
        path: ['bulletDiameter'],
        message: 'a cartridge with a single projectile must record its `bulletDiameter`',
      });
    }

    const loadIds = cartridge.loads.map((l) => l.id);
    const dupes = [...new Set(loadIds.filter((id, i) => loadIds.indexOf(id) !== i))];
    if (dupes.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['loads'],
        message: `duplicate load id(s): ${dupes.join(', ')}`,
      });
    }
  });
export type CartridgeData = z.infer<typeof cartridgeDataSchema>;
