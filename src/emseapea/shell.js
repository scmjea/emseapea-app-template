/**
 * The page shell: how this app answers in text, JSON and HTML.
 * *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 */

import { own } from './env.js';

/** JSON, with the content type said. */
export function json(value, status, headers = new Headers()) {
  headers.set('content-type', 'application/json');
  return new Response(JSON.stringify(value), { status, headers });
}

/** A plain page. Only ever given text this app wrote — never a query value. */
export function page(headers, status, text) {
  headers.set('content-type', 'text/plain; charset=utf-8');
  return new Response(text, { status, headers });
}

/** A top-level browser navigation, as opposed to an API client or an agent. */
export function wantsHtml(request) {
  return (request.headers.get('accept') ?? '').includes('text/html');
}

/** Text made safe to put inside HTML. Every value that is not this app's own
 *  markup goes through this, including anything a system sent back. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const STYLES = `
  :root { color-scheme: light dark; --fg: #1a1a1a; --bg: #ffffff; --muted: #5f6368; --line: #e3e3e3; }
  @media (prefers-color-scheme: dark) { :root { --fg: #ececec; --bg: #161616; --muted: #a0a0a0; --line: #333333; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.5 system-ui, -apple-system, 'Segoe UI', sans-serif; color: var(--fg); background: var(--bg); }
  main { max-width: 720px; margin: 0 auto; padding: 32px 16px; }
  h1 { font-size: 1.5rem; margin: 0 0 16px; }
  a { color: inherit; }
  .muted { color: var(--muted); }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--line); }
`;

/**
 * A whole HTML page in the app's shell. `body` is markup this app wrote: put
 * every value from anywhere else through `escapeHtml` first. The shell loads
 * no script, and the security headers allow none from elsewhere.
 */
export function htmlPage(given) {
  const { title, body, status = 200, headers = new Headers() } = own(given);
  headers.set('content-type', 'text/html; charset=utf-8');
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${escapeHtml(title)}</title><style>${STYLES}</style></head>` +
    `<body><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;
  return new Response(html, { status, headers });
}
