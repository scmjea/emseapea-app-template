/**
 * Signing a person in, and checking who is looking.
 * *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * ---------------------------------------------------------------------------
 * WHERE THE PERSON TOKEN COMES FROM. Read this before you ship.
 * ---------------------------------------------------------------------------
 * Either of two ways, and this app does both:
 *
 *   1. **A caller already holds one.** An agent or MCP client that has signed
 *      in to emseapea sends its token to this app in the same
 *      `X-Emseapea-Person` header. Relayed as-is.
 *   2. **This app signs the person in itself.** A browser has no such header,
 *      so the app runs the OAuth authorization-code flow against emseapea and
 *      keeps the resulting token for the session. That is the block below.
 *
 * Either way the token is an OAuth access token issued by the emseapea control
 * plane's own sign-in — the same kind of token an MCP client carries. The
 * control plane resolves it to a person and REJECTS it when that person's
 * organisation is not this app's, so a borrowed token from another org buys
 * nothing.
 *
 * ---------------------------------------------------------------------------
 * SIGNING A PERSON IN (EMS-182 registered this app; EMS-185 is this half)
 * ---------------------------------------------------------------------------
 * NOTHING HERE NEEDS EDITING and very little of it should be. Two variables
 * arrive from the deploy, set by emseapea and not by you:
 *
 *   EMSEAPEA_URL        where the control plane lives — an ORIGIN, not an
 *                       endpoint. Endpoints are DISCOVERED at
 *                       `${EMSEAPEA_URL}/.well-known/oauth-authorization-server`
 *                       (RFC 8414) rather than written down here, because this
 *                       repository is a copy that does not track the template:
 *                       a URL frozen into it can never be corrected, and a
 *                       discovery document can.
 *   EMSEAPEA_CLIENT_ID  this app's own OAuth client id.
 *
 * There is deliberately no client secret. The app is registered as a PUBLIC
 * OAuth client and proves itself with **PKCE** — it invents a random
 * `code_verifier`, sends only its SHA-256 hash when it asks for a code, and
 * presents the original when it trades that code for a token. Whoever
 * intercepts the code cannot use it without the verifier, which never left
 * this Worker. That is the whole idea, and it is why an app with no secret is
 * still safe to trust with an authorization code.
 *
 * If those variables are absent — an app deployed before this existed, or into
 * an environment with no control plane address — this app STILL SERVES. It
 * says sign-in is not configured and carries on relaying a person token that
 * arrives on the request. Nothing here fails closed on a binding it never got.
 *
 * WHERE THE SESSION LIVES, AND WHY THERE. A governed app has no KV, no Durable
 * Object and no disk. The only place left to keep anything between requests
 * is the person's own browser, so the token rides in an `HttpOnly; Secure;
 * SameSite=Lax` cookie on this app's own origin, and the app holds no session
 * store at all. The trade-offs, stated rather than assumed:
 *
 *   - **The cookie is NOT signed, and this app does not rely on it being
 *     trustworthy.** A signature would prove we issued the value, and there is
 *     no secret to sign with in any case — every binding this app gets is plain
 *     text, so a "signed" cookie here would have meant inventing a key with
 *     nowhere to keep it. What replaces the signature is a CHECK: the value is
 *     an emseapea access token, and this app asks emseapea whose it is before
 *     acting on it. See VERIFYING THE VIEWER below.
 *
 *     This paragraph used to end *"the value is a bearer token the control
 *     plane validates on every use, so a forged one is simply an invalid token
 *     and is refused upstream"*. That is TRUE OF ONE KIND OF APP and was
 *     written by somebody thinking about that kind: an app that reaches its
 *     system as the signed-in person forwards the token on every call, so the
 *     gateway refuses a forged one and the app gets its session checked for
 *     free. **It is false of an app that reaches its system through an account
 *     its organisation prepared.** That app forwards nothing the gateway
 *     inspects, so nothing anywhere validated its session — and it is exactly
 *     the app that shows people data they cannot otherwise reach. A true
 *     sentence doing duty for a different one, in the security layer, in code
 *     that is copied into every app this product generates.
 *   - **The token is in the browser.** Anything that can read cookies on this
 *     origin can act as the person for up to an hour. `HttpOnly` keeps script
 *     out, `Secure` keeps it off plaintext HTTP, and the `__Host-` prefix stops
 *     a neighbouring host on the same parent domain from writing it.
 *   - **A second cookie says only that there is a sign-in.** It holds the word
 *     "yes", lives exactly as long, and the page's script may read it, so a
 *     page can tell that the sign-in has ended (page-script.js).
 *   - **No refresh token.** We do not ask for `offline_access`. The cookie
 *     expires when the token does (about an hour) and the person signs in
 *     again — one redirect.
 *   - **A renewal key, where emseapea offers one** (emseapea D451), in a third
 *     cookie. See RENEWING WITHOUT LEAVING THE PAGE below.
 *   - **Sessions do not survive a token expiry, and cannot be revoked from
 *     here.** Signing out clears the cookie and hands the token back to the
 *     control plane's revocation endpoint, which is as close to a server-side
 *     session as an app with no storage can get.
 *
 * ---------------------------------------------------------------------------
 * VERIFYING THE VIEWER. This is the front door, and it locks.
 * ---------------------------------------------------------------------------
 * `__Host-` and `HttpOnly` are instructions to a BROWSER. They stop a script
 * and a neighbouring host; they mean nothing at all to an HTTP client, which
 * can send whatever cookie header it likes:
 *
 *     curl -H 'Cookie: __Host-emseapea_person=anything' https://<this app>/
 *
 * So before this app treats anybody as signed in, it asks emseapea whose token
 * that is, at the `userinfo_endpoint` named in the discovery document. That
 * endpoint authenticates with the TOKEN ITSELF — the app presents it as a
 * Bearer and gets back the person, or a 401 — which is what makes it usable
 * from an app with no client secret. It is not the gateway: your app's own
 * data path does not go through the gateway when it reaches a system through a
 * prepared account, so a check that needed the gateway would not be available
 * to the app that needs it most.
 *
 * AND IT ASKS WHICH APP THE TOKEN WAS ISSUED TO. Userinfo names the person
 * behind ANY live emseapea token — one an assistant got by connecting itself,
 * one another organisation's app holds — so a person alone proves only that
 * somebody somewhere signed in. Userinfo also answers `client_id`, the client
 * the token was issued to, and a token is this app's only when that is this
 * app's own `EMSEAPEA_CLIENT_ID`. Anything else is refused, exactly as a 401 is.
 *
 * THREE ANSWERS, NOT TWO, and keeping them apart is the point:
 *
 *   verified      emseapea named a person, for a token issued to this app.
 *                 Serve.
 *   refused       emseapea said the token is no good. Refuse, and clear the
 *                 cookie so the browser stops sending a dead one.
 *   cannot_check  nobody answered — this app has no EMSEAPEA_URL, or the
 *                 control plane is unreachable. **REFUSE.** *We could not
 *                 check* is not *it is fine*, and an app that served on the
 *                 second reading would be an app whose front door opens
 *                 whenever emseapea has an outage.
 *
 * That last one is a DELIBERATE behaviour change and it has a cost. An app
 * that was never handed EMSEAPEA_URL used to relay a person token that arrived
 * on the request; it now refuses one, because it cannot tell whether the token
 * is real and cannot tell whether anything downstream will check. It still
 * SERVES — the home page still answers, and says what is missing.
 *
 * WHAT THIS COSTS ON EVERY REQUEST: one call to emseapea, userinfo. That answer
 * is never kept: a cached "this token is good" is a session store with none of
 * the ability to end a session. If that cost matters for your app, the answer
 * is to verify once per request at the front door — which is what
 * front-door.js does — and not to skip it. The discovery document, which only
 * says WHERE to ask, is kept in memory for a few minutes (`discoverEndpoints`).
 *
 * ---------------------------------------------------------------------------
 * RENEWING WITHOUT LEAVING THE PAGE (emseapea EMS-672, D451).
 * ---------------------------------------------------------------------------
 * Where the discovery document names a renewal address, this app asks for a
 * renewal key when somebody signs in, and trades it for the next hour's token
 * from its own server while they stay on the page. Emseapea asks again each
 * time whether they are still signed in there and may still open this app, and
 * no key works past 24 hours from that sign-in. Where it names none, nothing
 * here runs and the page says "Sign in again" instead.
 *
 * THE KEY IS NOT THE APP'S. Its cookie is taken off the request before
 * src/app.js or the front end is asked (`withoutRenewalKey`), it is never on
 * `viewer`, never in an answer's body and never in a log line. The token is
 * handed to the app; a key that could make tokens for a day is not.
 *
 * SPENT ONCE. Every renewal brings the next key. Another tab renewing in the
 * same minute gets a token and no key, and this app then keeps the cookie it
 * has, which the other tab's answer has already replaced.
 *
 * A LOST ANSWER MUST NOT LOOK LIKE A THEFT. Emseapea ends everything when a
 * spent key comes back after that minute, because it means somebody has a copy.
 * If the answer to a renewal never arrives, this browser is left holding a
 * spent key. So each key is kept with a random name the page can read, and the
 * page never sends a key it first sent more than half a minute ago
 * (page-script.js).
 */
