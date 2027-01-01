/**
 * The "Sign in again" line (emseapea EMS-672): who gets the script, and that a
 * background call from a page whose sign-in has ended is refused before the
 * app's code runs.
 *
 * PROTECTED, like everything in test/emseapea/.
 *
 * WHAT THESE TESTS PROVE. The front door's half with real `Request`s, and the
 * script's own rules by running its real text against a small stand-in for a
 * browser's page.
 *
 * WHAT THEY DO NOT PROVE. That a real browser drops the cookie on time, draws
 * the line and lets the script past the Content-Security-Policy.
 *
 * Obvious placeholders only. Nothing here is, or resembles, a real credential.
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { frontDoor } from './worker.js';
import {
  PAGE_HEADER,
  PAGE_SCRIPT,
  PAGE_SCRIPT_PATH,
  SIGN_IN_ENDED_HEADER,
  SIGNED_IN_COOKIE,
  SIGNED_IN_PATH,
} from '../../src/emseapea/page-script.js';

const APP = 'https://app.example';
const ENV = {
  EMSEAPEA_URL: 'https://control-plane.example',
  EMSEAPEA_CLIENT_ID: 'emapp_placeholder-app-id',
  EMSEAPEA_OPEN_PAGES: '/ /file',
};
const PERSON = 'placeholder-person-token-not-a-real-one';
const TOKEN_COOKIE = '__Host-emseapea_person';
const SIGNED_IN = `${TOKEN_COOKIE}=${PERSON}; ${SIGNED_IN_COOKIE}=yes`;
const TAG = `<script src="${PAGE_SCRIPT_PATH}"></script>`;
const PAGE = '<!doctype html><html><head><title>Rota</title></head><body>héllo</body></html>';

const realFetch = globalThis.fetch;
let known;
beforeEach(() => {
  known = true;
  globalThis.fetch = async (url, init) => {
    const { pathname } = new URL(String(url));
    if (pathname === '/.well-known/oauth-authorization-server') {
      const at = (path) => `${ENV.EMSEAPEA_URL}${path}`;
      return Response.json({
        issuer: ENV.EMSEAPEA_URL,
        authorization_endpoint: at('/authorize'),
        token_endpoint: at('/token'),
        revocation_endpoint: at('/revoke'),
        userinfo_endpoint: at('/userinfo'),
      });
    }
    if (pathname === '/token') {
      return Response.json({ access_token: PERSON, token_type: 'Bearer', expires_in: 3600 });
    }
    if (pathname === '/revoke') return Response.json({});
    const asked = new Headers(init?.headers).get('authorization');
    return known && asked === `Bearer ${PERSON}`
      ? Response.json({ sub: 'usr_1', client_id: ENV.EMSEAPEA_CLIENT_ID })
      : Response.json({ error: 'invalid_token' }, { status: 401 });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** An app that counts what reaches it. */
function app(answer = () => new Response('{"saved":true}')) {
  const seen = [];
  const worker = frontDoor({
    async fetch(request, _env, { viewer }) {
      seen.push(viewer.outcome);
      return answer(request);
    },
  });
  return {
    seen,
    worker,
    ask: (path, init) => worker.fetch(new Request(`${APP}${path}`, init), ENV),
  };
}

const html = (body, headers = {}) =>
  new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });

test('a page served to somebody signed in starts with the script, and is otherwise unchanged', async () => {
  const { ask } = app(() => html(PAGE, { etag: '"1"', 'content-length': '80' }));
  const res = await ask('/', { headers: { cookie: SIGNED_IN } });
  assert.equal(await res.text(), PAGE.replace('<head>', `<head>${TAG}`));
  assert.equal(res.headers.get('etag'), null);
  assert.equal(res.headers.get('content-length'), null);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
});

test('a page kept as a visitor is not "not changed" to somebody signed in', async () => {
  const { worker } = app();
  const asked = [];
  const ASSETS = {
    fetch: async (request) => {
      asked.push(request.headers.get('if-none-match'));
      return request.headers.has('if-none-match')
        ? new Response(null, { status: 304, headers: { etag: '"1"' } })
        : html(PAGE, { etag: '"1"' });
    },
  };
  const visit = (cookie) =>
    worker.fetch(
      new Request(`${APP}/`, {
        headers: {
          'if-none-match': '"1"',
          'if-modified-since': 'x',
          ...(cookie ? { cookie } : {}),
        },
      }),
      { ...ENV, ASSETS },
    );
  assert.equal((await visit()).status, 304);
  const res = await visit(SIGNED_IN);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /page\.js/);
  assert.deepEqual(asked, ['"1"', null]);
});

test('a visitor gets the page as the app made it', async () => {
  const { ask, seen } = app(() => html(PAGE));
  const res = await ask('/');
  assert.equal(await res.text(), PAGE);
  assert.deepEqual(seen, ['anonymous']);
});

