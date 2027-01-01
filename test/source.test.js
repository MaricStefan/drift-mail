// Every file parses. A mistake such as a name used twice would otherwise only show once the app runs.
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));
for (const file of readdirSync(src, { recursive: true }).filter((f) => /\.c?js$/.test(f))) {
  test(`parses ${file}`, () => { execFileSync(process.execPath, ['--check', join(src, file)], { stdio: 'pipe' }); });
}
