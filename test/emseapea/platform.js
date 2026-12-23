/**
 * THE PLATFORM, FOR TESTS IN NODE (emseapea EMS-753, D460).
 *
 * PROTECTED, like everything in test/emseapea/.
 *
 * The front door takes its settings from `cloudflare:workers` as it loads, and
 * Node has no such module. Import this file, and then what needs it with
 * `await import(...)`: a plain `import` is looked up before this has run.
 *
 *     import './emseapea/platform.js';
 *     const { default: worker } = await import('../src/index.js');
 *
 * There it finds no settings, so nothing is open and nobody can sign in. To try
 * your app as somebody signed in or signed out, use your-app.js beside this.
 */
import { registerHooks } from 'node:module';

/** What the next file to ask for `cloudflare:workers` is given as its `env`. */
let next = {};
let asked = 0;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== 'cloudflare:workers') return nextResolve(specifier, context);
    // A module of its own each time, so one test's settings are not another's.
    const key = `emseapeaTestPlatform${(asked += 1)}`;
    globalThis[key] = next;
    const source = `export const env = globalThis.${key};`;
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
  },
});

/** Give the files imported from here on this `env`: the object itself, as the
 *  platform does, so a test can try to change it. */
export function platformGives(env) {
  next = env;
}
