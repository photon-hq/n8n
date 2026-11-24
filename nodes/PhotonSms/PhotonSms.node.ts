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
		icon: 'file:sms.svg',
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Send and receive SMS and MMS through Photon',
		defaults: { name: 'SMS' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'photonOAuth2Api', required: true }],
		properties: buildActionProperties([SMS], { multiChannel: false }),
	};

	methods = {
		loadOptions: {
			getProjects,
			getLines: makeGetLines(SMS.platform, SMS.emptyState),
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeAction(this, [SMS]);
	}
}
