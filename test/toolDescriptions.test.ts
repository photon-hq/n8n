import { NodeHelpers } from 'n8n-workflow';
import type { INode, INodeProperties, INodePropertyOptions, INodeType } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { PhotonImessage } from '../nodes/PhotonImessage/PhotonImessage.node';
import { PhotonMessaging } from '../nodes/PhotonMessaging/PhotonMessaging.node';
import { PhotonSms } from '../nodes/PhotonSms/PhotonSms.node';
import { PhotonTelegram } from '../nodes/PhotonTelegram/PhotonTelegram.node';
import { PhotonWhatsapp } from '../nodes/PhotonWhatsapp/PhotonWhatsapp.node';

const NODES: INodeType[] = [
	new PhotonImessage(),
	new PhotonSms(),
	new PhotonWhatsapp(),
	new PhotonTelegram(),
	new PhotonMessaging(),
];

/** Every resource and operation a node offers. */
function operations(nodeType: INodeType): Array<{ resource: string; operation: string }> {
	const { properties } = nodeType.description;
	const resources = (properties.find((property) => property.name === 'resource')?.options ??
		[]) as INodePropertyOptions[];
	return resources.flatMap(({ value: resource }) => {
		const operation = properties.find(
			(property: INodeProperties) =>
				property.name === 'operation' &&
				property.displayOptions?.show?.resource?.includes(resource),
		);
		return ((operation?.options ?? []) as INodePropertyOptions[]).map((option) => ({
			resource: String(resource),
			operation: String(option.value),
		}));
	});
}

/** The tool description n8n gives the model by default ("Set Automatically"). */
function toolDescription(nodeType: INodeType, resource: string, operation: string): string {
	const node: INode = {
		id: 'node-1',
		name: 'n',
		type: nodeType.description.name,
		typeVersion: 1,
		position: [0, 0],
		parameters: { resource, operation },
	};
	return NodeHelpers.getToolDescriptionForNode(node, nodeType);
}

describe.each(NODES.map((nodeType) => [nodeType.description.displayName, nodeType] as const))(
	'%s as an AI agent tool',
	(_name, nodeType) => {
		const { description } = nodeType;

		it('starts a manual tool description from a description written for the model', () => {
			expect(description.usableAsTool).toMatchObject({
				replacements: { description: expect.stringContaining('conversationId') },
			});
		});

		it.each(operations(nodeType))(
			'describes $resource $operation to the model, short enough for a tool name',
			({ resource, operation }) => {
				const text = toolDescription(nodeType, resource, operation);
				// n8n's default when no action is set would be "<operation> <resource> in ...".
				expect(text).not.toMatch(new RegExp(`^${operation} ${resource} in `));
				// n8n names the tool node after the same string; model APIs allow 64 characters,
				// and n8n appends a digit to repeated names.
				expect(
					NodeHelpers.makeNodeName({ resource, operation }, {
						...description,
						name: `${description.name}Tool`,
						outputs: ['ai_tool'],
					}).length,
				).toBeLessThanOrEqual(63);
			},
		);
	},
);

describe('tool descriptions per channel', () => {
	it('tells the model a Telegram bot can only reply', () => {
		expect(toolDescription(new PhotonTelegram(), 'message', 'send')).toBe(
			'Reply in a Telegram conversation in Telegram (Photon)',
		);
	});

	it('tells the model the other channels can also start conversations', () => {
		expect(toolDescription(new PhotonImessage(), 'message', 'send')).toBe(
			'Send or reply with an iMessage in iMessage',
		);
		expect(toolDescription(new PhotonWhatsapp(), 'message', 'send')).toBe(
			'Send or reply with a WhatsApp message in WhatsApp Business',
		);
		expect(toolDescription(new PhotonMessaging(), 'message', 'send')).toBe(
			'Send a message or reply in a conversation in Messaging (Photon)',
		);
	});

	it('says Edit and Delete work on messages the agent sent', () => {
		const telegram = new PhotonTelegram();
		expect(toolDescription(telegram, 'message', 'edit')).toMatch(/message you sent/);
		expect(toolDescription(telegram, 'message', 'delete')).toMatch(/message you sent/);
	});

	it('keeps the channel facts the model needs in the manual description', () => {
		const replacement = (nodeType: INodeType) =>
			(nodeType.description.usableAsTool as { replacements: { description: string } })
				.replacements.description;
		expect(replacement(new PhotonTelegram())).toMatch(/can only reply/);
		expect(replacement(new PhotonTelegram())).toMatch(/48 hours/);
		expect(replacement(new PhotonWhatsapp())).toMatch(/24 hours/);
		expect(replacement(new PhotonSms())).toMatch(/US phone number/);
		expect(replacement(new PhotonImessage())).toMatch(/email address/);
		for (const nodeType of NODES) {
			// Plain ASCII, like every other string in the node.
			expect(replacement(nodeType)).toMatch(/^[\x20-\x7e]+$/);
		}
	});
});
