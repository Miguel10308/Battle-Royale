import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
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
const configured = source.replace(
  '<head>',
  '<head>\n<script>window.UQ_API_BASE = ' + JSON.stringify(apiBase) + ';</script>'
);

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
`, 'utf8');

execFileSync('zip', ['-qr', 'ultima-queda-html5.zip', 'index.html', 'README.txt'], { cwd: 'dist' });
console.log('HTML5 package created: dist/ultima-queda-html5.zip');
console.log('HTML bytes:', Buffer.byteLength(configured));
console.log('External API:', apiBase);
