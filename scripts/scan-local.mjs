// Runs n8n's community package scan against this checkout (the provenance and
// source-repository checks only apply to published packages and are skipped).
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve('@n8n/scan-community-package/package.json'));
const cli = path.join(pkgDir, 'dist', 'cli.js');

const result = spawnSync(process.execPath, [cli, root], { stdio: 'inherit' });
process.exit(result.status ?? 1);
