import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IBinaryData, IDataObject, INodeProperties, IWebhookFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { ALL_CHANNELS, IMESSAGE, TELEGRAM, channelFor } from '../shared/nodes/shared/channels';
import { executeAction } from '../shared/nodes/shared/factory/execute';
import { handleWebhook } from '../shared/nodes/shared/factory/trigger';
import { assertSendLimits } from '../shared/nodes/shared/limits';
import { clearRecipientCache } from '../shared/nodes/shared/recipients';
import { PhotonTelegram } from '../packages/n8n-nodes-telegram/nodes/PhotonTelegram/PhotonTelegram.node';
import { PhotonTelegramTrigger } from '../packages/n8n-nodes-telegram/nodes/PhotonTelegram/PhotonTelegramTrigger.node';
import { PhotonMessaging } from '../packages/n8n-nodes-photon/nodes/PhotonMessaging/PhotonMessaging.node';
import { PhotonMessagingTrigger } from '../packages/n8n-nodes-photon/nodes/PhotonMessaging/PhotonMessagingTrigger.node';
import { PhotonImessage } from '../packages/n8n-nodes-imessage/nodes/PhotonImessage/PhotonImessage.node';
import { fakeContext, n8nHttpError, problem } from './photonHarness';

const MB = 1024 * 1024;
const PROJECT = 'pho_prj_01kyx9xp00e008000000000001';
const SPACE = 'pho_spc_01kyx9xp00e008000000000001';
const HUMAN = 'pho_usr_01kyx9xp00e008000000000001';
const BOT = 'pho_usr_01kyx9xp00e008000000000002';

function property(properties: INodeProperties[], name: string, resource?: string) {
	return properties.find(
		(candidate) =>
			candidate.name === name &&
			(!resource || candidate.displayOptions?.show?.resource?.includes(resource)),
	);
}

function optionValues(prop: INodeProperties | undefined): unknown[] {
	return ((prop?.options ?? []) as Array<{ value?: unknown; name: string }>).map(
		(option) => option.value ?? option.name,
	);
}

/** Execute context: fakeContext plus input items and binary helpers. */
function executeContext(
	parameters: Record<string, unknown>,
	responses: unknown[],
	binaries: Record<string, Partial<IBinaryData>> = {},
) {
	const fake = fakeContext(responses, { parameters: { project: PROJECT, ...parameters } });
	const assertBinaryData = vi.fn((_itemIndex: number, name: string) => {
		const binary = binaries[name];
		if (!binary) throw new Error(`No binary data "${name}"`);
		// A fixture that declares `bytes` stands for a file n8n stored (it has an id), whose size is
		// trusted; in-memory data is measured instead.
		const stored = binary.bytes !== undefined && binary.id === undefined ? { id: 'filesystem-v2:test' } : {};
		return { data: '', mimeType: 'application/octet-stream', ...stored, ...binary } as IBinaryData;
	});
	const getBinaryDataBuffer = vi.fn(async () => Buffer.from('bytes'));
	Object.assign(fake.ctx, {
		getInputData: () => [{ json: {} }],
		continueOnFail: () => false,
	});
	Object.assign(fake.ctx.helpers, { assertBinaryData, getBinaryDataBuffer });
	return { ...fake, assertBinaryData, getBinaryDataBuffer };
}

/** GET space, then the two participants: a person and the bot. */
const conversationResponses = [
	{ id: SPACE, platform: 'telegram', participantIds: [HUMAN, BOT] },
	{ id: HUMAN, handle: '123456789', kind: 'human' },
	{ id: BOT, handle: '987654321', kind: 'agent', details: { resourceId: 'res_bot' } },
];

beforeEach(() => clearRecipientCache());

