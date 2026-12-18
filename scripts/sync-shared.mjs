// Copies the shared source (shared/nodes/shared) into a package, so it
// compiles into that package's dist. Verified n8n packages can't have runtime dependencies, so
// the shared code ships inside every package instead of as a package of its own. The copies are
// gitignored: edit shared/, never packages/*/nodes/shared. Each package's credential class is its own committed
// file (credentials/*.credentials.ts); it builds on the shared definition in nodes/shared/oauth2Credential.ts.
//
// Usage: node scripts/sync-shared.mjs [packageDir ...]   (no argument: every package)
import { cp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shared = path.join(root, 'shared');

const args = process.argv.slice(2);
const packageDirs = args.length
	? args.map((dir) => path.resolve(dir))
	: (await readdir(path.join(root, 'packages'), { withFileTypes: true }))
			.filter((entry) => entry.isDirectory())
			.map((entry) => path.join(root, 'packages', entry.name));

for (const dir of packageDirs) {
	const copies = [[path.join(shared, 'nodes', 'shared'), path.join(dir, 'nodes', 'shared')]];
	for (const [from, to] of copies) {
		// Remove first, so a file deleted from shared/ doesn't linger in the copy.
		await rm(to, { recursive: true, force: true });
		await cp(from, to, { recursive: true });
	}
}
