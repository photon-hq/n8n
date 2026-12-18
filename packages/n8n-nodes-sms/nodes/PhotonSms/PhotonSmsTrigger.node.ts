import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { SMS } from '../shared/channels';
import { buildTriggerProperties, handleWebhook, makeTriggerWebhookMethods } from '../shared/factory/trigger';
import { getProjects, makeGetLines } from '../shared/pickers';

export class PhotonSmsTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'SMS Trigger',
		name: 'photonSmsTrigger',
		icon: { light: 'file:sms.svg', dark: 'file:sms.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when an SMS or MMS arrives, is delivered or fails, through Photon',
		defaults: { name: 'SMS Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonSmsOAuth2Api', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
				rawBody: true,
			},
		],
		properties: buildTriggerProperties([SMS], { multiChannel: false }),
	};

	methods = {
		loadOptions: {
			getProjects,
			getLines: makeGetLines(SMS.platform, SMS.emptyState),
		},
	};

	webhookMethods = makeTriggerWebhookMethods([SMS]);

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		return await handleWebhook(this, [SMS]);
	}
}
