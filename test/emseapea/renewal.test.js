/**
 * Renewing without leaving the page (emseapea EMS-672, D451): the front door
 * keeps a renewal key, trades it for the next hour, and never lets the app see
 * it.
 *
 * PROTECTED, like everything in test/emseapea/.
 *
 * WHAT THESE TESTS PROVE. This app's half, with real `Request`s against a
 * stand-in for emseapea that spends keys once, as the real one does, and the
 * page's script run against a stand-in for a browser's page.
 *
 * WHAT THEY DO NOT PROVE. When emseapea refuses a key: its own tests prove
 * that (`an-app-renews-its-pass-with-a-key-of-its-own.test.ts` there). Nor that
 * app code which sets out to replace the built-in `fetch` cannot see one
 * arrive: it shares this Worker (D451).
 *
 * Obvious placeholders only. Nothing here is, or resembles, a real credential.
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { frontDoor } from '../../src/emseapea/front-door.js';
import { PAGE_HEADER, PAGE_SCRIPT, SIGNED_IN_COOKIE } from '../../src/emseapea/page-script.js';
import { RENEW_PATH } from '../../src/emseapea/signin.js';

const APP = 'https://app.example';
const CONTROL = 'https://control-plane.example';
const TOKEN_COOKIE = '__Host-emseapea_person';
const KEY_COOKIE = '__Host-emseapea_renewal';
const DAY = 24 * 60 * 60;

const realFetch = globalThis.fetch;
const realLog = { log: console.log, warn: console.warn, error: console.error };
/** Emseapea, as this app meets it. */
let emseapea;
let logged;
beforeEach(() => {
  logged = [];
  for (const name of Object.keys(realLog)) console[name] = (...a) => logged.push(JSON.stringify(a));
  emseapea = {
    offers: true,
    asked: [],
    n: 0,
    renewal: undefined,
    /** The next token, and the next key unless told not to. */
    issue(withKey = true, life = 3600, keyLife = DAY) {
      this.n += 1;
      return {
        access_token: `placeholder-token-${this.n}`,
        token_type: 'Bearer',
        expires_in: life,
        ...(withKey
          ? {
              emseapea_renewal_key: `placeholder-key-${this.n}`,
              emseapea_renewal_key_expires_in: keyLife,
            }
          : {}),
      };
    },
  };
  globalThis.fetch = async (url, init) => {
    const { pathname } = new URL(String(url));
    const form = Object.fromEntries(new URLSearchParams(init?.body ?? ''));
    emseapea.asked.push({ pathname, form });
    if (pathname === '/.well-known/oauth-authorization-server') {
      return Response.json({
        issuer: CONTROL,
        authorization_endpoint: `${CONTROL}/authorize`,
        token_endpoint: `${CONTROL}/token`,
        revocation_endpoint: `${CONTROL}/revoke`,
        userinfo_endpoint: `${CONTROL}/userinfo`,
        ...(emseapea.offers ? { emseapea_renewal_endpoint: `${CONTROL}/renew` } : {}),
      });
    }
    if (pathname === '/token') return Response.json(emseapea.issue('emseapea_renewal_key' in form));
    if (pathname === '/renew') return emseapea.renewal?.() ?? Response.json(emseapea.issue());
    if (pathname === '/revoke') return Response.json({});
    return Response.json({ sub: 'usr_1', client_id: 'emapp_placeholder' });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(console, realLog);
});

/** A browser with a cookie jar, and an app that records all it is handed. */
function browser() {
  const jar = new Map();
  const handed = [];
  const assetsAsked = [];
  const env = {
    EMSEAPEA_URL: CONTROL,
    EMSEAPEA_CLIENT_ID: 'emapp_placeholder',
    ASSETS: {
      async fetch(request) {
        assetsAsked.push(JSON.stringify([...request.headers]));
        return new Response(null, { status: 404 });
      },
    },
  };
  const worker = frontDoor({
    async fetch(request, appEnv, more) {
      const body = await request.text();
      handed.push(
        JSON.stringify({ url: request.url, headers: [...request.headers], body, appEnv, more }),
      );
      return new Response(body);
    },
  });
  const cookies = () => [...jar].map(([k, v]) => `${k}=${v.value}`).join('; ');
  async function ask(path, { method = 'GET', headers = {}, body } = {}) {
    const res = await worker.fetch(
      new Request(`${APP}${path}`, { method, body, headers: { cookie: cookies(), ...headers } }),
      env,
    );
    for (const raw of res.headers.getSetCookie()) {
      const [pair, ...attributes] = raw.split('; ');
      const at = pair.indexOf('=');
      const age = Number(attributes.find((a) => a.startsWith('Max-Age=')).slice(8));
      if (age === 0) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), { value: pair.slice(at + 1), age, attributes });
    }
    return res;
  }
  async function signIn() {
    const start = await ask('/auth/emseapea/signin');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    return ask(`/auth/emseapea/callback?code=placeholder-code&state=${state}`);
  }
  const renew = () => ask(RENEW_PATH, { method: 'POST', headers: { [PAGE_HEADER]: 'signed-in' } });
  return { jar, handed, assetsAsked, ask, signIn, renew };
}

