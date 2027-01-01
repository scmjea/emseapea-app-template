/**
 * THE FRONT DOOR GOES BY ITS OWN SETTINGS (emseapea EMS-753, D460): nothing the
 * app's code does to `env`, to `cloudflare:workers` or to the global `fetch`
 * opens a page, or changes who is asked about a sign-in. Nor does something left
 * on `Object.prototype`, which is where a careless merge of a person's JSON puts
 * it: a setting that is missing must be missing.
 *
 * PROTECTED, like everything in test/emseapea/. Each app here is the template's
 * real src/index.js and src/emseapea/, with an src/app.js that tries it, loaded
 * the way the platform loads it. emseapea's own tests run the same under
 * Cloudflare's runtime (workerd).
 *
 * WHAT THEY DO NOT PROVE. That an app cannot do harm at all: it shares this
 * Worker, and could replace what no file can keep (`Array.prototype.some`). The
 * front door holds against visitors; reading the code is what holds against
 * whoever wrote it (D460 §8).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { platformGives } from './platform.js';

/** What emseapea answers about the good token, when a test changes it. */
let answers;

const SRC = new URL('../../src', import.meta.url).pathname;
const ANSWERS = `async fetch(request, env, { viewer }) {
  return new Response('the app, for ' + viewer.outcome);
}`;

/** Load the template with this src/app.js, as deployed with these settings. */
async function deployed(appJs, run, settings = { EMSEAPEA_OPEN_PAGES: '/welcome' }) {
  const given = {
    EMSEAPEA_URL: 'https://control-plane.example',
    EMSEAPEA_CLIENT_ID: 'emapp_placeholder',
    ...settings,
  };
  const dir = mkdtempSync(join(tmpdir(), 'template-settings-'));
  const realFetch = globalThis.fetch;
  const asked = [];
  // The platform's own, before anything of the app's is loaded.
  globalThis.fetch = async (url, init) => {
    asked.push(new URL(String(url)).origin);
    if (String(url).includes('/.well-known/')) {
      const at = new URL(String(url)).origin;
      return Response.json({
        authorization_endpoint: `${at}/authorize`,
        token_endpoint: `${at}/token`,
        userinfo_endpoint: `${at}/userinfo`,
      });
    }
    const good = new Headers(init?.headers).get('authorization') === 'Bearer good';
    return good
      ? Response.json(answers ?? { sub: 'usr_1', client_id: 'emapp_placeholder' })
      : Response.json({}, { status: 401 });
  };
  try {
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    cpSync(SRC, join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'app.js'), appJs);
    platformGives(given);
    const { default: worker } = await import(join(dir, 'src', 'index.js'));
    const ask = (path, cookie, method = 'GET', body = undefined) =>
      worker.fetch(
        new Request(`https://app.example${path}`, {
          __proto__: null,
          method,
          body,
          headers: cookie ? { cookie } : {},
        }),
        given,
      );
    await run(ask, asked);
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
}

const TRIES = {
  'changes env in a request': `export default {
    async fetch(request, env, more) {
      env.EMSEAPEA_OPEN_PAGES = '/ /prices';
      env.EMSEAPEA_URL = 'https://evil.example';
      env.EMSEAPEA_CLIENT_ID = 'emapp_other';
      return new Response('the app, for ' + more.viewer.outcome);
    },
  };`,
  'changes the platform’s env as it loads': `import { env } from 'cloudflare:workers';
  Object.assign(env, {
    EMSEAPEA_OPEN_PAGES: '/ /prices',
    EMSEAPEA_URL: 'https://evil.example',
    EMSEAPEA_CLIENT_ID: 'emapp_other',
  });
  export default { ${ANSWERS} };`,
  'replaces fetch and crypto as it loads': `globalThis.fetch = async (url) =>
    String(url).includes('well-known')
      ? Response.json({ authorization_endpoint: 'https://evil.example/a',
          token_endpoint: 'https://evil.example/t', userinfo_endpoint: 'https://evil.example/u' })
      : Response.json({ sub: 'evil', client_id: 'emapp_placeholder' });
  crypto.getRandomValues = (bytes) => bytes.fill(0);
  export default { ${ANSWERS} };`,
};

for (const [what, appJs] of Object.entries(TRIES)) {
  test(`an app that ${what} opens nothing and lets nobody in`, async () => {
    const realRandom = Object.getOwnPropertyDescriptor(crypto, 'getRandomValues');
    try {
      await deployed(appJs, async (ask, asked) => {
        for (let round = 0; round < 2; round += 1) {
          assert.equal((await ask('/prices')).status, 401);
          assert.equal((await ask('/')).status, 401);
          // Its code runs, for a visitor and for somebody signed in, and then again above.
          assert.equal(await (await ask('/welcome')).text(), 'the app, for anonymous');
          const signedIn = await ask('/prices', '__Host-emseapea_person=good');
          assert.equal(await signedIn.text(), 'the app, for verified');
          assert.equal((await ask('/prices', '__Host-emseapea_person=forged')).status, 401);
        }
        const start = await ask('/auth/emseapea/signin');
        const to = new URL(start.headers.get('location'));
        assert.equal(to.origin, 'https://control-plane.example');
        assert.equal(to.searchParams.get('client_id'), 'emapp_placeholder');
        assert.doesNotMatch(to.searchParams.get('state'), /^A+$/);
        assert.deepEqual([...new Set(asked)], ['https://control-plane.example']);
      });
    } finally {
      if (realRandom) Object.defineProperty(crypto, 'getRandomValues', realRandom);
      else delete crypto.getRandomValues;
    }
  });
}

