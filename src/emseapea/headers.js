/**
 * Security headers on every response this app sends.
 * *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * A header the app's own route already set is kept: a route that needs a
 * different Content-Security-Policy sets its own, in the app's code, where a
 * reviewer can see it.
 *
 * CACHING IS NOT THE APP'S TO DECIDE for anything behind sign-in (emseapea
 * EMS-753, D460): a page or file kept by a browser or a cache in between is
 * one that somebody signed out, or somebody else, can be shown.
 */

/**
 * What Emseapea looks for in a BUILT app's starting module (D403): a build that
 * does not start from this front door does not contain it, and is refused at
 * publish. It is sent on every response, which keeps a bundler from dropping
 * it.
 */
export const TEMPLATE_CORE_MARKER = 'emseapea-template-core';

export const SECURITY_HEADERS = {
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

/** What tells a cache other than the browser's to keep an answer. */
const OTHER_CACHES = [
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'surrogate-control',
  'expires',
];

/**
 * The same response, with the security headers it did not set itself, and with
 * how long it may be kept:
 *
 *   'never'    not at all, whatever the app said. Everything behind sign-in,
 *              and every answer of the front door's own.
 *   'visitor'  an open page to somebody not signed in: as the app or the file
 *              server said, but never as the answer for somebody signed in.
 *   'as-is'    the front door's script, which is the same for everybody.
 *
 * 'never' is the default, so an answer nobody thought about is not kept.
 */
export function withSecurityHeaders(response, keep = 'never') {
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!secured.headers.has(name)) secured.headers.set(name, value);
  }
  secured.headers.set('x-emseapea-template', TEMPLATE_CORE_MARKER);
  if (keep === 'never') {
    secured.headers.set('cache-control', 'private, no-store');
    for (const name of OTHER_CACHES) secured.headers.delete(name);
  }
  if (
    keep === 'visitor' &&
    !/(^|[\s,])(cookie|\*)([\s,]|$)/i.test(secured.headers.get('vary') ?? '')
  ) {
    secured.headers.append('vary', 'Cookie');
  }
  return secured;
}
