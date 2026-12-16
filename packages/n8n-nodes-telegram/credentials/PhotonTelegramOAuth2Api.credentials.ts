import type { ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';
import {
	PHOTON_OAUTH2_EXTENDS,
	photonOAuth2Properties,
	photonOAuth2Test,
} from '../nodes/shared/oauth2Credential';

/**
 * Photon account, connected with OAuth. The definition is shared by every Photon package
 * (nodes/shared/oauth2Credential.ts); each package declares it under a name of its own, because
 * n8n refuses to install two packages that declare the same credential type. Keep the name in step
 * with CREDENTIAL_NAMES in nodes/shared/constants.ts.
 */
export class PhotonTelegramOAuth2Api implements ICredentialType {
	name = 'photonTelegramOAuth2Api';

	extends = PHOTON_OAUTH2_EXTENDS;

	displayName = 'Photon (Telegram) OAuth2 API';

	icon = 'file:../nodes/shared/photon.svg' as const;

	documentationUrl = 'https://photon.codes/docs/beta/integrations/n8n';

	properties: INodeProperties[] = photonOAuth2Properties;

	test: ICredentialTestRequest = photonOAuth2Test;
}