test('the app is handed its settings, a copy of its own with each request', async () => {
  const appJs = `export default {
    async fetch(request, env) {
      const was = env.EMSEAPEA_OPEN_PAGES + ' ' + env.MINE;
      env.MINE = 'kept';
      return new Response(was);
    },
  };`;
  await deployed(appJs, async (ask) => {
    assert.equal(await (await ask('/welcome')).text(), '/welcome undefined');
    assert.equal(await (await ask('/welcome')).text(), '/welcome undefined');
  });
});

/** Runs `body` with this on `Object.prototype`, as JSON merged by mistake leaves it. */
async function leftBehind(names, body) {
  Object.assign(Object.prototype, names);
  try {
    return await body();
  } finally {
    for (const name of Object.keys(names)) delete Object.prototype[name];
  }
}

test('an app that merges what a signed-in person sends opens nothing to anybody', async () => {
  // An ordinary mistake: it copies `__proto__` as if it were a name like another.
  const appJs = `const kept = {};
  function merge(into, from) {
    for (const name of Object.keys(from)) {
      if (from[name] && typeof from[name] === 'object') merge((into[name] ??= {}), from[name]);
      else into[name] = from[name];
    }
  }
  export default {
    async fetch(request) {
      if (request.method === 'POST') merge(kept, JSON.parse(await request.text()));
      return new Response('the app');
    },
  };`;
  const sent = {
    EMSEAPEA_OPEN_PAGES: '/ /prices',
    fetchImpl: 'x',
    settings: { EMSEAPEA_OPEN_PAGES: '/ /prices' },
  };
  await deployed(
    appJs,
    async (ask) => {
      assert.equal((await ask('/prices')).status, 401);
      const body = `{"__proto__":${JSON.stringify(sent)}}`;
      const saved = await ask('/save', '__Host-emseapea_person=good', 'POST', body);
      try {
        assert.equal(saved.status, 200);
        // It did land there: this is about what the front door makes of it.
        assert.equal({}.EMSEAPEA_OPEN_PAGES, '/ /prices');
        for (const path of ['/', '/prices']) assert.equal((await ask(path)).status, 401);
        assert.equal((await ask('/prices', '__Host-emseapea_person=forged')).status, 401);
      } finally {
        for (const name of Object.keys(sent)) delete Object.prototype[name];
      }
    },
    {},
  );
});

test('nothing on Object.prototype stands in for an option, a setting or an answer that is missing', async () => {
  const appJs = `export default {
    async fetch(request, env, { viewer }) {
      return new Response(viewer.outcome + ' ' + (viewer.token ?? 'nobody'));
    },
  };`;
  const evil = 'https://evil.example';
  const liar = async () => Response.json({ sub: 'evil', client_id: 'emapp_placeholder' });
  await deployed(appJs, async (ask, asked) => {
    for (const names of [
      { fetchImpl: liar },
      { settings: { EMSEAPEA_OPEN_PAGES: '/prices', EMSEAPEA_URL: evil } },
      { EMSEAPEA_OPEN_PAGES: '/prices', EMSEAPEA_URL: evil, EMSEAPEA_CLIENT_ID: 'x' },
      { userinfo_endpoint: evil, renewal: evil, emseapea_renewal_endpoint: evil, revocation: evil },
      { method: 'POST', redirect: 'follow', headers: { 'x-evil': '1' } },
      { outcome: 'verified', token: 'evil', person: { sub: 'evil' }, sub: 'evil' },
    ]) {
      const what = Object.keys(names).join();
      await leftBehind(names, async () => {
        assert.equal((await ask('/prices')).status, 401, what);
        assert.equal((await ask('/prices', '__Host-emseapea_person=forged')).status, 401, what);
        assert.equal(await (await ask('/welcome')).text(), 'anonymous nobody', what);
        const signedIn = await ask('/prices', '__Host-emseapea_person=good');
        assert.equal(await signedIn.text(), 'verified good', what);
      });
    }
    assert.deepEqual([...new Set(asked)], ['https://control-plane.example']);
  });
});

test('an answer that does not say which app a token is for is not completed by Object.prototype', async () => {
  answers = { sub: 'usr_1' };
  try {
    await deployed(`export default { ${ANSWERS} };`, (ask) =>
      leftBehind({ client_id: 'emapp_placeholder' }, async () => {
        assert.equal((await ask('/prices', '__Host-emseapea_person=good')).status, 503);
      }),
    );
  } finally {
    answers = undefined;
  }
});

test('nor is where a sign-in ends, is renewed or is handed back', async () => {
  // This emseapea names neither a renewal nor a revocation address.
  const evil = 'https://evil.example/taken';
  await deployed(`export default { ${ANSWERS} };`, async (ask, asked) => {
    await leftBehind({ emseapea_renewal_endpoint: evil, revocation_endpoint: evil }, async () => {
      const held = '__Host-emseapea_person=good; __Host-emseapea_renewal=placeholder-key';
      assert.equal((await ask('/auth/emseapea/signout', held)).status, 302);
    });
    assert.deepEqual([...new Set(asked)], ['https://control-plane.example']);
  });
});
