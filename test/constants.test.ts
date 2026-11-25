import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME, PACKAGE_VERSION, USER_AGENT } from '../nodes/shared/constants';

const packageJson = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as {
	name: string;
	version: string;
};

describe('package constants', () => {
	it('take the name and version from package.json', () => {
		expect(PACKAGE_NAME).toBe(packageJson.name);
		expect(PACKAGE_VERSION).toBe(packageJson.version);
		expect(USER_AGENT).toBe(`${packageJson.name}/${packageJson.version}`);
	});
});
