import { describe, expect, it } from 'vitest';
import { PhotonOAuth2Api } from '../credentials/PhotonOAuth2Api.credentials';
import { DEFAULT_API_BASE_URL } from '../nodes/shared/constants';

const credential = new PhotonOAuth2Api();
const property = (name: string) => credential.properties.find((p) => p.name === name);
const visible = credential.properties.filter((p) => p.type !== 'hidden');

describe('PhotonOAuth2Api credential', () => {
	it('always uses dynamic client registration, through the hidden field', () => {
		const useDcr = property('useDynamicClientRegistration');
		expect(useDcr?.type).toBe('hidden');
		expect(useDcr?.default).toBe(true);
	});

	it('hides the Custom API URL behind a toggle that is off by default', () => {
		expect(visible.map((p) => p.name)).toEqual(['useCustomApiUrl', 'customApiUrl']);
		expect(property('useCustomApiUrl')).toMatchObject({ type: 'boolean', default: false });
		expect(property('customApiUrl')).toMatchObject({
			type: 'string',
			default: '',
			displayOptions: { show: { useCustomApiUrl: [true] } },
		});
		// A required field hides Connect until it is filled; an empty URL falls back to Photon.
		expect(property('customApiUrl')?.required).not.toBe(true);
		expect(property('environment')).toBeUndefined();
	});

	it('points serverUrl and the credential test at the Custom API URL, else Photon', () => {
		const serverUrl = String(property('serverUrl')?.default);
		expect(property('serverUrl')?.type).toBe('hidden');
		expect(serverUrl).toContain('$self["useCustomApiUrl"]');
		expect(serverUrl).toContain('$self["customApiUrl"]');
		expect(serverUrl).toContain('https://api.photon.codes');

		const baseURL = String(credential.test.request.baseURL);
		expect(baseURL).toContain('$credentials["customApiUrl"]');
		expect(baseURL).toContain('https://api.photon.codes');

		// The nodes fall back to the same API as the credential.
		expect(serverUrl).toContain(`"${DEFAULT_API_BASE_URL}"`);
		expect(property('customApiUrl')?.placeholder).toBe(DEFAULT_API_BASE_URL);
	});

	it('offers no custom OAuth app: no client ID or secret, no Automatic / Custom OAuth2 picker', () => {
		for (const name of ['clientId', 'clientSecret']) {
			expect(property(name)?.type).toBe('hidden');
			expect(property(name)?.default).toBe('');
		}
		// The editor shows the picker for types that set this flag.
		expect(credential).not.toHaveProperty('dynamicClientRegistration');
	});

	it('declares the Photon API scopes', () => {
		const scope = String(property('scope')?.default).split(' ');
		expect(scope).toContain('project:write');
		expect(scope).toContain('platforms:write');
	});
});
