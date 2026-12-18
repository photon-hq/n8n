import type { ICredentialTestRequest, INodeProperties } from 'n8n-workflow';

// API_URL must equal DEFAULT_API_BASE_URL and API_VERSION must equal API_VERSION in constants.ts
// (test/credential.test.ts checks both).
const API_URL = 'https://api.photon.codes';
/** Sent as Photon-Version by the connection test, which doesn't go through transport.ts. */
const API_VERSION = '2026-07-01';
const AUTH_URL = 'https://oauth.photon.codes/oauth2/auth';
const TOKEN_URL = 'https://oauth.photon.codes/oauth2/token';
const SCOPES =
	'openid offline_access organization:read organization:read_projects project:read project:write platforms:read platforms:write';

/**
 * Stands in for a Custom API URL that isn't https (or http on localhost). The `.invalid` top-level
 * domain never resolves (RFC 2606), so neither registration nor the connection test can send the
 * token anywhere, and the DNS error names the problem.
 */
const INVALID_API_URL = 'https://custom-api-url-must-use-https.invalid';

/**
 * The API URL from the credential, as an n8n expression over `source` ($self or $credentials):
 * Photon when "Use Custom API URL" is off or the URL is empty; otherwise the Custom API URL,
 * trimmed and without trailing slashes, if it is https, or http on localhost, 127.0.0.1 or [::1]
 * (the same rule as apiBaseUrl in nodes/shared/transport.ts); anything else gives INVALID_API_URL.
 */
/** A Custom API URL the credential accepts: https, with a host. */
export const HTTPS_URL = /^https:\/\/[^\s/?#]+/i;
/** Or http on this machine, for a local Photon API. Same rule as apiBaseUrl in the nodes. */
export const LOCAL_HTTP_URL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

const apiUrlExpression = (source: string) => {
	const url = String.raw`String((${source}["useCustomApiUrl"] && ${source}["customApiUrl"]) || "").trim().replace(/\/+$/, "")`;
	const allowed = `(${String(HTTPS_URL)}.test(${url}) || ${String(LOCAL_HTTP_URL)}.test(${url}))`;
	return `={{ !${url} ? "${API_URL}" : ${allowed} ? ${url} : "${INVALID_API_URL}" }}`;
};

/**
 * The shared definition of every package's Photon credential (each package has a small credential
 * class of its own, because n8n refuses two installed packages that declare the same credential
 * type). Photon account, connected with OAuth and dynamic client registration: the user clicks Connect,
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
export const PHOTON_OAUTH2_EXTENDS = ['oAuth2Api'];

export const photonOAuth2Properties: INodeProperties[] = [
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
		description: `The https address of the Photon API to connect to. Leave empty to use ${API_URL}.`,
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

export const photonOAuth2Test: ICredentialTestRequest = {
	request: {
		baseURL: apiUrlExpression('$credentials'),
		url: '/v1/organizations/current',
		headers: { 'Photon-Version': API_VERSION },
	},
};
