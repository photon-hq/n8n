/* eslint-disable @n8n/community-nodes/no-restricted-imports, @n8n/community-nodes/no-restricted-globals, @n8n/community-nodes/no-dangerous-functions --
 * This test runs scripts/verify-english.mjs on temporary files. It is not published.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = join(__dirname, '..', 'scripts', 'verify-english.mjs');

const dirs: string[] = [];

/** A package with the checked targets, plus `files` (path -> content). */
function fixture(files: Record<string, string>, omit: string[] = []): string {
	const dir = mkdtempSync(join(tmpdir(), 'verify-english-'));
	dirs.push(dir);
	const base: Record<string, string> = {
		'README.md': '# Photon\n',
		'package.json': '{ "name": "n8n-nodes-photon" }\n',
		'credentials/Photon.credentials.ts': "export const name = 'Photon';\n",
		'nodes/Photon/Photon.node.ts': "export const label = 'Send';\n",
		'nodes/Photon/Photon.node.json': '{ "node": "n8n-nodes-photon.photon" }\n',
		'nodes/Photon/photon.svg': '<svg><text>é</text></svg>\n',
		...files,
	};
	for (const [path, content] of Object.entries(base)) {
		if (omit.includes(path)) continue;
		mkdirSync(join(dir, path, '..'), { recursive: true });
		writeFileSync(join(dir, path), content);
	}
	return dir;
}

function run(dir: string) {
	return spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('verify-english', () => {
	it('fails with a usage error when the first argument is an option, not a package directory', () => {
		const result = spawnSync(process.execPath, [SCRIPT, '--skip', 'nodes'], { encoding: 'utf8' });
		expect(result.status).toBe(2);
		expect(result.stderr).toContain('Usage: verify-english.mjs');
	});

	it('passes plain ASCII, non-ASCII in TypeScript comments, and SVG icons', () => {
		const dir = fixture({
			'nodes/Photon/Photon.node.ts':
				"// ── Send ──\n/** A → B */\nexport const label = 'Send'; // café\n",
		});
		const result = run(dir);
		expect(result.stderr).toBe('');
		expect(result.status).toBe(0);
	});

	it.each([
		['a string in node TypeScript', 'nodes/Photon/Photon.node.ts', "export const label = 'Café';\n"],
		['a template literal', 'nodes/shared/text.ts', 'export const t = `Sent → ${1}`;\n'],
		['a credential', 'credentials/Photon.credentials.ts', "export const name = 'Photon — OAuth';\n"],
		['a codex file', 'nodes/Photon/Photon.node.json', '{ "alias": ["Nachricht übermitteln"] }\n'],
		['the README', 'README.md', '# Photon ✨\n'],
	])('fails on non-ASCII in %s', (_name, path, content) => {
		const result = run(fixture({ [path]: content }));
		expect(result.status).toBe(1);
		expect(result.stderr).toContain(path);
	});

	it('fails when a target is missing', () => {
		const result = run(fixture({}, ['README.md']));
		expect(result.status).toBe(1);
		expect(result.stderr).toContain('Missing targets: README.md');
	});

	it('passes on this repository (every package and shared/)', () => {
		const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
		expect(result.stderr).toBe('');
		expect(result.status).toBe(0);
	});
});