describe('TELEGRAM definition', () => {
	it('describes a reply-only bot channel', () => {
		expect(TELEGRAM.platform).toBe('telegram');
		expect(TELEGRAM.displayName).toBe('Telegram');
		expect(TELEGRAM.operations).toEqual([
			'message.send',
			'message.get',
			'message.getAll',
			'message.edit',
			'message.delete',
			'conversation.typing',
		]);
		expect(TELEGRAM.operations).not.toContain('message.markRead');
		expect(TELEGRAM.contentKinds).toEqual(['text', 'file', 'voice', 'album']);
		expect(TELEGRAM.captions).toBe(true);
		expect(TELEGRAM.groups).toBe(false);
		expect(TELEGRAM.startsConversations).toBe(false);
		expect(TELEGRAM.assignmentsSegment).toBeUndefined();
		expect(TELEGRAM.sendNotice).toBe(
			'Telegram bots can only message people who have started a chat with the bot.',
		);
		expect(TELEGRAM.emptyState.message).toContain('Connect one in the Photon Dashboard');
		expect(TELEGRAM.emptyState.url).toBe('https://app.beta.photon.codes/project/platforms/telegram');
	});

	it('carries the Telegram limits', () => {
		expect(TELEGRAM.limits).toEqual({
			maxFileBytes: 50 * MB,
			maxPhotoBytes: 10 * MB,
			photoMimeTypes: ['image/jpeg', 'image/png'],
			maxCaptionLength: 1024,
			albumSize: { min: 2, max: 10 },
		});
	});

	it('is listed after iMessage and found by platform', () => {
		expect(ALL_CHANNELS[0]).toBe(IMESSAGE);
		expect(ALL_CHANNELS).toContain(TELEGRAM);
		expect(channelFor('telegram')).toBe(TELEGRAM);
		expect(IMESSAGE.startsConversations).toBeUndefined();
	});
});

describe('Telegram node description', () => {
	const description = new PhotonTelegram().description;
	const properties = description.properties;

	it('is named for its file and class', () => {
		expect(description.name).toBe('photonTelegram');
		expect(new PhotonTelegramTrigger().description.name).toBe('photonTelegramTrigger');
		expect(description.icon).toEqual({ light: 'file:telegram.svg', dark: 'file:telegram.dark.svg' });
	});

	it("says why to pick it over n8n's built-in Telegram node", () => {
		expect(description.description).toMatch(/No bot token in n8n/);
		expect(description.description).toMatch(/several workflows can share one bot/);
	});

	it('offers Text Format on Edit, as on Send', () => {
		const editOptions = properties.find(
			(candidate) =>
				candidate.name === 'options' && candidate.displayOptions?.show?.operation?.includes('edit'),
		);
		expect(optionValues(editOptions)).toEqual(['textFormat']);
		const textFormat = (editOptions?.options as INodeProperties[])[0];
		expect(optionValues(textFormat)).toEqual(['plain', 'markdown']);
	});

	it('only replies in this conversation', () => {
		expect(optionValues(property(properties, 'sendTo'))).toEqual(['conversation']);
		expect(property(properties, 'to')).toBeUndefined();
		expect(property(properties, 'recipients')).toBeUndefined();
		expect(property(properties, 'sendNotice')?.displayName).toBe(TELEGRAM.sendNotice);
	});

	it('offers edit, delete, get and show typing, but not mark read or contacts', () => {
		expect(optionValues(property(properties, 'operation', 'message'))).toEqual([
			'send',
			'get',
			'getAll',
			'edit',
			'delete',
		]);
		expect(optionValues(property(properties, 'resource'))).toEqual(['message', 'conversation']);
		const typing = property(properties, 'operation', 'conversation');
		expect((typing?.options as Array<{ name: string }>).map((option) => option.name)).toEqual([
			'Show Typing',
		]);
	});

	it('offers every content kind, captions and Send as File', () => {
		expect(optionValues(property(properties, 'contentKind'))).toEqual([
			'text',
			'file',
			'voice',
			'album',
		]);
		expect(property(properties, 'caption')?.displayOptions?.show?.contentKind).toEqual([
			'file',
			'album',
		]);
		const options = property(properties, 'options', 'message');
		expect(optionValues(options)).toContain('telegramSendAsFile');
	});

	it('keeps Contact for channels that start conversations', () => {
		const imessage = new PhotonImessage().description.properties;
		expect(optionValues(property(imessage, 'sendTo'))).toEqual(['contact', 'group', 'conversation']);
		expect(optionValues(property(imessage, 'options', 'message'))).not.toContain(
			'telegramSendAsFile',
		);
	});
});

