import type { ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

// Values are inlined because credential files must not import node code. API_URL must equal
// DEFAULT_API_BASE_URL in nodes/shared/constants.ts (test/credential.test.ts checks it).
const API_URL = 'https://api.photon.codes';
const AUTH_URL = 'https://oauth.photon.codes/oauth2/auth';
const TOKEN_URL = 'https://oauth.photon.codes/oauth2/token';
const SCOPES =
	'openid offline_access organization:read organization:read_projects project:read project:write platforms:read platforms:write';

/**
 * The API URL from the credential: the Custom API URL when "Use Custom API URL" is on (trimmed,
 * no trailing slash), else Photon.
 */
const apiUrlExpression = (source: string) =>
	`={{ (String((${source}["useCustomApiUrl"] && ${source}["customApiUrl"]) || "").trim() || "${API_URL}").replace(/\\/+$/, "") }}`;

/**
 * Photon account, connected with OAuth and dynamic client registration: the user clicks Connect,
 * with no client ID or secret.
 *
 * `serverUrl` is the API URL, not the OAuth host: Photon by default, or the Custom API URL behind
 * the "Use Custom API URL" toggle. n8n reads that API's protected-resource metadata, finds the
 * authorization server there, registers a client with it, and sends `resource=<API URL>`, the
 * audience Photon's consent page accepts. So a custom API URL needs no OAuth settings of its own.
 *
 * `authUrl` and `accessTokenUrl` are fallbacks: registration overwrites them.
 *
 * Dynamic client registration is the only way to connect, without the editor's
 * "Automatic (recommended)" / "Custom OAuth2" picker:
 * - The type does not set `dynamicClientRegistration`. The editor offers that picker for types that
 *   set it, and "Custom OAuth2" would let users bring their own client.
 * - n8n's OAuth flow registers a client when the credential's `useDynamicClientRegistration` value
 *   is true. Here it is a hidden field, and without the type flag n8n always resolves a hidden
 *   OAuth field to its default, so it is true for every Photon credential.
 * - `clientId` and `clientSecret` (inherited from oAuth2Api) are hidden, so they can't be filled
 *   in by hand. Registration stores its own.
 */
export class PhotonOAuth2Api implements ICredentialType {
	name = 'photonOAuth2Api';

	extends = ['oAuth2Api'];

	displayName = 'Photon OAuth2 API';

	icon = 'file:../nodes/shared/photon.svg' as const;

	documentationUrl = 'https://photon.codes/docs/beta/integrations/n8n';

	properties: INodeProperties[] = [
		{
			displayName: 'Use Custom API URL',
			name: 'useCustomApiUrl',
			type: 'boolean',
			default: false,
			description: `Whether to connect to a Photon API other than ${API_URL}. Turn this on only if Photon gave you another API address.`,
		},
		{
			displayName: 'Custom API URL',
			name: 'customApiUrl',
			type: 'string',
			default: '',
			// Not required: n8n hides Connect until every required field is filled. Empty means Photon.
			placeholder: API_URL,
			description: `The address of the Photon API to connect to. Leave empty to use ${API_URL}.`,
			displayOptions: { show: { useCustomApiUrl: [true] } },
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
			default: apiUrlExpression('$self'),
		},
		{
			displayName: 'Client ID',
			name: 'clientId',
			type: 'hidden',
			default: '',
		},
		{
			displayName: 'Client Secret',
			name: 'clientSecret',
			type: 'hidden',
			typeOptions: { password: true },
			default: '',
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
			default: AUTH_URL,
		},
		{
			displayName: 'Access Token URL',
			name: 'accessTokenUrl',
			type: 'hidden',
			default: TOKEN_URL,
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
			baseURL: apiUrlExpression('$credentials'),
			url: '/v1/organizations/current',
		},
	};
}
