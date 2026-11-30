/**
 * EMS-578: the front end in public/, built into dist/public/ and served by
 * this Worker after its front door, with its Content-Security-Policy.
 *
 * WHAT THESE TESTS PROVE. The real `fetch` handler serves a file the `ASSETS`
 * binding has, with the headers; answers as before when it has none; never
 * serves a file to a session the front door refused or could not check; and
 * the build writes the folders package.json names.
 *
 * WHAT THEY DO NOT PROVE. `ASSETS` is a stub here. That Cloudflare's assets
 * binding and Azure's runtime serve these files is emseapea's to show (its
 * runtime runs this shape under workerd) and a dev run's to confirm.
 *
 * Node's built-in test runner, no dependencies: `npm test`.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/index.js';
import { contentSecurityPolicy, scriptSites } from '../src/front-end.js';

const ROOT = new URL('..', import.meta.url).pathname;

/** Obvious placeholders. Nothing here is, or resembles, a real credential. */
const BASE_ENV = {
  GATEWAY_URL: 'https://gateway.example/',
  CREDENTIAL_HANDLE: 'placeholder-app-handle-not-a-real-one',
};

/** A stand-in for the ASSETS binding: the files in public/, by path. */
function assets() {
  const asked = [];
  const files = {
    '/index.html': ['text/html; charset=utf-8', readFileSync(join(ROOT, 'public/index.html'))],
    '/styles.css': ['text/css; charset=utf-8', readFileSync(join(ROOT, 'public/styles.css'))],
    '/logo.svg': ['image/svg+xml', readFileSync(join(ROOT, 'public/logo.svg'))],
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

  const css = await worker.fetch(new Request('https://app.example/styles.css'), env);
  assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
  const svg = await worker.fetch(new Request('https://app.example/logo.svg'), env);
  assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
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

test('the example page loads nothing from another site and has no inline script', () => {
  const page = readFileSync(join(ROOT, 'public/index.html'), 'utf8');
  assert.doesNotMatch(page, /(src|href)=["']?(https?:)?\/\//);
  assert.doesNotMatch(page, /<script(?![^>]*\bsrc=)[^>]*>/);
});

test('the build writes what package.json names: the code in dist/, the front end in dist/public/', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(pkg.emseapea.build, {
    output: 'dist',
    main: 'index.js',
    files: 'public',
    scriptSites: [],
  });
  const dir = mkdtempSync(join(tmpdir(), 'template-build-'));
  try {
    for (const part of ['src', 'public', 'scripts', 'package.json']) {
      cpSync(join(ROOT, part), join(dir, part), { recursive: true });
    }
    execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: dir, stdio: 'pipe' });
    const out = join(dir, pkg.emseapea.build.output);
    for (const f of ['index.js', 'front-end.js', 'public/index.html', 'public/styles.css', 'public/logo.svg']) {
      assert.ok(existsSync(join(out, f)), `${f} was not built`);
    }
    assert.ok(!existsSync(join(out, 'public', 'index.js')), 'code is not in the front end');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
