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
		icon: 'file:telegram.svg',
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Send and receive Telegram bot messages through Photon. No bot token in n8n, several workflows can share one bot, and one trigger covers Telegram, iMessage, WhatsApp and SMS.',
		defaults: { name: 'Telegram (Photon)' },
		// The description an AI agent's tool starts from when Tool Description is "Set Manually".
		// With "Set Automatically" n8n uses the operation's action: see actionProperties.ts.
		usableAsTool: {
			replacements: {
				description:
					"Sends and reads Telegram messages from a bot through Photon. The bot can only reply: use the conversationId of a private chat someone started with the bot. Edit and Delete take the messageId of a message the bot sent. Telegram can't delete messages older than 48 hours.",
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
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, [TELEGRAM]);
	}
}
