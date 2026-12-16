import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { ALL_CHANNELS } from '../shared/channels';
import { buildTriggerProperties, handleWebhook, makeTriggerWebhookMethods } from '../shared/factory/trigger';
import { getProjects, makeGetChannelLines } from '../shared/pickers';

export class PhotonMessagingTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Messaging (Photon) Trigger',
		name: 'photonMessagingTrigger',
		icon: 'file:../shared/photon.svg',
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description:
			'Starts the workflow when a message arrives on the iMessage, WhatsApp, SMS or Telegram lines you choose, through Photon',
		defaults: { name: 'Messaging (Photon) Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonOAuth2Api', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
				rawBody: true,
			},
		],
		properties: buildTriggerProperties(ALL_CHANNELS, { multiChannel: true }),
	};

	methods = {
		// The project's own lines on the chosen channel (shared lines can't be listened to here).
		loadOptions: { getProjects, getLines: makeGetChannelLines() },
	};

	webhookMethods = makeTriggerWebhookMethods(ALL_CHANNELS);

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		return await handleWebhook(this, ALL_CHANNELS);
	}
}
