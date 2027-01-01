/**
 * THE PAGES ANYBODY MAY OPEN WITHOUT SIGNING IN (emseapea EMS-753, D460).
 *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * Every page, file and route of this app is behind sign-in, except the ones
 * package.json names as `emseapea.openPages`. Emseapea reads that list at the
 * commit it checked, shows it to whoever approves the publish, and passes it
 * in as EMSEAPEA_OPEN_PAGES, separated by spaces. The list in the running app
 * is that setting and never package.json, so nothing opens unseen. No setting
 * means nothing is open.
 *
 * MATCHING IS ON THE PLAIN ADDRESS. An address that could be read in two ways
 * (an encoded character, two slashes, a dot segment) is never open and is
 * never tidied up first: two readers that disagree is how a gate is passed.
 *
 * Emseapea has its own copy of these rules, `packages/shared/src/open-pages.ts`
 * there, and its tests hold the two together. Change both or neither.
 */

import { own } from './env.js';

export const OPEN_PAGES_LIMITS = Object.freeze({
  entries: 50,
  entryLength: 200,
  totalLength: 4000,
});

/** Everything of the front door's own is under here, and is never the app's. */
export const FRONT_DOOR_FOLDER = '/auth/emseapea/';

const PLAIN = /^\/(?:[A-Za-z0-9_@~+.-]+(?:\/[A-Za-z0-9_@~+.-]+)*\/?)?$/;

/** An address with one reading only. */
function isPlain(address) {
  return PLAIN.test(address) && !address.split('/').some((s) => s === '.' || s === '..');
}

/**
 * Whether this is an entry a list may hold: an address, or a folder ending in
 * `/*`. Never `/*` alone, and nothing of the front door's.
 */
export function isOpenPageEntry(entry) {
  if (typeof entry !== 'string' || entry.length > OPEN_PAGES_LIMITS.entryLength) return false;
  if (`${entry}/`.startsWith(FRONT_DOOR_FOLDER)) return false;
  if (!entry.endsWith('/*')) return isPlain(entry);
  const folder = entry.slice(0, -2);
  return !folder.endsWith('/') && isPlain(folder);
}

/**
 * The open pages the deploy gave this app. A setting is not trusted to be well
 * formed: an entry that breaks the rules opens nothing, and nor does a list
 * past its limits.
 */
export function openPages(given) {
  const env = own(given);
  const setting = String(env.EMSEAPEA_OPEN_PAGES ?? '');
  const entries = setting.split(/\s+/).filter(Boolean);
  if (setting.length > OPEN_PAGES_LIMITS.totalLength) return [];
  if (entries.length > OPEN_PAGES_LIMITS.entries) return [];
  return entries.filter(isOpenPageEntry);
}

/**
 * Whether an address is one of the open pages. `pathname` is the platform's
 * own reading of it (`new URL(request.url).pathname`), which the app and the
 * file server get too. A folder opens what is under it, not its own address.
 */
export function isOpenPage(pathname, list) {
  if (!isPlain(pathname)) return false;
  return list.some((entry) =>
    entry.endsWith('/*')
      ? pathname.startsWith(entry.slice(0, -1)) && pathname.length > entry.length - 1
      : pathname === entry,
  );
}
