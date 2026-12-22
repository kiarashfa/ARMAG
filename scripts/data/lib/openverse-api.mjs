/**
 * The authenticated request layer for the Openverse API.
 *
 * The client credential is shared with other projects and capped at 100
 * requests a minute and 10,000 a day, so three things live here:
 *
 *  - calls are spaced out well under the per-minute cap;
 *  - the token is cached in `.cache/` (gitignored) and reused until it expires,
 *    so each command does not spend a request minting a new one;
 *  - a 429 waits for `Retry-After` and tries again, and gives up loudly when
 *    the wait is too long to be worth sitting through.
 *
 * Every failure throws. A request that did not succeed must never reach the
 * caller looking like a search that found nothing. Neither the credential nor
 * the token is ever put in a message.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireKey } from './env.mjs';

const API = 'https://api.openverse.org/v1';
const REPO_ROOT = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const TOKEN_FILE = path.join(REPO_ROOT, '.cache', 'openverse-token.json');

/** Names the project and its repository, and nothing about a person. */
export const OPENVERSE_USER_AGENT = 'ARMAG/1.3 (https://github.com/kiarashfa/ARMAG)';

const MIN_GAP_MS = 1000;
const MAX_ATTEMPTS = 4;
/** Longer than this and the daily allowance is spent: stop rather than sleep. */
const MAX_WAIT_S = 120;
const TIMEOUT_MS = 60000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let lastCallAt = 0;

/** One request with spacing, timeout, and backoff on 429 and 5xx. */
async function send(url, init) {
  const label = `${init.method ?? 'GET'} ${url}`;
  for (let attempt = 1; ; attempt += 1) {
    const gap = lastCallAt + MIN_GAP_MS - Date.now();
    if (gap > 0) await sleep(gap);
    lastCallAt = Date.now();

    let response;
    try {
      response = await fetch(url, {
        ...init,
        headers: {
          'User-Agent': OPENVERSE_USER_AGENT,
          Accept: 'application/json',
          ...init.headers,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS) throw new Error(`Openverse ${label} failed: ${error.message}`);
      await sleep(2000 * attempt);
      continue;
    }

    if (response.status === 429 || response.status >= 500) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const wait = retryAfter > 0 ? retryAfter : (response.status === 429 ? 20 : 3) * attempt;
      if (attempt < MAX_ATTEMPTS && wait <= MAX_WAIT_S) {
        console.error(`Openverse HTTP ${response.status}, retrying in ${wait}s`);
        await sleep(wait * 1000);
        continue;
      }
      throw new Error(
        `Openverse ${label} → HTTP ${response.status}` +
          (response.status === 429
            ? ` (rate limited; retry after ${wait}s). The key is shared, so wait before trying again.`
            : ''),
      );
    }
    return response;
  }
}

async function readJson(response, label) {
  try {
    return await response.json();
  } catch {
    throw new Error(`Openverse ${label} did not answer with JSON (HTTP ${response.status})`);
  }
}

async function mintToken() {
  const response = await send(`${API}/auth_tokens/token/`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: requireKey('OPENVERSE_CLIENT_ID', 'the Openverse image search'),
      client_secret: requireKey('OPENVERSE_CLIENT_SECRET', 'the Openverse image search'),
    }),
  });
  // The body of a refused token request is not echoed: it can quote the client.
  if (!response.ok) {
    throw new Error(`Openverse refused the token request → HTTP ${response.status}`);
  }
  const payload = await readJson(response, 'token request');
  if (!payload.access_token) throw new Error('Openverse returned no access token');
  const token = {
    accessToken: payload.access_token,
    // A minute of margin so a token never expires between check and use.
    expiresAt: Date.now() + ((payload.expires_in ?? 3600) - 60) * 1000,
  };
  await mkdir(path.dirname(TOKEN_FILE), { recursive: true });
  await writeFile(TOKEN_FILE, JSON.stringify(token), { mode: 0o600 });
  return token.accessToken;
}

async function accessToken() {
  const cached = await readFile(TOKEN_FILE, 'utf8')
    .then(JSON.parse)
    .catch(() => null);
  if (cached?.accessToken && cached.expiresAt > Date.now()) return cached.accessToken;
  return mintToken();
}

/**
 * A source page or an image file: same identity, spacing and backoff as the API
 * calls, and no credential. Throws on any status but success.
 */
async function sourceGet(url) {
  const response = await send(url, { headers: { Accept: '*/*' } });
  if (!response.ok) throw new Error(`GET ${url} → HTTP ${response.status}`);
  return response;
}

export const sourceJson = async (url) => readJson(await sourceGet(url), `GET ${url}`);
export const sourceText = async (url) => (await sourceGet(url)).text();
export const sourceBytes = async (url) => Buffer.from(await (await sourceGet(url)).arrayBuffer());

/** `GET /v1/<pathname>?<params>` as JSON, authenticated. Throws on any failure. */
export async function openverseGet(pathname, params = {}) {
  const url = new URL(`${API}/${pathname}`);
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) url.searchParams.set(name, String(value));
  }

  const request = async (token) =>
    send(url.toString(), { headers: { Authorization: `Bearer ${token}` } });

  let response = await request(await accessToken());
  if (response.status === 401) {
    // Revoked or expired early: drop the cached copy and mint exactly once.
    await rm(TOKEN_FILE, { force: true });
    response = await request(await mintToken());
  }
  if (!response.ok) {
    throw new Error(`Openverse GET ${url} → HTTP ${response.status}`);
  }
  return readJson(response, `GET ${url}`);
}
