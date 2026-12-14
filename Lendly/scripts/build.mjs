// Build: syntax-check every server/shared/script module, load the API app to catch broken
// imports, then bundle the browser app with Vite into dist/.
import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

async function modules(directory) {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  const found = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await modules(path));
    else if (/\.m?js$/.test(entry.name)) found.push(path);
  }
  return found;
}

const files = ['serve.mjs', ...await modules('server'), ...await modules('shared'), ...await modules('scripts')];
for (const file of files) execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'inherit' });
console.log(`Syntax ok: ${files.length} modules.`);

// Importing the app resolves every server import. Env parsing needs the Neon variables,
// so this step is skipped (with a note) when they are not set, e.g. in the Pages CI job.
if (process.env.DATABASE_URL) {
  const { default: app } = await import('../server/function.mjs');
  if (typeof app?.fetch !== 'function') throw new Error('server/function.mjs must export a Hono app.');
  console.log('API app loads.');
} else console.log('DATABASE_URL not set: skipped loading the API app.');

execFileSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build'], { stdio: 'inherit', cwd: root });
console.log(`Build passed. Output: ${relative(process.cwd(), join(root, 'dist')) || '.'}`);
process.exit(0);
