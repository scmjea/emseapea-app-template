/**
 * The Worker these tests drive: the front door with the worked example behind
 * it.
 *
 * PROTECTED (emseapea D403), like everything in test/emseapea/. These tests are
 * about Emseapea's code, so they do not import src/app.js: an app that has
 * replaced the example still runs them, and they still pass.
 */
import './platform.js';
import { home, myGoogleFiles } from '../../src/emseapea/example.js';

const door = await import('../../src/emseapea/front-door.js');

/**
 * The front door, going by the settings a test hands it with each request and
 * by whatever `fetch` is then. The real one goes by neither:
 * settings-are-the-front-doors-own.test.js is about that.
 */
export function frontDoor(app) {
  return {
    fetch: (request, env, ctx) =>
      door.frontDoorFor(app, env, globalThis.fetch).fetch(request, env, ctx),
  };
}

export default frontDoor({
  async fetch(request, env, { viewer }) {
    const { pathname } = new URL(request.url);
    if (pathname === '/me/google-files') return myGoogleFiles(request, env, viewer);
    return home(request, env, viewer);
  },
});
