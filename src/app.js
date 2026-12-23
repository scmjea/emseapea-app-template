/**
 * Your app. Replace these routes with your own.
 *
 * Every request reaches here through the front door (src/emseapea/), which has
 * already asked for sign-in: every page, file and route needs it. `viewer` is
 * who is looking: `{ outcome: 'verified', token, person }`. It is
 * `{ outcome: 'anonymous' }` only at an address package.json names in
 * `emseapea.openPages`, which anybody may open. Never answer with anything
 * private there.
 *
 * `env` is your app's own copy of its settings. Changing it changes nothing about
 * who gets in.
 *
 * Call a system with `callGateway(env, '/u/<system>/...', viewer.token)` from
 * ./emseapea/gateway.js, and the app's own storage with
 * `callStorage(env, '/u/<storage key>/...', init, viewer.token)`. CONNECTORS.md lists the
 * systems and storage this app may reach, and how. Never write a gateway
 * address or a key into this code: Emseapea's
 * checks refuse an app that does, and the deploy gives it what it needs.
 *
 * Keep src/index.js and src/emseapea/ as they are. Emseapea refuses to publish
 * an app that changed them.
 */
import { home, myGoogleFiles } from './emseapea/example.js';

export default {
  async fetch(request, env, { viewer }) {
    const { pathname } = new URL(request.url);
    if (pathname === '/me/google-files') return myGoogleFiles(request, env, viewer);
    return home(request, env, viewer);
  },
};
