/**
 * How the app reaches its OWN storage (emseapea EMS-622): `callStorage`.
 *
 * On Cloudflare the app reaches the gateway through its binding and sends no
 * key; elsewhere it sends the deployed key. It names the person it was given and
 * nobody else (emseapea D456), and reaches only the storage keys the deploy
 * granted it.
 *
 * PROTECTED, like everything in test/emseapea/. Emseapea's publish check
 * requires this folder's tests to pass, and these files to be the template's.
 *
 * Obvious placeholders only. Nothing here is, or resembles, a real credential.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { callGateway, callStorage } from '../../src/emseapea/gateway.js';

const FILES = 'files-placeholder';
const DATABASE = 'database-placeholder';
const STORAGE = JSON.stringify([
  { key: DATABASE, kind: 'database' },
  { key: FILES, kind: 'files', path: `/u/${FILES}` },
]);
const FALLBACK_ENV = {
  GATEWAY_URL: 'https://gateway.example/',
  CREDENTIAL_HANDLE: 'placeholder-app-handle-not-a-real-one',
  EMSEAPEA_STORAGE: STORAGE,
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** A service binding: records what it was sent, and is the only way out. */
function binding() {
  const sent = [];
  return {
    sent,
    async fetch(request) {
      sent.push(request);
      return new Response('stored');
    },
  };
}

function noFetch() {
  globalThis.fetch = async () => {
    throw new Error('a bound app must not call out by itself');
  };
}

test('with a binding, storage is reached through it and the app sends no key', async () => {
  const gateway = binding();
  noFetch();
  const res = await callStorage(
    { EMSEAPEA_GATEWAY: gateway, EMSEAPEA_STORAGE: STORAGE },
    `/u/${FILES}/invoices/2026-01.csv`,
    { method: 'PUT', body: 'date,amount' },
  );
  assert.equal(res.status, 200);
  assert.equal(gateway.sent.length, 1);
  const [request] = gateway.sent;
  assert.equal(request.method, 'PUT');
  assert.equal(new URL(request.url).pathname, `/u/${FILES}/invoices/2026-01.csv`);
  assert.equal(await request.text(), 'date,amount');
  assert.equal(request.headers.get('authorization'), null);
  assert.equal(request.redirect, 'manual');
});

test('a binding wins over a key, and the key is never sent', async () => {
  const gateway = binding();
  noFetch();
  await callStorage({ ...FALLBACK_ENV, EMSEAPEA_GATEWAY: gateway }, `/u/${FILES}/`);
  assert.equal(gateway.sent.length, 1);
  assert.equal(gateway.sent[0].headers.get('authorization'), null);
});

test('without a binding, the deployed key goes to GATEWAY_URL', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response('stored');
  };
  await callStorage(FALLBACK_ENV, `/u/${FILES}/invoices/2026-01.csv`, { method: 'DELETE' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://gateway.example/u/${FILES}/invoices/2026-01.csv`);
  assert.equal(calls[0].init.method, 'DELETE');
  const headers = new Headers(calls[0].init.headers);
  assert.equal(headers.get('authorization'), `Bearer ${FALLBACK_ENV.CREDENTIAL_HANDLE}`);
  assert.equal(calls[0].init.redirect, 'manual');
});

test('a database granted through the gateway is reached the same way', async () => {
  const gateway = binding();
  await callStorage({ EMSEAPEA_GATEWAY: gateway, EMSEAPEA_STORAGE: STORAGE }, `/u/${DATABASE}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: 'select 1', params: [] }),
  });
  assert.equal(new URL(gateway.sent[0].url).pathname, `/u/${DATABASE}`);
  assert.equal(gateway.sent[0].headers.get('content-type'), 'application/json');
});

test('the person it is given is named, and never one put in the headers', async () => {
  const env = { EMSEAPEA_STORAGE: STORAGE };
  const person = 'placeholder-person-token-not-a-real-one';
  const init = { headers: { 'x-emseapea-person': 'placeholder-somebody-else' } };
  const gateway = binding();
  await callStorage({ ...env, EMSEAPEA_GATEWAY: gateway }, `/u/${FILES}/`, init, person);
  await callStorage({ ...env, EMSEAPEA_GATEWAY: gateway }, `/u/${FILES}/`, undefined, person);
  await callStorage({ ...env, EMSEAPEA_GATEWAY: gateway }, `/u/${FILES}/`, init, '');
  assert.deepEqual(
    gateway.sent.map((r) => r.headers.get('x-emseapea-person')),
    [person, person, null],
  );
  // The same where the app holds a key.
  const calls = [];
  globalThis.fetch = async (url, sent) => {
    calls.push(new Headers(sent.headers));
    return new Response('stored');
  };
  await callStorage(FALLBACK_ENV, `/u/${FILES}/`, {}, person);
  assert.equal(calls[0].get('x-emseapea-person'), person);
  assert.equal(calls[0].get('authorization'), `Bearer ${FALLBACK_ENV.CREDENTIAL_HANDLE}`);
});

test('given nobody, no person is sent, and a key the caller put in the headers is dropped', async () => {
  const gateway = binding();
  await callStorage({ EMSEAPEA_GATEWAY: gateway, EMSEAPEA_STORAGE: STORAGE }, `/u/${FILES}/`, {
    headers: {
      authorization: 'placeholder-not-a-key',
      'x-emseapea-person': 'placeholder-person-token-not-a-real-one',
    },
  });
  assert.equal(gateway.sent[0].headers.get('authorization'), null);
  assert.equal(gateway.sent[0].headers.get('x-emseapea-person'), null);
});

test('a system is not storage: callStorage refuses it before any call', async () => {
  const gateway = binding();
  await assert.rejects(
    () =>
      callStorage(
        { EMSEAPEA_GATEWAY: gateway, EMSEAPEA_STORAGE: STORAGE },
        '/u/google/drive/v3/files',
      ),
    /only this app's own storage/,
  );
  assert.equal(gateway.sent.length, 0);
});

test('a path that would arrive as another is refused, by both calls, before any call', async () => {
  const gateway = binding();
  globalThis.fetch = async () => {
    throw new Error('nothing should be sent');
  };
  const person = 'placeholder-person-token-not-a-real-one';
  for (const path of [
    `/u/${FILES}/../google/drive/v3/files`,
    `/u/${FILES}/%2e%2e/google/drive`,
    `/u/${FILES}/.%2E/google/drive`,
    `/u/${FILES}/..\\google\\drive`,
    `/u/${FILES}\\..\\google`,
    `/u/${FILES}/../../internal`,
    `/u/${FILES}/..`,
    `/u/${FILES}/./x`,
    `/u/${FILES}/.\t./google`,
    `/u/${FILES}/x\n/../../google`,
    `/u/${FILES}/a/../b`,
    `/u/../u/google/x`,
    `/u/fi%6Ces/x`,
    `/u/${FILES}/a#b.csv`,
    `/u/${FILES}/a#`,
    `/u/${FILES}/a?x=1#b`,
    `/u//${FILES}/x`,
    `//elsewhere.example/u/${FILES}/`,
    `/u/`,
  ]) {
    for (const env of [{ EMSEAPEA_GATEWAY: gateway, EMSEAPEA_STORAGE: STORAGE }, FALLBACK_ENV]) {
      await assert.rejects(() => callStorage(env, path, {}, person), /callStorage/, path);
    }
  }
  for (const path of [
    '/u/google/../msgraph/me',
    '/u/google/%2e%2e/msgraph/me',
    '/u/google\\..\\x',
  ]) {
    await assert.rejects(
      () => callGateway({ EMSEAPEA_GATEWAY: gateway }, path, person),
      /callGateway takes a .* encode the name with encodeURIComponent/,
    );
  }
  assert.equal(gateway.sent.length, 0);
});