const askedOf = (path) => emseapea.asked.filter((a) => a.pathname === path);

test('signing in keeps the key in a cookie no script can read, no longer than emseapea says', async () => {
  const { jar, signIn } = browser();
  await signIn();
  const key = jar.get(KEY_COOKIE);
  assert.equal(key.value, 'placeholder-key-1');
  for (const a of ['Path=/', 'Secure', 'SameSite=Lax', 'HttpOnly']) {
    assert.ok(key.attributes.includes(a), a);
  }
  assert.equal(key.age, DAY);
  // What the page can read: when, and neither the token nor the key.
  const says = jar.get(SIGNED_IN_COOKIE);
  assert.match(says.value, /^renews\.\d+$/);
  assert.ok(Math.abs(Number(says.value.slice(7)) - (Date.now() / 1000 + 3600)) < 5);
});

test('where emseapea offers no renewal, no key is asked for or kept', async () => {
  emseapea.offers = false;
  const { jar, signIn, renew } = browser();
  await signIn();
  assert.ok(!('emseapea_renewal_key' in askedOf('/token')[0].form));
  assert.equal(jar.has(KEY_COOKIE), false);
  assert.equal(jar.get(SIGNED_IN_COOKIE).value, 'yes');
  assert.equal((await renew()).status, 401);
  assert.equal(askedOf('/renew').length, 0);
});

test('a renewal swaps the token and the key, and tells the page only that it worked', async () => {
  const { jar, signIn, renew } = browser();
  await signIn();
  const res = await renew();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { renewed: true });
  assert.deepEqual(askedOf('/renew')[0].form, {
    client_id: 'emapp_placeholder',
    emseapea_renewal_key: 'placeholder-key-1',
  });
  assert.equal(jar.get(TOKEN_COOKIE).value, 'placeholder-token-2');
  assert.equal(jar.get(KEY_COOKIE).value, 'placeholder-key-2');
});

test('the app never sees the key: not in a header, a cookie, the viewer, its settings, a file request or a log', async () => {
  const { jar, handed, assetsAsked, ask, signIn, renew } = browser();
  await signIn();
  await ask('/save', { method: 'POST', body: 'a long note' });
  await renew();
  await ask('/me');
  // Alone, first and last in the header, as a caller could arrange it.
  for (const cookie of [
    `${KEY_COOKIE}=placeholder-key-9`,
    `${KEY_COOKIE}=placeholder-key-9; own=1`,
    `own=1;${KEY_COOKIE}=placeholder-key-9`,
    `own=1; ${KEY_COOKIE} =placeholder-key-9; ${KEY_COOKIE}=placeholder-key-8`,
  ]) {
    await ask('/me', { headers: { cookie } });
  }
  assert.equal(jar.get(KEY_COOKIE).value, 'placeholder-key-2');
  assert.equal(handed.length, 6);
  for (const seen of [...handed, ...assetsAsked, ...logged]) {
    assert.doesNotMatch(seen, /placeholder-key|emseapea_renewal/);
  }
  // Everything else still arrives: the body, the app's own cookies, the token.
  assert.match(handed[0], /a long note/);
  assert.match(handed[0], /placeholder-token-1/);
  assert.match(handed[3], /own=1/);
});

test('a renewal that fails puts the key in no answer and no log', async () => {
  const { signIn, renew } = browser();
  await signIn();
  emseapea.renewal = () => {
    throw new Error('unreachable');
  };
  const res = await renew();
  assert.equal(res.status, 503);
  assert.doesNotMatch(await res.text(), /placeholder/);
  assert.doesNotMatch(logged.join(), /placeholder/);
});

