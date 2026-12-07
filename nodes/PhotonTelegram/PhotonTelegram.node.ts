import { NodeConnectionTypes } from 'n8n-workflow';
import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { TELEGRAM } from '../shared/channels';
import { buildActionProperties } from '../shared/factory/actionProperties';
import { executeAction } from '../shared/factory/execute';
import { getProjects, makeGetLines } from '../shared/pickers';

export class PhotonTelegram implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Telegram (Photon)',
		name: 'photonTelegram',
		icon: { light: 'file:telegram.svg', dark: 'file:telegram.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Send and receive Telegram bot messages through Photon. No bot token in n8n, several workflows can share one bot, and one trigger covers Telegram, iMessage, WhatsApp and SMS.',
		defaults: { name: 'Telegram (Photon)' },
		// The Tool version of this node uses this description instead of the one above: it is the
		// tool's subtitle in the nodes panel, so it says what an agent can do (a tool can't receive).
		// It is not what the model sees: see the note above MESSAGE_OPERATIONS in actionProperties.ts.
		usableAsTool: {
			replacements: {
				description:
					'Reply to and read Telegram bot messages through Photon. Bots can only reply in private chats people started.',
			},
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonOAuth2Api', required: true }],
		properties: buildActionProperties([TELEGRAM], { multiChannel: false }),
	};

	methods = {
		loadOptions: {
			getProjects,
			getLines: makeGetLines(TELEGRAM.platform, TELEGRAM.emptyState),
			getReplyLines: makeGetLines(TELEGRAM.platform, TELEGRAM.emptyState, { conversationLine: true }),
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, [TELEGRAM]);
	}
}
