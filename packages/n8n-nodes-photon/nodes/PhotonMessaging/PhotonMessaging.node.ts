import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { ALL_CHANNELS } from '../shared/channels';
import { buildActionProperties } from '../shared/factory/actionProperties';
import { executeAction } from '../shared/factory/execute';
import { getProjects, makeGetChannelLines } from '../shared/pickers';

export class PhotonMessaging implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Messaging (Photon)',
		name: 'photonMessaging',
		icon: 'file:photon.svg',
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["channel"]}}',
		description:
			'Send and receive iMessage, WhatsApp, SMS and Telegram messages from one node through Photon',
		defaults: { name: 'Messaging (Photon)' },
		// The Tool version of this node uses this description instead of the one above: it is the
		// tool's subtitle in the nodes panel, so it says what an agent can do (a tool can't receive).
		// It is not what the model sees: see the note above MESSAGE_OPERATIONS in actionProperties.ts.
		usableAsTool: {
			replacements: {
				description: 'Send and read iMessage, WhatsApp, SMS and Telegram messages through Photon',
			},
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonOAuth2Api', required: true }],
		properties: buildActionProperties(
			ALL_CHANNELS.map((channel) => ({
				...channel,
				operations: channel.operations.filter((op) =>
					[
						'message.send',
						'message.get',
						'message.getAll',
						'contact.find',
						'conversation.find',
					].includes(op),
				),
			})),
			{ multiChannel: true },
		),
	};

	methods = {
		loadOptions: {
			getProjects,
			// From for Contact and Group: the chosen channel's lines.
			getLines: makeGetChannelLines({ sharedLine: true }),
			// From for This Conversation: the conversation's own line first, then the channel's lines.
			getReplyLines: makeGetChannelLines({ sharedLine: true, conversationLine: true }),
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, ALL_CHANNELS);
	}
}
