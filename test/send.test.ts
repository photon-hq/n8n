import type { IBinaryData, IDataObject, IHttpRequestOptions } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_CHANNELS, IMESSAGE, SMS, TELEGRAM, WHATSAPP } from '../shared/nodes/shared/channels';
import { executeAction } from '../shared/nodes/shared/factory/execute';
import { clearRecipientCache, resolveSender } from '../shared/nodes/shared/recipients';
import { fakeContext, n8nHttpError, problem } from './photonHarness';

const PROJECT = 'pho_prj_01kyx9xp00e008000000000001';
const SPACE = 'pho_spc_01kyx9xp00e008000000000001';
const SPACE_2 = 'pho_spc_01kyx9xp00e008000000000002';
const LINE_USER = 'pho_usr_01kyx9xp00e0080000000000a1';
const HUMAN = 'pho_usr_01kyx9xp00e0080000000000b1';
const HUMAN_2 = 'pho_usr_01kyx9xp00e0080000000000b2';
const LINE_NUMBER = '+14155550000';
const TO = '+14155550123';
const MB = 1024 * 1024;
const SENT = { id: 'pho_msg_sent', status: 'dispatched', createdAt: 'now' };

type Parameters = Record<string, unknown>;

/**
 * Execute context with input items, per-item parameters and binary data. `items` holds one
 * parameter set per input item, merged over `shared`.
 */
function executeContext(
	shared: Parameters,
	responses: unknown[],
	extra: { items?: Parameters[]; binaries?: Record<string, Partial<IBinaryData>> } = {},
) {
	const items = extra.items ?? [{}];
	const fake = fakeContext(responses);
	const binaries = extra.binaries ?? {};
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
		getInputData: () => items.map(() => ({ json: {} })),
		continueOnFail: () => false,
		getNodeParameter: (name: string, itemIndex: number, fallback?: unknown) => {
			const parameters: Parameters = { project: PROJECT, resource: 'message', ...shared, ...items[itemIndex] };
			if (name.startsWith('options.')) {
				const options = (parameters.options ?? {}) as Parameters;
				const key = name.slice('options.'.length);
				return key in options ? options[key] : fallback;
			}
			return name in parameters ? parameters[name] : fallback;
		},
	});
	Object.assign(fake.ctx.helpers, { assertBinaryData, getBinaryDataBuffer });
	return { ...fake, getBinaryDataBuffer };
}

function writes(calls: IHttpRequestOptions[]) {
	return calls.filter((c) => c.method !== 'GET');
}

function sends(calls: IHttpRequestOptions[]) {
	return calls.filter((c) => c.method === 'POST' && String(c.url).endsWith('/messages'));
}

const reply = { operation: 'send', sendTo: 'conversation', conversationId: SPACE, options: {} };

beforeEach(() => clearRecipientCache());

describe('From in a conversation reply', () => {
	const space = { id: SPACE, platform: 'whatsapp_business', participantIds: [HUMAN, LINE_USER] };
	const human = { id: HUMAN, kind: 'human', handle: TO };
	const line = { id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: { resourceId: 'res_line' } };

	it("names the conversation's line when From is not in the conversation, before any write", async () => {
		const { ctx, calls } = executeContext(
			{ ...reply, from: 'res_other', contentKind: 'text', text: 'Hi' },
			[space, human, line, human, line],
		);
		await expect(executeAction(ctx, [WHATSAPP])).rejects.toThrow(
			`This conversation is with your line ${LINE_NUMBER}, not the line in "From".`,
		);
		expect(writes(calls)).toHaveLength(0);
	});

	it('sends from the From line when it is in the conversation, without creating users', async () => {
		const { ctx, calls } = executeContext(
			{ ...reply, from: 'res_line', contentKind: 'text', text: 'Hi' },
			[{ ...space, platform: 'sms' }, human, line, SENT],
		);
		const [[out]] = await executeAction(ctx, [SMS]);
		expect(writes(calls)).toHaveLength(1);
		expect(sends(calls)[0].body).toMatchObject({ spaceId: SPACE, senderId: LINE_USER });
		expect(out.json).toMatchObject({ from: LINE_NUMBER, to: [TO] });
	});
});

