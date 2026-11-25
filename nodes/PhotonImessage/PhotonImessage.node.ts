import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { IMESSAGE } from '../shared/channels';
import { buildActionProperties } from '../shared/factory/actionProperties';
import { executeAction } from '../shared/factory/execute';
import { getProjects, makeGetLines } from '../shared/pickers';

export class PhotonImessage implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'iMessage',
		name: 'photonImessage',
		icon: 'file:imessage.svg',
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Send and receive iMessages through Photon',
		defaults: { name: 'iMessage' },
		// The description an AI agent's tool starts from when Tool Description is "Set Manually".
		// With "Set Automatically" n8n uses the operation's action: see actionProperties.ts.
		usableAsTool: {
			replacements: {
				description:
					'Sends and reads iMessages through Photon. To answer someone, reply in the conversation they wrote from, using its conversationId. To start a conversation, use a phone number in international format, such as +14155550123, or an email address.',
			},
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonOAuth2Api', required: true }],
		properties: buildActionProperties([IMESSAGE], { multiChannel: false }),
	};

	methods = {
		loadOptions: {
			getProjects,
			getLines: makeGetLines(IMESSAGE.platform, IMESSAGE.emptyState, { sharedLine: true }),
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, [IMESSAGE]);
	}
}
