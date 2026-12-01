// package.json is part of the TypeScript program (tsconfig "include"), so the build emits it as
// dist/package.json and this import resolves there in the published package too. Reading the
// version from it keeps the User-Agent in step with every release.
import packageJson from '../../package.json';

export const PACKAGE_NAME = 'n8n-nodes-photon';
export const PACKAGE_VERSION: string = packageJson.version;
export const USER_AGENT = `${PACKAGE_NAME}/${PACKAGE_VERSION}`;

export const CREDENTIAL_NAME = 'photonOAuth2Api';

/** Webhook payload version every trigger subscribes with. */
export const API_VERSION = '2026-07-01';

/** Photon's API, used when the credential has no Custom API URL. */
export const DEFAULT_API_BASE_URL = 'https://api.photon.codes';

export const OAUTH_SCOPES = [
	'openid',
	'offline_access',
	'organization:read',
	'organization:read_projects',
	'project:read',
	'project:write',
	'platforms:read',
	'platforms:write',
];