import { PERSON_HEADER, signInConfigured } from './env.js';
import {
  PAGE_HEADER,
  RENEWS_COOKIE,
  SIGN_IN_ENDED_HEADER,
  SIGNED_IN_COOKIE,
} from './page-script.js';
import { json, page } from './shell.js';

/**
 * The callback path. Fixed by emseapea, NOT chosen here: the control plane
 * registers exactly one redirect URI for this app — this path at the origin it
 * deployed the app to — and refuses an authorization request naming any other.
 * Change this string and sign-in stops working.
 */
export const CALLBACK_PATH = '/auth/emseapea/callback';
export const SIGNIN_PATH = '/auth/emseapea/signin';
export const SIGNOUT_PATH = '/auth/emseapea/signout';

/**
 * `__Host-` is a browser-enforced prefix: the cookie is only accepted if it is
 * `Secure`, `Path=/`, and carries no `Domain` — which means no other host can
 * write it. That matters on shared parent domains like `workers.dev`, where a
 * neighbour would otherwise be able to plant a session on this app.
 */
const PERSON_COOKIE = '__Host-emseapea_person';
/**
 * The in-flight sign-in: the PKCE verifier and the CSRF state. Short-lived.
 *
 * ONE at a time, which is the cost of having nowhere but a cookie to keep it:
 * starting a second sign-in in another tab overwrites the first, and the first
 * tab's callback is then refused as not having come from here. The person
 * signs in again. Storing several would mean a store this app does not have.
 */