test('a second tab inside the overlap gets a token and leaves the newer key alone', async () => {
  const { jar, signIn, renew } = browser();
  await signIn();
  await renew();
  emseapea.renewal = () => Response.json(emseapea.issue(false));
  assert.equal((await renew()).status, 200);
  assert.equal(jar.get(TOKEN_COOKIE).value, 'placeholder-token-3');
  assert.equal(jar.get(KEY_COOKIE).value, 'placeholder-key-2');
  assert.match(jar.get(SIGNED_IN_COOKIE).value, /^renews\./);
});

test('a key emseapea refuses is dropped; one it could not be asked about, or a person it will not let in now, is kept', async () => {
  for (const [status, kept, answered] of [
    [400, false, 401],
    [404, false, 401],
    [403, true, 403],
    [500, true, 503],
    [429, true, 503],
  ]) {
    const { jar, signIn, renew } = browser();
    await signIn();
    emseapea.renewal = () => Response.json({ error: 'placeholder' }, { status });
    const res = await renew();
    assert.equal(res.status, answered, String(status));
    assert.deepEqual(await res.json(), { renewed: false });
    assert.equal(jar.has(KEY_COOKIE), kept, String(status));
    emseapea.renewal = undefined;
  }
});

test('only the page’s own script can ask: a POST, with its header', async () => {
  const { signIn, ask } = browser();
  await signIn();
  assert.equal((await ask(RENEW_PATH, { headers: { [PAGE_HEADER]: 'signed-in' } })).status, 405);
  assert.equal((await ask(RENEW_PATH, { method: 'POST' })).status, 403);
  assert.equal(askedOf('/renew').length, 0);
});

test('nothing is kept past the 24 hours: each cookie ends when what is in it does', async () => {
  const { jar, signIn, renew } = browser();
  await signIn();
  emseapea.renewal = () => Response.json(emseapea.issue(true, 40, 40));
  await renew();
  for (const name of [TOKEN_COOKIE, KEY_COOKIE, SIGNED_IN_COOKIE]) {
    assert.equal(jar.get(name).age, 40, name);
  }
  emseapea.renewal = () => Response.json(emseapea.issue(true, 0, 0));
  await renew();
  assert.equal(jar.size, 0);
});

test('signing out hands back the key and then the token, and forgets both even if emseapea is away', async () => {
  const { jar, ask, signIn } = browser();
  await signIn();
  await ask('/auth/emseapea/signout');
  assert.deepEqual(
    askedOf('/revoke').map((a) => a.form.token),
    ['placeholder-key-1', 'placeholder-token-1'],
  );
  assert.equal(jar.size, 0);

  await signIn();
  const answering = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('unreachable');
  };
  const out = await ask('/auth/emseapea/signout');
  globalThis.fetch = answering;
  assert.equal(out.status, 302);
  assert.equal(jar.size, 0);
});

test('a sign-in that brings no key forgets an older one', async () => {
  const { jar, signIn } = browser();
  await signIn();
  const answering = globalThis.fetch;
  globalThis.fetch = async (url, init) =>
    new URL(String(url)).pathname === '/token'
      ? Response.json(emseapea.issue(false))
      : answering(url, init);
  await signIn();
  assert.equal(jar.has(KEY_COOKIE), false);
  assert.equal(jar.get(SIGNED_IN_COOKIE).value, 'yes');
});

