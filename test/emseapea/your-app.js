/**
 * YOUR APP BEHIND THE FRONT DOOR, for your own tests (emseapea EMS-753, D460).
 *
 * PROTECTED, like everything in test/emseapea/. Use it, and leave it as it is.
 *
 *     import { yourApp } from './emseapea/your-app.js';
 *     import app from '../src/app.js';
 *
 *     const { signedIn, signedOut } = yourApp(app, { openPages: ['/welcome'] });
 *     const res = await signedIn('/rota');
 *
 * Nothing here calls out: emseapea is a stand-in that knows one person.
 */
import './platform.js';

const { frontDoorFor } = await import('../../src/emseapea/front-door.js');

const EMSEAPEA = 'https://control-plane.example';
const CLIENT = 'placeholder-client-id';
const TOKEN = 'placeholder-person-token-not-a-real-one';
export const PERSON = {
  sub: 'placeholder-person',
  email: 'someone@example.test',
  name: 'Someone',
  client_id: CLIENT,
};

/**
 * `openPages` as package.json lists them, `files` as path → [type, text or
 * bytes], and `env` for anything else your app reads. Each answer takes a path and,
 * if you like, the rest of the request.
 */
export function yourApp(app, { openPages = [], files, env = {} } = {}) {
  const settings = {
    ...env,
    EMSEAPEA_URL: EMSEAPEA,
    EMSEAPEA_CLIENT_ID: CLIENT,
    EMSEAPEA_OPEN_PAGES: openPages.join(' '),
    ...(files ? { ASSETS: assetsOf(files) } : {}),
  };
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith(`${EMSEAPEA}/.well-known/`)) {
      return Response.json({
        authorization_endpoint: `${EMSEAPEA}/authorize`,
        token_endpoint: `${EMSEAPEA}/token`,
        userinfo_endpoint: `${EMSEAPEA}/userinfo`,
      });
    }
    return new Headers(init?.headers).get('authorization') === `Bearer ${TOKEN}`
      ? Response.json(PERSON)
      : Response.json({ error: 'invalid_token' }, { status: 401 });
  };
  const worker = frontDoorFor(app, settings, fetchImpl);
  const ask = (path, init, cookie) => {
    const headers = new Headers(init?.headers);
    if (!headers.has('accept')) headers.set('accept', 'text/html');
    if (cookie) headers.set('cookie', cookie);
    return worker.fetch(new Request(`https://app.example${path}`, { ...init, headers }), settings);
  };
  return {
    signedIn: (path, init) => ask(path, init, `__Host-emseapea_person=${TOKEN}`),
    signedOut: (path, init) => ask(path, init),
  };
}

/** A stand-in for the ASSETS binding. */
function assetsOf(files) {
  return {
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const file = files[pathname.endsWith('/') ? `${pathname}index.html` : pathname];
      if (!file) return new Response(null, { status: 404 });
      return new Response(file[1], { headers: { 'content-type': file[0] } });
    },
  };
}