describe('Messaging (Photon) lists Telegram', () => {
	it('in the action and the trigger', () => {
		const action = new PhotonMessaging().description.properties;
		expect(optionValues(property(action, 'channel'))).toContain('telegram');
		// iMessage can start conversations, so Contact stays.
		expect(optionValues(property(action, 'sendTo'))).toContain('contact');
		// A reply can be on Telegram, so replying offers albums.
		const replyContent = action.find(
			(candidate) =>
				candidate.name === 'contentKind' &&
				candidate.displayOptions?.show?.sendTo?.includes('conversation'),
		);
		expect(optionValues(replyContent)).toContain('album');
		const trigger = new PhotonMessagingTrigger().description.properties;
		expect(optionValues(property(trigger, 'channel'))).toContain('telegram');
	});
});

describe('Telegram execute', () => {
	const refusal = 'Telegram bots can only reply in chats people started with the bot.';

	it('refuses a contact send without calling the API', async () => {
		const { ctx, calls } = executeContext(
			{
				resource: 'message',
				operation: 'send',
				sendTo: 'contact',
				from: 'res_bot',
				to: '123456789',
				contentKind: 'text',
				text: 'Hi',
			},
			[],
		);
		await expect(executeAction(ctx, [TELEGRAM])).rejects.toThrow(refusal);
		expect(calls).toHaveLength(0);
	});

	it('refuses a contact send on Telegram from Messaging (Photon)', async () => {
		const { ctx, calls } = executeContext(
			{
				resource: 'message',
				operation: 'send',
				channel: 'telegram',
				sendTo: 'contact',
				from: 'res_bot',
				to: '123456789',
				contentKind: 'text',
				text: 'Hi',
			},
			[],
		);
		const error = await executeAction(ctx, ALL_CHANNELS).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as Error).message).toBe(refusal);
		expect(calls).toHaveLength(0);
	});

	it('sends an album as files, with the caption on the first part', async () => {
		const { ctx, calls } = executeContext(
			{
				resource: 'message',
				operation: 'send',
				sendTo: 'conversation',
				conversationId: SPACE,
				from: '',
				contentKind: 'album',
				albumBinaryProperties: 'p1, p2',
				caption: 'Two photos',
				options: { telegramSendAsFile: true },
			},
			[
				...conversationResponses,
				{ id: 'pho_att_00000000000000000000000001' },
				{ id: 'pho_att_00000000000000000000000002' },
				{ id: 'pho_msg_01kyx9xp00e008000000000001', status: 'dispatched', createdAt: 'now' },
			],
			{
				p1: { mimeType: 'image/jpeg', bytes: 12 * MB, fileName: 'a.jpg' },
				p2: { mimeType: 'image/png', bytes: 1 * MB, fileName: 'b.png' },
			},
		);
		const [[out]] = await executeAction(ctx, [TELEGRAM]);
		expect(out.json).toMatchObject({ messageId: 'pho_msg_01kyx9xp00e008000000000001', channel: 'telegram' });
		const send = calls[calls.length - 1];
		expect(send.url).toMatch(/\/messages$/);
		expect(send.body).toEqual({
			spaceId: SPACE,
			senderId: BOT,
			content: {
				type: 'group',
				parts: [
					{
						type: 'attachment',
						attachmentId: 'pho_att_00000000000000000000000001',
						metadata: { caption: { format: 'plain', text: 'Two photos' } },
					},
					{ type: 'attachment', attachmentId: 'pho_att_00000000000000000000000002' },
				],
			},
			telegram: { sendAs: 'file' },
		});
	});

	it('checks limits before uploading anything', async () => {
		const { ctx, calls, getBinaryDataBuffer } = executeContext(
			{
				resource: 'message',
				operation: 'send',
				sendTo: 'conversation',
				conversationId: SPACE,
				from: '',
				contentKind: 'file',
				binaryProperty: 'data',
				caption: '',
				options: {},
			},
			[...conversationResponses],
			{ data: { mimeType: 'image/jpeg', bytes: 11 * MB } },
		);
		await expect(executeAction(ctx, [TELEGRAM])).rejects.toThrow(
			'The photo in "data" is 11 MB. Telegram sends photos up to 10 MB.',
		);
		expect(calls.some((call) => String(call.url).includes('/attachments'))).toBe(false);
		expect(getBinaryDataBuffer).not.toHaveBeenCalled();
	});

	it('words a refused group reply for Telegram', async () => {
		const { ctx } = executeContext(
			{
				resource: 'message',
				operation: 'send',
				sendTo: 'conversation',
				conversationId: SPACE,
				from: '',
				contentKind: 'text',
				text: 'Hi',
				options: {},
			},
			[...conversationResponses, n8nHttpError(409, problem('SPACE_NOT_SENDABLE', 409))],
		);
		await expect(executeAction(ctx, [TELEGRAM])).rejects.toThrow(
			'Telegram bots can only send to private chats.',
		);
	});
});

