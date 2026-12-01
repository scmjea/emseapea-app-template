/**
 * Your app. Replace these routes with your own.
 *
 * Every request reaches here through the front door (src/emseapea/), which has
 * already handled sign-in and refused a session it could not check. `viewer`
 * is who is looking: `{ outcome: 'verified', token, person }`, or
 * `{ outcome: 'anonymous' }` for somebody who has not signed in.
 *
 * Call a system with `callGateway(env, '/u/<system>/...', viewer.token)` from
 * ./emseapea/gateway.js, and the app's own storage with
 * `callStorage(env, '/u/<storage key>/...', init)`. CONNECTORS.md lists the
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
