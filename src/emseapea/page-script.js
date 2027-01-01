/**
 * THE "SIGN IN AGAIN" LINE (emseapea EMS-672).
 *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * A sign-in lasts about an hour. When it ends under somebody who is typing,
 * the page says so in one line and offers "Sign in again" in a new tab, so
 * nothing here makes them leave the page. When they come back the line has gone
 * and Save works.
 *
 * ONLY ON A PAGE SERVED TO SOMEBODY SIGNED IN. The front door puts the script
 * below at the top of such a page and of no other: a visitor to an open page
 * gets exactly the page the app made.
 *
 * WHAT THE SCRIPT DOES:
 *
 *   - Where emseapea offers it (D451), asks this app's own server for the next
 *     hour while the page is IN USE: on screen, with a key, click or touch in
 *     the last ten minutes. A renewal counts as using emseapea, so a page left
 *     open, or one that polls by itself, must not keep a sign-in alive. When
 *     somebody comes back to a page whose hour ran out, their first touch
 *     renews it. Only the browser's own events count: a script's do not.
 *     The line below is for when renewing is not possible, and for whenever a
 *     call or a form was turned away.
 *   - Never sends a renewal key it first sent more than half a minute ago. An
 *     answer can be lost on the way back, and the same key again after
 *     emseapea's one-minute overlap means "somebody has a copy" there. So it
 *     tries once more at once, then leaves that key alone, in every tab and
 *     after a reload, and shows the line when the hour runs out.
 *   - Marks the page's own background calls with `PAGE_HEADER`. The browser
 *     drops the sign-in cookie when it runs out, so such a call would arrive
 *     as a visitor's and the app's code would run for nobody. Marked, it is
 *     refused by the front door BEFORE the app's code, so nothing half
 *     happened and pressing Save again is safe. The mark can only cause a
 *     refusal; it grants nothing, so it does not matter who sends it.
 *   - Watches `SIGNED_IN_COOKIE`, which says only that there is a sign-in.
 *     The token's own cookie stays `HttpOnly` and no script can read it, and so
 *     does the renewal key's.
 *   - Holds back a form that would POST and leave the page once the sign-in
 *     has ended, because the answer would replace what was typed.
 *
 * It never repeats a call by itself: only the person knows whether they still
 * want it. A call made after the hour ran out waits for the renewal first, so
 * it is sent once. (`XMLHttpRequest` cannot wait; its first try is refused.)
 */

import { own } from './env.js';

/** Where the front door serves the script. */
export const PAGE_SCRIPT_PATH = '/auth/emseapea/page.js';
/** Where the new tab ends up once the person has signed in again. */
export const SIGNED_IN_PATH = '/auth/emseapea/signed-in';

/** On a background call from a page that was served to somebody signed in. */
export const PAGE_HEADER = 'x-emseapea-page';
/** On the front door's refusal of one, and on nothing else: the front door
 *  takes it off whatever the app answers. */
export const SIGN_IN_ENDED_HEADER = 'x-emseapea-signin';

/**
 * Present exactly as long as the token's cookie is, and readable by the page.
 * It holds "yes", or "renews." and the second this token ends where it can be
 * renewed: no token, no key, no name, nothing about the person.
 */
export const SIGNED_IN_COOKIE = '__Host-emseapea_signed_in';

/**
 * Present while this browser holds a renewal key. A random name for that key,
 * new with every key, so the page can tell one from the next without seeing
 * either.
 */
export const RENEWS_COOKIE = '__Host-emseapea_renews';

/**
 * The script. A string and not a function turned into text, because a bundler
 * may rewrite a function to call helpers the page does not have.
 *
 * Styles are set from script, never as markup: the page's policy refuses
 * inline styles.
 */
