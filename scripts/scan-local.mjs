// Runs n8n's community package scan against a built package in this checkout (the provenance and
// source-repository checks only apply to published packages and are skipped).
// Usage: node scripts/scan-local.mjs <packageDir>
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const packageDir = path.resolve(process.argv[2] ?? '.');
const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve('@n8n/scan-community-package/package.json'));
const cli = path.join(pkgDir, 'dist', 'cli.js');

const result = spawnSync(process.execPath, [cli, packageDir], { stdio: 'inherit' });
process.exit(result.status ?? 1);