describe('Telegram bot check per chat', () => {
	it('checks the bot against every chat, not only the first item', async () => {
		const bot = { id: LINE_USER, kind: 'agent', handle: '987', details: { resourceId: 'res_bot' } };
		const { ctx, calls } = executeContext(
			{ ...reply, from: 'res_bot', contentKind: 'text', text: 'Hi' },
			[
				{ id: SPACE, platform: 'telegram', participantIds: [HUMAN, LINE_USER] },
				{ id: HUMAN, kind: 'human', handle: '123' },
				bot,
				SENT,
				// The second chat is with another bot.
				{ id: SPACE_2, platform: 'telegram', participantIds: [HUMAN_2, 'pho_usr_other_bot'] },
				{ id: HUMAN_2, kind: 'human', handle: '456' },
				{ id: 'pho_usr_other_bot', kind: 'agent', handle: '654', details: { resourceId: 'res_other' } },
			],
			{ items: [{ conversationId: SPACE }, { conversationId: SPACE_2 }] },
		);
		await expect(executeAction(ctx, [TELEGRAM])).rejects.toThrow(
			'This Telegram chat is not with the selected bot.',
		);
		expect(sends(calls)).toHaveLength(1);
	});

	it('resolveSender caches the Telegram bot per chat', async () => {
		const { ctx, calls } = fakeContext([
			{ id: SPACE, participantIds: [LINE_USER] },
			{ id: LINE_USER, kind: 'agent', handle: '987', details: { resourceId: 'res_bot' } },
			{ id: SPACE_2, participantIds: [HUMAN_2] },
			{ id: HUMAN_2, kind: 'human', handle: '456' },
		]);
		await expect(
			resolveSender(ctx as never, PROJECT, 'telegram', 'res_bot', { spaceId: SPACE }),
		).resolves.toEqual({ senderId: LINE_USER, handle: '987' });
		await expect(
			resolveSender(ctx as never, PROJECT, 'telegram', 'res_bot', { spaceId: SPACE_2 }),
		).rejects.toThrow('This Telegram chat is not with the selected bot.');
		expect(calls.filter((c) => String(c.url).includes('/spaces/'))).toHaveLength(2);
	});
});

describe('Captions on channels without captions', () => {
	const conversation = [
		{ id: SPACE, platform: 'imessage', participantIds: [HUMAN, LINE_USER] },
		{ id: HUMAN, kind: 'human', handle: TO },
		{ id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: { resourceId: 'res_line' } },
	];

	it('sends the caption as a text message right after the file, with its own key', async () => {
		const { ctx, calls } = executeContext(
			{ ...reply, from: '', contentKind: 'file', binaryProperty: 'data', caption: 'Your receipt' },
			[...conversation, { id: 'pho_att_1' }, SENT, { id: 'pho_msg_caption', status: 'dispatched' }],
			{ binaries: { data: { mimeType: 'image/png', bytes: 10, fileName: 'r.png' } } },
		);
		const [[out]] = await executeAction(ctx, ALL_CHANNELS);
		const [file, caption] = sends(calls);
		expect(file.body).toMatchObject({ content: { type: 'attachment', attachmentId: 'pho_att_1' } });
		expect((file.body as IDataObject).content).not.toHaveProperty('metadata');
		expect(caption.body).toEqual({
			spaceId: SPACE,
			senderId: LINE_USER,
			content: { type: 'text', format: 'plain', text: 'Your receipt' },
		});
		const key = (call: IHttpRequestOptions) => (call.headers as Record<string, string>)['Idempotency-Key'];
		expect(key(caption)).toMatch(/^n8n_/);
		expect(key(caption)).not.toBe(key(file));
		expect(out.json).toMatchObject({ messageId: SENT.id, captionMessageId: 'pho_msg_caption' });
	});

	it('refuses an iMessage caption over 10,000 characters before sending the file', async () => {
		const { ctx, calls } = executeContext(
			{ ...reply, from: '', contentKind: 'file', binaryProperty: 'data', caption: 'a'.repeat(10_001) },
			[...conversation],
			{ binaries: { data: { mimeType: 'image/png', bytes: 10, fileName: 'r.png' } } },
		);
		await expect(executeAction(ctx, ALL_CHANNELS)).rejects.toThrow(
			'The caption is 10001 characters long. iMessage allows up to 10000.',
		);
		expect(writes(calls)).toHaveLength(0);
	});

	it('counts an iMessage caption in graphemes, as the platform does', async () => {
		// 3,000 family emoji: 3,000 graphemes, but 21,000 code points.
		const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
		const { ctx, calls } = executeContext(
			{ ...reply, from: '', contentKind: 'file', binaryProperty: 'data', caption: family.repeat(3000) },
			[...conversation, { id: 'pho_att_1' }, SENT, { id: 'pho_msg_caption', status: 'dispatched' }],
			{ binaries: { data: { mimeType: 'image/png', bytes: 10, fileName: 'r.png' } } },
		);
		await executeAction(ctx, ALL_CHANNELS);
		expect(sends(calls)).toHaveLength(2);
	});

	it('sends an SMS caption as the MMS text, in the same message as the file', async () => {
		const { ctx, calls } = executeContext(
			{ ...reply, from: '', contentKind: 'file', binaryProperty: 'data', caption: 'Your receipt' },
			[{ ...conversation[0], platform: 'sms' }, conversation[1], conversation[2], { id: 'pho_att_1' }, SENT],
			{ binaries: { data: { mimeType: 'image/png', bytes: 10, fileName: 'r.png' } } },
		);
		const [[out]] = await executeAction(ctx, ALL_CHANNELS);
		expect(sends(calls)).toHaveLength(1);
		expect(sends(calls)[0].body).toEqual({
			spaceId: SPACE,
			senderId: LINE_USER,
			content: {
				type: 'group',
				parts: [
					{ type: 'text', format: 'plain', text: 'Your receipt' },
					{ type: 'attachment', attachmentId: 'pho_att_1' },
				],
			},
		});
		expect(out.json.captionMessageId).toBeUndefined();
	});

	it('refuses an SMS caption over 1,600 characters before uploading', async () => {
		const { ctx, calls } = executeContext(
			{ ...reply, from: '', contentKind: 'file', binaryProperty: 'data', caption: 'a'.repeat(1601) },
			[{ ...conversation[0], platform: 'sms' }, conversation[1], conversation[2]],
			{ binaries: { data: { mimeType: 'image/png', bytes: 10, fileName: 'r.png' } } },
		);
		await expect(executeAction(ctx, ALL_CHANNELS)).rejects.toThrow(
			'The caption is 1601 characters long, counting emoji and some symbols as 2. SMS allows up to 1600.',
		);
		expect(writes(calls)).toHaveLength(0);
	});

	it('keeps the caption on the file where the channel has captions', async () => {
		const { ctx, calls } = executeContext(
			{ ...reply, from: '', contentKind: 'file', binaryProperty: 'data', caption: 'Look' },
			[
				{ id: SPACE, platform: 'telegram', participantIds: [LINE_USER] },
				{ id: LINE_USER, kind: 'agent', handle: '987', details: { resourceId: 'res_bot' } },
				{ id: 'pho_att_1' },
				SENT,
			],
			{ binaries: { data: { mimeType: 'application/pdf', bytes: 10 } } },
		);
		const [[out]] = await executeAction(ctx, ALL_CHANNELS);
		expect(sends(calls)).toHaveLength(1);
		expect(sends(calls)[0].body).toMatchObject({
			content: { metadata: { caption: { format: 'plain', text: 'Look' } } },
		});
		expect(out.json.captionMessageId).toBeUndefined();
	});

	it('applies Text Format to a Telegram caption', async () => {
		const { ctx, calls } = executeContext(
			{
				...reply,
				from: '',
				contentKind: 'file',
				binaryProperty: 'data',
				caption: 'The **receipt**',
				options: { textFormat: 'markdown' },
			},
			[
				{ id: SPACE, platform: 'telegram', participantIds: [LINE_USER] },
				{ id: LINE_USER, kind: 'agent', handle: '987', details: { resourceId: 'res_bot' } },
				{ id: 'pho_att_1' },
				SENT,
			],
			{ binaries: { data: { mimeType: 'application/pdf', bytes: 10 } } },
		);
		await executeAction(ctx, ALL_CHANNELS);
		expect(sends(calls)[0].body).toMatchObject({
			content: { metadata: { caption: { format: 'markdown', text: 'The **receipt**' } } },
		});
	});

	it('leaves the length of a Markdown Telegram caption to the API, which counts visible text', async () => {
		const caption = `[Track your order](https://example.com/${'x'.repeat(1100)})`;
		const { ctx, calls } = executeContext(
			{
				...reply,
				from: '',
				contentKind: 'file',
				binaryProperty: 'data',
				caption,
				options: { textFormat: 'markdown' },
			},
			[
				{ id: SPACE, platform: 'telegram', participantIds: [LINE_USER] },
				{ id: LINE_USER, kind: 'agent', handle: '987', details: { resourceId: 'res_bot' } },
				{ id: 'pho_att_1' },
				SENT,
			],
			{ binaries: { data: { mimeType: 'application/pdf', bytes: 10 } } },
		);
		await executeAction(ctx, ALL_CHANNELS);
		expect(sends(calls)).toHaveLength(1);
	});
});

