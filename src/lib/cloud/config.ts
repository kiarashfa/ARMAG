// Cloud save settings of this app. The cloud code itself is shared (types.ts, engine.ts, ...).
// Keep this file small: pages that only show the dot import it. Never rename the file or the
// keys: visitors who connected a cloud already have saves and settings under these names.

import { href } from '../content/href.ts';
import type { CloudConfig } from './types.ts';

export const cloudConfig: CloudConfig = {
  fileName: 'armag-save.json',
  // The `armag:` prefix is the one the whole site uses for its own storage (lib/storage).
  keys: { cloud: 'armag:cloud', changed: 'armag:changed', pkce: 'armag:dropbox-pkce' },
  events: { cloud: 'armag:cloud', changed: 'armag:changed' },
  googleClientId: import.meta.env?.PUBLIC_GOOGLE_CLIENT_ID ?? '',
  dropboxAppKey: import.meta.env?.PUBLIC_DROPBOX_APP_KEY ?? '',
  // Registered with Dropbox exactly: https://kiarashfa.github.io/ARMAG/user/ (trailing slash).
  redirectUri: () => new URL(href('user'), location.origin).href,
};
