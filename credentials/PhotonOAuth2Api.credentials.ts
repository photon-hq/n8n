import type { ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

// Values are inlined because credential files must not import node code.
// Keep them in sync with nodes/shared/constants.ts.
const AUTH_URL = {
	production: 'https://oauth.photon.codes/oauth2/auth',
	staging: 'https://oauth.staging.photon.codes/oauth2/auth',
};
const TOKEN_URL = {
	production: 'https://oauth.photon.codes/oauth2/token',
	staging: 'https://oauth.staging.photon.codes/oauth2/token',
};
const API_URL = {
	production: 'https://api.photon.codes',
	staging: 'https://api.staging.photon.codes',
};
const SCOPES =
	'openid offline_access organization:read organization:read_projects project:read project:write platforms:read platforms:write';

/**
 * Photon account, connected with OAuth and dynamic client registration: the user picks an
 * environment and clicks Connect, with no client ID or secret.
 *
 * `serverUrl` is the API URL, not the OAuth host. n8n reads the API's protected-resource
 * metadata, finds the authorization server there, registers a client with it, and sends
 * `resource=<API URL>`, the audience Photon's consent page accepts. Production starts working
 * once api.photon.codes names oauth.photon.codes in that metadata (Hydra cutover, ENG-6455),
 * with no code change here.
 *
 * `authUrl` and `accessTokenUrl` are fallbacks: registration overwrites them.
 */
export class PhotonOAuth2Api implements ICredentialType {
	name = 'photonOAuth2Api';

	extends = ['oAuth2Api'];

	displayName = 'Photon OAuth2 API';

	icon = 'file:../nodes/shared/photon.svg' as const;

	documentationUrl = 'https://photon.codes/docs/beta/integrations/n8n';

	dynamicClientRegistration = true;

	properties: INodeProperties[] = [
		{
			displayName: 'Environment',
			name: 'environment',
			type: 'options',
			options: [
				{ name: 'Production', value: 'production' },
				{ name: 'Staging', value: 'staging' },
			],
			default: 'production',
		},
		{
			displayName: 'Use Dynamic Client Registration',
			name: 'useDynamicClientRegistration',
			type: 'hidden',
			default: true,
		},
		{
			displayName: 'Server URL',
			name: 'serverUrl',
			type: 'hidden',
			default: `={{$self["environment"] === "staging" ? "${API_URL.staging}" : "${API_URL.production}"}}`,
		},
		{
			displayName: 'Grant Type',
			name: 'grantType',
			type: 'hidden',
			default: 'pkce',
		},
		{
			displayName: 'Authorization URL',
			name: 'authUrl',
			type: 'hidden',
			default: `={{$self["environment"] === "staging" ? "${AUTH_URL.staging}" : "${AUTH_URL.production}"}}`,
		},
		{
			displayName: 'Access Token URL',
			name: 'accessTokenUrl',
			type: 'hidden',
			default: `={{$self["environment"] === "staging" ? "${TOKEN_URL.staging}" : "${TOKEN_URL.production}"}}`,
		},
		{
			displayName: 'Scope',
			name: 'scope',
			type: 'hidden',
			default: SCOPES,
		},
		{
			displayName: 'Auth URI Query Parameters',
			name: 'authQueryParameters',
			type: 'hidden',
			default: '',
		},
		{
			displayName: 'Authentication',
			name: 'authentication',
			type: 'hidden',
			default: 'body',
		},
	];

	test: ICredentialTestRequest = {
		request: {
			baseURL: `={{$credentials.environment === "staging" ? "${API_URL.staging}" : "${API_URL.production}"}}`,
			url: '/v1/organizations/current',
		},
	};
}
