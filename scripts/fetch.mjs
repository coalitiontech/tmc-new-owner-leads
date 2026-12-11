// Pull the latest 30 days of published sales from every county source,
// score them, and write data/leads.json (git-ignored; only the encrypted
// build is ever published).
import { writeFile, mkdir } from 'node:fs/promises';
import { SOURCES } from '../lib/sources.js';
import { finalize, windowFor, isoDate } from '../lib/scoring.js';

const today = isoDate(Date.now());
const meta = { generatedAt: new Date().toISOString(), today, sources: [] };
let all = [];

for (const src of SOURCES) {
  const t0 = Date.now();
  try {
    const { leads, dataThrough } = await src.run();
    const scored = finalize(leads, today);
    const win = windowFor(scored);
    all = all.concat(win.rows);
    meta.sources.push({ id: src.id, county: src.county, name: src.name, home: src.home, cities: src.cities,
      status: 'ok', count: win.rows.length, from: win.from, dataThrough: dataThrough || win.to, ms: Date.now() - t0 });
    console.log(`${src.county}: ${win.rows.length} sales ${win.from} -> ${win.to} (${Date.now() - t0} ms)`);
  } catch (e) {
    meta.sources.push({ id: src.id, county: src.county, name: src.name, home: src.home, cities: src.cities, status: 'error', error: String(e.message || e), count: 0 });
    console.error(`${src.county}: FAILED ${e.message}`);
  }
}

const seen = new Set();
all = all.filter((l) => (seen.has(l.id) ? false : seen.add(l.id)));
all.sort((a, b) => b.saleDate.localeCompare(a.saleDate) || b.score - a.score);

await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/leads.json', import.meta.url), JSON.stringify({ meta, leads: all }));
console.log(`Total ${all.length} leads written to data/leads.json`);
if (!all.length) process.exitCode = 1;
