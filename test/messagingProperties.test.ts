import { NodeHelpers } from 'n8n-workflow';
import type { INodeParameters, INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { PhotonMessaging } from '../packages/n8n-nodes-photon/nodes/PhotonMessaging/PhotonMessaging.node';

/**
 * Messaging (Photon) offers, for each channel, only what that channel supports once the channel
 * is known (Send To Contact or Group). These tests run n8n's own display rules over the node's
 * properties, the way the editor and the workflow runner do.
 */
const description = new PhotonMessaging().description;
const { properties } = description;
const node = { typeVersion: 1 };

/** Parameter values as the editor holds them: defaults filled in, then `values`. */
function withDefaults(values: INodeParameters): INodeParameters {
	return NodeHelpers.getNodeParameters(
		properties,
		{ resource: 'message', operation: 'send', project: 'pho_prj_1', ...values },
		true,
		false,
		node,
		description,
	) as INodeParameters;
}

/** The copies of a property the editor shows for these values. */
function shown(name: string, values: INodeParameters): INodeProperties[] {
	const nodeValues = withDefaults(values);
	return properties.filter(
		(property) =>
			property.name === name &&
			NodeHelpers.displayParameter(nodeValues, property, node, description),
	);
}

/** The one copy shown, by its choices. Fails when none or several copies show. */
function choices(name: string, values: INodeParameters): string[] {
	const copies = shown(name, values);
	expect(copies, `${name} copies shown`).toHaveLength(1);
	return ((copies[0].options ?? []) as Array<INodePropertyOptions | INodeProperties>).map(
		(option) => String('value' in option ? option.value : option.name),
	);
}

describe('Messaging (Photon) Send To follows the channel', () => {
	it.each([
		['imessage', ['contact', 'group', 'conversation']],
		['sms', ['contact', 'group', 'conversation']],
		['whatsapp_business', ['contact', 'conversation']],
		['telegram', ['conversation']],
	])('%s offers %j', (channel, expected) => {
		expect(choices('sendTo', { channel })).toEqual(expected);
	});

	it('offers every choice when the editor cannot tell the channel', () => {
		expect(choices('sendTo', { channel: '' })).toEqual(['contact', 'group', 'conversation']);
	});
});

describe('Messaging (Photon) content and options follow the channel', () => {
	it.each([
		['imessage', 'contact', ['text', 'file', 'voice']],
		['imessage', 'group', ['text', 'file', 'voice']],
		['sms', 'group', ['text', 'file', 'voice']],
		['whatsapp_business', 'contact', ['text']],
	])('%s to a %s offers content %j', (channel, sendTo, expected) => {
		expect(choices('contentKind', { channel, sendTo })).toEqual(expected);
	});

	it.each([
		['imessage', ['idempotencyKey', 'replyToMessageId', 'textFormat']],
		['whatsapp_business', ['idempotencyKey', 'replyToMessageId', 'textFormat']],
		// SMS can't reply to a message.
		['sms', ['idempotencyKey', 'textFormat']],
	])('%s to a contact offers options %j', (channel, expected) => {
		expect(choices('options', { channel, sendTo: 'contact' })).toEqual(expected);
	});

	it('shows a caption for files on iMessage and SMS, and none on WhatsApp, which sends no files', () => {
		for (const channel of ['imessage', 'sms']) {
			expect(shown('caption', { channel, sendTo: 'contact', contentKind: 'file' })).toHaveLength(1);
		}
		expect(shown('caption', { channel: 'whatsapp_business', sendTo: 'contact', contentKind: 'file' })).toEqual([]);
	});

	it('offers every channel\'s content and options when replying, as the conversation decides', () => {
		for (const channel of ['imessage', 'sms', 'whatsapp_business', 'telegram']) {
			const values = { channel, sendTo: 'conversation' };
			expect(choices('contentKind', values)).toEqual(['text', 'file', 'voice', 'album']);
			expect(choices('options', values)).toEqual([
				'idempotencyKey',
				'replyToMessageId',
				'telegramSendAsFile',
				'textFormat',
			]);
			expect(shown('caption', { ...values, contentKind: 'album' })).toHaveLength(1);
		}
	});

	it('offers what any channel that starts conversations supports when the channel is unknown', () => {
		expect(choices('contentKind', { channel: '', sendTo: 'contact' })).toEqual([
			'text',
			'file',
			'voice',
		]);
		expect(choices('options', { channel: '', sendTo: 'contact' })).toEqual([
			'idempotencyKey',
			'replyToMessageId',
			'textFormat',
		]);
	});
});

describe('Messaging (Photon) parameters when the workflow runs', () => {
	// The runner reads parameters with expressions unresolved, and treats a display rule that
	// meets an expression as matched, so several copies match. Nothing may be lost.
	function runtime(values: INodeParameters): INodeParameters {
		return NodeHelpers.getNodeParameters(
			properties,
			{ resource: 'message', operation: 'send', project: 'pho_prj_1', ...values },
			false,
			false,
			node,
			description,
		) as INodeParameters;
	}

	it('keeps every option when Channel is an expression', () => {
		const options = { replyToMessageId: 'pho_msg_1', textFormat: 'markdown' };
		const params = runtime({
			channel: '={{ $json.channel }}',
			sendTo: 'contact',
			to: '+14155550123',
			contentKind: 'file',
			options,
		});
		expect(params.options).toEqual(options);
		expect(params.contentKind).toBe('file');
	});

	it('keeps Send as File when replying with Channel set by an expression', () => {
		const params = runtime({
			channel: '={{ $json.channel }}',
			sendTo: 'conversation',
			contentKind: 'album',
			options: { telegramSendAsFile: true },
		});
		expect(params.options).toEqual({ telegramSendAsFile: true });
	});

	it("drops an option the selected channel doesn't offer", () => {
		const params = runtime({
			channel: 'sms',
			sendTo: 'contact',
			to: '+14155550123',
			options: { replyToMessageId: 'pho_msg_1', idempotencyKey: 'order-1' },
		});
		expect(params.options).toEqual({ idempotencyKey: 'order-1' });
	});
});

describe('Messaging (Photon) property copies', () => {
	it('never shows two copies of one property', () => {
		const channels = ['imessage', 'sms', 'whatsapp_business', 'telegram', ''];
		const sendTos = ['contact', 'group', 'conversation'];
		const kinds = ['text', 'file', 'voice', 'album'];
		const names = [...new Set(properties.map((property) => property.name))];
		for (const channel of channels) {
			for (const sendTo of sendTos) {
				for (const contentKind of kinds) {
					for (const name of names) {
						expect(
							shown(name, { channel, sendTo, contentKind }).length,
							`${name} for ${channel}/${sendTo}/${contentKind}`,
						).toBeLessThanOrEqual(1);
					}
				}
			}
		}
	});
});

describe('From', () => {
	it('never blocks a run when Send To is an expression and From is on the automatic choice', () => {
		const parameters = withDefaults({
			channel: 'imessage',
			sendTo: "={{ $json.conversationId ? 'conversation' : 'contact' }}",
			to: '={{ $json.phone }}',
			conversationId: '={{ $json.conversationId }}',
			text: 'hi',
			from: '',
		});
		const issues = NodeHelpers.getNodeParametersIssues(
			properties,
			{ parameters, typeVersion: 1, type: description.name } as never,
			description,
		);
		expect(issues?.parameters?.from).toBeUndefined();
	});
});

describe('Find on Messaging (Photon)', () => {
	const optionsOf = (name: string, resource?: string) =>
		properties
			.filter(
				(p) =>
					p.name === name &&
					(resource === undefined ||
						(p.displayOptions?.show?.resource as string[] | undefined)?.includes(resource)),
			)
			.flatMap((p) => (p.options as INodePropertyOptions[]).map((o) => o.value));

	it('offers Find on contacts and conversations, and no shared-line or typing operations', () => {
		expect(optionsOf('resource')).toEqual(['message', 'contact', 'conversation']);
		expect(optionsOf('operation', 'contact')).toEqual(['find']);
		expect(optionsOf('operation', 'conversation')).toEqual(['find']);
	});

	it('keeps the Find parameters when the workflow is saved', () => {
		const values = withDefaults({
			resource: 'conversation',
			operation: 'find',
			channel: 'imessage',
			handle: '+14155550123',
			returnAll: true,
		});
		expect(values).toMatchObject({
			resource: 'conversation',
			operation: 'find',
			handle: '+14155550123',
			returnAll: true,
		});
	});
});

describe('Messaging (Photon) From for a reply without a resolved channel', () => {
	it('offers the conversation line, and still asks for a channel when starting a conversation', async () => {
		const methods = new PhotonMessaging().methods.loadOptions;
		const ctx = {
			getCurrentNodeParameter: (name: string) => (name === 'channel' ? '={{ $json.channel }}' : undefined),
			getNode: () => ({ name: 'Messaging (Photon)' }),
		} as never;
		await expect(methods.getReplyLines.call(ctx)).resolves.toEqual([
			expect.objectContaining({ name: 'Line in the Conversation (Automatic)', value: '' }),
		]);
		await expect(methods.getLines.call(ctx)).rejects.toThrow('Choose a channel first.');
	});
});
