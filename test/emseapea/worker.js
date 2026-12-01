/**
 * The Worker these tests drive: the front door with the worked example behind
 * it.
 *
 * PROTECTED (emseapea D403), like everything in test/emseapea/. These tests are
 * about Emseapea's code, so they do not import src/app.js: an app that has
 * replaced the example still runs them, and they still pass.
 */
import { frontDoor } from '../../src/emseapea/front-door.js';
import { home, myGoogleFiles } from '../../src/emseapea/example.js';

export default frontDoor({
  async fetch(request, env, { viewer }) {
    const { pathname } = new URL(request.url);
    if (pathname === '/me/google-files') return myGoogleFiles(request, env, viewer);
    return home(request, env, viewer);
  },
});
