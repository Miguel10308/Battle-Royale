import { mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const source = await readFile('index.html', 'utf8');
const required = [
  'id="jogo"',
  'const API = window.UQ_API_BASE || location.origin;',
  "fetch((window.UQ_API_BASE || location.origin) + '/api/leaderboard'",
  'three.min.js'
];
for (const marker of required) {
  if (!source.includes(marker)) throw new Error('HTML5 build check failed: missing ' + marker);
}

const apiBase = (process.env.UQ_API_BASE || 'https://ultima-queda.onrender.com').replace(/\/$/, '');
const apiUrl = new URL(apiBase);
if (apiUrl.protocol !== 'https:') {
  throw new Error('HTML5 build requires an HTTPS API endpoint.');
}

// Validate every inline script before packaging. External scripts are checked
// separately at runtime because they are downloaded from their CDNs.
const inlineScripts = [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs));
if (!inlineScripts.length) throw new Error('HTML5 build check failed: no inline game scripts found.');
for (let i = 0; i < inlineScripts.length; i++) {
  try {
    new Function(inlineScripts[i][2]);
  } catch (error) {
    throw new Error('Inline JavaScript block ' + (i + 1) + ' has a syntax error: ' + error.message);
  }
}

if (source.includes('window.UQ_API_BASE =')) {
  throw new Error('Do not commit a preconfigured UQ_API_BASE; it is injected only into the package.');
}
const configured = source.replace(
  '<head>',
  '<head>\n<script>window.UQ_API_BASE = ' + JSON.stringify(apiBase) + ';</script>'
);
if (configured === source) throw new Error('HTML5 build check failed: missing <head> insertion point.');

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await writeFile('dist/index.html', configured, 'utf8');
await writeFile('dist/README.txt', `ÚLTIMA QUEDA - HTML5 BUILD

Entry point: index.html

This package contains the browser game. Three.js and PeerJS are loaded from
their public CDNs, so an internet connection is required.

API endpoint: ${apiBase}

Important:
- Account, cloud-save, leaderboard, chat and other server-backed features need
  the production API to allow the exact CrazyGames hosting origin.
- Configure CRAZYGAMES_ALLOWED_ORIGINS on the API server with the exact origin
  supplied by the CrazyGames portal. Do not use a guessed origin.
- Online rooms use PeerJS signaling and require internet access.
- This build is a review candidate, not proof of approval or device testing.
- Capture real gameplay screenshots from the running build. Do not present
  generated artwork as gameplay screenshots.

Before portal upload:
1. Confirm the final hosting origin in CrazyGames.
2. Add that exact origin to CRAZYGAMES_ALLOWED_ORIGINS on the API server.
3. Verify login, save, leaderboard and online rooms from the hosted build.
4. Run cold-load and mobile/desktop tests.
5. Review CrazyGames rules for account gates and third-party services.
`, 'utf8');

execFileSync('zip', ['-q', '-r', 'ultima-queda-html5.zip', 'index.html', 'README.txt'], { cwd: 'dist' });
const zipInfo = await stat('dist/ultima-queda-html5.zip');
if (zipInfo.size < 1000) throw new Error('HTML5 ZIP is unexpectedly small.');
console.log('HTML5 package created: dist/ultima-queda-html5.zip');
console.log('HTML bytes:', Buffer.byteLength(configured));
console.log('Inline scripts syntax-checked:', inlineScripts.length);
console.log('ZIP bytes:', zipInfo.size);
console.log('External API:', apiBase);