describe('Channel parameter', () => {
	it('refuses an unknown channel on a new conversation before any request', async () => {
		const { ctx, calls } = executeContext(
			{ operation: 'send', sendTo: 'contact', channel: 'WhatsApp', from: 'res_line', to: TO, contentKind: 'text', text: 'Hi', options: {} },
			[],
		);
		await expect(executeAction(ctx, ALL_CHANNELS)).rejects.toThrow(
			'Channel must be one of imessage, whatsapp_business, sms, telegram (got "WhatsApp").',
		);
		expect(calls).toHaveLength(0);
	});

	it('refuses a missing channel on Get Many instead of listing every channel', async () => {
		const { ctx, calls } = executeContext(
			{ operation: 'getAll', returnAll: true, channel: undefined, filters: {} },
			[],
		);
		await expect(executeAction(ctx, ALL_CHANNELS)).rejects.toThrow(
			'Channel must be one of imessage, whatsapp_business, sms, telegram (got nothing).',
		);
		expect(calls).toHaveLength(0);
	});
});

describe('Capability checks before any write', () => {
	it('refuses Reply to Message ID on SMS before creating users or a conversation', async () => {
		const { ctx, calls } = executeContext(
			{
				operation: 'send',
				channel: 'sms',
				sendTo: 'contact',
				from: 'res_line',
				to: TO,
				contentKind: 'text',
				text: 'Hi',
				options: { replyToMessageId: 'pho_msg_1' },
			},
			[],
		);
		await expect(executeAction(ctx, ALL_CHANNELS)).rejects.toThrow(
			"SMS messages can't be sent as a reply to another message.",
		);
		expect(calls).toHaveLength(0);
	});

	it('checks recipients before creating the line user', async () => {
		const { ctx, calls } = executeContext(
			{ operation: 'send', sendTo: 'contact', from: 'res_line', to: '+447700900123', contentKind: 'text', text: 'Hi' },
			[],
		);
		await expect(executeAction(ctx, [SMS])).rejects.toThrow('SMS can only be sent to US mobile numbers.');
		expect(calls).toHaveLength(0);
	});
});

