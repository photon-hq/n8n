import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { TELEGRAM } from '../shared/channels';
import { buildTriggerProperties, handleWebhook, makeTriggerWebhookMethods } from '../shared/factory/trigger';
import { getProjects, makeGetLines } from '../shared/pickers';

export class PhotonTelegramTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Telegram (Photon) Trigger',
		name: 'photonTelegramTrigger',
		icon: { light: 'file:telegram.svg', dark: 'file:telegram.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description:
			'Starts the workflow when your Telegram bot gets a message, or a message it sent is delivered or fails, through Photon',
		defaults: { name: 'Telegram (Photon) Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonTelegramOAuth2Api', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
				rawBody: true,
			},
		],
		properties: buildTriggerProperties([TELEGRAM], { multiChannel: false }),
	};

	methods = {
		loadOptions: {
			getProjects,
			getLines: makeGetLines(TELEGRAM.platform, TELEGRAM.emptyState),
		},
	};

	webhookMethods = makeTriggerWebhookMethods([TELEGRAM]);

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		return await handleWebhook(this, [TELEGRAM]);
	}
}