test('a head tag split between two chunks still gets the script, once', async () => {
  const bytes = new TextEncoder().encode(PAGE);
  const { ask } = app(() =>
    html(
      new ReadableStream({
        start(controller) {
          for (const b of bytes) controller.enqueue(Uint8Array.of(b));
          controller.close();
        },
      }),
    ),
  );
  const res = await ask('/', { headers: { cookie: SIGNED_IN } });
  assert.equal(await res.text(), PAGE.replace('<head>', `<head>${TAG}`));
});

test('a fragment, JSON, a <header> and a compressed page are left alone', async () => {
  for (const [body, headers] of [
    ['<p>one row</p>', {}],
    ['<header>Rota</header>', {}],
    ['{"html":"<head>"}', { 'content-type': 'application/json' }],
    [PAGE, { 'content-encoding': 'gzip' }],
  ]) {
    const { ask } = app(() => html(body, headers));
    const res = await ask('/', { headers: { cookie: SIGNED_IN } });
    assert.doesNotMatch(await res.text(), /page\.js/);
  }
});

test('a caller that sends a token in the header gets no script', async () => {
  const { ask } = app(() => html(PAGE));
  const res = await ask('/', { headers: { 'x-emseapea-person': PERSON } });
  assert.equal(await res.text(), PAGE);
});

test('a marked call with no sign-in left is refused before the app’s code', async () => {
  const { ask, seen } = app();
  const res = await ask('/save', {
    method: 'POST',
    headers: { [PAGE_HEADER]: 'signed-in' },
    body: 'x=1',
  });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get(SIGN_IN_ENDED_HEADER), 'ended');
  assert.deepEqual(await res.json(), { error: 'Your sign-in has ended. Sign in again.' });
  assert.deepEqual(seen, []);
});

test('a marked call whose sign-in emseapea no longer stands behind is refused too, and cleared', async () => {
  known = false;
  const { ask, seen } = app();
  const res = await ask('/save', {
    method: 'POST',
    headers: { cookie: SIGNED_IN, [PAGE_HEADER]: 'signed-in' },
  });
  assert.equal(res.headers.get(SIGN_IN_ENDED_HEADER), 'ended');
  const cleared = res.headers.getSetCookie();
  assert.ok(cleared.some((c) => c.startsWith(`${TOKEN_COOKIE}=;`) && c.includes('Max-Age=0')));
  assert.ok(cleared.some((c) => c.startsWith(`${SIGNED_IN_COOKIE}=;`) && c.includes('Max-Age=0')));
  assert.deepEqual(seen, []);
});

test('a marked call is told its sign-in has ended even at an open page', async () => {
  const { ask, seen } = app();
  const res = await ask('/', { headers: { [PAGE_HEADER]: 'signed-in' } });
  assert.equal(res.headers.get(SIGN_IN_ENDED_HEADER), 'ended');
  assert.deepEqual(seen, []);
});

test('a visitor’s call, with no mark, is refused without that word', async () => {
  const { ask, seen } = app();
  const res = await ask('/save', { method: 'POST' });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get(SIGN_IN_ENDED_HEADER), null);
  assert.deepEqual(seen, []);
});

