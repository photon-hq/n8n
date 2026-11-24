export const PACKAGE_NAME = 'n8n-nodes-photon';
export const PACKAGE_VERSION = '0.1.0';
export const USER_AGENT = `${PACKAGE_NAME}/${PACKAGE_VERSION}`;

export const CREDENTIAL_NAME = 'photonOAuth2Api';

/** Webhook payload version every trigger subscribes with. */
export const API_VERSION = '2026-07-01';

export type PhotonEnvironment = 'production' | 'staging';

export const ENVIRONMENTS: Record<
	PhotonEnvironment,
	{ apiBaseUrl: string; authUrl: string; tokenUrl: string; dashboardUrl: string }
> = {
	production: {
		apiBaseUrl: 'https://api.photon.codes',
		authUrl: 'https://auth.photon.codes/oauth2/authorize',
		tokenUrl: 'https://auth.photon.codes/oauth2/token',
		dashboardUrl: 'https://app.photon.codes',
	},
	staging: {
		apiBaseUrl: 'https://api.staging.photon.codes',
		authUrl: 'https://valuable-sunset-13-staging.authkit.app/oauth2/authorize',
		tokenUrl: 'https://valuable-sunset-13-staging.authkit.app/oauth2/token',
		dashboardUrl: 'https://app.staging.photon.codes',
	},
};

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
