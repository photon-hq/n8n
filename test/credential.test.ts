import { describe, expect, it } from 'vitest';
import { PhotonOAuth2Api } from '../packages/n8n-nodes-photon/credentials/PhotonOAuth2Api.credentials';
import { PhotonImessageOAuth2Api } from '../packages/n8n-nodes-imessage/credentials/PhotonImessageOAuth2Api.credentials';
import { PhotonSmsOAuth2Api } from '../packages/n8n-nodes-sms/credentials/PhotonSmsOAuth2Api.credentials';
import { PhotonTelegramOAuth2Api } from '../packages/n8n-nodes-telegram/credentials/PhotonTelegramOAuth2Api.credentials';
import { PhotonWhatsappOAuth2Api } from '../packages/n8n-nodes-whatsapp/credentials/PhotonWhatsappOAuth2Api.credentials';
import { API_VERSION, DEFAULT_API_BASE_URL } from '../shared/nodes/shared/constants';
import { HTTPS_URL, LOCAL_HTTP_URL } from '../shared/nodes/shared/oauth2Credential';

const credential = new PhotonOAuth2Api();
const property = (name: string) => credential.properties.find((p) => p.name === name);
const visible = credential.properties.filter((p) => p.type !== 'hidden');

describe('per-package Photon credentials', () => {
	it('each have a name and display name of their own and share one definition', () => {
		const all = [
			new PhotonOAuth2Api(),
			new PhotonImessageOAuth2Api(),
			new PhotonWhatsappOAuth2Api(),
			new PhotonSmsOAuth2Api(),
			new PhotonTelegramOAuth2Api(),
		];
		expect(new Set(all.map((c) => c.name)).size).toBe(all.length);
		expect(new Set(all.map((c) => c.displayName)).size).toBe(all.length);
		for (const each of all) {
			expect(each.extends).toEqual(['oAuth2Api']);
			expect(each.properties).toEqual(credential.properties);
			expect(each.test).toEqual(credential.test);
			expect(each.icon).toBe(credential.icon);
			expect(each.documentationUrl).toBe(credential.documentationUrl);
		}
	});
});

describe('PhotonOAuth2Api credential', () => {
	it('sends the same Photon-Version as the nodes from the connection test', () => {
		expect(credential.test.request.headers).toEqual({ 'Photon-Version': API_VERSION });
	});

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

	it('only lets the Custom API URL be https, or http on localhost, so the token never travels in clear', () => {
		const accepted = (url: string) => HTTPS_URL.test(url) || LOCAL_HTTP_URL.test(url);
		for (const url of ['https://api.staging.photon.codes', 'http://localhost:3000', 'http://127.0.0.1', 'http://[::1]:8080']) {
			expect(accepted(url)).toBe(true);
		}
		for (const url of ['http://evil.example', 'http://localhost.evil.com', 'ftp://x', 'https://', 'http://127.0.0.1.evil.com']) {
			expect(accepted(url)).toBe(false);
		}
		// Both the discovery URL and the connection test apply these patterns, and fall back to a
		// host that can't resolve for anything else.
		for (const expression of [String(property('serverUrl')?.default), String(credential.test.request.baseURL)]) {
			expect(expression).toContain(String(HTTPS_URL));
			expect(expression).toContain(String(LOCAL_HTTP_URL));
			expect(expression).toContain('"https://custom-api-url-must-use-https.invalid"');
		}
	});

	it('declares the Photon API scopes', () => {
		const scope = String(property('scope')?.default).split(' ');
		expect(scope).toContain('project:write');
		expect(scope).toContain('platforms:write');
	});
});
