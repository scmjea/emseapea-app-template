# A governed emseapea app

<!--
  NO PLACEHOLDERS IN THIS FILE — not in the heading, and not in here either.

  The heading used to name the app through a double-brace token, and nothing
  ever substituted it, so every repository provisioned from this template
  shipped with the literal braces as the first line of the first file a builder
  opens.

  The token is DESCRIBED rather than shown, on purpose. Emseapea's template
  check reads this whole file and fails on the shape, wherever it appears —
  including inside a comment like this one. It found the first draft of this
  comment, which quoted the token it was warning about, and it was right to.

  Nothing CAN substitute it, and that is the part worth keeping in mind before
  reintroducing one. A generated repository is created with GitHub's
  `POST /generate`, which copies this tree verbatim; the provisioning broker
  then WRITES `CONNECTORS.md` and `emseapea.json` into it. Those two carry the
  app's name because they are written from scratch. This file is not written,
  it is copied — and the broker's `writeFile` sends no blob `sha`, so it cannot
  update a path that already exists here even if somebody taught it to try.

  So: this file describes the TEMPLATE, in words that are true of every app
  generated from it. Anything that has to name one app belongs in
  `CONNECTORS.md`, which already opens with it.
-->

This repository was created from your organization's approved template by the
emseapea provisioning broker. It comes with:

- CI that runs the SAME checks the deploy gate enforces (gitleaks + Semgrep) —
  green here means green at the gate. Semgrep checks the code against a set of
  known insecure patterns; it is not exhaustive and a green check is not a
  guarantee the code is secure — write safe code regardless of what the scan
  finds.
  - **A leaked secret keeps the check red.** Replace it where it was issued: that
    makes it harmless. The check stays red all the same while the old commit is
    on any branch, and a `gitleaks:allow` comment no longer works. Ask your
    administrator, who asks Emseapea.
  - **A `nosemgrep` comment works for the general rules, not for Emseapea's own**
    in `.semgrep/`. The approver sees the comment in the code, so say why.
  - **A file Semgrep says it could not finish fails the check**, and is named.
    Split it, or install the library in `package.json` instead of copying it in.
    Semgrep does not always say: it can give up quietly on part of a very large
    function.
- **No key in the code.** On Cloudflare the app reaches your organization's
  gateway through a binding, and holds no key at all. Elsewhere the deploy gives
  it `CREDENTIAL_HANDLE`. No tool shows a key, and the checks refuse code that
  contains one.
