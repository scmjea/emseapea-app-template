/**
 * The front door: every request this app answers comes through here.
 * *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * In order: the three sign-in routes; then the viewer is checked once, here,
 * for everything else (EMS-324), and a session this app cannot stand behind is
 * refused; then a file from the app's front end (public/, served by
 * src/front-end.js with its Content-Security-Policy), if the request names
 * one; then the request is the app's (src/app.js), which is handed what was
 * found out about the viewer. Every response leaves with the security headers.
 */
import { serveFrontEnd } from '../front-end.js';
import { signInConfigured } from './env.js';
import { withSecurityHeaders } from './headers.js';
import { json, page } from './shell.js';
import {
  CALLBACK_PATH,
  completeSignIn,
  refuseUnverified,
  SIGNIN_PATH,
  SIGNOUT_PATH,
  signOut,
  startSignIn,
  verifyViewer,
} from './signin.js';

/**
 * The Worker. `app` is the app's own handler:
 *
 *   { async fetch(request, env, { viewer, ctx }) { ... return a Response } }
 *
 * `viewer` is `verifyViewer`'s answer: `verified` (with `token` and `person`)
 * or `anonymous`. A refused or uncheckable session never reaches the app.
 */
export function frontDoor(app) {
  return {
    async fetch(request, env, ctx) {
      return withSecurityHeaders(await answer(app, request, env, ctx));
    },
  };
}

async function answer(app, request, env, ctx) {
  const { pathname } = new URL(request.url);
  try {
    if (pathname === SIGNIN_PATH || pathname === CALLBACK_PATH || pathname === SIGNOUT_PATH) {
      if (!signInConfigured(env)) {
        // Explained, not crashed. This app was never given a client id.
        return page(
          new Headers(),
          503,
          'Signing in with emseapea is not configured for this app: it has no ' +
            'EMSEAPEA_URL and EMSEAPEA_CLIENT_ID. Redeploy it through emseapea.',
        );
      }
      if (pathname === SIGNIN_PATH) return await startSignIn(request, env);
      if (pathname === CALLBACK_PATH) return await completeSignIn(request, env);
      return await signOut(request, env);
    }
    /**
     * THE FRONT DOOR (EMS-324). Once, here, for every route that is not part
     * of signing in — those three cannot go through it, because the callback
     * is where a session comes into existence and sign-out has to work on a
     * session emseapea has already stopped recognising.
     *
     * Before this existed, every route in this file read the cookie and
     * believed it. `curl -H 'Cookie: __Host-emseapea_person=anything'` was a
     * signed-in request, and in an app reaching its system through a prepared
     * account that is the whole of the data.
     */
    const seen = await verifyViewer(request, env);
    const refusal = refuseUnverified(seen);
    if (refusal) return refusal;
    // EMS-578 (D409): a page, stylesheet or image from public/, only ever
    // after the check above, and before the app's own routes.
    const file = await serveFrontEnd(request, env);
    if (file) return file;
    const res = await app.fetch(request, env, { viewer: seen, ctx });
    if (!(res instanceof Response)) return json({ error: 'This app answered with nothing.' }, 500);
    return res;
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Something went wrong.' }, 500);
  }
}