const FLOW_COOKIE = '__Host-emseapea_flow';
const FLOW_TTL_SECONDS = 600;
/** The renewal key. `HttpOnly`, and taken off the request before the app. */
const RENEWAL_COOKIE = '__Host-emseapea_renewal';
/** What emseapea calls the key and its life: asked for and answered under the
 *  same name (D451). */
const RENEWAL_KEY_FIELD = 'emseapea_renewal_key';
const RENEWAL_KEY_LIFE_FIELD = 'emseapea_renewal_key_expires_in';
/** The longest an emseapea sign-in lasts. */
const DAY_SECONDS = 86_400;

/**
 * The token this request CLAIMS to carry: the inbound header first, then this
 * app's own session cookie.
 *
 * **A claim, and not yet a person.** Both sources are attacker-controlled — a
 * header is whatever the caller typed, and `__Host-` and `HttpOnly` constrain a
 * browser and mean nothing to an HTTP client. Nothing in this app may treat a
 * value from here as a signed-in person; `verifyViewer` is what turns one into
 * that, and it is the only thing that may. This function used to be called
 * *"the signed-in person's token"*, which is how it came to be trusted.
 *
 * Header first so a caller that already holds a token issued to THIS app
 * keeps working — an explicit caller saying who it is for should not be
 * overruled by whoever last used a browser here. A token issued to anything
 * else (an assistant, another app) is refused by `verifyViewer`. A browser cannot set this header cross-origin, so there is no
 * way for a third-party page to smuggle one in.
 */
export function personTokenFrom(request) {
  const header = (request.headers.get(PERSON_HEADER) ?? '').trim();
  if (header !== '') return header;
  const cookie = (cookieValue(request, PERSON_COOKIE) ?? '').trim();
  return cookie === '' ? undefined : cookie;
}

// ───────────────────────────────────────────────────────────────────────────
// The sign-in itself
// ───────────────────────────────────────────────────────────────────────────

/**
 * How long a discovery document is kept (emseapea D439). It changes only when
 * emseapea is deployed with its endpoints moved, and an app follows within
 * this long.
 */
export const DISCOVERY_KEPT_FOR_MS = 5 * 60 * 1000;

/**
 * The documents this Worker has read: `fetch` → emseapea address → endpoints
 * and when they were read. In memory only, so a redeploy starts empty.
 *
 * Per `fetch` as well as per address, so what one `fetch` was told is never
 * the answer for another: a test's stand-in cannot leak into the next test.
 */
const discovered = new WeakMap();

/**
 * Ask emseapea where its OAuth endpoints are (RFC 8414), or answer from memory
 * when this Worker asked less than `DISCOVERY_KEPT_FOR_MS` ago.
 *
 * Safe to keep because it says only where to ask, never who somebody is:
 * `verifyViewer` still asks userinfo on every request.
 *
 * Only a document that was read and named its endpoints is kept, so a failure
 * is asked again on the next request. The ANSWER is kept and not the promise:
 * on Cloudflare one request may not wait on another request's fetch.
 */
