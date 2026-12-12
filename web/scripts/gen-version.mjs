#!/usr/bin/env node
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(root, '..');
const version = readFileSync(join(repo, 'VERSION'), 'utf8').trim();
let sha = 'unknown';
try {
  sha = execSync('git rev-parse --short HEAD', { cwd: repo, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
} catch {}
const date = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
writeFileSync(join(root, 'src', 'version.ts'), `// Автогенерируется scripts/gen-version.mjs; не редактировать вручную.\nexport const APP_VERSION = '${version}';\nexport const GIT_SHA = '${sha}';\nexport const BUILD_DATE = '${date}';\n`);