describe('Voice notes', () => {
	const contactVoice = {
		operation: 'send',
		sendTo: 'contact',
		from: 'res_line',
		to: TO,
		contentKind: 'voice',
		binaryProperty: 'data',
		options: {},
	};

	it('refuses an MP3 voice note on iMessage before uploading', async () => {
		const { ctx, calls, getBinaryDataBuffer } = executeContext(contactVoice, [], {
			binaries: { data: { mimeType: 'audio/mpeg', bytes: 1000 } },
		});
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(
			'The voice note in "data" is audio/mpeg. iMessage voice notes must be M4A or CAF audio',
		);
		expect(calls).toHaveLength(0);
		expect(getBinaryDataBuffer).not.toHaveBeenCalled();
	});

	it('accepts M4A on iMessage', async () => {
		const { ctx, calls } = executeContext(
			contactVoice,
			[
				{ id: 'res_line', state: 'active', abilities: ['imessage'], detail: { phoneNumber: LINE_NUMBER } },
				{ id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: { resourceId: 'res_line' } },
				{ id: HUMAN, kind: 'human', handle: TO },
				{ id: SPACE },
				{ id: 'pho_att_1' },
				SENT,
			],
			{ binaries: { data: { mimeType: 'audio/x-m4a; codecs=aac', bytes: 1000 } } },
		);
		await executeAction(ctx, [IMESSAGE]);
		expect(sends(calls)[0].body).toMatchObject({ content: { type: 'voice', attachmentId: 'pho_att_1' } });
	});

	it('refuses a voice note as an iMessage reply', async () => {
		const { ctx, calls } = executeContext(
			{ ...contactVoice, options: { replyToMessageId: 'pho_msg_1' } },
			[],
			{ binaries: { data: { mimeType: 'audio/x-m4a', bytes: 1000 } } },
		);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(
			"iMessage can't send a voice note as a reply to another message.",
		);
		expect(calls).toHaveLength(0);
	});

	it('refuses audio types SMS does not send', async () => {
		const { ctx, calls } = executeContext(contactVoice, [], {
			binaries: { data: { mimeType: 'audio/x-m4a', bytes: 1000 } },
		});
		await expect(executeAction(ctx, [SMS])).rejects.toThrow("SMS can't send audio/x-m4a files");
		expect(calls).toHaveLength(0);
	});
});

describe('SMS media size', () => {
	const file = {
		operation: 'send',
		sendTo: 'contact',
		from: 'res_line',
		to: TO,
		contentKind: 'file',
		binaryProperty: 'data',
		options: {},
	};

	it('refuses more than 600 KB of media before uploading', async () => {
		const { ctx, calls } = executeContext(file, [], {
			binaries: { data: { mimeType: 'image/jpeg', bytes: 3 * MB } },
		});
		await expect(executeAction(ctx, [SMS])).rejects.toThrow(
			'The file in "data" is 3 MB. SMS sends up to 600 KB of media per message.',
		);
		expect(calls).toHaveLength(0);
	});

	it.each([
		['text/x-vcard', 'card.vcf'],
		['audio/wave', 'take.wav'],
		['image/jpg', 'photo.jpg'],
		['audio/mp3', 'song.mp3'],
		['application/octet-stream', 'photo.jpg'],
	])('accepts %s (%s) under its standard name', async (mimeType, fileName) => {
		const { ctx } = executeContext(file, [new Error('stop after the checks')], {
			binaries: { data: { mimeType, fileName, bytes: 1000 } },
		});
		await expect(executeAction(ctx, [SMS])).rejects.toThrow('stop after the checks');
	});

	it('still refuses an octet-stream file of an unknown kind', async () => {
		const { ctx, calls } = executeContext(file, [], {
			binaries: { data: { mimeType: 'application/octet-stream', fileName: 'data.bin', bytes: 1000 } },
		});
		await expect(executeAction(ctx, [SMS])).rejects.toThrow(
			"SMS can't send application/octet-stream files",
		);
		expect(calls).toHaveLength(0);
	});

	it('allows exactly 600,000 bytes', async () => {
		const { ctx } = executeContext(file, [new Error('stop after the checks')], {
			binaries: { data: { mimeType: 'image/jpeg', bytes: 600_000 } },
		});
		await expect(executeAction(ctx, [SMS])).rejects.toThrow('stop after the checks');
	});
});

