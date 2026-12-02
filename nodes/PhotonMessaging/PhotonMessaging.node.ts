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

async function linesOfChannel(
	ctx: ILoadOptionsFunctions,
	conversationLine: boolean,
): Promise<INodePropertyOptions[]> {
	const platform = ctx.getCurrentNodeParameter('channel') as string;
	const channel = channelFor(platform);
	if (!channel) {
		// A reply uses the conversation's channel, so its automatic line needs no channel.
		if (conversationLine) {
			return [
				{
					name: 'Line in the Conversation (Automatic)',
					value: '',
					description: 'For This Conversation: reply from the line the conversation is with',
				},
			];
		}
		throw new NodeOperationError(ctx.getNode(), 'Choose a channel first.');
	}
	return await makeGetLines(channel.platform, channel.emptyState, {
		sharedLine: Boolean(channel.assignmentsSegment),
		conversationLine,
	}).call(ctx);
}

/** From for Contact and Group: the chosen channel's lines. */
async function getLines(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	return await linesOfChannel(this, false);
}

/** From for This Conversation: the conversation's own line first, then the chosen channel's lines. */
async function getReplyLines(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	return await linesOfChannel(this, true);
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

	methods = { loadOptions: { getProjects, getLines, getReplyLines } };

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, ALL_CHANNELS);
	}
}
