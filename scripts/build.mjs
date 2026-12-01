/**
 * THE BUILD (emseapea EMS-578, D409). No dependencies: it copies.
 *
 *   src/     → dist/          the code the Worker runs (`dist/index.js` first)
 *   public/  → dist/public/   the front end, served at the app's address
 *
 * package.json says the same thing in `emseapea.build`, and emseapea reads
 * that, not this file. Using Vite, React or anything else? Have it write the
 * front end into `dist/public/` and keep `dist/index.js` as this app's Worker.
 */
import { cpSync, existsSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
cpSync('src', 'dist', { recursive: true });
if (existsSync('public')) cpSync('public', 'dist/public', { recursive: true });
console.log('Built dist/ and dist/public/.');
