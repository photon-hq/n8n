import type { ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

// Values are inlined because credential files must not import node code.
// Keep them in sync with nodes/shared/constants.ts.
const AUTH_URL = {
	production: 'https://auth.photon.codes/oauth2/authorize',
	staging: 'https://valuable-sunset-13-staging.authkit.app/oauth2/authorize',
};
const TOKEN_URL = {
	production: 'https://auth.photon.codes/oauth2/token',
	staging: 'https://valuable-sunset-13-staging.authkit.app/oauth2/token',
};
const API_URL = {
	production: 'https://api.photon.codes',
	staging: 'https://api.staging.photon.codes',
};
const SCOPES =
	'openid offline_access organization:read organization:read_projects project:read project:write platforms:read platforms:write';

/**
 * Photon account, connected with OAuth.
 *
 * TODO(ENG-6314): once Photon's OAuth server (Hydra) gives self-registered clients
 * Photon API scopes, set `dynamicClientRegistration = true`, add a hidden `serverUrl`
 * property, and hide the client ID and secret so users only click Connect.
 * Until then the user enters the ID and secret of an OAuth client registered with Photon.
 */
export class PhotonOAuth2Api implements ICredentialType {
	name = 'photonOAuth2Api';

	extends = ['oAuth2Api'];

	displayName = 'Photon OAuth2 API';

	icon = 'file:../nodes/shared/photon.svg' as const;

	documentationUrl = 'https://docs.photon.codes/integrations/n8n';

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