describe('WhatsApp 24-hour window', () => {
	const responses = [
		{ id: SPACE, platform: 'whatsapp_business', participantIds: [HUMAN, LINE_USER] },
		{ id: HUMAN, kind: 'human', handle: TO },
		{ id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: { resourceId: 'res_line' } },
	];
	const text = { ...reply, from: '', contentKind: 'text', text: 'Hi' };
	const received = (hoursAgo: number) => ({
		id: 'pho_msg_in',
		status: 'received',
		createdAt: new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString(),
	});

	it("refuses when the contact's last message is older than 24 hours", async () => {
		const { ctx, calls } = executeContext(text, [
			...responses,
			{ items: [{ id: 'pho_msg_out', status: 'delivered', createdAt: new Date().toISOString() }, received(30)] },
		]);
		await expect(executeAction(ctx, [WHATSAPP])).rejects.toThrow(
			"WhatsApp only allows messages within 24 hours of the contact's last message. Their last message here was 30 hours ago.",
		);
		expect(writes(calls)).toHaveLength(0);
	});

	it('sends inside the window', async () => {
		const { ctx, calls } = executeContext(text, [...responses, { items: [received(23)] }, SENT]);
		await executeAction(ctx, [WHATSAPP]);
		expect(sends(calls)).toHaveLength(1);
	});

	it('sends when nothing was received or the lookup fails', async () => {
		for (const lookup of [{ items: [] }, n8nHttpError(500, problem('INTERNAL', 500))]) {
			clearRecipientCache();
			const { ctx, calls } = executeContext(text, [...responses, lookup, SENT]);
			await executeAction(ctx, [WHATSAPP]);
			expect(sends(calls)).toHaveLength(1);
		}
	});

	it('is not checked on other channels', async () => {
		const { ctx, calls } = executeContext(text, [
			{ ...responses[0], platform: 'sms' },
			responses[1],
			responses[2],
			SENT,
		]);
		await executeAction(ctx, [SMS]);
		expect(calls.filter((c) => c.method === 'GET' && String(c.url).endsWith('/messages'))).toHaveLength(0);
	});
});

describe('Mark as Read', () => {
	const markRead = { operation: 'markRead', messageId: 'pho_msg_1' };
	const received = (platform: string) => ({
		id: 'pho_msg_1',
		platform,
		status: 'received',
		content: { type: 'text', text: 'hi' },
		space: { id: SPACE },
		createdAt: 'now',
	});
	const unavailable = (detail?: string) =>
		n8nHttpError(422, problem('OPERATION_UNAVAILABLE', 422, detail ? { detail } : {}));

	it("fetches the message, then marks its conversation read as the line that received it", async () => {
		const LINE_USER = 'pho_usr_line';
		const message = { ...received('imessage'), receivedBy: { id: LINE_USER, kind: 'agent' } };
		const { ctx, calls } = executeContext(markRead, [message, {}]);
		const [[out]] = await executeAction(ctx, [IMESSAGE]);
		expect(calls.map((c) => c.method)).toEqual(['GET', 'POST']);
		expect(String(calls[1].url)).toMatch(new RegExp(`/spaces/${SPACE}/read$`));
		expect(calls[1].qs).toEqual({ actorId: LINE_USER });
		expect(calls[1].body).toBeUndefined();
		expect(out.json).toEqual({ messageId: 'pho_msg_1', conversationId: SPACE, read: true });
	});

	it('lets Photon pick the line when the message names none', async () => {
		const { ctx, calls } = executeContext(markRead, [received('imessage'), {}]);
		await executeAction(ctx, [IMESSAGE]);
		expect(calls[1].qs).toBeUndefined();
	});

	it('explains that iMessage groups have no read receipts', async () => {
		const { ctx } = executeContext(markRead, [
			received('imessage'),
			unavailable('Read is only supported in direct iMessage conversations'),
		]);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(
			'iMessage can only mark messages as read in direct conversations, not in groups.',
		);
	});

	it("refuses another channel's message before marking it read", async () => {
		const { ctx, calls } = executeContext(markRead, [received('sms')]);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(
			'This message is on SMS, not iMessage.',
		);
		expect(writes(calls)).toHaveLength(0);
	});

	it("words OPERATION_UNAVAILABLE for a channel that can't mark messages as read", async () => {
		const { ctx } = executeContext(markRead, [received('telegram'), unavailable()]);
		const error = await executeAction(ctx, ALL_CHANNELS).catch((caught: unknown) => caught);
		expect((error as Error).message).toBe("Telegram can't mark messages as read.");
		expect((error as { description?: string }).description).toBe(
			'Only iMessage messages can be marked as read.',
		);
		expect((error as Error).message).not.toMatch(/group/);
	});

	it('keeps other errors', async () => {
		const { ctx } = executeContext(markRead, [
			received('imessage'),
			n8nHttpError(409, problem('MESSAGE_NOT_READABLE', 409)),
		]);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(
			"This message can't be marked as read.",
		);
	});
});

