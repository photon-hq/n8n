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
		icon: { light: 'file:imessage.svg', dark: 'file:imessage.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Send and receive iMessages through Photon',
		defaults: { name: 'iMessage' },
		// The Tool version of this node uses this description instead of the one above: it is the
		// tool's subtitle in the nodes panel, so it says what an agent can do (a tool can't receive).
		// It is not what the model sees: see the note above MESSAGE_OPERATIONS in actionProperties.ts.
		usableAsTool: {
			replacements: {
				description: 'Send and read iMessages through Photon',
			},
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonImessageOAuth2Api', required: true }],
		properties: buildActionProperties([IMESSAGE], { multiChannel: false }),
	};

	methods = {
		loadOptions: {
			getProjects,
			getLines: makeGetLines(IMESSAGE.platform, IMESSAGE.emptyState, { sharedLine: true }),
			getReplyLines: makeGetLines(IMESSAGE.platform, IMESSAGE.emptyState, {
				sharedLine: true,
				conversationLine: true,
			}),
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, [IMESSAGE]);
	}
}
