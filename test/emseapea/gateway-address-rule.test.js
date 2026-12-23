// The rule against a gateway address in the code (.semgrep/emseapea-gateway.yaml)
// leaves out hosts under the reserved `.example`, and nothing else.
//
// The addresses stand on lines of their own, without quotes: the rule looks for
// a quoted one, and it reads this file too. The test puts the quotes on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = readFileSync(new URL('../../.semgrep/emseapea-gateway.yaml', import.meta.url), 'utf8');
const [, pattern] = file.match(
  /id: emseapea-hard-coded-gateway-address\n[^]*?pattern-regex: >-\n +(.+)\n/,
);
const rule = new RegExp(pattern);

const QUOTES = ["'", '"', '`'];
const lines = (text) => text.trim().split(/\s+/);

const REFUSED = lines(`
  https://gateway.acme.dev/u/google/drive
  https://gateway.acme.dev:8443/u/google/drive
  http://localhost:8787/u/google
  https://gateway.example.com/u/google/drive
  https://gateway.example.com:8443/u/google/drive
  https://gateway.example.evil.dev/u/google/drive
  https://gateway.example.evil.dev:8443/u/google/drive
  https://gateway-example/u/google/drive
  https://gateway.notexample/u/google/drive
  https://gateway.examples/u/google/drive
  https://acme.dev/u/google/x.example/
  https://gw-dev-000000000000.example.invalid
  https://gw-live-preview-000000000000.example.com/u/google
  https://gw-dev-000000000000.example:pw@acme.dev/u/google
`);

const LEFT_ALONE = lines(`
  https://gateway.example/u/google/drive
  https://gateway.example/u/google
  https://gateway.example:8443/u/google/drive
  http://a.b.example/u/google/
  https://gw-dev-000000000000.example
  https://gw-dev-000000000000.example:8443/u/google
  https://gateway.acme.dev/users/google
`);

test('a gateway address in the code is refused, also when .example is not its last label', () => {
  for (const address of REFUSED) {
    for (const quote of QUOTES) assert.match(`f(${quote}${address}${quote})`, rule);
  }
});

test('an address under the reserved .example is left alone', () => {
  for (const address of LEFT_ALONE) {
    for (const quote of QUOTES) assert.doesNotMatch(`f(${quote}${address}${quote})`, rule);
  }
});