export async function discoverEndpoints(env, fetchImpl = fetch) {
  const issuer = String(env.EMSEAPEA_URL).replace(/\/+$/, '');
  const byIssuer = discovered.get(fetchImpl) ?? new Map();
  const kept = byIssuer.get(issuer);
  if (kept && Date.now() - kept.readAt < DISCOVERY_KEPT_FOR_MS) return kept.endpoints;

  const res = await fetchImpl(`${issuer}/.well-known/oauth-authorization-server`, {
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Emseapea sign-in discovery failed (${res.status}).`);
  const meta = (await res.json().catch(() => undefined)) ?? {};
  if (!meta.authorization_endpoint || !meta.token_endpoint) {
    throw new Error('Emseapea sign-in discovery named no authorization or token endpoint.');
  }
  // Frozen: every request in the next few minutes is handed this same object.
  const endpoints = Object.freeze({
    authorization: String(meta.authorization_endpoint),
    token: String(meta.token_endpoint),
    // Optional (RFC 7009). Used on sign-out when the control plane offers it.
    revocation: meta.revocation_endpoint ? String(meta.revocation_endpoint) : undefined,
    /**
     * Optional in the same sense, and load-bearing in a different one: this is
     * what `verifyViewer` needs, and an app that cannot find it cannot check
     * who is looking. Its ABSENCE is therefore not "carry on without it" — see
     * `verifyViewer`, which answers `cannot_check` and refuses.
     *
     * Read from the document rather than assembled from `EMSEAPEA_URL` for the
     * reason every other endpoint here is: this file is a copy that can never
     * be corrected, and a path frozen into it outlives the deployment it was
     * true of.
     */
    userinfo: meta.userinfo_endpoint ? String(meta.userinfo_endpoint) : undefined,
    /** D451. Absent wherever emseapea has renewal switched off. */
    renewal: meta.emseapea_renewal_endpoint ? String(meta.emseapea_renewal_endpoint) : undefined,
  });
  byIssuer.set(issuer, { endpoints, readAt: Date.now() });
  discovered.set(fetchImpl, byIssuer);
  return endpoints;
}

/**
 * WHO IS LOOKING — asked of emseapea, not of the cookie.
 *
 * The one function that decides whether a request carries a real person, and
 * the only place in this file that is allowed to conclude one does. Read the
 * VERIFYING THE VIEWER block at the top before changing it.
 *
 * Answers one of four outcomes and never throws: a front door that can throw is
 * a front door that a 500 opens.
 *
 *   anonymous     no token was presented at all.
 *   verified      emseapea named the person behind a token issued to this app.
 *   refused       emseapea would not — expired, revoked, or never real — or the
 *                 token was issued to another app or to an assistant.
 *   cannot_check  nobody could be asked, or emseapea did not say which app the
 *                 token was issued to.
 *
 * `person` is emseapea's answer, unmodified: `sub`, `email`, `email_verified`,
 * `name` and `client_id`, and the organisation the app belongs to under
 * `https://emseapea.ai/org_id`. It says WHO, and deliberately not what they may do — that is a
 * different question with a different answer, and this app must not infer one
 * from the other.
 */
export async function verifyViewer(request, env, fetchImpl = fetch) {
  const token = personTokenFrom(request);
  if (!token) return { outcome: 'anonymous' };
  if (!env?.EMSEAPEA_URL) {
    // Nothing to ask. Not a verification that passed by default.
    return { outcome: 'cannot_check', why: 'this app was not given EMSEAPEA_URL' };
  }
  if (!env.EMSEAPEA_CLIENT_ID) {
    // Nothing to compare the answer with, so no answer could make it ours.
    return { outcome: 'cannot_check', why: 'this app was not given EMSEAPEA_CLIENT_ID' };
  }
  let endpoints;
  try {
    endpoints = await discoverEndpoints(env, fetchImpl);
  } catch {
    return { outcome: 'cannot_check', why: 'emseapea’s discovery document could not be read' };
  }
  if (!endpoints.userinfo) {
    return { outcome: 'cannot_check', why: 'emseapea named no userinfo endpoint' };
  }
  let res;
  try {
    res = await fetchImpl(endpoints.userinfo, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    });
  } catch {
    return { outcome: 'cannot_check', why: 'emseapea could not be reached' };
  }
  // 401 is emseapea saying the token is no good, and it is the ONLY status that
  // means that. A 500 or a 502 is emseapea failing to answer, and reading it as
  // "not signed in" would sign everybody out during an outage — while reading
  // it as "signed in" would open the door during one. Neither: `cannot_check`.
  if (res.status === 401) return { outcome: 'refused' };
  if (!res.ok) return { outcome: 'cannot_check', why: `emseapea answered ${res.status}` };
  const person = (await res.json().catch(() => undefined)) ?? {};
  if (!person.sub) {
    return { outcome: 'cannot_check', why: 'emseapea named nobody' };
  }
  // Was it issued to THIS app? An emseapea that does not say cannot be told
  // apart from one saying "another app", and serving on that silence would be
  // serving anybody's token: refuse, as `cannot_check`, without clearing the
  // cookie. A different client is emseapea saying no, so it is `refused`.
  if (typeof person.client_id !== 'string' || person.client_id === '') {
    return {
      outcome: 'cannot_check',
      why: 'emseapea did not say which app the token was issued to',
    };
  }
  if (person.client_id !== String(env.EMSEAPEA_CLIENT_ID)) {
    return { outcome: 'refused' };
  }
  return { outcome: 'verified', token, person };
}

/**
 * Step 1: send the person to emseapea to sign in.
 *
 * `prompt` IS NOT SENT (emseapea D406). Emseapea decides when the person is
 * asked: it shows its consent screen the first time a person opens this app,
 * and whenever it cannot yet tell who they are, and it refuses anybody outside
 * the app's organisation either way (D399). This app used to send
 * `prompt=consent` on every sign-in, which put the consent screen in front of
 * people about once an hour, each time the token expired. Without it, renewing
 * the token while the person's emseapea sign-in lasts is a redirect they do not
 * see.
 *
 * `offline_access` is not asked for either. Emseapea would not give this app a
 * refresh token if it were (D406).
 */
export async function startSignIn(request, env, fetchImpl = fetch) {
  const endpoints = await discoverEndpoints(env, fetchImpl);
  const verifier = randomToken(32);
  const challenge = await s256(verifier);
  // Ties the callback to THIS browser's sign-in: a code delivered without the
  // matching cookie is somebody else's, and is refused below.
  const state = randomToken(16);
  const asked = new URL(request.url).searchParams.get('return_to');
  const returnTo = returnAddress(asked, request) ? asked : '/';

  const authorize = new URL(endpoints.authorization);
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('client_id', String(env.EMSEAPEA_CLIENT_ID));
  authorize.searchParams.set('redirect_uri', callbackUriFor(request));
  authorize.searchParams.set('scope', 'openid profile email');
  authorize.searchParams.set('state', state);
  authorize.searchParams.set('code_challenge', challenge);
  authorize.searchParams.set('code_challenge_method', 'S256');

  const headers = new Headers({ location: authorize.toString() });
  // Only the verifier and the state — never the token, which does not exist
  // yet, and nothing about the person, whom we have not met.
  setCookie(
    headers,
    FLOW_COOKIE,
    new URLSearchParams({ state, verifier, returnTo }).toString(),
    FLOW_TTL_SECONDS,
  );
  return new Response(null, { status: 302, headers });
}

/**
 * Step 2: emseapea sent the person back with a code. Trade it for a token.
 */
export async function completeSignIn(request, env, fetchImpl = fetch) {
  const url = new URL(request.url);
  const headers = new Headers();
  // Whatever happens next, this sign-in attempt is over.
  clearCookie(headers, FLOW_COOKIE);

  const error = url.searchParams.get('error');
  if (error) {
    // `error_description` is attacker-influencable text; it is not rendered.
    return page(headers, 400, 'Sign-in was not completed. Nothing was granted.');
  }

  const flow = new URLSearchParams(cookieValue(request, FLOW_COOKIE) ?? '');
  const expectedState = flow.get('state');
  const verifier = flow.get('verifier');
  const code = url.searchParams.get('code');
  if (!expectedState || !verifier) {
    return page(headers, 400, 'This sign-in has expired. Start it again.');
  }
  // The CSRF check. Without it, somebody could hand this app a code they
  // obtained themselves and sign the person in as THEM.
  if (url.searchParams.get('state') !== expectedState || !code) {
    return page(headers, 400, 'This sign-in did not come from here. Nothing was granted.');
  }

  const endpoints = await discoverEndpoints(env, fetchImpl);
  // Server to server, no cookie, no client secret — the verifier is the proof.
  const res = await fetchImpl(endpoints.token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: callbackUriFor(request),
      client_id: String(env.EMSEAPEA_CLIENT_ID),
      code_verifier: verifier,
      ...(endpoints.renewal ? { [RENEWAL_KEY_FIELD]: 'true' } : {}),
    }).toString(),
  });
  const body = (await res.json().catch(() => undefined)) ?? {};
  if (!res.ok || !body.access_token) {
    // Deliberately not repeating the provider's message: it can carry detail
    // about somebody else's account.
    return page(headers, 401, 'Emseapea would not issue a token for this sign-in.');
  }

  // A key left by an earlier sign-in is not this one's.
  if (!body[RENEWAL_KEY_FIELD]) forgetKey(headers);
  keepSession(headers, body, false);
  // Checked again: the cookie it came back in is the browser's to change.
  const back = returnAddress(flow.get('returnTo'), request) ?? new URL('/', request.url);
  headers.set('location', back.href);
  return new Response(null, { status: 302, headers });
}

