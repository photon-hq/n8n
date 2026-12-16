import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { WHATSAPP } from '../shared/channels';
import { buildTriggerProperties, handleWebhook, makeTriggerWebhookMethods } from '../shared/factory/trigger';
import { getProjects, makeGetLines } from '../shared/pickers';

export class PhotonWhatsappTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'WhatsApp Business Trigger',
		name: 'photonWhatsappTrigger',
		icon: { light: 'file:whatsapp.svg', dark: 'file:whatsapp.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description:
			'Starts the workflow when a WhatsApp Business message arrives, is delivered or fails, through Photon',
		defaults: { name: 'WhatsApp Business Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonWhatsappOAuth2Api', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
				rawBody: true,
			},
		],
		properties: buildTriggerProperties([WHATSAPP], { multiChannel: false }),
	};

	methods = {
		loadOptions: {
			getProjects,
			getLines: makeGetLines(WHATSAPP.platform, WHATSAPP.emptyState),
		},
	};

	webhookMethods = makeTriggerWebhookMethods([WHATSAPP]);

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		return await handleWebhook(this, [WHATSAPP]);
	}
}
