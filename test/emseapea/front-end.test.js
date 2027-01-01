/**
 * The front end (emseapea EMS-578, D409): files from public/, built into
 * dist/public/, served by src/front-end.js after the front door, with the
 * Content-Security-Policy.
 *
 * PROTECTED, like everything in test/emseapea/. These tests are about
 * Emseapea's code, so they read none of the app's files: the `ASSETS` binding
 * is a stub with its own small files, and the Worker is the front door with the
 * worked example behind it. An app that replaced the example page, or has no
 * public/ at all, still runs them, and they still pass.
 *
 * WHAT THESE TESTS PROVE. The front door serves a file the `ASSETS` binding
 * has, with the headers; answers as before when it has none; never asks for a
 * file on anything but GET and HEAD; never serves a file to a session it
 * refused or could not check; and builds the policy from the listed sites only.
 *
 * WHAT THEY DO NOT PROVE. `ASSETS` is a stub here. That Cloudflare's assets
 * binding and Azure's runtime serve these files is emseapea's to show (its
 * runtime runs this shape under workerd) and a dev run's to confirm.
 *
 * Obvious placeholders only. Nothing here is, or resembles, a real credential.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.js';
import { contentSecurityPolicy, scriptSites } from '../../src/front-end.js';

/** The files these tests ask for are open here: who may see one that is not is
 *  in every-page-is-behind-sign-in.test.js. */
const BASE_ENV = {
  GATEWAY_URL: 'https://gateway.example/',
  CREDENTIAL_HANDLE: 'placeholder-app-handle-not-a-real-one',
  EMSEAPEA_OPEN_PAGES: '/ /styles.css /logo.svg /nothing-here /index.html',
};

/** A stand-in for the ASSETS binding: three small files, by path. */
function assets() {
  const asked = [];
  const files = {
    '/index.html': [
      'text/html; charset=utf-8',
      '<!doctype html><link rel="stylesheet" href="/styles.css"><img src="/logo.svg" alt="">',
    ],
    '/styles.css': ['text/css; charset=utf-8', 'body { margin: 0; }'],
    '/logo.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
  };
  return {
    asked,
    async fetch(request) {
      let path = new URL(request.url).pathname;
      asked.push(path);
      if (path.endsWith('/')) path += 'index.html';
      const hit = files[path];
      if (!hit) return new Response(null, { status: 404 });
      return new Response(hit[1], { headers: { 'content-type': hit[0] } });
    },
  };
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('serves the page, its stylesheet and its image, with the policy', async () => {
  const env = { ...BASE_ENV, ASSETS: assets() };
  const page = await worker.fetch(new Request('https://app.example/'), env);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.match(await page.text(), /<link rel="stylesheet" href="\/styles.css"/);
  assert.equal(page.headers.get('content-security-policy'), contentSecurityPolicy(env));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self';/);
  assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('x-emseapea-template'), 'emseapea-template-core');

  const css = await worker.fetch(new Request('https://app.example/styles.css'), env);
  assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal(css.headers.get('content-security-policy'), contentSecurityPolicy(env));
  const svg = await worker.fetch(new Request('https://app.example/logo.svg'), env);
  assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
  assert.equal(svg.headers.get('content-security-policy'), contentSecurityPolicy(env));
});

test('answers as before when there is no such file, or no front end at all', async () => {
  const withFiles = await worker.fetch(new Request('https://app.example/nothing-here'), {
    ...BASE_ENV,
    ASSETS: assets(),
  });
  assert.match(await withFiles.text(), /Hello from a governed emseapea app/);
  const without = await worker.fetch(new Request('https://app.example/'), BASE_ENV);
  assert.match(await without.text(), /Hello from a governed emseapea app/);
});

test('serves no file for anything but GET and HEAD', async () => {
  const env = { ...BASE_ENV, ASSETS: assets() };
  await worker.fetch(new Request('https://app.example/index.html', { method: 'POST' }), env);
  assert.deepEqual(env.ASSETS.asked, []);
});

test('serves no file to a session the front door could not check', async () => {
  globalThis.fetch = async () => {
    throw new Error('unreachable');
  };
  const env = {
    ...BASE_ENV,
    EMSEAPEA_URL: 'https://control-plane.example',
    EMSEAPEA_CLIENT_ID: 'emapp_placeholder-app-id',
    ASSETS: assets(),
  };
  const res = await worker.fetch(
    new Request('https://app.example/', { headers: { cookie: '__Host-emseapea_person=anything' } }),
    env,
  );
  assert.equal(res.status, 503);
  assert.deepEqual(env.ASSETS.asked, []);
});

test('lets scripts load from the listed sites only, and drops anything malformed', () => {
  const env = {
    EMSEAPEA_SCRIPT_SITES:
      "https://cdn.example.com  http://plain.example.com https://x.example.com'; script-src * https://cdn.example.net:8443",
  };
  assert.deepEqual(scriptSites(env), ['https://cdn.example.com', 'https://cdn.example.net:8443']);
  assert.match(
    contentSecurityPolicy(env),
    /script-src 'self' https:\/\/cdn\.example\.com https:\/\/cdn\.example\.net:8443;/,
  );
  assert.deepEqual(scriptSites({}), []);
});
