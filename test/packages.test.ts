/* eslint-disable @n8n/community-nodes/no-restricted-imports, @n8n/community-nodes/no-restricted-globals --
 * This test reads the packages' files. It is not published.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { INodeType, INodeTypeDescription, IVersionedNodeType } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { CREDENTIAL_NAMES } from '../shared/nodes/shared/constants';

const ROOT = join(__dirname, '..');
const PACKAGES = join(ROOT, 'packages');

interface PackageJson {
	name: string;
	version: string;
	private?: boolean;
	dependencies?: Record<string, string>;
	n8n: { credentials: string[]; nodes: string[] };
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

/** Each package's Photon OAuth2 credential: n8n refuses two installed packages with one type name. */
const OAUTH2_CREDENTIALS: Record<string, { name: string; file: string; displayName: string }> = {
	'@photon-ai/n8n-nodes-photon': {
		name: 'photonOAuth2Api',
		file: 'PhotonOAuth2Api',
		displayName: 'Photon OAuth2 API',
	},
	'@photon-ai/n8n-nodes-imessage': {
		name: 'photonImessageOAuth2Api',
		file: 'PhotonImessageOAuth2Api',
		displayName: 'Photon (iMessage) OAuth2 API',
	},
	'@photon-ai/n8n-nodes-whatsapp': {
		name: 'photonWhatsappOAuth2Api',
		file: 'PhotonWhatsappOAuth2Api',
		displayName: 'Photon (WhatsApp) OAuth2 API',
	},
	'@photon-ai/n8n-nodes-sms': {
		name: 'photonSmsOAuth2Api',
		file: 'PhotonSmsOAuth2Api',
		displayName: 'Photon (SMS) OAuth2 API',
	},
	'@photon-ai/n8n-nodes-telegram': {
		name: 'photonTelegramOAuth2Api',
		file: 'PhotonTelegramOAuth2Api',
		displayName: 'Photon (Telegram) OAuth2 API',
	},
};

/** Every node type a package's node files define, with each version of a versioned node. */
async function nodeTypes(
	dir: string,
	pkg: PackageJson,
	which: 'all' | 'current' = 'all',
): Promise<INodeType[]> {
	const types: INodeType[] = [];
	for (const node of pkg.n8n.nodes) {
		const source = join(dir, node.replace(/^dist\//, '').replace(/\.js$/, ''));
		const module = (await import(source)) as Record<
			string,
			new () => INodeType | IVersionedNodeType
		>;
		const Class = module[Object.keys(module)[0]];
		const instance = new Class();
		if ('nodeVersions' in instance) {
			types.push(
				...(which === 'all'
					? Object.values(instance.nodeVersions)
					: [instance.nodeVersions[instance.currentVersion]]),
			);
		} else types.push(instance);
	}
	return types;
}

const credentialName = (dir: string, file: string): string | undefined =>
	/name = '([^']+)'/.exec(
		readFileSync(join(dir, 'credentials', `${file}.credentials.ts`), 'utf8'),
	)?.[1];