export const PAGE_SCRIPT = `(() => {
  'use strict';
  const COOKIE = '${SIGNED_IN_COOKIE}=';
  const HEADER = '${PAGE_HEADER}';
  const ENDED = '${SIGN_IN_ENDED_HEADER}';
  const SIGN_IN = '/auth/emseapea/signin?return_to=${SIGNED_IN_PATH}';

  const RENEWS = '${RENEWS_COOKIE}=';
  const RENEW = '/auth/emseapea/renew';
  const MINUTE = 60 * 1000;

  /** When a key was first sent, by its name: here for every tab, and in
   *  sent where the browser keeps nothing for this site. */
  const SENT = 'emseapea-renewal-sent';
  let sent = '';

  // Never, until a key, click or touch: a page that reloads itself is not in use.
  let lastUse = 0;
  let lastAsked = 0;
  let asking;

  function cookie(name) {
    const found = document.cookie.split(';').find((c) => c.trim().startsWith(name));
    return found ? found.trim().slice(name.length) : '';
  }
  const signedIn = () => cookie(COOKIE) !== '';
  const inUse = () =>
    document.visibilityState === 'visible' && Date.now() - lastUse < 10 * MINUTE;

  function firstSent(key) {
    try {
      sent = localStorage.getItem(SENT) || sent;
    } catch {}
    const [name, at] = sent.split(' ');
    return name === key ? Number(at) : undefined;
  }
  /** Whether there is a key that may be sent now. */
  function renews() {
    const key = cookie(RENEWS);
    const at = key ? firstSent(key) : undefined;
    return key !== '' && (at === undefined || Date.now() - at < MINUTE / 2);
  }

  async function sendKey() {
    const key = cookie(RENEWS);
    if (firstSent(key) === undefined) {
      sent = key + ' ' + Date.now();
      try {
        localStorage.setItem(SENT, sent);
      } catch {}
    }
    // Kept alive, so leaving the page does not lose the answer's cookies.
    const response = await realFetch.call(window, RENEW, {
      method: 'POST',
      headers: { [HEADER]: 'signed-in' },
      keepalive: true,
    });
    if (response.status >= 500) throw new Error('not answered');
    return response.ok;
  }

  /** Ask for the next hour. One at a time; true when it came. */
  function renew() {
    if (asking) return asking;
    // Offline, nothing would be sent: the key stays good for later.
    if (navigator.onLine === false) return Promise.resolve(false);
    lastAsked = Date.now();
    asking = sendKey()
      .catch(async () => {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        // Another tab may have the next key by now, or the half minute be up.
        return renews() ? sendKey() : signedIn();
      })
      .catch(() => false)
      .then((came) => {
        if (came) refused = false;
        return came && signedIn();
      })
      .finally(() => { asking = undefined; check(); });
    return asking;
  }
  const ours = (url) => {
    try {
      return new URL(url, document.baseURI).origin === location.origin;
    } catch {
      return false;
    }
  };

  const realFetch = window.fetch;
  let line;
  // Refused while the cookie was still there: a sign-in ended from outside.
  let refused = false;
  // Something was not sent or not saved since: say so, even to an empty room.
  let turnedAway = false;

  function build() {
    const box = document.createElement('div');
    box.setAttribute('role', 'alert');
    Object.assign(box.style, {
      position: 'fixed', left: '0', right: '0', bottom: '0', zIndex: '2147483647',
      display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center',
      justifyContent: 'center', padding: '12px 16px', background: '#1a1a1a',
      color: '#ffffff', font: '16px/1.5 system-ui, sans-serif',
    });
    const words = document.createElement('span');
    words.textContent = 'Your sign-in has ended. Keep this page open.';
    // A link, so no pop-up blocker stops it.
    const again = document.createElement('a');
    again.textContent = 'Sign in again';
    again.href = SIGN_IN;
    again.target = '_blank';
    again.rel = 'noopener';
    again.addEventListener('click', () => { refused = false; });
    Object.assign(again.style, {
      padding: '6px 14px', borderRadius: '6px', background: '#ffffff',
      color: '#1a1a1a', textDecoration: 'none', fontWeight: '600',
    });
    box.append(words, again);
    return box;
  }

  function check() {
    const value = cookie(COOKIE);
    if (value && !refused) {
      turnedAway = false;
      if (line) line.remove();
      const left = Number(value.split('.')[1]) * 1000 - Date.now();
      // Five minutes between tries: this clock may be wrong, and near the
      // 24-hour limit a new token ends no later than the old one.
      if (renews() && left < 10 * MINUTE && inUse() && Date.now() - lastAsked > 5 * MINUTE) {
        renew();
      }
      return;
    }
    if (renews()) {
      const due = inUse() && !asking && Date.now() - lastAsked > MINUTE;
      if (due) renew();
      // Nobody is here to be kept signed in, or it is on its way.
      if (!turnedAway && (due || asking || !inUse())) return;
    }
    if (!document.body) return;
    line = line || build();
    // An open modal makes everything outside it unclickable, so go inside it.
    const modals = document.querySelectorAll('dialog:modal');
    const home = modals.length ? modals[modals.length - 1] : document.body;
    if (line.parentNode !== home) home.append(line);
  }

  function answered(value) {
    if (value !== 'ended') return;
    refused = signedIn();
    turnedAway = true;
    check();
  }

  window.fetch = async function (input, init) {
    const request = input instanceof Request;
    if (!ours(request ? input.url : input)) return realFetch.call(window, input, init);
    const headers = new Headers((init && init.headers) || (request ? input.headers : undefined));
    headers.set(HEADER, 'signed-in');
    if (!signedIn() && renews() && inUse()) await renew();
    const response = await realFetch.call(window, input, { ...init, headers });
    answered(response.headers.get(ENDED));
    return response;
  };

  const { open, send } = XMLHttpRequest.prototype;
  const marked = new WeakSet();
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (ours(url)) marked.add(this);
    else marked.delete(this);
    return open.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (marked.has(this)) {
      this.setRequestHeader(HEADER, 'signed-in');
      this.addEventListener('load', () => answered(this.getResponseHeader(ENDED)), { once: true });
    }
    return send.call(this, body);
  };

  // Forms waiting for a renewal. Save pressed twice meanwhile is one save.
  const held = new WeakSet();
  // Capture on window: before the app's own handlers, which may clear the form.
  window.addEventListener('submit', (event) => {
    const by = event.submitter;
    const form = event.target;
    // Never form.method or form.requestSubmit: a field with that name replaces it.
    const method =
      by && by.hasAttribute('formmethod') ? by.formMethod : form.getAttribute('method');
    if (String(method).toLowerCase() !== 'post') return;
    // Held first: the cookie is back a moment before the form is sent again.
    if (!held.has(form) && signedIn()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (held.has(form)) return;
    // Sent by the page itself, with nobody there, it must not renew either.
    if (!renews() || !inUse()) {
      turnedAway = true;
      return check();
    }
    held.add(form);
    renew().then((came) => {
      held.delete(form);
      // Asked for again, so the app's own handlers see it once, now.
      if (came) HTMLFormElement.prototype.requestSubmit.call(form, by);
    });
  }, true);

  // A click too: a screen reader, voice control or a switch may send only that.
  for (const type of ['pointerdown', 'keydown', 'click']) {
    window.addEventListener(type, (event) => {
      if (!event.isTrusted) return;
      lastUse = Date.now();
      if (!signedIn() || refused) check();
    }, { capture: true, passive: true });
  }

  document.addEventListener('DOMContentLoaded', check);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
  setInterval(check, 5000);
})();
`;

