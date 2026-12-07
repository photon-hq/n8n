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
		icon: { light: 'file:sms.svg', dark: 'file:sms.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Send and receive SMS and MMS through Photon. One account and one trigger for SMS, iMessage, WhatsApp and Telegram, so a failed iMessage can fall back to SMS.',
		defaults: { name: 'SMS' },
		// The Tool version of this node uses this description instead of the one above: it is the
		// tool's subtitle in the nodes panel, so it says what an agent can do (a tool can't receive).
		// It is not what the model sees: see the note above MESSAGE_OPERATIONS in actionProperties.ts.
		usableAsTool: {
			replacements: {
				description: 'Send and read SMS and MMS through Photon',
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
			getReplyLines: makeGetLines(SMS.platform, SMS.emptyState, { conversationLine: true }),
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, [SMS]);
	}
}