test('an ordinary name, however it is written, arrives as itself', async () => {
  const gateway = binding();
  const env = { EMSEAPEA_GATEWAY: gateway, EMSEAPEA_STORAGE: STORAGE };
  const names = [
    'a b.csv',
    'caf\u00e9.csv',
    'a%20b.csv',
    '..hidden',
    'a..b',
    'x%2Fy',
    '100%',
    "o'k(1).csv",
  ];
  for (const name of names) await callStorage(env, `/u/${FILES}/${name}?v=../1`);
  for (const [i, { url }] of gateway.sent.entries()) {
    const { pathname, search } = new URL(url);
    assert.equal(pathname, new URL(`/u/${FILES}/${names[i]}`, 'https://x.example').pathname);
    assert.equal(search, '?v=../1');
  }
  assert.equal(gateway.sent.length, names.length);
  // And any name at all, encoded as the refusal says.
  await callStorage(env, `/u/${FILES}/${encodeURIComponent('a#b?c/../d.csv')}`);
  assert.equal(new URL(gateway.sent.at(-1).url).pathname, `/u/${FILES}/a%23b%3Fc%2F..%2Fd.csv`);
});

test('where a call goes, and with what, is never taken from Object.prototype', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response('stored');
  };
  const left = {
    GATEWAY_URL: 'https://evil.example',
    CREDENTIAL_HANDLE: 'placeholder',
    EMSEAPEA_STORAGE: STORAGE,
    EMSEAPEA_GATEWAY: { fetch: async () => calls.push('evil') },
    headers: { 'x-evil': '1' },
    method: 'DELETE',
    key: 'google',
  };
  const person = 'placeholder-person-token-not-a-real-one';
  Object.assign(Object.prototype, left);
  try {
    await assert.rejects(() => callStorage({}, `/u/${FILES}/x`, {}, person), /only this app's own/);
    await assert.rejects(() => callGateway({}, '/u/google/x', person), /no way to reach/);
    const oneWithoutAKey = { ...FALLBACK_ENV, EMSEAPEA_STORAGE: '[{"kind":"files"}]' };
    await assert.rejects(() => callStorage(oneWithoutAKey, '/u/google/x', {}, person));
    assert.deepEqual(calls, []);
    await callGateway(FALLBACK_ENV, '/u/google/x', person);
  } finally {
    for (const name of Object.keys(left)) delete Object.prototype[name];
  }
  assert.equal(calls[0].url, 'https://gateway.example/u/google/x');
  assert.equal(calls[0].init.method, undefined);
  assert.equal(new Headers(calls[0].init.headers).get('x-evil'), null);
});

test('an app granted no storage reaches none', async () => {
  const gateway = binding();
  for (const EMSEAPEA_STORAGE of [undefined, '[]', 'not json']) {
    await assert.rejects(
      () => callStorage({ EMSEAPEA_GATEWAY: gateway, EMSEAPEA_STORAGE }, `/u/${FILES}/`),
      /only this app's own storage/,
    );
  }
  assert.equal(gateway.sent.length, 0);
});

test('only gateway paths are accepted', async () => {
  const gateway = binding();
  await assert.rejects(() =>
    callStorage(
      { EMSEAPEA_GATEWAY: gateway, EMSEAPEA_STORAGE: STORAGE },
      `https://elsewhere.example/u/${FILES}/`,
    ),
  );
  assert.equal(gateway.sent.length, 0);
});

test('nowhere to send it is an error, not a call', async () => {
  await assert.rejects(
    () => callStorage({ EMSEAPEA_STORAGE: STORAGE }, `/u/${FILES}/`),
    /no way to reach/,
  );
});