/** The script, as the front door serves it. Nothing in it is secret. */
export function pageScript() {
  return new Response(PAGE_SCRIPT, {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'public, max-age=300',
    },
  });
}

const TAG = new TextEncoder().encode(`<script src="${PAGE_SCRIPT_PATH}"></script>`);
const HEAD = /<head(\s[^>]*)?>/i;
/** How far into a page to look for its head before giving up on it. */
const LOOK_BYTES = 16 * 1024;

/** The byte after the `<head>` tag, or -1. Windows-1252 is one character per
 *  byte, so an index into the text is an index into the bytes. */
function afterHead(bytes) {
  const found = HEAD.exec(new TextDecoder('windows-1252').decode(bytes));
  return found ? found.index + found[0].length : -1;
}

/**
 * The same page with the script first in its head, so the page's own scripts
 * find it already there. Anything that is not a whole HTML page (a fragment, a
 * download, JSON) is returned as it is. The page is streamed, not collected.
 */
export function withPageScript(response) {
  const type = response.headers.get('content-type') ?? '';
  if (!response.body || !/^text\/html\b/i.test(type)) return response;
  // Its bytes may be compressed, and this looks for text.
  if (response.headers.has('content-encoding')) return response;
  let held = new Uint8Array(0);
  let done = false;
  const finish = (controller) => {
    done = true;
    const at = afterHead(held);
    if (at === -1) return controller.enqueue(held);
    controller.enqueue(held.slice(0, at));
    controller.enqueue(TAG);
    controller.enqueue(held.slice(at));
  };
  const body = response.body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        if (done) return controller.enqueue(chunk);
        const joined = new Uint8Array(held.length + chunk.length);
        joined.set(held);
        joined.set(chunk, held.length);
        held = joined;
        if (afterHead(held) !== -1 || held.length >= LOOK_BYTES) finish(controller);
      },
      flush(controller) {
        if (!done && held.length > 0) finish(controller);
      },
    }),
  );
  const page = new Response(body, response);
  // They are about the page without the script.
  for (const name of ['content-length', 'etag', 'last-modified']) page.headers.delete(name);
  return page;
}

/**
 * The request without what the browser says it already has. A page it kept as a
 * visitor has no script, and "not changed" would show that one to somebody
 * signed in.
 */
export function withoutWhatItHas(request) {
  const names = ['if-none-match', 'if-modified-since'];
  if (!names.some((name) => request.headers.has(name))) return request;
  const headers = new Headers(request.headers);
  for (const name of names) headers.delete(name);
  return new Request(request, own({ headers }));
}