- A worked example of an on-behalf-of call — a person reading their own Google
  Drive files — in `src/emseapea/example.js`, and tests in `test/`. Run them
  with `npm test` (Node's own test runner; there are no dependencies to install).
- **Sign-in with emseapea, already wired.** A person opens the app, signs in to
  your organization's emseapea, and the app calls the gateway as *them*.

Build whatever the approved intent describes. Every deploy goes through the
emseapea deploy gate.

## What is yours, and what is Emseapea's

| Path | Whose |
| --- | --- |
| `src/app.js`, and anything it imports | Yours. Your routes go here. |
| `public/` | Yours. Your pages, stylesheets and images. |
| `src/index.js`, `src/emseapea/` | Emseapea's: sign-in, the viewer check, the gateway call, the environment, security headers, the page shell. |
| `src/front-end.js` | Emseapea's: serves `public/` after the front door, with the Content-Security-Policy the approver agreed to. |
| `test/emseapea/` | Emseapea's tests of that code. A required check on every publish. |
| `.github/workflows/`, `.semgrep/`, `.gitleaks.toml` | Emseapea's checks. |
| Everything else in `test/`, `scripts/`, `README.md`, `package.json` | Yours. |

Emseapea's files must stay exactly as the template made them. Publishing an app
that changed one is refused: *This app no longer uses Emseapea's sign-in and
gateway code. Rebuild on the template.*

Call a system from `src/app.js` with:

```js
import { callGateway } from './emseapea/gateway.js';

const res = await callGateway(env, '/u/google/drive/v3/files', viewer.token);
```

Reach the app's own storage, if it was granted any, with `callStorage`. The
storage key is in `CONNECTORS.md`. No person is sent: nobody signs in to it.

```js
import { callStorage } from './emseapea/gateway.js';

await callStorage(env, '/u/<storage key>/invoices/2026-01.csv', { method: 'PUT', body: 'date,amount' });
const file = await callStorage(env, '/u/<storage key>/invoices/2026-01.csv');
```

Neither call names a key. On Cloudflare both go through the binding; elsewhere
they send `CREDENTIAL_HANDLE` for you.

## A front end

| Where | What |
| --- | --- |
| `public/` | Pages, stylesheets, images, fonts. `public/index.html` is `/`. |
| `src/` | The Worker. `src/index.js` is where it starts; your routes are in `src/app.js`. |
| `npm run build` | Writes `dist/` (code) and `dist/public/` (front end). Run by CI, not by you. |
| `package.json` → `emseapea.build` | `output`, `main`, `files` — what emseapea reads. `scriptSites`: other sites the pages load scripts or stylesheets from, e.g. `["https://cdn.jsdelivr.net"]`. |

- Pages go up with the code, from the approved commit. Changing one is a new
  publish and a new sign-off.
- Every request reaches the Worker first; files are served after the front door,
  by `src/front-end.js`, with a Content-Security-Policy. A file in `public/`
  answers a GET or HEAD before `src/app.js` is asked.
- Scripts and stylesheets load from this app, plus `scriptSites`. Each listed
  site is shown to whoever approves the app. An unlisted one stops the publish.
- No inline `<script>`. No keys in any file here — every file is sent to every
  browser.
- Up to 500 files, 20 MB in all, 5 MB a file.
- Vite or React: build into `dist/public/`, keep `dist/index.js` as the Worker.

## Two headers, and they are not interchangeable

```http
GET /u/google/drive/v3/files?pageSize=10
X-Emseapea-Person: {the signed-in person's emseapea token}
```

**Which app** is calling is said by the binding on Cloudflare, or by
`Authorization: Bearer` with `CREDENTIAL_HANDLE` where there is none.
`callGateway` does both; neither is a vendor token, neither reaches the vendor,
and the call goes to the gateway — never to the vendor's own host, whatever the
vendor's documentation says.

`X-Emseapea-Person` says which **person** the app is calling for. Systems your
org reaches "only what the person using it can already see" need it: on Google
Workspace it decides whose Drive, mail and directory view come back, so with
nothing forwarded the gateway has nobody to act as and refuses the call rather
than substituting someone. Treat the token as opaque cargo — do not decode,
log, store, or send it anywhere except `GATEWAY_URL`.

## Where the person's token comes from — two ways, and both are built

The token is an OAuth access token issued by the emseapea control plane's own
sign-in — the same kind an MCP client carries. The control plane rejects it if
the person's organization is not this app's, so a borrowed token from another
org buys nothing.

1. **Your caller already holds one issued to this app.** A caller that got a
   token through this app's own sign-in sends it as `X-Emseapea-Person`.
   Forwarded as-is; nothing to build. A token issued to anything else — an
   assistant connected to emseapea, or another app — is refused at the front
   door below.
2. **This app signs the person in.** A browser has no such header, so the app
   runs the OAuth authorization-code + PKCE flow against emseapea itself and
   keeps the token for the session. Three routes, and none of them need
   editing:

   | Route | What it does |
   | --- | --- |
   | `GET /auth/emseapea/signin` | Starts the flow. `?return_to=/some/path` comes back here afterwards. |
   | `GET /auth/emseapea/callback` | Where emseapea returns the person. **Fixed by emseapea** — it is the only redirect URI registered for this app. Do not change the path. |
   | `GET /auth/emseapea/signout` | Clears the session and hands the token back. |

If a person has not signed in, a browser hitting `/me/google-files` is sent to
sign in; anything else gets a 401. Neither ever falls back to calling as nobody
in particular, and neither should anything you add.

**Signing somebody in is not the same as keeping anybody out.** A session this
app has not verified is a session nothing has verified — see **The front door**
below, and read it before you serve anything.

### How it works, in the order it happens

1. **Discovery.** The app asks
   `${EMSEAPEA_URL}/.well-known/oauth-authorization-server` where emseapea's
   OAuth endpoints are. They are never written down in this repo, because this
   repo is a copy that does not track the template — a frozen URL could never
   be corrected; a discovery document can.
2. **Authorize with PKCE.** The app invents a random `code_verifier`, sends
   only its SHA-256 hash, and redirects the person to emseapea. It sends no
   `prompt`: emseapea shows its consent screen the first time a person opens
   the app, and not on the hourly renewal after that.
3. **Exchange.** emseapea returns an authorization code; the app trades it for
   a token, presenting the original verifier. **There is no client secret**:
   this app is registered as a *public* OAuth client and PKCE is its proof.
   Whoever intercepts the code cannot use it without the verifier, which never
   left the Worker.

### Where the session lives, and the trade-offs

A governed app is uploaded as its built code, its front end and its variables —
no KV, no Durable Object, no disk it can write. The only place left to keep
anything between requests is the person's own browser, so the token rides in a
`__Host-`-prefixed `HttpOnly; Secure; SameSite=Lax` cookie on this app's own
origin. What that costs:

- **The cookie is not signed, and this app does not rely on it being
  trustworthy.** A signature proves we issued the value, and there is no secret
  to sign with in any case — every variable this app gets is plain text. What
  replaces the signature is a check: see **The front door** below.
- **The token is in the browser** for as long as it is valid (about an hour).
  `HttpOnly` keeps script out, `Secure` keeps it off plaintext HTTP, and
  `__Host-` stops a neighbouring host on the same parent domain writing it.
- **No refresh token.** Where emseapea offers one, a renewal key is kept in a
  third `HttpOnly` cookie: 24 hours at most, for this app only. Otherwise, when
  the token expires the app sends the person back through sign-in — one
  redirect, which they do not see while their emseapea sign-in lasts (8 hours
  idle, 24 at most).
- **No server-side session, so no way to end one from here** beyond clearing
  the cookie and revoking the token at sign-out.

### When a sign-in ends on an open page

A sign-in lasts about an hour. Where emseapea has renewal switched on, the app's
own server asks for the next hour while somebody is using the page, and they
notice nothing. That stops 24 hours after they signed in to emseapea, or when
they sign out of it, are removed, or may no longer open this app.

Otherwise, when it ends, the page shows one line, *Your sign-in has ended*, with
**Sign in again**. That opens a new tab and leaves the page as it is. There is
nothing to build:

- The front door adds one script to the `<head>` of an HTML page it serves to
  somebody signed in. A page with no `<head>` tag does not get it.
- Background calls from that page (`fetch`, `XMLHttpRequest`) to this app are
  refused with a `401` once the sign-in has ended, **before `src/app.js` runs**.
  Nothing was saved, so pressing Save again is safe. Nothing is sent again by
  itself.
- A form that would `POST` and leave the page is held back until they sign in.
  What was typed stays in it.
- **A form or call your page sends by itself**, such as an autosave on a timer,
  does not keep anybody signed in. With nobody at the page it is refused or held
  back, the line is shown, and the next key, click or touch renews the sign-in.
  A held form is not sent by itself afterwards.
- **An app open to visitors:** somebody who was never signed in gets no script,
  and their calls reach `src/app.js` as before. Somebody whose sign-in ended is
  not turned into a visitor mid-page. Reloading makes them one.
- Not covered: a form sent after the sign-in was ended early from Emseapea, a
  form sent from script with `form.submit()`, `sendBeacon`, WebSockets, and
  calls from a web worker.
- Not covered: a shared computer. Somebody else can sign in from the new tab,
  come back to this page and save what the first person typed, under their own
  name.
- **The renewal key is not yours to use.** It is in its own cookie, taken off
  the request before `src/app.js` or a file in `public/` is asked for.

A page's own code should keep what was typed when a save answers `401`.

### The front door

**`__Host-` and `HttpOnly` are instructions to a browser.** An HTTP client
sends whatever cookie header it likes:

```
curl -H 'Cookie: __Host-emseapea_person=anything' https://<this app>/
```

Until recently that was a signed-in request as far as this app was concerned,
and this README said the cookie needed no signature because *the value is a
bearer token emseapea validates on every use*.

**That sentence was true of one kind of app and was doing duty for another.** An
app that reaches its system **as the signed-in person** forwards the token on
every call, so the gateway refuses a forged one and the app gets its session
checked for free. An app that reaches its system **through an account IT
prepared** forwards nothing the gateway inspects — and it is the app that shows
people organisation-wide data they cannot otherwise reach.

So the app now asks emseapea. Before it treats anybody as signed in, it presents
the token at the `userinfo_endpoint` named in emseapea's discovery document and
gets back the person, or a `401`. **It also checks the token was issued to this
app:** userinfo's `client_id` must be this app's `EMSEAPEA_CLIENT_ID`. Without
that, any live emseapea token — one an assistant got, or one another
organisation's app holds — set as the cookie would be a signed-in visitor. That endpoint authenticates with **the token
itself**, which is what makes it usable from an app with no client secret, and
it is **not** the gateway — a check that needed the gateway would not be
available to the app that most needs one.

There are **three** answers, and keeping them apart is the point:

| | |
| -- | -- |
| emseapea named a person, and `client_id` is this app's | serve |
| emseapea said `401`, or `client_id` is another app's | refuse `401`, and clear the dead cookie |
| nobody could be asked, or `client_id` is missing | refuse `503` |

The last row is the one worth arguing about, so: *we could not check* is not
*it is fine*. An app with no `EMSEAPEA_URL`, or one whose control plane is
unreachable, does not act on a token — it still serves its front page and says
what is missing. That is a change from how this app used to behave, and it is
the change that closes the door.

**Anonymous is not refused.** Presenting nothing is not the same as presenting
something bad, and a door that 401'd everybody who presented nothing would
refuse its own home page.

`verifyViewer(request, env)` is the check and `refuseUnverified(seen)` is the
policy, deliberately two functions: a route of yours can have a different policy
without reimplementing the check. **The worked example verifies for itself even
though the handler already did** — your first route will be a copy of it, and a
copy that only checks because something else remembered to is a copy that stops
checking the moment it is pasted somewhere new.

## "You need a … account to see this. Ask your IT team."

Signing in to emseapea is **not** the same as linking a vendor account, and
this is the step almost everyone misses first.

This app never sees a vendor password. emseapea runs the vendor's OAuth flow,
keeps the refresh token, and the gateway mints from it — so somebody who has
signed in to emseapea but never linked their Microsoft account has nothing for
the gateway to act as, and it answers `no_account`. That is what the message
above means, and it is why `noAccountAnswer` keeps the gateway's sentence
verbatim and adds the one thing that sentence cannot know: whether this is a
person with no account, or a person who has one and never linked it.

The link goes to `{EMSEAPEA_URL}/api/connect/msgraph/start`, with
`?return_to=` set to the page they were on, so they come back here rather than
being left in emseapea. emseapea checks that address against the origins it has
deployed your organization's apps to and refuses anything else.

Two things it deliberately does not do:

- **It builds no link at all without `EMSEAPEA_URL`.** A link that goes
  somewhere wrong gets reported as a broken link instead of as the missing
  configuration behind it.
- **It promises nothing about the link working.** If your organization has not
  finished its Microsoft app registration, that page says so — and *that* is
  the case where "ask your IT team" was right after all, with something
  specific to ask for.

Only Microsoft is offered, because it is the only system where linking is a
person's own one-time step. Google Workspace access comes from a domain-wide
delegation an administrator sets up: there is nothing there for a person to
press, and emseapea's connect route refuses any other system.

## An app with no `EMSEAPEA_CLIENT_ID` still serves

Sign-in needs two variables that arrive from the deploy: `EMSEAPEA_URL` and
`EMSEAPEA_CLIENT_ID`. An app deployed before they existed, or into an
environment with no control plane address, does not get them — and still
serves. It says sign-in is not configured, and carries on relaying a person
token that arrives on the request. Nothing here fails closed on a variable it
never got.

## This applies to repositories created from here on

A repository generated from this template gets a copy of these files; it does
not track them. Changes made here do not reach a repo that already exists — if
this app was created before this section appeared, it will not sign anybody in,
and Emseapea will not publish it: rebuild it on the current template.
