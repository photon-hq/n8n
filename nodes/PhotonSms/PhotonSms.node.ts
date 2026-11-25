import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { SMS } from '../shared/channels';
import { buildActionProperties } from '../shared/factory/actionProperties';
import { executeAction } from '../shared/factory/execute';
import { getProjects, makeGetLines } from '../shared/pickers';

export class PhotonSms implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'SMS',
		name: 'photonSms',
		icon: 'file:sms.svg',
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Send and receive SMS and MMS through Photon. One account and one trigger for SMS, iMessage, WhatsApp and Telegram, so a failed iMessage can fall back to SMS.',
		defaults: { name: 'SMS' },
		// The description an AI agent's tool starts from when Tool Description is "Set Manually".
		// With "Set Automatically" n8n uses the operation's action: see actionProperties.ts.
		usableAsTool: {
			replacements: {
				description:
					'Sends and reads SMS and MMS through Photon. To answer someone, reply in the conversation they wrote from, using its conversationId. To start a conversation, use a US phone number in international format, such as +14155550123.',
			},
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonOAuth2Api', required: true }],
		properties: buildActionProperties([SMS], { multiChannel: false }),
	};

	methods = {
		loadOptions: {
			getProjects,
			getLines: makeGetLines(SMS.platform, SMS.emptyState),
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, [SMS]);
	}
}
