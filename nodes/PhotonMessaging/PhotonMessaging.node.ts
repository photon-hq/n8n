import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import type {
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { ALL_CHANNELS, channelFor } from '../shared/channels';
import { buildActionProperties } from '../shared/factory/actionProperties';
import { executeAction } from '../shared/factory/execute';
import { getProjects, makeGetLines } from '../shared/pickers';

async function getLines(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const platform = this.getCurrentNodeParameter('channel') as string;
	const channel = channelFor(platform);
	if (!channel) {
		throw new NodeOperationError(this.getNode(), 'Choose a channel first.');
	}
	return await makeGetLines(channel.platform, channel.emptyState, {
		sharedLine: Boolean(channel.assignmentsSegment),
	}).call(this);
}

export class PhotonMessaging implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Messaging (Photon)',
		name: 'photonMessaging',
		icon: 'file:../shared/photon.svg',
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["channel"]}}',
		description:
			'Send and receive iMessage, WhatsApp, SMS and Telegram messages from one node through Photon',
		defaults: { name: 'Messaging (Photon)' },
		// The description an AI agent's tool starts from when Tool Description is "Set Manually".
		// With "Set Automatically" n8n uses the operation's action: see actionProperties.ts.
		usableAsTool: {
			replacements: {
				description:
					"Sends and reads messages on iMessage, WhatsApp Business, SMS or Telegram through Photon. To answer someone, reply in the conversation they wrote from, using its conversationId: the reply goes out on that conversation's channel. To start a conversation, choose the channel and use a phone number in international format, such as +14155550123.",
			},
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonOAuth2Api', required: true }],
		properties: buildActionProperties(
			ALL_CHANNELS.map((channel) => ({
				...channel,
				operations: channel.operations.filter((op) =>
					['message.send', 'message.get', 'message.getAll'].includes(op),
				),
			})),
			{ multiChannel: true },
		),
	};

	methods = { loadOptions: { getProjects, getLines } };

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, ALL_CHANNELS);
	}
}
