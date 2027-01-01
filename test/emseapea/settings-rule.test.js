// The two rules in .semgrep/emseapea-gateway.yaml about the front door's settings
// (emseapea EMS-753, D460): what they refuse in an app's code, and what they
// leave alone. Their own `paths` leave out this folder and src/emseapea/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = readFileSync(new URL('../../.semgrep/emseapea-gateway.yaml', import.meta.url), 'utf8');
/** One rule's own text, and its pattern. */
function rule(id) {
  const text = file.split(/^ {2}- id: /m).find((part) => part.startsWith(`${id}\n`));
  return { text, pattern: new RegExp(text.match(/pattern-regex: >-\n +(.+)\n/)[1]) };
}
const setting = rule('emseapea-open-pages-setting');
const platform = rule('emseapea-settings-from-the-platform');

test('both stop a publish, everywhere but in the two protected folders at the top', () => {
  for (const { text } of [setting, platform]) {
    assert.match(text, /severity: ERROR/);
    assert.match(text, /exclude: \[\/src\/emseapea, \/test\/emseapea\]/);
  }
});

test('naming the setting in an app’s code is refused', () => {
  for (const code of [
    "env.EMSEAPEA_OPEN_PAGES = '/'",
    "env['EMSEAPEA_OPEN_PAGES']",
    'const { EMSEAPEA_OPEN_PAGES } = env;',
  ]) {
    assert.match(code, setting.pattern);
  }
  for (const code of ['env.MY_OPEN_PAGES', 'openPages', 'env.EMSEAPEA_URL', 'EMSEAPEA_STORAGE']) {
    assert.doesNotMatch(code, setting.pattern);
  }
});

test('taking the settings from the platform is refused, however it is written', () => {
  for (const code of [
    "import { env } from 'cloudflare:workers';",
    'import {env} from "cloudflare:workers"',
    "import { env as settings, DurableObject } from 'cloudflare:workers';",
    "import {\n  DurableObject,\n  env,\n} from 'cloudflare:workers';",
    "import { withEnv } from 'cloudflare:workers';",
    "import * as workers from 'cloudflare:workers';",
    "import workers, { env } from 'cloudflare:workers';",
    "export { env } from 'cloudflare:workers';",
    "export * from 'cloudflare:workers';",
    "const { env } = await import('cloudflare:workers');",
    'import(`cloudflare:workers`)',
    "require('cloudflare:workers')",
  ]) {
    assert.match(code, platform.pattern, code);
  }
});

test('honest uses of the platform are left alone', () => {
  for (const code of [
    "import { DurableObject } from 'cloudflare:workers';",
    "import { WorkerEntrypoint, waitUntil } from 'cloudflare:workers';",
    "import { connect } from 'cloudflare:sockets';",
    "const { connect } = await import('cloudflare:sockets');",
    "import { EmailMessage } from 'cloudflare:email';",
    "import { env } from './env.js';\nimport { DurableObject } from 'cloudflare:workers';",
    "import * as sockets from 'cloudflare:sockets';\nimport { DurableObject } from 'cloudflare:workers';",
    "import { environment } from './settings.js';",
    "import { env } from 'node:process';",
    'export default { async fetch(request, env) { return env.ASSETS.fetch(request); } };',
  ]) {
    assert.doesNotMatch(code, platform.pattern, code);
  }
});