describe('Contact > Add', () => {
	const add = { resource: 'contact', operation: 'add', handle: TO, contactFields: {} };

	it('returns the existing assignment when the contact is already added', async () => {
		const { ctx, calls } = executeContext(add, [
			n8nHttpError(409, problem('ASSIGNMENT_EXISTS', 409)),
			{
				assignments: [
					{ assignmentId: 'asg_old', handle: TO, assignedPhoneNumber: '+1999', releasedAt: 'x' },
					{ assignmentId: 'asg_1', handle: TO, assignedPhoneNumber: LINE_NUMBER, optIn: { state: 'received' } },
				],
			},
		]);
		const [[out]] = await executeAction(ctx, [IMESSAGE]);
		expect(calls[1].method).toBe('GET');
		expect(out.json).toMatchObject({
			contactId: 'asg_1',
			handle: TO,
			lineNumber: LINE_NUMBER,
			alreadyAdded: true,
			waitingForFirstText: false,
		});
	});

	it('returns the existing assignment when the seats are full', async () => {
		// platforms checks the seat cap before duplicates, so a full plan answers this for a
		// contact that is already added.
		const { ctx } = executeContext(add, [
			n8nHttpError(402, problem('SHARED_LINE_CAP_EXCEEDED', 402)),
			{ assignments: [{ assignmentId: 'asg_1', handle: TO, assignedPhoneNumber: LINE_NUMBER }] },
		]);
		const [[out]] = await executeAction(ctx, [IMESSAGE]);
		expect(out.json).toMatchObject({
			contactId: 'asg_1',
			lineNumber: LINE_NUMBER,
			alreadyAdded: true,
		});
	});

	it('keeps the seats-full error for a contact that is not added', async () => {
		const { ctx } = executeContext(add, [
			n8nHttpError(402, problem('SHARED_LINE_CAP_EXCEEDED', 402)),
			{ assignments: [{ assignmentId: 'asg_2', handle: '+14155550999' }] },
		]);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(
			"Your plan's shared-line seats are full.",
		);
	});

	it('marks a new contact as not already added', async () => {
		const { ctx } = executeContext(add, [
			{ assignmentId: 'asg_1', handle: TO, assignedPhoneNumber: LINE_NUMBER },
		]);
		const [[out]] = await executeAction(ctx, [IMESSAGE]);
		expect(out.json).toMatchObject({ contactId: 'asg_1', alreadyAdded: false, waitingForFirstText: true });
	});

	it('shows a friendly message when the existing assignment cannot be found', async () => {
		const { ctx } = executeContext(add, [
			n8nHttpError(409, problem('ASSIGNMENT_EXISTS', 409)),
			{ assignments: [] },
		]);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(
			'This contact is already on your shared line.',
		);
	});

	it('explains a project in dedicated iMessage mode', async () => {
		const { ctx } = executeContext(add, [n8nHttpError(409, problem('IMESSAGE_MODE_DEDICATED', 409))]);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(
			'This project uses a dedicated iMessage line, so it has no shared line to add contacts to.',
		);
	});
});

describe('Get: text', () => {
	const get = { operation: 'get', messageId: 'pho_msg_1' };
	const message = (content: IDataObject) => ({
		id: 'pho_msg_1',
		platform: 'telegram',
		status: 'received',
		content,
		space: { id: SPACE },
		createdAt: 'now',
	});

	it('uses attachment captions when there is no text part', async () => {
		const { ctx } = executeContext(get, [
			message({
				type: 'group',
				parts: [
					{ type: 'attachment', attachmentId: 'a1', metadata: { caption: { format: 'plain', text: 'First' } } },
					{ type: 'attachment', attachmentId: 'a2', metadata: { caption: { format: 'plain', text: ' ' } } },
					{ type: 'attachment', attachmentId: 'a3', metadata: { caption: { format: 'plain', text: 'Third' } } },
				],
			}),
		]);
		const [[out]] = await executeAction(ctx, [TELEGRAM]);
		expect(out.json.text).toBe('First\nThird');
	});

	it('prefers text parts, and joins several', async () => {
		const { ctx } = executeContext(get, [
			message({
				type: 'group',
				parts: [
					{ type: 'text', text: 'Hello' },
					{ type: 'attachment', attachmentId: 'a1', metadata: { caption: { text: 'ignored' } } },
					{ type: 'text', text: 'there' },
				],
			}),
		]);
		const [[out]] = await executeAction(ctx, [TELEGRAM]);
		expect(out.json.text).toBe('Hello\nthere');
	});

	it('leaves text out for a file without a caption', async () => {
		const { ctx } = executeContext(get, [message({ type: 'attachment', attachmentId: 'a1' })]);
		const [[out]] = await executeAction(ctx, [TELEGRAM]);
		expect(out.json.text).toBeUndefined();
	});
});

describe('Empty message', () => {
	for (const text of ['', '   \n']) {
		it(`refuses ${JSON.stringify(text)} before any request`, async () => {
			const { ctx, calls } = executeContext(
				{ operation: 'send', sendTo: 'contact', from: 'res_line', to: TO, contentKind: 'text', text, options: {} },
				[],
			);
			await expect(executeAction(ctx, [SMS])).rejects.toThrow('The message is empty.');
			expect(calls).toHaveLength(0);
		});
	}

	it('refuses an empty message on a reply before writing anything', async () => {
		const { ctx, calls } = executeContext(
			{ ...reply, contentKind: 'text', text: '' },
			[{ id: SPACE, platform: 'imessage', kind: 'direct', participantIds: [LINE_USER, HUMAN] }],
		);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow('The message is empty.');
		expect(writes(calls)).toHaveLength(0);
	});
});

