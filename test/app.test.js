/**
 * Your app's tests. Add your own here; `npm test` runs these and Emseapea's.
 *
 * Emseapea's own tests are in test/emseapea/ and must keep passing: they are a
 * required check on every publish.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

test('the app answers its front page through the front door', async () => {
  const res = await worker.fetch(new Request('https://app.example/'), {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-emseapea-template'), 'emseapea-template-core');
});
