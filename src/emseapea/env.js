/**
 * What the deploy gives this app, read in one place.
 * *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * Every value here arrives from Emseapea at deploy, never from the code. The
 * front door goes by its own copy, made before the app's code loads, so changing
 * one of these in the app changes nothing about who gets in:
 *
 *   EMSEAPEA_GATEWAY    a service binding to your organisation's gateway, on
 *                       Cloudflare. The gateway learns which app is calling
 *                       from the platform, so this app holds no key at all.
 *   GATEWAY_URL         where the gateway is, where there is no binding.
 *   CREDENTIAL_HANDLE   this app's key for the gateway, where there is no
 *                       binding. Never written into the code, never logged.
 *   EMSEAPEA_STORAGE    JSON: the storage this app was granted, if any. Its
 *                       keys are the only paths `callStorage` will reach.
 *   EMSEAPEA_OPEN_PAGES the pages anybody may open without signing in, as the
 *                       approver saw them (open-pages.js). Missing: none.
 *   EMSEAPEA_URL        where the control plane lives (an origin).
 *   EMSEAPEA_CLIENT_ID  this app's own OAuth client id.
 */

/** Lower-case because `Headers` lookups are case-insensitive either way, and
 *  this is the one name both ends of the contract have to agree on. */
export const PERSON_HEADER = 'x-emseapea-person';

/**
 * The same settings, options or answer, with nothing behind them.
 *
 * In JavaScript a name that is missing from an object is looked for on
 * `Object.prototype`, which the whole Worker shares and which an ordinary
 * mistake in merging somebody's JSON lets that person write to. Most settings
 * here are missing in most apps, so every object that decides who gets in, what
 * is open or where a call goes is read through this.
 */
export function own(value) {
  return { __proto__: null, ...value };
}

/** True when emseapea gave this app what it needs to sign anybody in. */
export function signInConfigured(given) {
  const env = own(given);
  return Boolean(env.EMSEAPEA_URL && env.EMSEAPEA_CLIENT_ID);
}

/** True when the deploy gave this app a way to reach its gateway. */
export function gatewayConfigured(given) {
  const env = own(given);
  return Boolean(env.EMSEAPEA_GATEWAY) || Boolean(env.GATEWAY_URL && env.CREDENTIAL_HANDLE);
}