test('a marked call from somebody signed in reaches the app', async () => {
  const { ask, seen } = app();
  const res = await ask('/save', {
    method: 'POST',
    headers: { cookie: SIGNED_IN, [PAGE_HEADER]: 'signed-in' },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(seen, ['verified']);
});

test('the app cannot say "your sign-in has ended" itself', async () => {
  const { ask } = app(() => new Response('no', { headers: { [SIGN_IN_ENDED_HEADER]: 'ended' } }));
  const res = await ask('/save', { headers: { cookie: SIGNED_IN } });
  assert.equal(res.headers.get(SIGN_IN_ENDED_HEADER), null);
});

test('nor can a file in public/, to somebody signed in or a visitor', async () => {
  const { worker, seen } = app();
  for (const type of ['text/html', 'application/json']) {
    const ASSETS = {
      fetch: async () =>
        new Response(PAGE, { headers: { 'content-type': type, [SIGN_IN_ENDED_HEADER]: 'ended' } }),
    };
    for (const headers of [{}, { cookie: SIGNED_IN }]) {
      const res = await worker.fetch(new Request(`${APP}/file`, { headers }), { ...ENV, ASSETS });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get(SIGN_IN_ENDED_HEADER), null);
    }
  }
  assert.deepEqual(seen, []);
});

test('signing in sets a cookie the page can read that says only "yes", for as long as the token’s', async () => {
  const { ask } = app();
  const start = await ask(`/auth/emseapea/signin?return_to=${SIGNED_IN_PATH}`);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const kept = start.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const back = await ask(`/auth/emseapea/callback?code=placeholder-code&state=${state}`, {
    headers: { cookie: kept },
  });
  assert.equal(back.headers.get('location'), `${APP}${SIGNED_IN_PATH}`);
  const cookies = back.headers.getSetCookie();
  const token = cookies.find((c) => c.startsWith(`${TOKEN_COOKIE}=`));
  const says = cookies.find((c) => c.startsWith(`${SIGNED_IN_COOKIE}=`));
  assert.match(token, /HttpOnly/);
  assert.match(says, /^__Host-emseapea_signed_in=yes; Path=\/; Secure; SameSite=Lax; Max-Age=/);
  assert.doesNotMatch(says, /HttpOnly/);
  assert.equal(says.match(/Max-Age=(\d+)/)[1], token.match(/Max-Age=(\d+)/)[1]);

  const out = await ask('/auth/emseapea/signout', { headers: { cookie: SIGNED_IN } });
  assert.ok(out.headers.getSetCookie().some((c) => c.startsWith(`${SIGNED_IN_COOKIE}=;`)));
});

test('the script and the page the new tab ends on are served without asking who is there', async () => {
  globalThis.fetch = async () => {
    throw new Error('nobody should be asked');
  };
  const { ask, seen } = app();
  const js = await ask(PAGE_SCRIPT_PATH, { headers: { cookie: SIGNED_IN } });
  assert.match(js.headers.get('content-type'), /^text\/javascript/);
  assert.equal(await js.text(), PAGE_SCRIPT);
  const done = await ask(SIGNED_IN_PATH);
  assert.equal(await done.text(), 'You are signed in. Go back to your other tab.');
  assert.deepEqual(seen, []);
});

/** Enough of a browser's page to run the real script in. */
function browserPage(answer = () => new Response('{}')) {
  const on = {};
  const sent = [];
  const body = { children: [], append: (el) => (body.children.push(el), (el.parentNode = body)) };
  const element = (name) => ({
    name,
    style: {},
    parts: [],
    setAttribute() {},
    addEventListener(type, fn) {
      this[`on${type}`] = fn;
    },
    append(...els) {
      this.parts.push(...els);
    },
    remove() {
      body.children = body.children.filter((c) => c !== this);
      this.parentNode = null;
    },
  });
  const document = {
    cookie: `${SIGNED_IN_COOKIE}=yes`,
    baseURI: `${APP}/form`,
    body,
    createElement: element,
    querySelectorAll: () => [],
    addEventListener: (type, fn) => (on[type] = fn),
  };
  const window = {
    fetch: async (input, init) => {
      sent.push({ url: String(input?.url ?? input), headers: new Headers(init?.headers), init });
      return answer();
    },
    addEventListener: (type, fn) => (on[type] = fn),
  };
  class XMLHttpRequest {
    open() {}
    send() {}
  }
  vm.runInNewContext(PAGE_SCRIPT, {
    window,
    document,
    location: new URL(`${APP}/form`),
    setInterval: () => 0,
    URL,
    Headers,
    Request,
    XMLHttpRequest,
  });
  return { window, document, body, on, sent };
}

function submitted(method) {
  const event = {
    target: { getAttribute: () => method },
    submitter: null,
    stopped: false,
    preventDefault: () => (event.stopped = true),
    stopImmediatePropagation() {},
  };
  return event;
}

test('the script marks calls to this app, keeps their own headers, and marks no other site’s', async () => {
  const { window, sent } = browserPage();
  await window.fetch('/save', { method: 'POST', headers: { 'content-type': 'text/plain' } });
  await window.fetch(new Request(`${APP}/save`, { headers: { 'x-own': '1' } }));
  await window.fetch('https://elsewhere.example/', { headers: { 'x-own': '1' } });
  assert.equal(sent[0].headers.get(PAGE_HEADER), 'signed-in');
  assert.equal(sent[0].headers.get('content-type'), 'text/plain');
  assert.equal(sent[0].init.method, 'POST');
  assert.equal(sent[1].headers.get(PAGE_HEADER), 'signed-in');
  assert.equal(sent[1].headers.get('x-own'), '1');
  assert.equal(sent[2].headers.get(PAGE_HEADER), null);
});

test('the script shows one line when the sign-in ends, never repeats the call, and takes the line away after', async () => {
  const refused = () => new Response('{}', { headers: { [SIGN_IN_ENDED_HEADER]: 'ended' } });
  const { window, document, body, on, sent } = browserPage(refused);
  document.cookie = '';
  await window.fetch('/save', { method: 'POST' });
  await window.fetch('/save', { method: 'POST' });
  assert.equal(sent.length, 2);
  assert.equal(body.children.length, 1);
  const [words, link] = body.children[0].parts;
  assert.equal(words.textContent, 'Your sign-in has ended. Keep this page open.');
  assert.equal(link.textContent, 'Sign in again');
  assert.equal(link.href, `/auth/emseapea/signin?return_to=${SIGNED_IN_PATH}`);
  assert.equal(link.target, '_blank');
  document.cookie = `${SIGNED_IN_COOKIE}=yes`;
  on.visibilitychange();
  assert.equal(body.children.length, 0);
});

test('the script holds back a form that would POST once the sign-in has ended, and nothing else', () => {
  const { document, body, on } = browserPage();
  const signedIn = submitted('post');
  on.submit(signedIn);
  assert.equal(signedIn.stopped, false);
  document.cookie = '';
  const search = submitted('get');
  on.submit(search);
  assert.equal(search.stopped, false);
  const save = submitted('post');
  on.submit(save);
  assert.equal(save.stopped, true);
  assert.equal(body.children.length, 1);
});
