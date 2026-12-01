/**
 * How the app reaches its OWN storage (emseapea EMS-622): `callStorage`.
 *
 * On Cloudflare the app reaches the gateway through its binding and sends no
 * key; elsewhere it sends the deployed key. It never sends a person, and it
 * reaches only the storage keys the deploy granted it.
 *
 * PROTECTED, like everything in test/emseapea/. Emseapea's publish check
 * requires this folder's tests to pass, and these files to be the template's.
 *
 * Obvious placeholders only. Nothing here is, or resembles, a real credential.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { callStorage } from '../../src/emseapea/gateway.js';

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

test('no person is sent, and a key the caller put in the headers is dropped', async () => {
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
      callStorage({ EMSEAPEA_GATEWAY: gateway, EMSEAPEA_STORAGE: STORAGE }, '/u/google/drive/v3/files'),
    /only this app's own storage/,
  );
  assert.equal(gateway.sent.length, 0);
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