/**
 * Put a new token, and the key that came with it, in this browser.
 *
 * Neither cookie outlives what is in it, so nothing here is kept past the 24
 * hours: when the token's goes, the person signs in again rather than making a
 * call that is refused upstream. `renews` is whether this browser already
 * holds a key, for an answer that brings none.
 */
function keepSession(headers, body, renews) {
  const lifetime = secondsOf(body.expires_in, 3600);
  const key = body[RENEWAL_KEY_FIELD];
  setCookie(headers, PERSON_COOKIE, String(body.access_token), lifetime);
  if (key) {
    const keyLife = secondsOf(body[RENEWAL_KEY_LIFE_FIELD], DAY_SECONDS);
    setCookie(headers, RENEWAL_COOKIE, String(key), keyLife);
    // A name for it, random and not made from it.
    setReadableCookie(headers, RENEWS_COOKIE, randomToken(9), keyLife);
  }
  // Readable by the page, unlike the two above, and so neither of them: only
  // when this token ends, so the page's script knows when to ask for the next.
  const says =
    key || renews ? `renews.${Math.floor(Date.now() / 1000) + lifetime}` : 'yes';
  setReadableCookie(headers, SIGNED_IN_COOKIE, says, lifetime);
}

/** The key and its name, always together. */
function forgetKey(headers) {
  clearCookie(headers, RENEWAL_COOKIE);
  clearCookie(headers, RENEWS_COOKIE);
}

