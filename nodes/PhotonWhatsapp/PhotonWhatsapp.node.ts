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
		icon: { light: 'file:whatsapp.svg', dark: 'file:whatsapp.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Send and receive WhatsApp Business messages through Photon. No Meta app to create, no expiring tokens, and one trigger for every channel.',
		defaults: { name: 'WhatsApp Business' },
		// The Tool version of this node uses this description instead of the one above: it is the
		// tool's subtitle in the nodes panel, so it says what an agent can do (a tool can't receive).
		// It is not what the model sees: see the note above MESSAGE_OPERATIONS in actionProperties.ts.
		usableAsTool: {
			replacements: {
				description:
					"Send and read WhatsApp Business text messages through Photon. Sends work within 24 hours of the contact's last message.",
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
			getReplyLines: makeGetLines(WHATSAPP.platform, WHATSAPP.emptyState, { conversationLine: true }),
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, [WHATSAPP]);
	}
}