describe('No line for the channel', () => {
	const smsLine = {
		id: 'res_sms',
		type: 'voip_line',
		state: 'active',
		abilities: ['sms'],
		detail: { phoneNumber: LINE_NUMBER },
	};
	const toContact = (from: string) => ({
		operation: 'send',
		sendTo: 'contact',
		from,
		to: TO,
		contentKind: 'text',
		text: 'Hi',
		options: {},
	});

	it('says the project has no SMS number when From is empty and there is none', async () => {
		const { ctx, calls } = executeContext(toContact(''), [{ resources: [] }]);
		await expect(executeAction(ctx, [SMS])).rejects.toThrow(SMS.emptyState.message);
		expect(calls).toHaveLength(1);
		expect(calls[0]).toMatchObject({ method: 'GET', qs: { ability: 'sms' } });
	});

	it('says the project has no WhatsApp Business number when From is empty and there is none', async () => {
		const { ctx } = executeContext(toContact(''), [{ resources: [] }]);
		await expect(executeAction(ctx, [WHATSAPP])).rejects.toThrow(WHATSAPP.emptyState.message);
	});

	it('asks to choose a line when From is empty and the project has one', async () => {
		const { ctx } = executeContext(toContact(''), [{ resources: [smsLine] }]);
		await expect(executeAction(ctx, [SMS])).rejects.toThrow('Choose a line to send from in "From".');
	});

	it('does not list lines for iMessage, which has shared lines', async () => {
		const { ctx, calls } = executeContext(toContact(''), []);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow('Choose a line to send from in "From".');
		expect(calls).toHaveLength(0);
	});

	it('says the project has no SMS number when the selected line is from another project', async () => {
		const { ctx } = executeContext(toContact('res_elsewhere'), [
			n8nHttpError(404, problem('RESOURCE_NOT_FOUND', 404)),
			{ resources: [] },
		]);
		await expect(executeAction(ctx, [SMS])).rejects.toThrow(SMS.emptyState.message);
	});

	it('keeps the not-found error when the project has other SMS lines', async () => {
		const { ctx } = executeContext(toContact('res_elsewhere'), [
			n8nHttpError(404, problem('RESOURCE_NOT_FOUND', 404)),
			{ resources: [smsLine] },
		]);
		await expect(executeAction(ctx, [SMS])).rejects.not.toThrow(SMS.emptyState.message);
	});
});

describe('Find', () => {
	const direct = { id: SPACE, platform: 'sms', kind: 'direct', participantIds: [LINE_USER, HUMAN], createdAt: 'c1', updatedAt: 'u1' };
	const group = { id: SPACE_2, platform: 'sms', kind: 'group', participantIds: [LINE_USER, HUMAN, HUMAN_2], createdAt: 'c2', updatedAt: 'u2' };
	const line = { id: LINE_USER, kind: 'agent', handle: LINE_NUMBER };
	const person = { id: HUMAN, kind: 'human', handle: TO };
	const other = { id: HUMAN_2, kind: 'human', handle: '+14155550199' };

	it('finds conversations by a formatted phone number, most recently active first, without writing', async () => {
		const { ctx, calls } = executeContext(
			{ resource: 'conversation', operation: 'find', handle: '(415) 555-0123' },
			[{ items: [group, direct] }, line, person, other],
		);
		const [rows] = await executeAction(ctx, [SMS]);
		expect(calls[0]).toMatchObject({
			method: 'GET',
			url: `https://api.staging.photon.codes/v1/projects/${PROJECT}/spaces`,
			qs: {
				participantHandle: TO,
				platform: 'sms',
				orderBy: 'last_message_created_at',
				order: 'desc',
				pageSize: 50,
			},
		});
		expect(writes(calls)).toHaveLength(0);
		expect(rows.map((row) => row.json)).toEqual([
			{ conversationId: SPACE_2, channel: 'sms', isGroup: true, contacts: [TO, '+14155550199'], lines: [LINE_NUMBER], createdAt: 'c2', updatedAt: 'u2' },
			{ conversationId: SPACE, channel: 'sms', isGroup: false, contacts: [TO], lines: [LINE_NUMBER], createdAt: 'c1', updatedAt: 'u1' },
		]);
	});

	it('returns no items when the contact has no conversation', async () => {
		const { ctx } = executeContext({ resource: 'conversation', operation: 'find', handle: TO }, [{ items: [] }]);
		const [rows] = await executeAction(ctx, [SMS]);
		expect(rows).toEqual([]);
	});

	it('finds a contact and its latest conversation, skipping the line and other people', async () => {
		const { ctx, calls } = executeContext(
			{ resource: 'contact', operation: 'find', handle: '415.555.0123' },
			[{ items: [group] }, line, person],
		);
		const [rows] = await executeAction(ctx, [SMS]);
		expect(rows[0].json).toEqual({
			found: true,
			contactId: HUMAN,
			handle: TO,
			channel: 'sms',
			latestConversationId: SPACE_2,
		});
		expect(writes(calls)).toHaveLength(0);
	});

	it('reports a contact that is not found instead of creating one', async () => {
		const { ctx, calls } = executeContext({ resource: 'contact', operation: 'find', handle: TO }, [{ items: [] }]);
		const [rows] = await executeAction(ctx, [SMS]);
		expect(rows[0].json).toEqual({ found: false, handle: TO, channel: 'sms' });
		expect(writes(calls)).toHaveLength(0);
	});

	it('refuses an invalid handle before any request', async () => {
		const { ctx, calls } = executeContext(
			{ resource: 'contact', operation: 'find', handle: 'name@example.com' },
			[],
		);
		await expect(executeAction(ctx, [SMS])).rejects.toThrow(/Email addresses only work with iMessage/);
		expect(calls).toHaveLength(0);
	});

	it('refuses Telegram on Messaging (Photon), which has no Find', async () => {
		const { ctx, calls } = executeContext(
			{ resource: 'conversation', operation: 'find', channel: 'telegram', handle: TO },
			[],
		);
		await expect(executeAction(ctx, ALL_CHANNELS)).rejects.toThrow(
			"Telegram contacts and conversations can't be found by phone number or email.",
		);
		expect(calls).toHaveLength(0);
	});
});

