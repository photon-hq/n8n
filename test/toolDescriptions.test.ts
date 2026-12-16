/* eslint-disable @n8n/community-nodes/no-restricted-imports, @n8n/community-nodes/no-restricted-globals --
 * Reads README.md to check the suggested tool descriptions. This test is not published.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NodeHelpers } from 'n8n-workflow';
import type { INode, INodeProperties, INodePropertyOptions, INodeType } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { ALL_CHANNELS } from '../shared/nodes/shared/channels';
import { PhotonImessage } from '../packages/n8n-nodes-imessage/nodes/PhotonImessage/PhotonImessage.node';
import { PhotonMessaging } from '../packages/n8n-nodes-photon/nodes/PhotonMessaging/PhotonMessaging.node';
import { PhotonSms } from '../packages/n8n-nodes-sms/nodes/PhotonSms/PhotonSms.node';
import { PhotonTelegram } from '../packages/n8n-nodes-telegram/nodes/PhotonTelegram/PhotonTelegram.node';
import { PhotonWhatsapp } from '../packages/n8n-nodes-whatsapp/nodes/PhotonWhatsapp/PhotonWhatsapp.node';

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

		it('gives the Tool version a nodes-panel description about sending and reading', () => {
			const replacement = (description.usableAsTool as { replacements: { description: string } })
				.replacements.description;
			// A tool can't receive messages: that is the trigger's job.
			expect(replacement).not.toMatch(/receive/i);
			expect(replacement).toMatch(/read/);
			expect(replacement).toMatch(/^[\x20-\x7e]+$/);
		});

		it('starts Set Manually from the action text, not from the node description', () => {
			// What n8n's createAiTools and convertNodeToAiTool make of the node.
			const tool = {
				...description,
				...(description.usableAsTool as { replacements: object }).replacements,
				name: `${description.name}Tool`,
				outputs: ['ai_tool'],
			} as typeof description;
			const [{ resource, operation }] = operations(nodeType);
			const defaults = { resource, operation, toolDescription: tool.description };
			expect(
				NodeHelpers.getUpdatedToolDescription(
					tool,
					{ ...defaults, descriptionType: 'manual' },
					{ ...defaults, descriptionType: 'auto' },
				),
			).toBe(toolDescription(nodeType, resource, operation));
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

	it("suggests manual descriptions with the channel facts in the packages' READMEs", () => {
		const packages = join(__dirname, '..', 'packages');
		const readme = readdirSync(packages)
			.map((name) => readFileSync(join(packages, name, 'README.md'), 'utf8'))
			.join('\n');
		const suggested = (tool: string) =>
			readme
				.split('\n')
				.filter((line) => line.startsWith(`| **${tool} Tool**`))
				.join('\n');
		expect(suggested('Telegram (Photon)')).toMatch(/can only reply/);
		expect(suggested('Telegram (Photon)')).toMatch(/48 hours/);
		expect(suggested('WhatsApp Business')).toMatch(/24 hours/);
		expect(suggested('SMS')).toMatch(/US phone number/);
		expect(suggested('iMessage')).toMatch(/shared line can only reply/);
		const messaging = suggested('Messaging (Photon)');
		expect(messaging).toMatch(/24 hours/);
		expect(messaging).toMatch(/Telegram can only reply/);
		expect(messaging).toMatch(/shared line can only reply/);
		// Every channel that can start a conversation is named by its Channel value.
		for (const channel of ALL_CHANNELS.filter((each) => each.startsConversations !== false)) {
			expect(messaging).toContain(channel.platform);
		}
	});
});
