/**
 * Your front end's tests (EMS-578, D409). Yours, like public/: change them
 * when you change the example page or the build.
 *
 * Emseapea's own tests of how the files are served — after the front door,
 * with the Content-Security-Policy — are in test/emseapea/front-end.test.js.
 * These check the app's side: the app serves the pages in public/, the example
 * page keeps to the policy, and the build writes the folders package.json names.
 *
 * Node's built-in test runner, no dependencies: `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { platformGives } from './emseapea/platform.js';
import { yourApp } from './emseapea/your-app.js';
import app from '../src/app.js';
import { isOpenPageEntry } from '../src/emseapea/open-pages.js';
import { contentSecurityPolicy } from '../src/front-end.js';

const ROOT = new URL('..', import.meta.url).pathname;

const file = (path) => readFileSync(join(ROOT, 'public', path));
const files = {
  '/index.html': ['text/html; charset=utf-8', file('index.html')],
  '/styles.css': ['text/css; charset=utf-8', file('styles.css')],
  '/logo.svg': ['image/svg+xml', file('logo.svg')],
};

test('the app serves public/index.html at / to somebody signed in, with the policy', async () => {
  const page = await yourApp(app, { files }).signedIn('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<link rel="stylesheet" href="\/styles.css"/);
  assert.equal(page.headers.get('content-security-policy'), contentSecurityPolicy({}));
});

test('every open page in package.json is one Emseapea will publish', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  for (const entry of pkg.emseapea.openPages ?? []) assert.ok(isOpenPageEntry(entry), entry);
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

test('the built Worker starts from the front door', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'template-build-'));
  try {
    for (const part of ['src', 'public', 'scripts', 'package.json']) {
      cpSync(join(ROOT, part), join(dir, part), { recursive: true });
    }
    execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: dir, stdio: 'pipe' });
    platformGives({ EMSEAPEA_URL: 'https://control-plane.example', EMSEAPEA_CLIENT_ID: 'x' });
    const { default: built } = await import(join(dir, 'dist', 'index.js'));
    const visit = new Request('https://app.example/', { headers: { accept: 'text/html' } });
    const res = await built.fetch(visit, {});
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('x-emseapea-template'), 'emseapea-template-core');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
