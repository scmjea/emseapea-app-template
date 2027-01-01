/**
 * Your app's tests. Add your own here; `npm test` runs these and Emseapea's.
 *
 * Emseapea's own tests are in test/emseapea/ and must keep passing: they are a
 * required check on every publish. `yourApp` there puts your app behind the
 * front door, to be asked as somebody signed in or signed out.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yourApp } from './emseapea/your-app.js';
import app from '../src/app.js';

const { signedIn, signedOut } = yourApp(app);

test('somebody not signed in who opens the app is sent to sign in', async () => {
  const res = await signedOut('/');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/auth/emseapea/signin?return_to=%2F');
});

test('somebody signed in gets the front page', async () => {
  const res = await signedIn('/');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-emseapea-template'), 'emseapea-template-core');
});
