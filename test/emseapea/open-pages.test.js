/**
 * Which addresses are open to anybody (emseapea EMS-753, D460 §4): the rules
 * of the list, and the matching, against addresses written to get past it.
 *
 * PROTECTED, like everything in test/emseapea/. Emseapea checks its own copy of
 * these rules against this one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOpenPage, isOpenPageEntry, openPages } from '../../src/emseapea/open-pages.js';

const LIST = ['/', '/about', '/styles.css', '/shop/', '/welcome/*', '/a/b/*'];
/** What the front door matches: the platform's own reading of the address. */
const asRead = (address) => new URL(`https://app.example${address}`).pathname;
const open = (address) => isOpenPage(asRead(address), LIST);

test('what the list may hold', () => {
  for (const entry of [
    '/',
    '/about',
    '/about/',
    '/styles.css',
    '/a_b/@me/~x/v1.2+3-4',
    '/welcome/*',
    '/a/b/*',
    '/auth/*',
    '/auth/emseapea2',
    '/...',
    `/${'a'.repeat(199)}`,
  ]) {
    assert.equal(isOpenPageEntry(entry), true, entry);
  }
  for (const entry of [
    '/*',
    '*',
    '//*',
    '/**',
    '/welcome*',
    '/*/a',
    '/a/*/b',
    '/welcome//*',
    '/welcome/*/',
    '/./*',
    '/../*',
    '',
    'about',
    'https://app.example/about',
    '//about',
    '/a//b',
    '/.',
    '/..',
    '/a/../b',
    '/a/./b',
    '/a/..',
    '/a%20b',
    '/a b',
    '/a\nb',
    '/a\n',
    '/a?b',
    '/a#b',
    '/a;b',
    '/a\\b',
    '/é',
    '/auth/emseapea',
    '/auth/emseapea/',
    '/auth/emseapea/*',
    '/auth/emseapea/renew',
    `/${'a'.repeat(200)}`,
    undefined,
    null,
    7,
    ['/'],
    { toString: () => '/' },
  ]) {
    assert.equal(isOpenPageEntry(entry), false, String(entry));
  }
});

test('an address on the list is open, and everything under a folder', () => {
  for (const address of [
    '/',
    '/?page=prices',
    '/about',
    '/about?x=/../prices',
    '/about#x',
    '/styles.css',
    '/shop/',
    '/welcome/hello',
    '/welcome/hello/',
    '/welcome/deep/er/x.png',
    '/welcome/...',
    '/a/b/c',
  ]) {
    assert.equal(open(address), true, address);
  }
});

test('another spelling of an open address is not open', () => {
  for (const address of [
    // Capitals and the last slash count.
    '/About',
    '/ABOUT',
    '/about/',
    '/shop',
    '/Welcome/hello',
    '/styles.css/',
    '/styles.CSS',
    // A folder's own address is not under it.
    '/welcome',
    '/welcome/',
    '/welcomes/x',
    '/welcome.html',
    // Two slashes, in every place.
    '//',
    '//about',
    '/about//',
    '/welcome//hello',
    '//welcome/hello',
    '/welcome/hello//',
    // Encoded, once, twice and badly.
    '/%61bout',
    '/about%2f',
    '/about%00',
    '/about%20',
    '/about%',
    '/welcome%2fhello',
    '/welcome/%68ello',
    '/welcome/..%2fprices',
    '/welcome/..%2Fprices',
    '/welcome/%2e%2e%2fprices',
    '/welcome/%252e%252e/prices',
    '/welcome/..%5cprices',
    '/welcome/%c0%ae%c0%ae/prices',
    '/welcome/x%0a',
    // Resolved by the platform before anything is matched.
    '/welcome/../prices',
    '/welcome/%2e%2e/prices',
    '/welcome/.%2E/prices',
    '/welcome\\..\\prices',
    '/welcome/x/../../prices',
    '/./prices',
    // Characters the list cannot hold.
    '/about;x=1',
    '/about;',
    '/welcome/a;b',
    '/welcome/a:b',
    '/welcome/a,b',
    '/welcome/a=b',
    '/welcome/a&b',
    '/welcome/*',
    '/welcome/é',
    '/welcome/\u2025/prices',
    '/welcome/\uff0e\uff0e/prices',
    '/аbout',
    '/about\u200b',
    // Not on the list at all.
    '/prices',
    '/index.html',
    '/about.html',
    '/a/b',
    '/a/bc/x',
    '/auth/emseapea/',
  ]) {
    assert.equal(open(address), false, address);
  }
});

test('an address the platform did not tidy is still never open', () => {
  // `new URL` never hands these over. If something else did, they stay shut.
  for (const pathname of [
    '',
    'about',
    '/welcome/../prices',
    '/welcome/..',
    '/welcome/./x',
    '/welcome\\hello',
    '/welcome/x\n',
    '/welcome/x\0',
    'https://app.example/about',
    '/about?x',
    '/about#x',
  ]) {
    assert.equal(isOpenPage(pathname, LIST), false, JSON.stringify(pathname));
  }
});

test('nothing outside an open folder can be reached by any mix of tricks', () => {
  const parts = [
    '/',
    '\\',
    '.',
    '..',
    '%2e',
    '%2f',
    '%5c',
    '%',
    ';',
    'welcome',
    'prices',
    '\t',
    '?',
  ];
  let seed = 753;
  const next = () => (seed = (seed * 48271) % 2147483647);
  let opened = 0;
  for (let i = 0; i < 50000; i += 1) {
    const tail = Array.from({ length: 1 + (next() % 7) }, () => parts[next() % parts.length]).join(
      '',
    );
    const pathname = asRead(`/welcome/${tail}`);
    if (!isOpenPage(pathname, ['/welcome/*'])) continue;
    opened += 1;
    // One reading only: decoding it, or reading it again, changes nothing.
    assert.match(pathname, /^\/welcome\/[a-z.]+(\/[a-z.]+)*\/?$/);
    assert.equal(decodeURIComponent(pathname), pathname);
    assert.equal(asRead(pathname), pathname);
    assert.ok(!pathname.split('/').includes('..'));
  }
  assert.ok(opened > 100, 'the test never got as far as an open address');
});

test('no setting, or one that breaks the rules, opens nothing', () => {
  const read = (value) => openPages({ EMSEAPEA_OPEN_PAGES: value });
  assert.deepEqual(openPages({}), []);
  assert.deepEqual(read(''), []);
  assert.deepEqual(read('  '), []);
  assert.deepEqual(read('/ /about /welcome/*'), ['/', '/about', '/welcome/*']);
  // An entry that breaks the rules opens nothing, and leaves the rest.
  assert.deepEqual(read('/* /about * //x'), ['/about']);
  assert.deepEqual(read('["/","/about"]'), []);
  // Nor does a list past its limits, rather than the part of it that fits.
  assert.equal(read(Array.from({ length: 50 }, (_, i) => `/p${i}`).join(' ')).length, 50);
  assert.deepEqual(read(Array.from({ length: 51 }, (_, i) => `/p${i}`).join(' ')), []);
  assert.deepEqual(
    read(Array.from({ length: 21 }, (_, i) => `/${'a'.repeat(190)}${i}`).join(' ')),
    [],
  );
  assert.equal(isOpenPage('/', []), false);
});
