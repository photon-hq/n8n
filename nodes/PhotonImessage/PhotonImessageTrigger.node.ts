import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { IMESSAGE } from '../shared/channels';
import { buildTriggerProperties, handleWebhook, triggerWebhookMethods } from '../shared/factory/trigger';
import { getProjects, makeGetLines } from '../shared/pickers';

export class PhotonImessageTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'iMessage Trigger',
		name: 'photonImessageTrigger',
		icon: 'file:imessage.svg',
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when an iMessage arrives, is delivered or fails, through Photon',
		defaults: { name: 'iMessage Trigger' },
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
		properties: buildTriggerProperties([IMESSAGE], { multiChannel: false }),
	};

	methods = {
		loadOptions: {
			getProjects,
			getLines: makeGetLines(IMESSAGE.platform, IMESSAGE.emptyState),
		},
	};

	webhookMethods = triggerWebhookMethods;

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		return await handleWebhook(this, [IMESSAGE]);
	}
}
