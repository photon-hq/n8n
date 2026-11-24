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
		description: 'Send and receive Telegram bot messages through Photon',
		defaults: { name: 'Telegram (Photon)' },
		usableAsTool: true,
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
