import { describe, expect, it } from 'vitest';
import packageJson from '../package.json';
import { PACKAGE_NAME, PACKAGE_VERSION, USER_AGENT } from '../nodes/shared/constants';

describe('package constants', () => {
	it('take the name and version from package.json', () => {
		expect(PACKAGE_NAME).toBe(packageJson.name);
		expect(PACKAGE_VERSION).toBe(packageJson.version);
		expect(USER_AGENT).toBe(`${packageJson.name}/${packageJson.version}`);
	});
});
