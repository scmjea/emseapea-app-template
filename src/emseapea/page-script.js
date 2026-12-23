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
 * below at the top of such a page and of no other, so an app that is open to
 * visitors serves them exactly the page it always did.
 *
 * WHAT THE SCRIPT DOES:
 *
 *   - Marks the page's own background calls with `PAGE_HEADER`. The browser
 *     drops the sign-in cookie when it runs out, so such a call would arrive
 *     as a visitor's and the app's code would run for nobody. Marked, it is
 *     refused by the front door BEFORE the app's code, so nothing half
 *     happened and pressing Save again is safe. The mark can only cause a
 *     refusal; it grants nothing, so it does not matter who sends it.
 *   - Watches `SIGNED_IN_COOKIE`, which says only that there is a sign-in.
 *     The token's own cookie stays `HttpOnly` and no script can read it.
 *   - Holds back a form that would POST and leave the page once the sign-in
 *     has ended, because the answer would replace what was typed.
 *
 * It never repeats a call by itself: only the person knows whether they still
 * want it.
 */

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
 * It holds the word "yes": no token, no name, nothing about the person.
 */
export const SIGNED_IN_COOKIE = '__Host-emseapea_signed_in';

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

  const signedIn = () => document.cookie.split(';').some((c) => c.trim().startsWith(COOKIE));
  const ours = (url) => {
    try {
      return new URL(url, document.baseURI).origin === location.origin;
    } catch {
      return false;
    }
  };

  let line;
  // Refused while the cookie was still there: a sign-in ended from outside.
  let refused = false;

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
    if (signedIn() && !refused) {
      if (line) line.remove();
      return;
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
    check();
  }

  const realFetch = window.fetch;
  window.fetch = async function (input, init) {
    const request = input instanceof Request;
    if (!ours(request ? input.url : input)) return realFetch.call(window, input, init);
    const headers = new Headers((init && init.headers) || (request ? input.headers : undefined));
    headers.set(HEADER, 'signed-in');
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

  // Capture on window: before the app's own handlers, which may clear the form.
  window.addEventListener('submit', (event) => {
    const by = event.submitter;
    const method = by && by.hasAttribute('formmethod') ? by.formMethod : event.target.method;
    if (String(method).toLowerCase() !== 'post' || signedIn()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    check();
  }, true);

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
  page.headers.delete('content-length');
  return withoutValidators(page);
}

/**
 * A page that is not kept between visits. The same address has the script for
 * somebody signed in and not for a visitor, so a browser that was told "not
 * changed" would show the wrong one of the two.
 */
export function withoutValidators(response) {
  const page = new Response(response.body, response);
  page.headers.delete('etag');
  page.headers.delete('last-modified');
  page.headers.set('cache-control', 'private, no-cache');
  return page;
}
