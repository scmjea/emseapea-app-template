/**
 * THIS APP'S FRONT END: the pages, stylesheets and images in `public/`
 * (emseapea EMS-578, D409).
 * *
 * PROTECTED (emseapea D403, D409). Emseapea checks at publish that this file
 * is byte-identical to the template version this repository was created from,
 * and refuses to publish an app that changed it: it is what holds the
 * Content-Security-Policy the approver agreed to. Your pages are in public/.
 *
 * `npm run build` copies `public/` into `dist/public/`, and package.json names
 * that folder as the front end (`emseapea.build.files`). Emseapea uploads it
 * with the code, from the same build of the same approved commit, so a page
 * cannot change without a new publish and a new sign-off.
 *
 * EVERY REQUEST REACHES THIS WORKER FIRST. The files are not served around it:
 * the front door in `emseapea/front-door.js` checks the viewer, turns away
 * anybody not signed in unless the file is one of the app's open pages, and only then
 * asks `serveFrontEnd`, which reads the file through the `ASSETS` binding and adds
 * the headers below. On Cloudflare that is Workers static assets with
 * `run_worker_first`; on Azure it is the runtime's own `ASSETS`.
 *
 * WHAT THE HEADERS HOLD. Scripts, stylesheets and fonts load from this app
 * only, plus the sites listed in package.json's `emseapea.build.scriptSites`
 * — which emseapea showed to whoever approved the app, and passes here as
 * EMSEAPEA_SCRIPT_SITES. The page talks to this app only (`connect-src
 * 'self'`): it reaches other systems through this app's routes, which go
 * through the gateway. No inline scripts — put scripts in their own files.
 */

import { own } from './emseapea/env.js';

/** A site as package.json lists it: `https://host` or `https://host:port`. */
const SITE =
  /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/;

/** The listed sites, each checked again here: a setting is not trusted to be well formed. */
export function scriptSites(given) {
  const env = own(given);
  return String(env.EMSEAPEA_SCRIPT_SITES ?? '')
    .split(/\s+/)
    .filter((s) => SITE.test(s));
}

/** The Content-Security-Policy every front-end file is served with. */
export function contentSecurityPolicy(env) {
  const sites = scriptSites(env);
  const plus = sites.length > 0 ? ` ${sites.join(' ')}` : '';
  return [
    "default-src 'self'",
    `script-src 'self'${plus}`,
    `style-src 'self'${plus}`,
    `font-src 'self'${plus}`,
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * The file this request names, with the headers above, or `undefined` when
 * there is none — no front end, not a GET or HEAD, or no such file — so the
 * caller answers it as it always did.
 */
export async function serveFrontEnd(request, given) {
  const env = own(given);
  if (!env.ASSETS || (request.method !== 'GET' && request.method !== 'HEAD')) return undefined;
  const file = await env.ASSETS.fetch(request);
  if (file.status === 404) return undefined;
  const headers = new Headers(file.headers);
  headers.set('content-security-policy', contentSecurityPolicy(env));
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'same-origin');
  return new Response(file.body, { status: file.status, statusText: file.statusText, headers });
}