describe('Telegram limits', () => {
	function limitsContext(binaries: Record<string, Partial<IBinaryData>> = {}) {
		return executeContext({}, [], binaries);
	}
	const check = (
		args: Partial<Parameters<typeof assertSendLimits>[2]>,
		binaries: Record<string, Partial<IBinaryData>> = {},
	) => {
		const { ctx } = limitsContext(binaries);
		return assertSendLimits(ctx, TELEGRAM, {
			itemIndex: 0,
			kind: 'text',
			caption: '',
			binaryProperties: [],
			sendAsFile: false,
			...args,
		});
	};

	it('allows captions up to 1024 UTF-16 code units', async () => {
		await expect(check({ kind: 'file', caption: 'a'.repeat(1024) })).resolves.toBeUndefined();
		await expect(check({ kind: 'file', caption: 'a'.repeat(1025) })).rejects.toThrow(
			'The caption is 1025 characters long, counting emoji and some symbols as 2. Telegram allows up to 1024.',
		);
		// An emoji is two code units.
		await expect(check({ kind: 'album', caption: '\u{1F600}'.repeat(513), binaryProperties: ['a', 'b'] }, {
			a: { bytes: 1 },
			b: { bytes: 1 },
		})).rejects.toThrow('The caption is 1026 characters long, counting emoji and some symbols as 2.');
	});

	it('refuses a caption on a voice note', async () => {
		await expect(check({ kind: 'voice', caption: 'Listen' })).rejects.toThrow(
			"Voice notes can't have a caption.",
		);
	});

	it('needs 2 to 10 files in an album', async () => {
		const files = Object.fromEntries(
			Array.from({ length: 11 }, (_, index) => [`f${index}`, { bytes: 1 }]),
		);
		const names = Object.keys(files);
		await expect(check({ kind: 'album', binaryProperties: names.slice(0, 1) }, files)).rejects.toThrow(
			'An album needs 2 to 10 files, but 1 was given.',
		);
		await expect(check({ kind: 'album', binaryProperties: names }, files)).rejects.toThrow(
			'An album needs 2 to 10 files, but 11 were given.',
		);
		await expect(
			check({ kind: 'album', binaryProperties: names.slice(0, 10) }, files),
		).resolves.toBeUndefined();
	});

	it('refuses files over 50 MB, even sent as files', async () => {
		const files = { video: { mimeType: 'video/mp4', bytes: 51 * MB } };
		await expect(
			check({ kind: 'file', binaryProperties: ['video'], sendAsFile: true }, files),
		).rejects.toThrow('The file in "video" is 51 MB. Telegram accepts files up to 50 MB.');
		await expect(
			check({ kind: 'file', binaryProperties: ['video'] }, { video: { mimeType: 'video/mp4', bytes: 50 * MB } }),
		).resolves.toBeUndefined();
	});

	it('needs Send as File for photos over 10 MB', async () => {
		const files = { photo: { mimeType: 'image/png', bytes: 10 * MB + 1 } };
		const error = await check({ kind: 'file', binaryProperties: ['photo'] }, files).catch(
			(caught: unknown) => caught as NodeOperationError,
		);
		expect(error?.message).toBe('The photo in "photo" is 10.1 MB. Telegram sends photos up to 10 MB.');
		expect(error?.description).toContain('Turn on "Send as File (Telegram)" in Options');
		await expect(
			check({ kind: 'file', binaryProperties: ['photo'], sendAsFile: true }, files),
		).resolves.toBeUndefined();
		// A GIF or video of the same size is not a photo.
		await expect(
			check({ kind: 'file', binaryProperties: ['gif'] }, { gif: { mimeType: 'image/gif', bytes: 20 * MB } }),
		).resolves.toBeUndefined();
	});

	it('measures in-memory binary data from its base64 when n8n stored no size', async () => {
		const data = Buffer.alloc(10 * MB + 3).toString('base64');
		await expect(
			check({ kind: 'file', binaryProperties: ['photo'] }, { photo: { mimeType: 'image/jpeg', data } }),
		).rejects.toThrow('The photo in "photo" is 10.1 MB.');
	});

	it('leaves channels without limits alone, apart from albums and voice captions', async () => {
		const { ctx, assertBinaryData } = limitsContext({ data: { bytes: 500 * MB } });
		await expect(
			assertSendLimits(ctx, IMESSAGE, {
				itemIndex: 0,
				kind: 'file',
				caption: 'x'.repeat(5000),
				binaryProperties: ['data'],
				sendAsFile: false,
			}),
		).resolves.toBeUndefined();
		expect(assertBinaryData).not.toHaveBeenCalled();
	});
});