describe('Review fixes', () => {
	it("leaves other projects' lines out of Conversation > Find", async () => {
		const space = { id: SPACE, platform: 'sms', kind: 'direct', participantIds: [LINE_USER, 'pho_usr_ext', HUMAN] };
		const { ctx } = executeContext({ resource: 'conversation', operation: 'find', handle: TO }, [
			{ items: [space] },
			{ id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: { resourceId: 'res_line' } },
			{ id: 'pho_usr_ext', kind: 'agent', handle: '+14155550777', details: { managedBy: 'pho_prj_other' } },
			{ id: HUMAN, kind: 'human', handle: TO },
		]);
		const [rows] = await executeAction(ctx, [SMS]);
		expect(rows[0].json).toMatchObject({ contacts: [TO], lines: [LINE_NUMBER] });
	});

	it('keeps a line whose managedBy is null or empty, as the send path does', async () => {
		for (const managedBy of [null, '']) {
			clearRecipientCache();
			const space = { id: SPACE, platform: 'sms', kind: 'direct', participantIds: [LINE_USER, HUMAN] };
			const { ctx } = executeContext({ resource: 'conversation', operation: 'find', handle: TO }, [
				{ items: [space] },
				{ id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: { managedBy } },
				{ id: HUMAN, kind: 'human', handle: TO },
			]);
			const [rows] = await executeAction(ctx, [SMS]);
			expect(rows[0].json).toMatchObject({ contacts: [TO], lines: [LINE_NUMBER] });
		}
	});

	it('refuses an invalid idempotency key before creating users or a conversation', async () => {
		const { ctx, calls } = executeContext(
			{ operation: 'send', sendTo: 'contact', from: 'res_line', to: TO, contentKind: 'text', text: 'Hi', options: { idempotencyKey: 'bad key' } },
			[],
		);
		await expect(executeAction(ctx, [SMS])).rejects.toThrow('The idempotency key is not valid.');
		expect(calls).toHaveLength(0);
	});

	it('fills the Get Many limit with messages, not read receipts', async () => {
		const message = (n: number) => ({ id: `pho_msg_${n}`, platform: 'imessage', status: 'dispatched', createdAt: 'now', content: { type: 'text', text: `m${n}` }, space: { id: SPACE } });
		const receipt = { id: 'pho_msg_r', platform: 'imessage', status: 'accepted', createdAt: 'now', content: { type: 'message.read' }, space: { id: SPACE } };
		const { ctx } = executeContext(
			{ operation: 'getAll', returnAll: false, limit: 2, filters: { direction: 'sent' } },
			[{ items: [message(1), receipt], nextPageToken: 'p2' }, { items: [message(2)] }],
		);
		const [rows] = await executeAction(ctx, [IMESSAGE]);
		expect(rows.map((row) => row.json.messageId)).toEqual(['pho_msg_1', 'pho_msg_2']);
	});

	it('measures in-memory media rather than trust a stale bytes value', async () => {
		const data = Buffer.alloc(700_000).toString('base64');
		const { ctx, calls } = executeContext(
			{ operation: 'send', sendTo: 'contact', from: 'res_line', to: TO, contentKind: 'file', binaryProperty: 'data', options: {} },
			[],
			{ binaries: { data: { mimeType: 'image/jpeg', data, bytes: 250_000, id: undefined } } },
		);
		await expect(executeAction(ctx, [SMS])).rejects.toThrow(/SMS sends up to 600 KB/);
		expect(calls).toHaveLength(0);
	});
});
