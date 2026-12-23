/**
 * The front door: every request this app answers comes through here.
 * *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * EVERY PAGE, FILE AND ROUTE IS BEHIND SIGN-IN, except the open pages the
 * approver saw (open-pages.js; emseapea EMS-753, D460). In order:
 *
 *   1. The front door's own addresses under /auth/emseapea/. Nothing there is
 *      ever the app's.
 *   2. The renewal key comes off the request: it is this file's to use and not
 *      the app's (D451). Then the viewer is checked, once (EMS-324). If
 *      emseapea cannot be asked, nothing is served.
 *   3. A background call from a page whose sign-in has ended is told so.
 *   4. Somebody not signed in gets an open page, or is asked to sign in, BEFORE
 *      a file is looked up or the app's code runs.
 *   5. A file from public/ (src/front-end.js, with its Content-Security-Policy)
 *      if the address names one, or the app (src/app.js), which is handed what
 *      was found out about the viewer.
 *
 * THE SETTINGS IT GOES BY ARE ITS OWN. They are copied as this file loads, which
 * is before any of the app's code does (src/index.js imports this first), and
 * nothing here reads them anywhere else. The app gets another copy with each
 * request. Read from what a request brings, one line in src/app.js could open
 * every page after the approver was told they are behind sign-in.
 *
 * Every response leaves with the security headers and with what may keep it
 * (headers.js). A page served to somebody signed in also gets the "Sign in
 * again" line's script (page-script.js).
 */
import { env as given } from 'cloudflare:workers';
import { serveFrontEnd } from '../front-end.js';
import { own, signInConfigured } from './env.js';
import { withSecurityHeaders } from './headers.js';
import { FRONT_DOOR_FOLDER, isOpenPage, openPages } from './open-pages.js';
import {
  PAGE_HEADER,
  PAGE_SCRIPT_PATH,
  pageScript,
  SIGN_IN_ENDED_HEADER,
  SIGNED_IN_PATH,
  withoutWhatItHas,
  withPageScript,
} from './page-script.js';
import { json, page } from './shell.js';
import {
  askToSignIn,
  CALLBACK_PATH,
  completeSignIn,
  NOBODY,
  refuseUnverified,
  RENEW_PATH,
  renewSession,
  SIGNED_OUT_PATH,
  signedInHere,
  signedOutPage,
  signInEnded,
  signInNotConfigured,
  SIGNIN_PATH,
  signOut,
  SIGNOUT_PATH,
  startSignIn,
  verifyViewer,
  withDeadSessionCleared,
  withoutRenewalKey,
} from './signin.js';

/** A copy, and not `Object.freeze(given)`, which the platform refuses to start with. */
const SETTINGS = Object.freeze(own(given));

/**
 * The Worker. `app` is the app's own handler:
 *
 *   { async fetch(request, env, { viewer, ctx }) { ... return a Response } }
 *
 * `viewer` is `verified` (with `token` and `person`), or `anonymous`, which only
 * ever happens at an open page. `env` is the app's own copy.
 *
 * It takes the app and nothing else: an option that is not given is a name that
 * could be found somewhere else (env.js, `own`).
 */
export function frontDoor(app) {
  return frontDoorFor(app, SETTINGS, undefined);
}

/** The same with other settings and another `fetch`, for tests. src/index.js,
 *  which is protected, does not use it. */
export function frontDoorFor(app, settings, fetchImpl) {
  const env = Object.freeze(own(settings));
  return {
    async fetch(request, _env, ctx) {
      try {
        const { pathname } = new URL(request.url);
        if (pathname.startsWith(FRONT_DOOR_FOLDER))
          return await ownAnswer(pathname, request, env, fetchImpl);
        return await answer(pathname, app, request, env, ctx, fetchImpl);
      } catch (e) {
        const error = e instanceof Error ? e.message : 'Something went wrong.';
        return withSecurityHeaders(json({ error }, 500));
      }
    },
  };
}

const SIGN_IN_ROUTES = {
  [SIGNIN_PATH]: startSignIn,
  [CALLBACK_PATH]: completeSignIn,
  [SIGNOUT_PATH]: signOut,
  [RENEW_PATH]: renewSession,
};

/**
 * The front door's own addresses. The viewer is not checked: the callback is
 * where a session comes into existence, sign-out has to work on a session
 * emseapea has stopped recognising, and the fixed answers say nothing about
 * anybody.
 */
async function ownAnswer(pathname, request, env, fetchImpl) {
  if (pathname === PAGE_SCRIPT_PATH) return withSecurityHeaders(pageScript(), 'as-is');
  if (pathname === SIGNED_OUT_PATH) return withSecurityHeaders(signedOutPage());
  if (pathname === SIGNED_IN_PATH) {
    const text = 'You are signed in. Go back to your other tab.';
    return withSecurityHeaders(page(new Headers(), 200, text));
  }
  if (!Object.hasOwn(SIGN_IN_ROUTES, pathname)) {
    return withSecurityHeaders(page(new Headers(), 404, 'There is nothing at this address.'));
  }
  if (!signInConfigured(env)) return withSecurityHeaders(signInNotConfigured());
  return withSecurityHeaders(await SIGN_IN_ROUTES[pathname](request, env, fetchImpl));
}

async function answer(pathname, app, received, env, ctx, fetchImpl) {
  // The only request anything below here sees.
  const request = withoutRenewalKey(received);
  const seen = await verifyViewer(request, env, fetchImpl);
  if (seen.outcome === 'cannot_check') return withSecurityHeaders(refuseUnverified(seen));
  if (seen.outcome === 'verified') {
    const res = await serve(app, withoutWhatItHas(request), request, env, { viewer: seen, ctx });
    return withSecurityHeaders(signedInHere(request) ? withPageScript(res) : res);
  }
  /**
   * The browser drops the token's cookie when it runs out, so a call from a
   * page that was signed in arrives as a visitor's. The page's own script marks
   * it, and it is told so even at an open page: the app would otherwise do for
   * a visitor what somebody signed in asked for.
   */
  if (request.headers.has(PAGE_HEADER)) return withSecurityHeaders(signInEnded());
  const open =
    (request.method === 'GET' || request.method === 'HEAD') && isOpenPage(pathname, openPages(env));
  if (!open) return withSecurityHeaders(askToSignIn(request, env, seen));
  const res = await serve(app, request, request, env, {
    viewer: { outcome: 'anonymous', ...NOBODY },
    ctx,
  });
  // An answer that clears cookies must not be kept for the next visitor.
  if (seen.outcome === 'refused') return withSecurityHeaders(withDeadSessionCleared(res));
  return withSecurityHeaders(res, 'visitor');
}

/** A file from public/ (EMS-578, D409), and otherwise the app's own answer. */
async function serve(app, fileRequest, request, env, who) {
  const res =
    (await serveFrontEnd(fileRequest, env)) ?? (await app.fetch(request, { ...env }, who));
  if (!(res instanceof Response)) return json({ error: 'This app answered with nothing.' }, 500);
  return withoutOurWord(res);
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
