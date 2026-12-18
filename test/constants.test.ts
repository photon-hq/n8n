import { describe, expect, it, vi } from 'vitest';
import packageJson from '../shared/package.json';
import { PACKAGE_NAME, PACKAGE_VERSION, USER_AGENT } from '../shared/nodes/shared/constants';

describe('package constants', () => {
	// Tests load shared/ directly, so package.json here is shared/package.json. In a published
	// package it is that package's own package.json (see constants.ts).
	it('take the name and version from package.json', () => {
		expect(PACKAGE_NAME).toBe(packageJson.name);
		expect(PACKAGE_VERSION).toBe(packageJson.version);
		expect(USER_AGENT).toBe(`${packageJson.name}/${packageJson.version}`);
	});

	it('turns a scoped package name into a valid User-Agent product', async () => {
		vi.resetModules();
		vi.doMock('../shared/package.json', () => ({
			default: { name: '@photon-ai/n8n-nodes-sms', version: '1.0.0' },
		}));
		const { USER_AGENT: scoped } = await import('../shared/nodes/shared/constants.js');
		expect(scoped).toBe('photon-ai-n8n-nodes-sms/1.0.0');
		vi.doUnmock('../shared/package.json');
		vi.resetModules();
	});
});
