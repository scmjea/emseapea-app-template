/**
 * Your front end's tests (EMS-578, D409). Yours, like public/: change them
 * when you change the example page or the build.
 *
 * Emseapea's own tests of how the files are served — after the front door,
 * with the Content-Security-Policy — are in test/emseapea/front-end.test.js.
 * These check the app's side: the real `src/index.js` serves the pages in
 * public/, the example page keeps to the policy, and the build writes the
 * folders package.json names.
 *
 * Node's built-in test runner, no dependencies: `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/index.js';
import { contentSecurityPolicy } from '../src/front-end.js';

const ROOT = new URL('..', import.meta.url).pathname;

/** A stand-in for the ASSETS binding: the files in public/, by path. */
function assets() {
  const files = {
    '/index.html': ['text/html; charset=utf-8', readFileSync(join(ROOT, 'public/index.html'))],
    '/styles.css': ['text/css; charset=utf-8', readFileSync(join(ROOT, 'public/styles.css'))],
    '/logo.svg': ['image/svg+xml', readFileSync(join(ROOT, 'public/logo.svg'))],
  };
  return {
    async fetch(request) {
      let path = new URL(request.url).pathname;
      if (path.endsWith('/')) path += 'index.html';
      const hit = files[path];
      if (!hit) return new Response(null, { status: 404 });
      return new Response(hit[1], { headers: { 'content-type': hit[0] } });
    },
  };
}

test('the app serves public/index.html at /, with the policy', async () => {
  const env = { ASSETS: assets() };
  const page = await worker.fetch(new Request('https://app.example/'), env);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<link rel="stylesheet" href="\/styles.css"/);
  assert.equal(page.headers.get('content-security-policy'), contentSecurityPolicy(env));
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
    for (const f of [
      'index.js',
      'app.js',
      'front-end.js',
      'emseapea/front-door.js',
      'emseapea/headers.js',
      'public/index.html',
      'public/styles.css',
      'public/logo.svg',
    ]) {
      assert.ok(existsSync(join(out, f)), `${f} was not built`);
    }
    assert.ok(!existsSync(join(out, 'public', 'index.js')), 'code is not in the front end');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the built Worker starts from the front door and serves the front end', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'template-build-'));
  try {
    for (const part of ['src', 'public', 'scripts', 'package.json']) {
      cpSync(join(ROOT, part), join(dir, part), { recursive: true });
    }
    execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: dir, stdio: 'pipe' });
    const { default: built } = await import(join(dir, 'dist', 'index.js'));
    const env = { ASSETS: assets() };
    const res = await built.fetch(new Request('https://app.example/styles.css'), env);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-security-policy'), contentSecurityPolicy(env));
    assert.equal(res.headers.get('x-emseapea-template'), 'emseapea-template-core');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
