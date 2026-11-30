/**
 * The entry point of a governed emseapea app.
 * *
 * PROTECTED (emseapea D403). Emseapea checks at publish that src/index.js and
 * every file under src/emseapea/ and test/emseapea/ is byte-identical to the
 * template version this repository was created from, and refuses to publish
 * an app that changed one. Your app is src/app.js and whatever it imports.
 *
 * Every request goes through the front door in src/emseapea/: sign-in, the
 * check of who is looking, and the security headers. What is left is your
 * app's, in src/app.js.
 */
import { frontDoor } from './emseapea/front-door.js';
import app from './app.js';

export default frontDoor(app);
