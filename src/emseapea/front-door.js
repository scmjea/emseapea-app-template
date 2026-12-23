/**
 * The front door: every request this app answers comes through here.
 * *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * In order: the sign-in routes; then the renewal key is taken off the request,
 * because it is this file's to use and not the app's (D451); then the viewer
 * is checked once, here, for everything else (EMS-324), and a session this app
 * cannot stand behind is refused; then a file from the app's front end (public/, served by
 * src/front-end.js with its Content-Security-Policy), if the request names
 * one; then the request is the app's (src/app.js), which is handed what was
 * found out about the viewer. Every response leaves with the security headers.
 *
 * A page served to somebody signed in also gets the "Sign in again" line's
 * script (page-script.js). A background call from such a page whose sign-in
 * has since ended is refused here, before the app's code. A visitor who never
 * signed in gets neither: their pages and calls reach the app as they always
 * did.
 */
import { serveFrontEnd } from '../front-end.js';
import { signInConfigured } from './env.js';
import { withSecurityHeaders } from './headers.js';
import {
  PAGE_HEADER,
  PAGE_SCRIPT_PATH,
  pageScript,
  SIGN_IN_ENDED_HEADER,
  SIGNED_IN_PATH,
  withoutValidators,
  withPageScript,
} from './page-script.js';
import { json, page } from './shell.js';
import {
  CALLBACK_PATH,
  completeSignIn,
  refuseUnverified,
  RENEW_PATH,
  renewSession,
  SIGNIN_PATH,
  SIGNOUT_PATH,
  signedInHere,
  signInEnded,
  signOut,
  startSignIn,
  verifyViewer,
  withoutRenewalKey,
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

const SIGN_IN_ROUTES = {
  [SIGNIN_PATH]: startSignIn,
  [CALLBACK_PATH]: completeSignIn,
  [SIGNOUT_PATH]: signOut,
  [RENEW_PATH]: renewSession,
};

async function answer(app, received, env, ctx) {
  const { pathname } = new URL(received.url);
  try {
    if (Object.hasOwn(SIGN_IN_ROUTES, pathname)) {
      if (!signInConfigured(env)) {
        // Explained, not crashed. This app was never given a client id.
        return page(
          new Headers(),
          503,
          'Signing in with emseapea is not configured for this app: it has no ' +
            'EMSEAPEA_URL and EMSEAPEA_CLIENT_ID. Redeploy it through emseapea.',
        );
      }
      return await SIGN_IN_ROUTES[pathname](received, env);
    }
    // The only request anything below here sees.
    const request = withoutRenewalKey(received);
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
    // Two fixed answers that say nothing about anybody, so nobody is checked.
    if (pathname === PAGE_SCRIPT_PATH) return pageScript();
    if (pathname === SIGNED_IN_PATH) {
      return page(new Headers(), 200, 'You are signed in. Go back to your other tab.');
    }
    const seen = await verifyViewer(request, env);
    /**
     * The browser drops the token's cookie when it runs out, so a call from a
     * page that was signed in arrives as `anonymous`, and the app would answer
     * a visitor. Only a call the page's own script marked is refused: an
     * unmarked one is a visitor's, and is the app's to answer.
     */
    if (
      request.headers.has(PAGE_HEADER) &&
      (seen.outcome === 'anonymous' || seen.outcome === 'refused')
    ) {
      return signInEnded();
    }
    const refusal = refuseUnverified(seen);
    if (refusal) return refusal;
    // EMS-578 (D409): a page, stylesheet or image from public/, only ever
    // after the check above, and before the app's own routes.
    const withLine = seen.outcome === 'verified' && signedInHere(request);
    const file = await serveFrontEnd(request, env);
    if (file) {
      if (withLine) return withoutOurWord(withPageScript(file));
      return withoutOurWord(isPage(file) && signInConfigured(env) ? withoutValidators(file) : file);
    }
    const res = await app.fetch(request, env, { viewer: seen, ctx });
    if (!(res instanceof Response)) return json({ error: 'This app answered with nothing.' }, 500);
    return withoutOurWord(withLine ? withPageScript(res) : res);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Something went wrong.' }, 500);
  }
}

/**
 * "Your sign-in has ended" is the front door's word alone: with it, a page
 * knows the app's code never ran. So it comes off whatever else is served: the
 * app's answers, and the files in public/.
 */
function withoutOurWord(answer) {
  if (!answer.headers.has(SIGN_IN_ENDED_HEADER)) return answer;
  const own = new Response(answer.body, answer);
  own.headers.delete(SIGN_IN_ENDED_HEADER);
  return own;
}

function isPage(response) {
  return /^text\/html\b/i.test(response.headers.get('content-type') ?? '');
}
