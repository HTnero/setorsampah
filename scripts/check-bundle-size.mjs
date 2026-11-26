// Fails when a first-load route of the web app is bigger than the budget (PRD 9: initial
// download under 300 KB compressed; DESIGN 10.8: the depositor landing and login routes,
// with the app shell). For each route it adds up, gzipped: the HTML shell, the service
// worker, the web manifest and icon, the client entries, the root layout and the route's
// page, with every chunk and stylesheet they import statically. Chunks loaded on demand
// (maps, camera, operator and admin screens) don't count. The whole build is printed too.

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET_BYTES = 300 * 1024;
const WEB_DIR = path.resolve('apps/web');
const BUILD_DIR = path.join(WEB_DIR, 'build');
const MANIFEST = path.join(WEB_DIR, '.svelte-kit/output/client/.vite/manifest.json');
const NODES_DIR = path.join(WEB_DIR, '.svelte-kit/generated/client-optimized/nodes');
const COUNTED = new Set(['.js', '.css', '.html', '.svg', '.webmanifest', '.json']);
/** Routes a new depositor can open first: landing, login, registration. */
export const FIRST_LOAD_ROUTES = [
  'src/routes/+page.svelte',
  'src/routes/masuk/+page.svelte',
  'src/routes/daftar/+page.svelte',
];
const SHELL = ['index.html', 'service-worker.js', 'manifest.webmanifest', 'icon.svg'];

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const sizes = new Map();
async function gzipped(relative) {
  if (!sizes.has(relative)) {
    try {
      sizes.set(relative, gzipSync(await readFile(path.join(BUILD_DIR, relative))).length);
    } catch {
      sizes.set(relative, 0);
    }
  }
  return sizes.get(relative);
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    }),
  );
  return files.flat();
}

// The whole build, for information.
const all = (await walk(BUILD_DIR)).filter((file) => COUNTED.has(path.extname(file)));
let total = 0;
for (const file of all) total += await gzipped(path.relative(BUILD_DIR, file));
console.log(`Whole build: ${kb(total)} compressed in ${all.length} files (information only)`);

/** The manifest key of the node whose component is `component`, e.g. nodes/2.js. */
async function nodeFor(component) {
  for (const name of await readdir(NODES_DIR)) {
    const source = await readFile(path.join(NODES_DIR, name), 'utf8');
    if (source.includes(`/${component}"`))
      return `.svelte-kit/generated/client-optimized/nodes/${name}`;
  }
  throw new Error(`no route node for ${component}`);
}

const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
const entries = Object.keys(manifest).filter(
  (key) => manifest[key].isEntry && !manifest[key].isDynamicEntry,
);

/** Every file a chunk pulls in before it runs: itself, its static imports and their CSS. */
function closure(keys) {
  const files = new Set();
  const seen = new Set();
  const visit = (key) => {
    if (seen.has(key)) return;
    seen.add(key);
    const chunk = manifest[key];
    if (!chunk) return;
    files.add(chunk.file);
    for (const css of chunk.css ?? []) files.add(css);
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  keys.forEach(visit);
  return files;
}

const layout = await nodeFor('src/routes/+layout.svelte');
let failed = false;
for (const route of FIRST_LOAD_ROUTES) {
  const files = closure([...entries, layout, await nodeFor(route)]);
  let bytes = 0;
  for (const file of [...SHELL, ...files]) bytes += await gzipped(file);
  const ok = bytes <= BUDGET_BYTES;
  failed ||= !ok;
  console.log(
    `${ok ? 'ok  ' : 'OVER'} ${route.replace('src/routes', '').replace('/+page.svelte', '') || '/'}: ${kb(bytes)} of ${kb(BUDGET_BYTES)} (${files.size + SHELL.length} files)`,
  );
}

// The biggest files, to see what to trim.
const rows = [...sizes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
for (const [file, bytes] of rows) console.log(`${String(bytes).padStart(9)}  ${file}`);

if (failed) {
  console.error('A first-load route is over the budget.');
  process.exit(1);
}
