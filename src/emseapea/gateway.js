/**
 * The one way this app calls its organisation's gateway.
 * *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * TWO things identify a call, and they are not interchangeable:
 *
 *   the binding, or the app's key             which APP is calling
 *   X-Emseapea-Person: <the person's token>     which PERSON it is calling for
 *
 * The app is not identified by a vendor token, and nothing identifying it
 * reaches the vendor: call the gateway, never the vendor's own host, and the
 * gateway uses real vendor credentials this app never sees.
 * Vendor documentation will tell you to do something different; it is
 * describing ungoverned access.
 *
 * The person token says who is signed in, and for a system reached "only what
 * the person using it can already see" it is not optional. On Google
 * Workspace it decides whose Drive, mail and directory view come back — the
 * gateway signs an assertion naming that person — so with nothing forwarded
 * there is nobody to act as and the gateway REFUSES rather than substituting
 * somebody. See docs/architecture.md D13 in the emseapea repo.
 *
 * Treat the person token as opaque cargo: do not decode it, do not log it, do
 * not put it in a URL, and do not send it anywhere except GATEWAY_URL.
 *
 * WHICH APP IS CALLING (emseapea D403). On Cloudflare the deploy gives this app
 * a service binding, EMSEAPEA_GATEWAY, and the gateway learns which app is
 * calling from the platform itself: this app holds no key. Where there is no
 * binding, the deploy gives it GATEWAY_URL and CREDENTIAL_HANDLE instead. Never
 * write either into the code: Emseapea's checks refuse an app that does.
 */
import { PERSON_HEADER } from './env.js';

/** The host a binding is called on. A binding ignores it; it is here only so
 *  the request has a URL. */
const BINDING_ORIGIN = 'https://gateway.binding';

/**
 * One call through the gateway, on behalf of one person.
 *
 * `path` is the gateway path, `/u/<system>/...`, as CONNECTORS.md gives it.
 * `personToken` is a required argument rather than an optional one on
 * purpose: there is deliberately no call-as-nobody path through this function,
 * so a route with no person has to decide what to do about that instead of
 * quietly getting a weaker call.
 *
 * `init` is the rest of the request — `method`, `body`, extra `headers` — for a
 * write. A redirect is answered, never followed (D397).
 */
export async function callGateway(env, path, personToken, init = {}) {
  if (!personToken) throw new Error('callGateway needs the signed-in person');
  if (!String(path).startsWith('/u/')) throw new Error('callGateway takes a /u/<system>/ path');
  const headers = new Headers(init.headers);
  headers.delete('authorization');
  headers.set(PERSON_HEADER, personToken);
  if (!headers.has('accept')) headers.set('accept', 'application/json');
  const request = { ...init, headers, redirect: 'manual' };

  if (env?.EMSEAPEA_GATEWAY) {
    return env.EMSEAPEA_GATEWAY.fetch(new Request(new URL(path, BINDING_ORIGIN), request));
  }
  if (!env?.GATEWAY_URL || !env?.CREDENTIAL_HANDLE) {
    throw new Error(
      'This app was given no way to reach its gateway. Redeploy it through emseapea.',
    );
  }
  headers.set('authorization', `Bearer ${env.CREDENTIAL_HANDLE}`);
  return fetch(`${String(env.GATEWAY_URL).replace(/\/+$/, '')}${path}`, request);
}
