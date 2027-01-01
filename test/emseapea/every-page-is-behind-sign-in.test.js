/**
 * Every page, file and route is behind sign-in, except the open pages
 * (emseapea EMS-753, D460): what somebody signed out, somebody whose sign-in is
 * dead and somebody signed in is answered, for each way of asking.
 *
 * PROTECTED, like everything in test/emseapea/. An app that replaced the
 * example, or has no public/ at all, still runs these, and they still pass.
 *
 * WHAT THEY DO NOT PROVE. `ASSETS`, emseapea and the browser are stand-ins.
 *
 * Obvious placeholders only. Nothing here is, or resembles, a real credential.
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { frontDoor } from './worker.js';
import { isPageVisit } from '../../src/emseapea/signin.js';

const APP = 'https://app.example';
const CONTROL = 'https://control-plane.example';
const PERSON = 'placeholder-person-token-not-a-real-one';
const VISIT = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', accept: 'text/html' };
const SIGNED_IN = { cookie: `__Host-emseapea_person=${PERSON}; __Host-emseapea_signed_in=yes` };
const DEAD = { cookie: '__Host-emseapea_person=placeholder-dead; __Host-emseapea_signed_in=yes' };
const KEPT_LONG = {
  'cache-control': 'public, max-age=31536000, immutable',
  'cdn-cache-control': 'max-age=99',
  'cloudflare-cdn-cache-control': 'max-age=99',
  'surrogate-control': 'max-age=99',
  expires: 'Wed, 01 Jan 2031 00:00:00 GMT',
};

const realFetch = globalThis.fetch;
/** What emseapea says of a token: 'known', 'refused' or 'away'. */
let emseapea;
beforeEach(() => {
  emseapea = 'known';
  globalThis.fetch = async (url, init) => {
    if (emseapea === 'away') throw new Error('unreachable');
    const { pathname } = new URL(String(url));
    if (pathname.startsWith('/.well-known/')) {
      return Response.json({
        authorization_endpoint: `${CONTROL}/authorize`,
        token_endpoint: `${CONTROL}/token`,
        revocation_endpoint: `${CONTROL}/revoke`,
        userinfo_endpoint: `${CONTROL}/userinfo`,
      });
    }
    if (pathname === '/token') return Response.json({ access_token: PERSON, expires_in: 3600 });
    if (pathname === '/revoke') return Response.json({});
    const bearer = new Headers(init?.headers).get('authorization');
    return emseapea === 'known' && bearer === `Bearer ${PERSON}`
      ? Response.json({ sub: 'usr_1', client_id: 'emapp_placeholder' })
      : Response.json({ error: 'invalid_token' }, { status: 401 });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** An app with two files and one route, that counts what reaches it. */
function running(openPages) {
  const reached = [];
  const files = { '/prices.txt': 'the prices', '/open.txt': 'open to all', '/': 'the front page' };
  const env = {
    EMSEAPEA_URL: CONTROL,
    EMSEAPEA_CLIENT_ID: 'emapp_placeholder',
    ...(openPages === undefined ? {} : { EMSEAPEA_OPEN_PAGES: openPages }),
    ASSETS: {
      async fetch(request) {
        const { pathname } = new URL(request.url);
        reached.push(`file ${pathname}`);
        const body = files[pathname];
        if (body === undefined) return new Response(null, { status: 404 });
        const headers = { ...KEPT_LONG, etag: '"1"', 'content-length': String(body.length) };
        if (request.headers.has('if-none-match'))
          return new Response(null, { status: 304, headers });
        if (request.headers.has('range')) {
          return new Response(body.slice(0, 1), {
            status: 206,
            headers: { ...headers, 'content-range': `bytes 0-0/${body.length}` },
          });
        }
        return new Response(request.method === 'HEAD' ? null : body, { headers });
      },
    },
  };
  const worker = frontDoor({
    async fetch(request, _env, { viewer }) {
      const { pathname } = new URL(request.url);
      reached.push(`app ${pathname} ${viewer.outcome}`);
      if (pathname === '/breaks') throw new Error('a broken route');
      if (pathname === '/moved') return Response.redirect(`${APP}/prices.txt`, 302);
      return new Response('from the app', { headers: KEPT_LONG });
    },
  });
  const ask = (path, headers = {}, method = 'GET') =>
    worker.fetch(new Request(`${APP}${path}`, { method, headers }), env);
  return { reached, ask, env };
}

const cleared = (res) => res.headers.getSetCookie().filter((c) => c.includes('Max-Age=0'));
const WHAT = {
  file: '/prices.txt',
  'missing file': '/nothing.txt',
  route: '/api/prices',
  front: '/',
};

test('signed out, or with a dead sign-in, nothing of the app is reached and every address answers alike', async () => {
  for (const who of [{}, DEAD, { 'x-emseapea-person': 'placeholder-dead' }]) {
    const said = new Map();
    for (const [what, path] of Object.entries(WHAT)) {
      const { ask, reached } = running('/open.txt');
      for (const [how, headers, method] of [
        ['call', {}, 'GET'],
        ['head', {}, 'HEAD'],
        ['head visit', VISIT, 'HEAD'],
        ['post', VISIT, 'POST'],
        ['put', {}, 'PUT'],
        ['options', {}, 'OPTIONS'],
        ['range', { range: 'bytes=0-0' }, 'GET'],
        ['bad range', { range: 'bytes=999999-' }, 'GET'],
        ['conditional', { 'if-none-match': '"1"' }, 'GET'],
        ['conditional 2', { 'if-modified-since': new Date().toUTCString() }, 'GET'],
        ['any tag', { 'if-match': '*' }, 'HEAD'],
        ['image', { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image', accept: '*/*' }, 'GET'],
      ]) {
        const res = await ask(path, { ...headers, ...who }, method);
        assert.equal(res.status, 401, `${what} ${how}`);
        assert.equal(res.headers.get('www-authenticate'), 'Bearer');
        assert.equal(res.headers.get('location'), null);
        assert.equal(res.headers.get('cache-control'), 'private, no-store');
        const body = await res.text();
        if (method === 'HEAD') assert.equal(body, '');
        else {
          assert.deepEqual(JSON.parse(body), {
            error: 'Sign in to open this.',
            signIn: '/auth/emseapea/signin',
          });
        }
        assert.equal(cleared(res).length, who === DEAD || who['x-emseapea-person'] ? 2 : 0);
        // The same to the letter whether or not there is anything there.
        const answer = JSON.stringify([[...res.headers], body]);
        assert.equal(answer, said.get(how) ?? answer, `${what} ${how}`);
        said.set(how, answer);
      }
      assert.deepEqual(reached, [], what);
    }
  }
});

test('a page a person opens goes to sign in and comes back to where it was', async () => {
  for (const who of [{}, DEAD]) {
    for (const path of [
      '/prices.txt',
      '/nothing',
      '/api/prices?month=2&x=%2F%2Fevil.example',
      '/',
    ]) {
      const { ask, reached } = running();
      const res = await ask(path, { ...VISIT, ...who });
      assert.equal(res.status, 302);
      const to = res.headers.get('location');
      assert.equal(to, `/auth/emseapea/signin?${new URLSearchParams({ return_to: path })}`);
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
      assert.equal(cleared(res).length, who === DEAD ? 2 : 0);
      assert.equal((await signIn(ask, to)).back.headers.get('location'), `${APP}${path}`);
      assert.deepEqual(reached, []);
    }
  }
});

test('signed in, everything is served, and none of it is kept', async () => {
  const { ask, reached } = running('/open.txt');
  for (const path of ['/prices.txt', '/nothing.txt', '/api/prices', '/', '/open.txt']) {
    for (const who of [SIGNED_IN, { 'x-emseapea-person': PERSON }]) {
      const res = await ask(path, { ...VISIT, ...who });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'private, no-store', path);
      for (const name of Object.keys(KEPT_LONG).slice(1)) assert.equal(res.headers.get(name), null);
      assert.deepEqual(cleared(res), []);
    }
  }
  assert.ok(reached.includes('app /api/prices verified'));
  assert.equal((await ask('/api/prices', SIGNED_IN, 'POST')).status, 200);
  const part = await ask('/prices.txt', { ...SIGNED_IN, range: 'bytes=0-0' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('cache-control'), 'private, no-store');
});

test('an open page is served to a visitor as the app made it, and never as the page for somebody signed in', async () => {
  for (const method of ['GET', 'HEAD']) {
    const { ask, reached } = running('/open.txt /api/hours');
    const file = await ask('/open.txt', VISIT, method);
    assert.equal(file.status, 200);
    for (const [name, value] of Object.entries(KEPT_LONG))
      assert.equal(file.headers.get(name), value);
    assert.equal(file.headers.get('vary'), 'Cookie');
    assert.equal((await ask('/api/hours', {}, method)).status, 200);
    assert.deepEqual(reached, ['file /open.txt', 'file /api/hours', 'app /api/hours anonymous']);
  }
  const { ask } = running('/open.txt');
  assert.equal((await ask('/open.txt', { 'if-none-match': '"1"' })).status, 304);
  assert.equal((await ask('/open.txt', { range: 'bytes=0-0' })).status, 206);
});

test('an open page is open to read and nothing else', async () => {
  const { ask, reached } = running('/open.txt');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    assert.equal((await ask('/open.txt', VISIT, method)).status, 401, method);
  }
  assert.deepEqual(reached, []);
});

test('a dead sign-in at an open page is taken away, and that answer is not kept for others', async () => {
  const { ask, reached } = running('/open.txt /api/hours');
  for (const path of ['/open.txt', '/api/hours']) {
    const res = await ask(path, { ...VISIT, ...DEAD });
    assert.equal(res.status, 200);
    assert.equal(cleared(res).length, 2);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
  }
  assert.ok(reached.includes('app /api/hours anonymous'));
});

test('when emseapea cannot be asked, somebody with a token is served nothing, open or not', async () => {
  const { ask, reached } = running('/open.txt');
  emseapea = 'away';
  for (const path of ['/open.txt', '/prices.txt']) {
    const res = await ask(path, { ...VISIT, ...SIGNED_IN });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(cleared(res), []);
  }
  assert.deepEqual(reached, []);
  assert.equal((await ask('/open.txt')).status, 200);
});

test('a redirect from an open page is asked about again, and an open route that breaks is not kept', async () => {
  const { ask } = running('/moved /breaks');
  const moved = await ask('/moved', VISIT);
  assert.equal(moved.status, 302);
  assert.equal((await ask('/prices.txt', VISIT)).status, 302);
  const broke = await ask('/breaks', VISIT);
  assert.equal(broke.status, 500);
  assert.equal(broke.headers.get('cache-control'), 'private, no-store');
});

test('an address written to look like an open one reaches nothing', async () => {
  const { ask, reached } = running('/open.txt /welcome/*');
  for (const path of [
    '/OPEN.txt',
    '/open.txt/',
    '//open.txt',
    '/open%2etxt',
    '/open.txt%00',
    '/open.txt;x',
    '/welcome/',
    '/welcome/..%2fprices.txt',
    '/welcome/%2e%2e/prices.txt',
    '/welcome/../prices.txt',
    '/welcome\\..\\prices.txt',
    '/welcome%2f..%2fprices.txt',
    '/welcome//prices.txt',
  ]) {
    assert.equal((await ask(path)).status, 401, path);
  }
  assert.deepEqual(reached, []);
});

test('everything under /auth/emseapea/ is the front door’s, and never the app’s', async () => {
  const { ask, reached } = running('/auth/* /auth/emseapea/*');
  for (const who of [{}, SIGNED_IN]) {
    for (const path of [
      '/auth/emseapea/',
      '/auth/emseapea/admin',
      '/auth/emseapea/signin/',
      '/auth/emseapea/Signin',
      '/auth/emseapea/%73ignin',
      '/auth/emseapea/constructor',
    ]) {
      const res = await ask(path, { ...VISIT, ...who });
      assert.equal(res.status, 404, path);
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
    }
  }
  assert.deepEqual(reached, []);
  assert.equal((await ask('/auth/other', VISIT)).status, 200);
});

test('which requests are a person opening a page', () => {
  const visit = (headers, method = 'GET') => isPageVisit(new Request(APP, { method, headers }));
  const says = (mode, dest) => ({
    ...(mode ? { 'sec-fetch-mode': mode } : {}),
    ...(dest ? { 'sec-fetch-dest': dest } : {}),
    accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
  });
  assert.equal(visit(says('navigate', 'document')), true);
  assert.equal(visit(says()), true);
  for (const [mode, dest] of [
    ['navigate', 'iframe'],
    ['navigate', 'frame'],
    ['navigate', 'embed'],
    ['navigate', 'object'],
    ['navigate', undefined],
    [undefined, 'document'],
    ['no-cors', 'script'],
    ['no-cors', 'style'],
    ['no-cors', 'image'],
    ['cors', 'font'],
    ['cors', 'empty'],
    ['same-origin', 'empty'],
    ['websocket', 'websocket'],
  ]) {
    assert.equal(visit(says(mode, dest)), false, `${mode} ${dest}`);
  }
  assert.equal(visit({}), false);
  assert.equal(visit({ accept: '*/*' }), false);
  assert.equal(visit({ accept: 'application/json' }), false);
  for (const method of ['HEAD', 'POST'])
    assert.equal(visit(says('navigate', 'document'), method), false);
});

/** The cookies a response sets, added to those a browser had. */
function jarOf(res, had = '') {
  const jar = new Map(
    had
      .split('; ')
      .filter(Boolean)
      .map((c) => [c.slice(0, c.indexOf('=')), c]),
  );
  for (const raw of res.headers.getSetCookie()) {
    const pair = raw.split('; ')[0];
    const name = pair.slice(0, pair.indexOf('='));
    if (raw.includes('Max-Age=0')) jar.delete(name);
    else jar.set(name, pair);
  }
  return [...jar.values()].join('; ');
}

/** Through sign-in from the address a page was sent to. */
async function signIn(ask, to, had = '') {
  const start = await ask(to, { ...VISIT, cookie: had });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const jar = jarOf(start, had);
  const back = await ask(`/auth/emseapea/callback?code=c&state=${state}`, {
    ...VISIT,
    cookie: jar,
  });
  return { start, state, back, jar: jarOf(back, jar) };
}

test('a sign-in that does not take is said once, and is not tried again and again', async () => {
  const { ask, reached } = running();
  const { back, jar } = await signIn(
    ask,
    '/auth/emseapea/signin?return_to=%2Fprices.txt%3Fx%3D%22%3E',
  );
  assert.match(
    back.headers.getSetCookie().find((c) => c.startsWith('__Host-emseapea_just_signed_in=')),
    /; HttpOnly; Max-Age=30$/,
  );
  // Refused by emseapea, or never kept by the browser.
  emseapea = 'refused';
  for (const cookie of [jar, '__Host-emseapea_just_signed_in=yes']) {
    const res = await ask('/prices.txt?x=">', { ...VISIT, cookie });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('location'), null);
    const text = await res.text();
    assert.match(text, /That sign-in did not work\./);
    assert.match(text, /href="\/auth\/emseapea\/signin\?return_to=%2Fprices.txt%3Fx%3D%2522%253E"/);
  }
  assert.deepEqual(reached, []);
});

test('signing out ends on a page that says so, and stays signed out', async () => {
  const { ask, reached } = running();
  const { jar } = await signIn(ask, '/auth/emseapea/signin');
  const out = await ask('/auth/emseapea/signout', { ...VISIT, cookie: jar });
  assert.equal(out.headers.get('location'), '/auth/emseapea/signed-out');
  assert.equal(jarOf(out, jar), '');
  const page = await ask('/auth/emseapea/signed-out', VISIT);
  assert.equal(page.status, 200);
  assert.match(
    await page.text(),
    /You are signed out of this app\..*<a href="\/auth\/emseapea\/signin">Sign in</,
  );
  assert.deepEqual(reached, []);
});

test('signing out also ends the sign-ins still open in other tabs', async () => {
  const { ask } = running();
  const other = await ask('/auth/emseapea/signin', VISIT);
  const state = new URL(other.headers.get('location')).searchParams.get('state');
  const { jar } = await signIn(ask, '/auth/emseapea/signin', jarOf(other));
  assert.ok(jar.includes(state));
  const out = await ask('/auth/emseapea/signout', { ...VISIT, cookie: jar });
  const left = jarOf(out, jar);
  assert.equal(left, '');
  const late = await ask(`/auth/emseapea/callback?code=c&state=${state}`, { cookie: left });
  assert.equal(late.status, 400);
  assert.doesNotMatch(jarOf(late), /emseapea_person/);
});

test('three tabs opened at once each finish, in any order, on their own page', async () => {
  const { ask } = running();
  const starts = [];
  let jar = '';
  // All three are asked for before any answer arrives.
  for (const page of ['/one', '/two', '/three']) {
    const res = await ask(`/auth/emseapea/signin?return_to=${page}`, VISIT);
    starts.push({ page, state: new URL(res.headers.get('location')).searchParams.get('state') });
    jar = jarOf(res, jar);
  }
  for (const { page, state } of [starts[2], starts[0], starts[1]]) {
    const back = await ask(`/auth/emseapea/callback?code=c&state=${state}`, { cookie: jar });
    assert.equal(back.headers.get('location'), `${APP}${page}`);
    jar = jarOf(back, jar);
  }
  assert.doesNotMatch(jar, /emseapea_flow/);
});

test('at most five sign-ins are kept unfinished, and the oldest goes first', async () => {
  const { ask } = running();
  const realNow = Date.now;
  let jar = '';
  const states = [];
  try {
    for (let i = 0; i < 8; i += 1) {
      Date.now = () => realNow() + i * 1000;
      const res = await ask('/auth/emseapea/signin', { cookie: jar });
      states.push(new URL(res.headers.get('location')).searchParams.get('state'));
      jar = jarOf(res, jar);
    }
  } finally {
    Date.now = realNow;
  }
  const kept = [...jar.matchAll(/emseapea_flow_([\w-]{22})=/g)].map((m) => m[1]);
  assert.deepEqual(kept.sort(), states.slice(3).sort());
});

test('the page to come back to is dropped when it is the front door’s own, or too long to keep', async () => {
  const { ask } = running();
  const endsAt = async (path) => {
    const to = `/auth/emseapea/signin?${new URLSearchParams({ return_to: path })}`;
    const { start, back } = await signIn(ask, to);
    for (const c of start.headers.getSetCookie()) assert.ok(c.split('; ')[0].length < 1700);
    return back.headers.get('location');
  };
  for (const path of [
    '/auth/emseapea/signout',
    '/auth/emseapea/signin',
    '/auth/emseapea/',
    '/x/../auth/emseapea/signout',
    '/auth/%2e/emseapea/signout',
    `/rota?q=${'x'.repeat(1600)}`,
    `/rota?q=${'"'.repeat(320)}`,
    '//evil.example/x',
  ]) {
    assert.equal(await endsAt(path), `${APP}/`, path.slice(0, 40));
  }
  // The one the "Sign in again" tab needs (page-script.js).
  assert.equal(await endsAt('/auth/emseapea/signed-in'), `${APP}/auth/emseapea/signed-in`);
  assert.equal(await endsAt('/rota?q=1'), `${APP}/rota?q=1`);
  // Nor is it put in the address a page is sent to, which has a limit as well.
  const long = await ask(`/rota?q=${'x'.repeat(9000)}`, VISIT);
  assert.equal(long.headers.get('location'), '/auth/emseapea/signin?return_to=%2F');
  const other = await ask('//evil.example/x', VISIT);
  assert.equal(other.headers.get('location'), '/auth/emseapea/signin?return_to=%2F');
});
