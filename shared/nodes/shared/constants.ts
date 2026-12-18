// package.json is part of the TypeScript program (tsconfig "include"), so the build emits it as
// dist/package.json and this import resolves there in the published package too. Reading the
// name and version from it keeps the User-Agent in step with every release, and names the package
// that sent the request (this file is copied into every package by scripts/sync-shared.mjs).
import packageJson from '../../package.json';

export const PACKAGE_NAME: string = packageJson.name;
export const PACKAGE_VERSION: string = packageJson.version;
// A User-Agent product can't contain "@" or "/", so the scope joins the name with a dash:
// @photon-ai/n8n-nodes-sms 1.0.0 sends photon-ai-n8n-nodes-sms/1.0.0.
export const USER_AGENT = `${PACKAGE_NAME.replace(/^@/, '').replace('/', '-')}/${PACKAGE_VERSION}`;

/**
 * The credential type each package declares (credentials/*.credentials.ts in it). n8n refuses two
 * installed packages that declare the same credential type, so every package has its own. The shared
 * code reads the name of the package it was copied into; tests load shared/ with its own
 * package.json, which has no entry here, so they get the name @photon-ai/n8n-nodes-photon declares.
 */
export const CREDENTIAL_NAMES: Record<string, string> = {
	'@photon-ai/n8n-nodes-photon': 'photonOAuth2Api',
	'@photon-ai/n8n-nodes-imessage': 'photonImessageOAuth2Api',
	'@photon-ai/n8n-nodes-whatsapp': 'photonWhatsappOAuth2Api',
	'@photon-ai/n8n-nodes-sms': 'photonSmsOAuth2Api',
	'@photon-ai/n8n-nodes-telegram': 'photonTelegramOAuth2Api',
};

// The shared stub (tests) is the only package allowed to fall back. Any other unknown name is a
// renamed or new package that forgot its entry above, so fail at load rather than call the wrong credential.
function resolveCredentialName(): string {
	const name = CREDENTIAL_NAMES[PACKAGE_NAME];
	if (name) return name;
	if (PACKAGE_NAME === 'n8n-nodes-photon-shared') return 'photonOAuth2Api';
	throw new Error(`No credential type is registered for package "${PACKAGE_NAME}". Add it to CREDENTIAL_NAMES in constants.ts.`);
}

export const CREDENTIAL_NAME: string = resolveCredentialName();

/**
 * The Photon API version (date) these packages are written against. Sent as the Photon-Version header
 * on every request (transport.ts, and inlined in the credential test in oauth2Credential.ts) and used
 * as the webhook payload version every trigger subscribes with.
 */
export const API_VERSION = '2026-07-01';

/** Header that pins the API version. Photon rejects requests without it (400 INVALID_API_VERSION). */
export const API_VERSION_HEADER = 'Photon-Version';

/** Photon's API, used when the credential has no Custom API URL. */
export const DEFAULT_API_BASE_URL = 'https://api.photon.codes';