/** A life emseapea gave, in whole seconds, never past a day. */
function secondsOf(value, otherwise) {
  const seconds = Number(value ?? otherwise);
  if (!Number.isFinite(seconds)) return otherwise;
  return Math.min(Math.max(Math.floor(seconds), 0), DAY_SECONDS);
}

/** The path the page's script asks for the next hour. */
export const RENEW_PATH = '/auth/emseapea/renew';

/**
 * Trade this browser's renewal key for the next token, for the page's script.
 *
 * Only a POST carrying the script's own header: another site's page cannot
 * send that header here, and the cookie is `SameSite=Lax`. The answer says
 * whether it worked and nothing else; the token and key are in `HttpOnly`
 * cookies.
 *
 * The key is dropped when emseapea says no, whether to the key or to the person
 * opening this app. When emseapea could not be asked it is kept, for the page's
 * one more try.
 */
export async function renewSession(request, env, fetchImpl = fetch) {
  const headers = new Headers({ 'cache-control': 'no-store' });
  const answer = (renewed, status) => json({ renewed }, status, headers);
  if (request.method !== 'POST') return answer(false, 405);
  if (!request.headers.has(PAGE_HEADER)) return answer(false, 403);
  const key = cookieValue(request, RENEWAL_COOKIE);
  if (!key) return answer(false, 401);

  let res;
  let body;
  try {
    const endpoints = await discoverEndpoints(env, fetchImpl);
    if (!endpoints.renewal) {
      // Switched off since this key was given: it will not work again.
      forgetKey(headers);
      return answer(false, 401);
    }
    res = await fetchImpl(endpoints.renewal, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        client_id: String(env.EMSEAPEA_CLIENT_ID),
        [RENEWAL_KEY_FIELD]: key,
      }).toString(),
    });
    body = (await res.json().catch(() => undefined)) ?? {};
  } catch {
    return answer(false, 503);
  }
  if (res.status === 400 || res.status === 403 || res.status === 404) {
    forgetKey(headers);
    return answer(false, 401);
  }
  if (!res.ok || !body.access_token) return answer(false, 503);
  keepSession(headers, body, true);
  return answer(true, 200);
}

/**
 * The request as the app may see it: without the renewal key. The same object
 * when there is none to take off.
 */
export function withoutRenewalKey(request) {
  const cookies = request.headers.get('cookie') ?? '';
  if (!cookies.includes(RENEWAL_COOKIE)) return request;
  const headers = new Headers(request.headers);
  const kept = cookies
    .split(';')
    .filter((part) => part.split('=')[0].trim() !== RENEWAL_COOKIE)
    .join(';')
    .trim();
  if (kept) headers.set('cookie', kept);
  else headers.delete('cookie');
  return new Request(request, { headers });
}

/**
 * Sign out: drop the cookies, and hand the token and the renewal key back.
 *
 * Revocation is best-effort by design — the person is signed out of this app
 * the moment the cookie goes, whatever the control plane says. But leaving a
 * live token behind on every sign-out is exactly the sort of thing an app with
 * no session store gets wrong, and emseapea advertises a revocation endpoint
 * so that it does not have to be.
 */