describe('Telegram trigger', () => {
	it('shows the group notice and the shared trigger events', () => {
		const properties = new PhotonTelegramTrigger().description.properties;
		expect(property(properties, 'setupNotice')?.displayName).toBe(TELEGRAM.triggerNotice);
		expect(optionValues(property(properties, 'events'))).toEqual([
			'message.received',
			'message.delivered',
			'message.failed',
			'message.updated',
			'message.deleted',
		]);
	});
});

describe('Telegram trigger lines filter', () => {
	const secret = `whsec_${Buffer.from('telegram-test-secret').toString('base64')}`;

	function delivery(lines: string[], lineHandles: Record<string, string>) {
		const event = {
			id: 'evt_01',
			type: 'message.received',
			apiVersion: '2026-07-01',
			timestamp: new Date().toISOString(),
			data: {
				projectId: PROJECT,
				object: {
					id: 'pho_msg_01kyx9xp00e008000000000009',
					platform: 'telegram',
					status: 'received',
					content: { type: 'text', format: 'plain', text: 'hello' },
					// A Telegram user handle is a numeric ID; the bot's line is found by resourceId.
					sentBy: { id: HUMAN, handle: '123456789', kind: 'human', details: {} },
					receivedBy: { id: BOT, handle: '987654321', kind: 'agent', details: { resourceId: 'res_bot' } },
					space: { id: SPACE, kind: 'group' },
					timestamps: { receivedAt: new Date().toISOString() },
				},
			},
		};
		const body = Buffer.from(JSON.stringify(event));
		const timestamp = String(Math.floor(Date.now() / 1000));
		const signature = createHmac('sha256', Buffer.from('telegram-test-secret'))
			.update(`${event.id}.${timestamp}.`)
			.update(body)
			.digest('base64');
		const staticData: IDataObject = {
			destination: {
				id: 'dst_1',
				signingSecret: secret,
				url: 'https://n8n.example/webhook',
				projectId: PROJECT,
				events: ['message.received'],
			},
			lineHandles,
		};
		const json = vi.fn();
		const parameters: Record<string, unknown> = {
			events: ['message.received'],
			options: { lines },
		};
		const ctx = {
			getResponseObject: () => ({ status: () => ({ json }) }),
			getRequestObject: () => ({ rawBody: body }),
			getWorkflowStaticData: () => staticData,
			getHeaderData: () => ({
				'webhook-id': event.id,
				'webhook-timestamp': timestamp,
				'webhook-signature': `v1,${signature}`,
			}),
			getNodeParameter: (name: string, fallback?: unknown) => parameters[name] ?? fallback,
			getNode: () => ({ name: 'Telegram Trigger' }),
			helpers: { returnJsonArray: (items: IDataObject[]) => items.map((item) => ({ json: item })) },
		} as unknown as IWebhookFunctions;
		return { ctx, json };
	}

	it('runs for a group message to a selected bot, whose handle is its numeric ID', async () => {
		const { ctx } = delivery(['res_bot'], { res_bot: 'acme_bot' });
		const result = await handleWebhook(ctx, [TELEGRAM]);
		const [[item]] = result.workflowData as Array<Array<{ json: IDataObject }>>;
		expect(item.json).toMatchObject({ channel: 'telegram', isGroup: true, to: '987654321' });
	});

	it('skips a message to a bot that was not selected', async () => {
		const { ctx, json } = delivery(['res_other'], { res_other: 'other_bot' });
		const result = await handleWebhook(ctx, [TELEGRAM]);
		expect(result.workflowData).toBeUndefined();
		expect(json).toHaveBeenCalledWith({ received: true, skipped: 'line' });
	});
});
