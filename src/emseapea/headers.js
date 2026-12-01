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

/** The same response, with the security headers it did not set itself. */
export function withSecurityHeaders(response) {
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!secured.headers.has(name)) secured.headers.set(name, value);
  }
  secured.headers.set('x-emseapea-template', TEMPLATE_CORE_MARKER);
  return secured;
}