export async function signOut(request, env, fetchImpl = fetch) {
  const headers = new Headers({ location: '/' });
  clearSession(headers);
  forgetKey(headers);
  // The key first: emseapea ends every token made from it too, so a renewal
  // still in progress in another tab leaves nothing behind.
  const held = [cookieValue(request, RENEWAL_COOKIE), cookieValue(request, PERSON_COOKIE)];
  if (held.some(Boolean) && signInConfigured(env)) {
    const endpoints = await discoverEndpoints(env, fetchImpl).catch(() => undefined);
    for (const token of held) {
      if (!token || !endpoints?.revocation) continue;
      try {
        await fetchImpl(endpoints.revocation, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            token,
            ...(token === held[1] ? { token_type_hint: 'access_token' } : {}),
            client_id: String(env.EMSEAPEA_CLIENT_ID),
          }).toString(),
        });
      } catch {
        // Signing out must not fail because the control plane is unreachable.
      }
    }
  }
  return new Response(null, { status: 302, headers });
}

// ───────────────────────────────────────────────────────────────────────────
// Small helpers. No dependencies.
// ───────────────────────────────────────────────────────────────────────────

/**
 * This app's own callback URL, built from the request rather than written
 * down, so it always names the origin the person actually reached.
 *
 * A forged `Host` header would produce a redirect URI emseapea has not
 * registered, and emseapea refuses those — so the worst a forged host achieves
 * is a failed sign-in, never a code delivered somewhere else.
 */
function callbackUriFor(request) {
  return new URL(CALLBACK_PATH, request.url).toString();
}

/**
 * Where to go after signing in, or `undefined` for an address that is not a
 * path on this app. Never off-site, and never to another host. Callers send the
 * parsed address and not the text, so a browser reads what was checked here.
 */
function returnAddress(value, request) {
  const path = String(value ?? '');
  // A single leading slash only: `//evil.example` and `/\evil.example` are
  // both read by browsers as another host.
  if (!/^\/[^/\\]/.test(path)) return undefined;
  // A browser drops tabs and line breaks from an address, so one of them
  // between two slashes would hide the second from the line above.
  if (/\p{Cc}/u.test(path)) return undefined;
  // And the browser's own reading of it, whatever the lines above missed.
  const { origin } = new URL(request.url);
  const address = new URL(path, origin);
  return address.origin === origin ? address : undefined;
}

