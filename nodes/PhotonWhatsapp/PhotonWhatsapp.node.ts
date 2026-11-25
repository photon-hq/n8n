import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { WHATSAPP } from '../shared/channels';
import { buildActionProperties } from '../shared/factory/actionProperties';
import { executeAction } from '../shared/factory/execute';
import { getProjects, makeGetLines } from '../shared/pickers';

export class PhotonWhatsapp implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'WhatsApp Business',
		name: 'photonWhatsapp',
		icon: 'file:whatsapp.svg',
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Send and receive WhatsApp Business messages through Photon. No Meta app to create, no expiring tokens, and one trigger for every channel.',
		defaults: { name: 'WhatsApp Business' },
		// The description an AI agent's tool starts from when Tool Description is "Set Manually".
		// With "Set Automatically" n8n uses the operation's action: see actionProperties.ts.
		usableAsTool: {
			replacements: {
				description:
					"Sends and reads WhatsApp Business text messages through Photon. To answer someone, reply in the conversation they wrote from, using its conversationId. To start a conversation, use a phone number in international format, such as +14155550123. WhatsApp only delivers messages sent within 24 hours of the contact's last message.",
			},
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonOAuth2Api', required: true }],
		properties: buildActionProperties([WHATSAPP], { multiChannel: false }),
	};

	methods = {
		loadOptions: {
			getProjects,
			getLines: makeGetLines(WHATSAPP.platform, WHATSAPP.emptyState),
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, [WHATSAPP]);
	}
}
