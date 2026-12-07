// @ts-check
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import svelte from '@astrojs/svelte';
import tailwindcss from '@tailwindcss/vite';

import integrity from './src/integrations/integrity.ts';
import responsiveImages from './src/integrations/responsive-images.ts';
import { aliasRedirects } from './src/integrations/alias-redirects.ts';
import rehypeCrosslink from './src/integrations/rehype-crosslink.ts';
import rehypeGlossary from './src/integrations/rehype-glossary.ts';

/*
 * Cloud save ids (public by design, never secrets): from `.env` locally, from the GitHub
 * repository variables in CI (`.github/workflows/deploy.yml`). The browser code reads them as
 * `PUBLIC_` copies; a missing id hides that provider's button.
 */
const ENV_FILE = new URL('./.env', import.meta.url);
const LOCAL_ENV = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : {};
for (const name of ['GOOGLE_CLIENT_ID', 'DROPBOX_APP_KEY']) {
  const value = process.env[name] || LOCAL_ENV[name];
  if (value) process.env[`PUBLIC_${name}`] = value;
}

/**
 * While the site lives on the github.io subdomain, `site` is the
 * user domain and `base` is the repository name.
 *
 * `BASE` must match the repository name character for character: GitHub Pages
 * serves a project site at `https://<user>.github.io/<repo>/` and that path is
 * case-sensitive, so a lowercase `/armag` 404s. Repo is `kiarashfa/ARMAG`.
 *
 * Moving to a custom domain later is a two-line change here and nothing else,
 * because every internal link is built through `href()` and every asset URL
 * through `assetUrl()` rather than being hardcoded.
 */
export const SITE = 'https://kiarashfa.github.io';
export const BASE = '/ARMAG';

/**
 * Paths kept out of the sitemap.
 *
 * `/armory/` and `/user/` (the profile and the Dropbox return page) carry the visitor's own
 * state. Each is `noindex` in the document
 * head and it is **not** disallowed in `robots.txt`, which is the whole point:
 * a blocked page is never fetched, so the `noindex` on it is never read, and
 * it can sit in the index as "fetched but not indexed" forever. Excluding it
 * here removes the invitation without removing the instruction.
 *
 * Exported so `check-site.mjs` asserts against this list rather than a second
 * copy that could drift out of step with it.
 */
export const NOINDEX_PATHS = ['/armory/', '/user/'];

const CONTENT_ROOT = fileURLToPath(new URL('./src/content', import.meta.url));

/**
 * Every alias an entry declares becomes a static redirect to the
 * canonical URL, so a guessed or linked "/guns/m9/" lands somewhere instead of
 * 404ing, and no second page claims to be the entry. See
 * `alias-redirects.ts` for the three rules that decide which aliases qualify.
 */
const ALIAS_REDIRECTS = aliasRedirects(CONTENT_ROOT, BASE);

// https://astro.build/config
export default defineConfig({
  site: SITE,
  base: BASE,
  // Canonical URLs always end in a slash.
  trailingSlash: 'always',
  redirects: ALIAS_REDIRECTS,
  // GitHub Pages cannot run a server; static is the only valid output.
  output: 'static',
  integrations: [
    // `integrity` first: the build must stop on bad content before anything
    // else has spent time on it.
    integrity(),
    mdx(),
    svelte(),
    sitemap({
      filter: (page) => !NOINDEX_PATHS.some((path) => new URL(page).pathname === `${BASE}${path}`),
    }),
    responsiveImages(),
  ],
  markdown: {
    /**
     * Internal link density with no manual upkeep.
     * Both plugins derive their vocabulary from the content files rather than
     * from anything typed, so the links survive a rename.
     *
     * **Order is load-bearing.** Entry names run first: they are the more
     * specific claim on a piece of text, and once an entry link exists the
     * glossary pass cannot reach inside it, because `a` is a skip tag in the
     * shared walker.
     *
     * Configured through `unified({...})` rather than the top-level
     * `markdown.rehypePlugins`, which Astro 7 deprecates and warns about on
     * every dev-server start. `@astrojs/mdx` extends this config by default,
     * so it is set once here and not twice.
     */
    processor: unified({
      rehypePlugins: [
        [rehypeCrosslink, { contentRoot: CONTENT_ROOT, base: BASE }],
        [rehypeGlossary, { contentRoot: CONTENT_ROOT, base: BASE }],
      ],
    }),
  },
  vite: {
    // Tailwind v4 is a Vite plugin, not an Astro integration.
    plugins: [tailwindcss()],
  },
});