/** URL-safe random, from the platform CSPRNG — never `Math.random`. */
function randomToken(bytes) {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** The PKCE challenge: base64url(SHA-256(verifier)), as `S256` means. */
async function s256(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function base64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function cookieValue(request, name) {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** `__Host-` requires exactly this shape: Secure, Path=/, and no Domain. */
const COOKIE_SHAPE = 'Path=/; Secure; SameSite=Lax';

function setCookie(headers, name, value, maxAgeSeconds) {
  headers.append(
    'set-cookie',
    `${name}=${encodeURIComponent(value)}; ${COOKIE_SHAPE}; HttpOnly; Max-Age=${maxAgeSeconds}`,
  );
}

/** One the page's script may read. Never a token or a key. */
function setReadableCookie(headers, name, value, maxAgeSeconds) {
  headers.append('set-cookie', `${name}=${value}; ${COOKIE_SHAPE}; Max-Age=${maxAgeSeconds}`);
}

/** The token's cookie and the one that says it is there, always together. */
function clearSession(headers) {
  clearCookie(headers, PERSON_COOKIE);
  clearCookie(headers, SIGNED_IN_COOKIE);
}

/** Whether this browser was signed in by this app, as opposed to a caller that
 *  sent a token in the header, which has no page to put a line on. */
export function signedInHere(request) {
  return !request.headers.get(PERSON_HEADER) && Boolean(cookieValue(request, SIGNED_IN_COOKIE));
}

/**
 * The refusal of a background call from a page whose sign-in has ended. JSON
 * and a header the page's script knows. Given before the app's code runs.
 */
export function signInEnded() {
  const headers = new Headers({ [SIGN_IN_ENDED_HEADER]: 'ended' });
  clearSession(headers);
  return json({ error: 'Your sign-in has ended. Sign in again.' }, 401, headers);
}

function clearCookie(headers, name) {
  setCookie(headers, name, '', 0);
}

// ───────────────────────────────────────────────────────────────────────────
// "You need a … account to see this" — and the step that sentence cannot know
// about
// ───────────────────────────────────────────────────────────────────────────

/**
 * The systems a person can link to emseapea THEMSELVES.
 *
 * A list rather than a boolean, and a short one, because the answer differs by
 * vendor and getting it wrong points somebody at a page that refuses them.
 * Microsoft's person-scoped access is a refresh token each person grants for
 * their own account, so there is a one-time step they can take. Google's is a
 * signed assertion from a domain-wide delegation an administrator sets up:
 * there is nothing for a person to press, and offering them a link would be
 * this app inventing a control that does not exist.
 *
 * emseapea's `/api/connect/:system/start` refuses anything not in this set
 * with a 400, so a link built for another system is a link that fails.
 */
const CONNECTABLE_SYSTEMS = new Set(['msgraph']);

/**
 * Where a person links their own account, or `undefined` when no honest link
 * can be built.
 *
 * ON THE CONTROL PLANE, NOT HERE, and that is the point rather than an
 * implementation detail. This app never sees a vendor password: emseapea runs
 * the OAuth flow, keeps the refresh token, and the gateway mints from it. The
 * most this app can do about somebody who has not connected yet is SEND THEM
 * TO THE RIGHT PLACE — which is more than it was doing.
 *
 * `undefined` rather than a guessed origin when `EMSEAPEA_URL` is absent: an
 * app deployed without it cannot know, and a link that goes somewhere wrong is
 * worse than no link — the person reports a broken link instead of the missing
 * configuration that actually caused it.
 *
 * `returnTo` is where emseapea sends them back to. It is checked over there
 * against the origins emseapea has deployed this organisation's apps to, and
 * refused otherwise, so a forged `Host` header produces a refusal rather than
 * a redirect somewhere else. That is the same bargain `callbackUriFor` makes
 * for sign-in, and it is why this is safe to build from the request.
 */
export function connectUrl(env, system, returnTo) {
  if (!env?.EMSEAPEA_URL) return undefined;
  if (!CONNECTABLE_SYSTEMS.has(String(system ?? ''))) return undefined;
  let url;
  try {
    // Built against EMSEAPEA_URL as a base, so a trailing slash on the
    // variable cannot become a doubled one in the path.
    url = new URL(`/api/connect/${encodeURIComponent(String(system))}/start`, env.EMSEAPEA_URL);
  } catch {
    return undefined;
  }
  if (returnTo) url.searchParams.set('return_to', returnTo);
  return url.toString();
}

/**
 * What a person with no connection is answered with.
 *
 * THE GATEWAY'S SENTENCE IS KEPT, VERBATIM AND FIRST. It is written for the
 * person to read and CONNECTORS.md says to render it as it is; replacing it
 * with our own wording would be this app deciding it knows better about
 * somebody else's account.
 *
 * What is ADDED is the reading that sentence cannot make. *"Ask your IT team"*
 * is right for somebody who genuinely has no account, and wrong for somebody
 * who has one and has simply never linked it — the far more common case, and
 * one they can fix themselves in a click. Both are offered, in that order,
 * without claiming to know which applies.
 *
 * DELIBERATELY NOT PROMISED: that the link will work. If the organisation has
 * not finished its Microsoft app registration, emseapea says so at that page —
 * at which point "ask your IT team" was right after all, and the person has
 * something specific to ask for.
 */
export function noAccountAnswer(body, request, env) {
  const said = { message: body?.message };
  const url = connectUrl(env, body?.system, new URL(request.url).toString());
  if (!url) return said;
  return {
    ...said,
    connect: {
      url,
      /** Rendered next to the link. Says what the link is FOR, and what it is
       *  not: this app is not asking for a password and never sees one. */
      why:
        'You may already have an account and simply never have linked it to emseapea. ' +
        'Linking is a one-time step, you do it on emseapea, and this app never sees your ' +
        'password. If that page says connecting is not set up yet, your organisation has not ' +
        'finished its registration — that is the thing to ask your IT team for.',
    },
  };
}

/**
 * THE REFUSAL, when there is one. `undefined` means carry on.
 *
 * Separate from `verifyViewer` so that establishing a fact and acting on it are
 * two functions rather than one — the check is reusable, and a route with a
 * different policy can have one without reimplementing the check.
 *
 * Anonymous is NOT refused here. Not everything an app serves is private, and a
 * front door that 401'd a visitor who presented nothing would refuse its own
 * home page. What is refused is a session this app could not stand behind.
 */
export function refuseUnverified(seen) {
  if (seen.outcome === 'verified' || seen.outcome === 'anonymous') return undefined;
  if (seen.outcome === 'refused') {
    // The cookie goes with the refusal. It is dead — emseapea has just said so —
    // and leaving it in place means the browser presents it again on every
    // request from here until it expires.
    const headers = new Headers();
    clearSession(headers);
    return page(
      headers,
      401,
      'That sign-in is no longer good. Emseapea does not recognise it for this app — it may ' +
        'have expired, been signed out, been made for another app, or never have been real.\n\n' +
        `GET ${SIGNIN_PATH} to sign in again.`,
    );
  }
  /**
   * `cannot_check`, and it is a 503 rather than a 401 because the distinction
   * is the whole reason this outcome exists. A 401 would tell the person their
   * sign-in is bad, which nobody established; a 200 would show them data on the
   * strength of a session nothing verified. `seen.why` is this file's own text
   * — never a message from anywhere else — so it is safe to render.
   */
  return page(
    new Headers(),
    503,
    'This app cannot check who is signed in right now, so it is not showing anything: ' +
      `${seen.why}.\n\nThat is not a problem with your sign-in. Try again shortly.`,
  );
}
