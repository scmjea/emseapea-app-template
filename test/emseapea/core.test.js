/**
 * The rest of the protected core (emseapea D403): how the app reaches the
 * gateway, the headers on every response, and the entry point.
 *
 * PROTECTED, like everything in test/emseapea/. Emseapea's publish check
 * requires this folder's tests to pass, and these files to be the template's.
 *
 * Obvious placeholders only. Nothing here is, or resembles, a real credential.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callGateway } from '../../src/emseapea/gateway.js';
import { gatewayConfigured } from '../../src/emseapea/env.js';
import {
  SECURITY_HEADERS,
  TEMPLATE_CORE_MARKER,
  withSecurityHeaders,
} from '../../src/emseapea/headers.js';
import { escapeHtml, htmlPage } from '../../src/emseapea/shell.js';
import { frontDoor } from './worker.js';

const PERSON = 'placeholder-person-token-not-a-real-one';
const FALLBACK_ENV = {
  GATEWAY_URL: 'https://gateway.example/',
  CREDENTIAL_HANDLE: 'placeholder-app-handle-not-a-real-one',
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
      return new Response('{"files":[]}', { headers: { 'content-type': 'application/json' } });
    },
  };
}

test('with a binding, the gateway is called through it and the app sends no key', async () => {
  const gateway = binding();
  globalThis.fetch = async () => {
    throw new Error('a bound app must not call out by itself');
  };
  const res = await callGateway({ EMSEAPEA_GATEWAY: gateway }, '/u/google/drive/v3/files', PERSON);
  assert.equal(res.status, 200);
  assert.equal(gateway.sent.length, 1);
  const [request] = gateway.sent;
  assert.equal(new URL(request.url).pathname, '/u/google/drive/v3/files');
  assert.equal(request.headers.get('authorization'), null);
  assert.equal(request.headers.get('x-emseapea-person'), PERSON);
  assert.equal(request.redirect, 'manual');
});

test('a binding wins over a key, and the key is never sent', async () => {
  const gateway = binding();
  await callGateway(
    { ...FALLBACK_ENV, EMSEAPEA_GATEWAY: gateway },
    '/u/google/drive/v3/files',
    PERSON,
  );
  assert.equal(gateway.sent[0].headers.get('authorization'), null);
});

test('without a binding, the deployed key goes to GATEWAY_URL', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response('{}');
  };
  await callGateway(FALLBACK_ENV, '/u/google/drive/v3/files', PERSON);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).origin, new URL(FALLBACK_ENV.GATEWAY_URL).origin);
  const headers = new Headers(calls[0].init.headers);
  assert.equal(headers.get('authorization'), `Bearer ${FALLBACK_ENV.CREDENTIAL_HANDLE}`);
  assert.equal(headers.get('x-emseapea-person'), PERSON);
  assert.equal(calls[0].init.redirect, 'manual');
});

test('a key the caller put in the headers is dropped, whichever way the call goes', async () => {
  const gateway = binding();
  await callGateway({ EMSEAPEA_GATEWAY: gateway }, '/u/google/drive/v3/files', PERSON, {
    headers: { authorization: 'placeholder-not-a-key' },
  });
  assert.equal(gateway.sent[0].headers.get('authorization'), null);
});

test('nowhere to send it is an error, not a call', async () => {
  assert.equal(gatewayConfigured({}), false);
  await assert.rejects(
    () => callGateway({}, '/u/google/drive/v3/files', PERSON),
    /no way to reach/,
  );
});

test('only gateway paths are accepted', async () => {
  const gateway = binding();
  await assert.rejects(() =>
    callGateway({ EMSEAPEA_GATEWAY: gateway }, 'https://elsewhere.example/', PERSON),
  );
  assert.equal(gateway.sent.length, 0);
});

test('every response leaves with the security headers and the core marker', async () => {
  const worker = frontDoor({ fetch: async () => new Response('hello') });
  const env = { EMSEAPEA_OPEN_PAGES: '/' };
  for (const path of ['/', '/private', '/auth/emseapea/signed-out', '/auth/emseapea/nothing']) {
    const res = await worker.fetch(new Request(`https://app.example${path}`), env);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      assert.equal(res.headers.get(name), value, name);
    }
    assert.equal(res.headers.get('x-emseapea-template'), TEMPLATE_CORE_MARKER);
  }
});

test('a header the app set itself is kept', () => {
  const res = withSecurityHeaders(
    new Response('', { headers: { 'content-security-policy': "default-src 'none'" } }),
  );
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'");
});

test('a redirect keeps its status and its location', () => {
  const res = withSecurityHeaders(
    new Response(null, { status: 302, headers: { location: '/signed-in' } }),
  );
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/signed-in');
});

test('an app that throws, or answers nothing, gets a 500 with the headers on', async () => {
  for (const app of [
    {
      fetch: async () => {
        throw new Error('broken route');
      },
    },
    { fetch: async () => 'not a response' },
  ]) {
    const env = { EMSEAPEA_OPEN_PAGES: '/' };
    const res = await frontDoor(app).fetch(new Request('https://app.example/'), env);
    assert.equal(res.status, 500);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('the shell escapes what it is given', async () => {
  assert.equal(escapeHtml('<b x="1">&\''), '&lt;b x=&quot;1&quot;&gt;&amp;&#39;');
  const res = htmlPage({ title: '<script>', body: '<p>ok</p>' });
  const html = await res.text();
  assert.doesNotMatch(html, /<title><script>/);
  assert.match(html, /<p>ok<\/p>/);
});

test('the entry point hands every request to the front door, and the rest to src/app.js', () => {
  const entry = readFileSync(new URL('../../src/index.js', import.meta.url), 'utf8');
  assert.match(entry, /import \{ frontDoor \} from '\.\/emseapea\/front-door\.js';/);
  assert.match(entry, /import app from '\.\/app\.js';/);
  assert.match(entry, /export default frontDoor\(app\);/);
});
