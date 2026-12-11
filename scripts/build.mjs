// Build dist/: inline CSS, the lead library, data and app into one page,
// then encrypt that page with SITE_PASSWORD (AES-256-GCM, key from
// PBKDF2-SHA256). Only the encrypted page and the logo are published.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const read = (p) => readFile(new URL(p, root), 'utf8');
const password = process.env.SITE_PASSWORD;
if (!password) {
  console.error('SITE_PASSWORD is not set. Refusing to build an unprotected page.');
  process.exit(1);
}

// Turn the ES modules in lib/ into one browser script exposing window.LeadLib.
async function bundleLib() {
  const names = [];
  let code = '';
  for (const f of ['lib/scoring.js', 'lib/sources.js']) {
    let src = await read(f);
    src = src.replace(/^import .*$/gm, '');
    src = src.replace(/^export (const|let|function|async function) ([A-Za-z0-9_]+)/gm, (m, kind, name) => { names.push(name); return `${kind} ${name}`; });
    code += `\n// ---- ${f}\n${src}`;
  }
  return `(function(){${code}\nwindow.LeadLib={${names.join(',')}};})();`;
}

const safe = (s) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

const data = JSON.parse(await read('data/leads.json'));
let html = await read('web/app.html');
const parts = {
  '/*__CSS__*/': await read('web/app.css'),
  '/*__LIB__*/': safe(await bundleLib()),
  '/*__DATA__*/null': safe(JSON.stringify(data)),
  '/*__APP__*/': safe(await read('web/app.js')),
};
for (const [k, v] of Object.entries(parts)) html = html.split(k).join(v);

const enc = new TextEncoder();
const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const ITER = 250000;
const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, gzipSync(Buffer.from(html, 'utf8'), { level: 9 })));
const b64 = (u) => Buffer.from(u).toString('base64');

let gate = await read('web/gate.html');
gate = gate.replace('__PAYLOAD__', JSON.stringify({ s: b64(salt), i: b64(iv), n: ITER, c: b64(cipher) }));

const dist = new URL('dist/', root);
await mkdir(dist, { recursive: true });
await writeFile(new URL('index.html', dist), gate);
await copyFile(new URL('web/logo.png', root), new URL('logo.png', dist));
await writeFile(new URL('robots.txt', dist), 'User-agent: *\nDisallow: /\n');
await writeFile(new URL('.nojekyll', dist), '');
if (process.env.WRITE_PREVIEW) await writeFile(new URL('data/preview.html', root), html);
console.log(`Built dist/index.html: ${data.leads.length} leads, ${(gate.length / 1024).toFixed(0)} KB encrypted`);
