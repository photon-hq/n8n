import { describe, expect, it } from 'vitest';
import { PhotonOAuth2Api } from '../credentials/PhotonOAuth2Api.credentials';

const credential = new PhotonOAuth2Api();
const property = (name: string) => credential.properties.find((p) => p.name === name);

describe('PhotonOAuth2Api credential', () => {
	it('uses dynamic client registration', () => {
		expect(credential.dynamicClientRegistration).toBe(true);

		const useDcr = property('useDynamicClientRegistration');
		expect(useDcr?.type).toBe('hidden');
		expect(useDcr?.default).toBe(true);
	});

	it('points serverUrl at the API of each environment', () => {
		const serverUrl = property('serverUrl');
		expect(serverUrl?.type).toBe('hidden');
		expect(serverUrl?.default).toContain('https://api.staging.photon.codes');
		expect(serverUrl?.default).toContain('https://api.photon.codes');
	});

	it('asks for no client ID or secret', () => {
		for (const name of ['clientId', 'clientSecret']) {
			const p = property(name);
			if (p) expect(p.type).toBe('hidden');
		}
	});

	it('declares the Photon API scopes', () => {
		const scope = String(property('scope')?.default).split(' ');
		expect(scope).toContain('project:write');
		expect(scope).toContain('platforms:write');
	});
});