/** Enough of a browser's page, with a clock the test moves. */
function openPage({ left = 3600, renewal = () => 200 } = {}) {
  let now = 1_800_000_000_000;
  const on = {};
  const sent = [];
  const body = { children: [], append: (el) => (body.children.push(el), (el.parentNode = body)) };
  const element = () => ({
    style: {},
    setAttribute() {},
    addEventListener() {},
    append() {},
    remove() {
      body.children = body.children.filter((c) => c !== this);
      this.parentNode = null;
    },
  });
  const cookieFor = (seconds) => `${SIGNED_IN_COOKIE}=renews.${now / 1000 + seconds}`;
  const document = {
    cookie: cookieFor(left),
    baseURI: `${APP}/form`,
    visibilityState: 'visible',
    body,
    createElement: element,
    querySelectorAll: () => [],
    addEventListener: (type, fn) => (on[type] = fn),
  };
  const window = {
    fetch: async (input) => {
      sent.push(String(input));
      if (input !== RENEW_PATH) return new Response('{}');
      const status = renewal();
      if (status === 200) document.cookie = cookieFor(3600);
      return Response.json({}, { status });
    },
    addEventListener: (type, fn) => (on[type] = fn),
  };
  let tick;
  class Clock extends Date {
    static now() {
      return now;
    }
  }
  vm.runInNewContext(PAGE_SCRIPT, {
    window,
    document,
    location: new URL(`${APP}/form`),
    setInterval: (fn) => (tick = fn),
    Date: Clock,
    URL,
    Headers,
    Request,
    XMLHttpRequest: class {
      open() {}
      send() {}
    },
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    window,
    document,
    body,
    on,
    sent,
    renewals: () => sent.filter((u) => u === RENEW_PATH).length,
    async after(minutes) {
      now += minutes * 60_000;
      tick();
      await settle();
    },
    async touch() {
      on.keydown();
      await settle();
    },
    settle,
  };
}

test('the page renews in its last ten minutes while somebody is using it, and not before', async () => {
  const page = openPage();
  await page.after(45);
  await page.touch();
  await page.after(1);
  assert.equal(page.renewals(), 0);
  await page.after(5);
  assert.equal(page.renewals(), 1);
  await page.after(1);
  assert.equal(page.renewals(), 1);
  assert.equal(page.body.children.length, 0);
});

test('a page nobody is using is not kept signed in, even one that polls', async () => {
  const page = openPage();
  await page.after(55);
  assert.equal(page.renewals(), 0);
  page.document.cookie = '';
  await page.after(10);
  await page.window.fetch('/poll');
  assert.equal(page.renewals(), 0);
  // Nor one behind another tab.
  const hidden = openPage({ left: 60 });
  hidden.document.visibilityState = 'hidden';
  await hidden.after(1);
  assert.equal(hidden.renewals(), 0);
});

test('coming back after the hour, the first touch renews it and no line is shown', async () => {
  const page = openPage();
  page.document.cookie = '';
  await page.after(120);
  assert.equal(page.body.children.length, 0);
  await page.touch();
  assert.equal(page.renewals(), 1);
  assert.equal(page.body.children.length, 0);
});

test('a call made after the hour waits for the renewal and is sent once', async () => {
  const page = openPage();
  page.document.cookie = '';
  await page.window.fetch('/save', { method: 'POST' });
  assert.deepEqual(page.sent, [RENEW_PATH, '/save']);
  assert.equal(page.body.children.length, 0);
  // Again within a minute, when the line is already up: it goes at once.
  page.document.cookie = '';
  await page.touch();
  assert.equal(page.body.children.length, 1);
  await page.window.fetch('/save', { method: 'POST' });
  assert.equal(page.body.children.length, 0);
});

test('a form sent after the hour is sent once renewed, and held when it cannot be', async () => {
  for (const [status, resent, lines] of [
    [200, 1, 0],
    [401, 0, 1],
  ]) {
    const page = openPage({ renewal: () => status });
    page.document.cookie = '';
    const form = { method: 'post', times: 0, requestSubmit: () => (form.times += 1) };
    page.on.submit({
      target: form,
      submitter: null,
      preventDefault() {},
      stopImmediatePropagation() {},
    });
    await page.settle();
    assert.equal(form.times, resent);
    assert.equal(page.body.children.length, lines);
  }
});

test('when renewing is refused, or emseapea is away, the line is shown', async () => {
  for (const status of [401, 403, 503]) {
    const page = openPage({ renewal: () => status });
    page.document.cookie = '';
    await page.touch();
    assert.equal(page.body.children.length, 1, String(status));
  }
});

test('near the 24-hour limit, where a new token ends no later, the page does not keep asking', async () => {
  const page = openPage({ left: 300 });
  await page.touch();
  await page.after(0);
  assert.equal(page.renewals(), 1);
  page.document.cookie = `${SIGNED_IN_COOKIE}=renews.${(1_800_000_000_000 + 300_000) / 1000}`;
  for (let i = 0; i < 4; i += 1) await page.after(1);
  assert.equal(page.renewals(), 1);
});
