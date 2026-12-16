import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { IMESSAGE } from '../shared/channels';
import { buildTriggerProperties, handleWebhook, makeTriggerWebhookMethods } from '../shared/factory/trigger';
import { getProjects, makeGetLines } from '../shared/pickers';

export class PhotonImessageTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'iMessage Trigger',
		name: 'photonImessageTrigger',
		icon: { light: 'file:imessage.svg', dark: 'file:imessage.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when an iMessage arrives, is delivered or fails, through Photon',
		defaults: { name: 'iMessage Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonImessageOAuth2Api', required: true }],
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
			// Shared lines are not listed, so a shared-line-only project has nothing to pick here.
			getLines: makeGetLines(IMESSAGE.platform, IMESSAGE.emptyState, { allowEmpty: true }),
		},
	};

	webhookMethods = makeTriggerWebhookMethods([IMESSAGE]);

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		return await handleWebhook(this, [IMESSAGE]);
	}
}
