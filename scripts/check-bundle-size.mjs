// Fails when the built web app is bigger than the first-load budget (PRD section 9:
// under 300 KB compressed). Phase 0 counts every file in the build; from phase 2 on it
// should count only what the first screen loads.

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET_BYTES = 300 * 1024;
const BUILD_DIR = path.resolve('apps/web/build');
const COUNTED = new Set(['.js', '.css', '.html', '.svg', '.webmanifest', '.json']);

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

const files = (await walk(BUILD_DIR)).filter((file) => COUNTED.has(path.extname(file)));
let total = 0;
const rows = [];
for (const file of files) {
  const gz = gzipSync(await readFile(file)).length;
  total += gz;
  rows.push({ file: path.relative(BUILD_DIR, file), gzipBytes: gz });
}
rows.sort((a, b) => b.gzipBytes - a.gzipBytes);

for (const row of rows.slice(0, 15)) {
  console.log(`${String(row.gzipBytes).padStart(9)}  ${row.file}`);
}
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
console.log(`Total compressed: ${kb(total)} of ${kb(BUDGET_BYTES)} budget (${files.length} files)`);

if (total > BUDGET_BYTES) {
  console.error('Over the first-load budget.');
  process.exit(1);
}
