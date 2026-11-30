/**
 * The worked example, and the front page.
 * *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * Your own routes go in src/app.js. Copy the shape of `myGoogleFiles`: it
 * checks the viewer for itself, refuses rather than calling as nobody, and
 * reaches the gateway only through `callGateway`.
 */
import { signInConfigured } from './env.js';
import { callGateway } from './gateway.js';
import { json, page, wantsHtml } from './shell.js';
import {
  noAccountAnswer,
  refuseUnverified,
  SIGNIN_PATH,
  SIGNOUT_PATH,
  verifyViewer,
} from './signin.js';

/**
 * Worked example: a person reading their OWN Google Drive files.
 *
 * This is the delegated-identity claim in one route. The app holds no Google
 * credential; the gateway signs as the person this request names; Google
 * decides what that person may see. Swap `google` and the path for any other
 * system listed in this repo's CONNECTORS.md.
 */
export async function myGoogleFiles(request, env, seen) {
  /**
   * `seen` is passed in by the handler at the bottom, which has already run the
   * front door for this request. It is OPTIONAL, and this function verifies for
   * itself when it is absent — on purpose, and it is the more important half of
   * the argument. This route is the thing a builder copies to write their own,
   * and a copy that only checks the viewer because something ELSE remembered to
   * is a copy that stops checking the moment it is pasted somewhere new.
   */
  const viewer = seen ?? (await verifyViewer(request, env));
  const refusal = refuseUnverified(viewer);
  if (refusal) return refusal;
  const personToken = viewer.outcome === 'verified' ? viewer.token : undefined;
  if (!personToken) {
    // A browser that has not signed in is SENT to sign in. The gateway is
    // still not called — a redirect is not a weaker request, it is no request.
    if (signInConfigured(env) && wantsHtml(request)) {
      const to = new URL(SIGNIN_PATH, request.url);
      to.searchParams.set('return_to', new URL(request.url).pathname);
      return new Response(null, { status: 302, headers: { location: to.toString() } });
    }
    // Anything else is refused, not downgraded. There is no weaker version of
    // this request worth making, because a call that reached Google as
    // somebody else would answer the wrong question convincingly.
    return json(
      {
        error:
          "This reads the signed-in person's own files, so the request has to say who that " +
          'is. Forward their emseapea token as the X-Emseapea-Person header, or open ' +
          `${SIGNIN_PATH} in a browser to sign in.`,
      },
      401,
    );
  }

  const res = await callGateway(
    env,
    '/u/google/drive/v3/files?pageSize=10&fields=files(id,name,mimeType)',
    personToken,
  );
  const body = await res.json().catch(() => undefined);

  // Not everyone has an account in every system. The gateway answers that
  // with a 200 and something to render — a fact about the person, not an
  // error — so show the message as it is rather than making it a 403.
  if (body?.ok === false && body.outcome === 'no_account') {
    return json(noAccountAnswer(body, request, env), 200);
  }
  if (!res.ok) {
    return json({ error: 'Could not read from Google right now.' }, res.status);
  }
  return json(body ?? {}, 200);
}

/** The front page: whichever of the three states this app is actually in. */
export function home(request, env, seen) {
  const signedIn = seen?.outcome === 'verified';
  if (!signInConfigured(env)) {
    // AC3: an app deployed before sign-in existed, or into an environment with
    // no control plane, SERVES. It just cannot sign anybody in.
    return page(
      new Headers(),
      200,
      'Hello from a governed emseapea app.\n\n' +
        'Signing people in is not configured here: this app was not given ' +
        'EMSEAPEA_URL and EMSEAPEA_CLIENT_ID. Redeploy it through emseapea to get them. ' +
        'Until then, GET /me/google-files still works for a caller that forwards an ' +
        'X-Emseapea-Person header.',
    );
  }
  if (signedIn) {
    return page(
      new Headers(),
      200,
      'Signed in to emseapea.\n\n' +
        'GET /me/google-files reads your own Google Drive files.\n' +
        `GET ${SIGNOUT_PATH} signs you out.`,
    );
  }
  return page(
    new Headers(),
    200,
    'Hello from a governed emseapea app.\n\n' +
      `GET ${SIGNIN_PATH} to sign in with emseapea, then GET /me/google-files.`,
  );
}