const packages = readdirSync(PACKAGES, { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => ({
		dir: join(PACKAGES, entry.name),
		pkg: readJson<PackageJson>(join(PACKAGES, entry.name, 'package.json')),
	}));

describe('packages', () => {
	it('are the five Photon packages, scoped to @photon-ai, each in a folder named after it', () => {
		expect(packages.map(({ pkg }) => pkg.name).sort()).toEqual([
			'@photon-ai/n8n-nodes-imessage',
			'@photon-ai/n8n-nodes-photon',
			'@photon-ai/n8n-nodes-sms',
			'@photon-ai/n8n-nodes-telegram',
			'@photon-ai/n8n-nodes-whatsapp',
		]);
		for (const { dir, pkg } of packages) expect(`@photon-ai/${basename(dir)}`).toBe(pkg.name);
	});

	it('are all released by release.yml', () => {
		const workflow = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
		const matrix = [...workflow.matchAll(/^ {10}- (n8n-nodes-[a-z-]+)$/gm)].map(
			(match) => match[1],
		);
		expect(matrix.sort()).toEqual(packages.map(({ dir }) => basename(dir)).sort());
	});

	it('share one version, the same as shared/package.json', () => {
		const shared = readJson<PackageJson>(join(ROOT, 'shared', 'package.json'));
		for (const { pkg } of packages) expect(pkg.version, pkg.name).toBe(shared.version);
	});

	it('are publishable and have no runtime dependencies (n8n verification)', () => {
		for (const { pkg } of packages) {
			expect(pkg.private, pkg.name).toBeUndefined();
			expect(pkg.dependencies, pkg.name).toBeUndefined();
		}
	});

	it('each have exactly one node and one trigger (n8n verification)', () => {
		for (const { pkg } of packages) {
			const triggers = pkg.n8n.nodes.filter((node) => node.endsWith('Trigger.node.js'));
			expect(pkg.n8n.nodes, pkg.name).toHaveLength(2);
			expect(triggers, pkg.name).toHaveLength(1);
		}
	});

	it('each declare their own Photon credential', () => {
		for (const { dir, pkg } of packages) {
			const oauth2 = OAUTH2_CREDENTIALS[pkg.name];
			expect(pkg.n8n.credentials, pkg.name).toEqual([
				`dist/credentials/${oauth2.file}.credentials.js`,
			]);
			expect(credentialName(dir, oauth2.file), pkg.name).toBe(oauth2.name);
			expect(CREDENTIAL_NAMES[pkg.name], pkg.name).toBe(oauth2.name);
			for (const node of pkg.n8n.nodes) {
				const source = node.replace(/^dist\//, '').replace(/\.js$/, '.ts');
				expect(existsSync(join(dir, source)), `${pkg.name}: ${source}`).toBe(true);
			}
		}
	});

	it('declare no credential type another package declares (n8n 2.50+ and 3.4+ refuse the install)', () => {
		const declared = packages.flatMap(({ dir, pkg }) =>
			pkg.n8n.credentials.map((path) => {
				const file = path.replace(/^dist\/credentials\//, '').replace(/\.js$/, '.ts');
				return { pkg: pkg.name, name: credentialName(dir, file.replace(/\.credentials\.ts$/, '')) };
			}),
		);
		expect(declared.every((each) => each.name)).toBe(true);
		const names = declared.map((each) => each.name);
		expect(new Set(names).size).toBe(names.length);
		// The names the shared code picks from also differ.
		expect(new Set(Object.values(CREDENTIAL_NAMES)).size).toBe(
			Object.keys(CREDENTIAL_NAMES).length,
		);
	});

	it('have nodes that use only their own package credentials', async () => {
		for (const { dir, pkg } of packages) {
			const own = new Set([OAUTH2_CREDENTIALS[pkg.name].name]);
			const types = await nodeTypes(dir, pkg);
			expect(types.length, pkg.name).toBeGreaterThan(0);
			for (const type of types) {
				for (const credential of type.description.credentials ?? []) {
					expect(
						own.has(credential.name),
						`${pkg.name} ${type.description.name}: ${credential.name}`,
					).toBe(true);
				}
			}
		}
	});

	it('use the OAuth2 credential of their own package in the current version of every node', async () => {
		for (const { dir, pkg } of packages) {
			const current = await nodeTypes(dir, pkg, 'current');
			for (const type of current) {
				expect(
					type.description.credentials?.map((c) => c.name),
					`${pkg.name} ${type.description.name}`,
				).toEqual([OAUTH2_CREDENTIALS[pkg.name].name]);
			}
		}
	});

	it('only point node icons at files next to the package main node file', async () => {
		for (const { dir, pkg } of packages) {
			for (const node of pkg.n8n.nodes) {
				const mainDir = join(dir, node.replace(/^dist\//, ''), '..');
				const source = join(dir, node.replace(/^dist\//, '').replace(/\.js$/, ''));
				const module = (await import(source)) as Record<
					string,
					new () => INodeType | IVersionedNodeType
				>;
				const instance = new module[Object.keys(module)[0]]();
				const descriptions: INodeTypeDescription[] =
					'nodeVersions' in instance
						? Object.values(instance.nodeVersions).map((type) => type.description)
						: [instance.description];
				const icons = [
					...('nodeVersions' in instance ? [instance.description.icon] : []),
					...descriptions.map((description) => description.icon),
				].flatMap((icon) => (typeof icon === 'object' ? [icon.light, icon.dark] : [icon]));
				expect(icons.length, node).toBeGreaterThan(0);
				for (const icon of icons) {
					expect(icon, node).toMatch(/^file:/);
					const path = join(mainDir, String(icon).replace(/^file:/, ''));
					expect(existsSync(path), `${pkg.name} ${node}: ${icon}`).toBe(true);
					// n8n's scan lints the GitHub source, where the synced nodes/shared copy doesn't exist.
					expect(
						path.startsWith(join(dir, 'nodes', 'shared')),
						`${pkg.name} ${node}: ${icon}`,
					).toBe(false);
				}
			}
		}
	});

	it("name the package and the node in each node's codex", async () => {
		for (const { dir, pkg } of packages) {
			for (const node of pkg.n8n.nodes) {
				const codexPath = join(dir, node.replace(/^dist\//, '').replace(/\.js$/, '.json'));
				const codex = readJson<{ node: string }>(codexPath);
				const source = join(dir, node.replace(/^dist\//, '').replace(/\.js$/, ''));
				const module = (await import(source)) as Record<
					string,
					new () => INodeType | IVersionedNodeType
				>;
				const { description } = new module[Object.keys(module)[0]]();
				expect(codex.node, codexPath).toBe(`${pkg.name}.${description.name}`);
			}
		}
	});

	it('each have a README', () => {
		for (const { dir, pkg } of packages) {
			expect(existsSync(join(dir, 'README.md')), pkg.name).toBe(true);
		}
	});
});
