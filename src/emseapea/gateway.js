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
 *
 * THE APP'S OWN STORAGE (emseapea EMS-622) is not a system, and nobody signs in
 * to it, so it has its own call: `callStorage`. It reaches the gateway the same
 * way and only reaches the storage this app was granted. The person is said here
 * too, so that emseapea can refuse a call for somebody the app is not for
 * (emseapea D456). They are never told to the storage itself.
 */
import { own, PERSON_HEADER } from './env.js';

/** The host a binding is called on. A binding ignores it; it is here only so
 *  the request has a URL. */
const BINDING_ORIGIN = 'https://gateway.binding';

/**
 * The path as it will arrive, or an error when that is not the path as written.
 * `..`, `%2e%2e` and `\\` are resolved on the way out, so what was checked would
 * not be what was called: `/u/<storage>/../google/` is a call to Google, with the
 * person attached. And `#` ends an address, so `a#b.csv` would arrive as `a`.
 * Everything below works on the answer and never on the text.
 */
function gatewayPath(path, say) {
  const [asked] = String(path).split('?');
  if (!asked.startsWith('/u/')) throw new Error(say);
  const url = new URL(String(path), BINDING_ORIGIN);
  const [before, after] = [asked, url.pathname].map((p) => p.split('/').map(plainly));
  const changed = url.hash !== '' || String(path).endsWith('#');
  if (changed || url.origin !== BINDING_ORIGIN || before.join('\n') !== after.join('\n')) {
    throw new Error(
      `${say}. This one would arrive as another path: write it without ".." or "\\", and ` +
        'encode the name with encodeURIComponent',
    );
  }
  return { system: url.pathname.split('/')[2], path: url.pathname + url.search };
}

/** One part of a path, decoded: a space is the same path written another way. */
function plainly(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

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
  const to = gatewayPath(path, 'callGateway takes a /u/<system>/ path');
  const headers = new Headers(own(init).headers);
  headers.set(PERSON_HEADER, personToken);
  return send(env, to.path, headers, init);
}

/**
 * One call to this app's OWN storage: its files, or its database through the
 * gateway (emseapea EMS-622).
 *
 * `path` is `/u/<storage key>/...`, as CONNECTORS.md gives it. The key has to
 * be one this app was granted, as the deploy lists it in `EMSEAPEA_STORAGE`.
 * Anything else is refused here, before a request is made: this is not a way
 * to call a system as nobody. Systems go through `callGateway`.
 *
 * `personToken` is `viewer.token`: whoever the call is for. Leave it out only
 * where there is nobody, at an open page or in work nobody asked for. An app
 * that is not for everyone will be refused such a call (emseapea D456). A person
 * put in `init.headers` is dropped: this argument is the one way to name one.
 */
export async function callStorage(env, path, init = {}, personToken = undefined) {
  const { system: key, path: to } = gatewayPath(path, 'callStorage takes a /u/<storage key>/ path');
  if (!grantedStorageKeys(env).includes(key)) {
    throw new Error(
      `callStorage reaches only this app's own storage, and "${key}" is not in ` +
        'EMSEAPEA_STORAGE. Call a system with callGateway.',
    );
  }
  const headers = new Headers(own(init).headers);
  headers.delete(PERSON_HEADER);
  if (personToken) headers.set(PERSON_HEADER, personToken);
  return send(env, to, headers, init);
}

/** The storage keys the deploy granted this app (`EMSEAPEA_STORAGE`, JSON). */
function grantedStorageKeys(given) {
  const env = own(given);
  try {
    const granted = JSON.parse(env.EMSEAPEA_STORAGE ?? '[]');
    return Array.isArray(granted) ? granted.map((g) => own(g).key).filter(Boolean) : [];
  } catch {
    return [];
  }
}

/**
 * Where every call leaves for the gateway. The binding when the deploy gave
 * one, and the key only when it did not. A key the caller put in the headers
 * is always dropped, and a redirect is answered, never followed (D397).
 */
async function send(given, path, headers, init) {
  const env = own(given);
  headers.delete('authorization');
  if (!headers.has('accept')) headers.set('accept', 'application/json');
  const request = own({ ...init, headers, redirect: 'manual' });

  if (env.EMSEAPEA_GATEWAY) {
    return env.EMSEAPEA_GATEWAY.fetch(new Request(new URL(path, BINDING_ORIGIN), request));
  }
  if (!env.GATEWAY_URL || !env.CREDENTIAL_HANDLE) {
    throw new Error(
      'This app was given no way to reach its gateway. Redeploy it through emseapea.',
    );
  }
  headers.set('authorization', `Bearer ${env.CREDENTIAL_HANDLE}`);
  return fetch(`${String(env.GATEWAY_URL).replace(/\/+$/, '')}${path}`, request);
}
