import path from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';

const SHARED = path.resolve(__dirname, 'shared');

/**
 * Node and credential files import ../shared/..., which in a package is a copy of
 * shared/nodes/shared (scripts/sync-shared.mjs). Only that folder is redirected: a package's own
 * files resolve normally. Tests load shared/ itself, so every test and node uses one
 * copy of each module (one set of mocks, one class for instanceof) and no sync is needed first.
 */
function useSharedSource(): Plugin {
	const copy = /[\\/]packages[\\/][^\\/]+[\\/](nodes[\\/]shared)([\\/].*)?$/;
	return {
		name: 'use-shared-source',
		enforce: 'pre',
		async resolveId(source, importer) {
			if (!importer || !source.startsWith('.')) return null;
			const match = copy.exec(path.resolve(path.dirname(importer), source));
			if (!match) return null;
			// A null result (no such file in shared/) leaves the import to resolve normally.
			return await this.resolve(path.join(SHARED, match[1], match[2] ?? ''), importer, {
				skipSelf: true,
			});
		},
	};
}

export default defineConfig({
	plugins: [useSharedSource()],
	test: {
		include: ['test/**/*.test.ts'],
		pool: 'forks',
		maxWorkers: 1,
		minWorkers: 1,
	},
});
