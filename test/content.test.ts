import { describe, expect, it } from 'vitest';
import type { IDataObject } from 'n8n-workflow';
import { buildSendBody, content } from '../shared/nodes/shared/content';

/**
 * Hand-written copies of the relevant schemas from the staging OpenAPI spec
 * (components.schemas.SendMessageRequest, SendTextContent, SendAttachmentContent,
 * SendAttachmentCaption, SendVoiceContent, SendGroupContent, SendMessageUpdateContent,
 * SendMessageDeleteContent, SendTelegramOptions). Every one is `additionalProperties: false`.
 */
type Shape = { required: string[]; props: Record<string, (value: unknown) => boolean> };

const nonEmpty = (value: unknown) => typeof value === 'string' && value.length >= 1;
const constant = (expected: string) => (value: unknown) => value === expected;
const pattern = (regex: RegExp) => (value: unknown) =>
	typeof value === 'string' && regex.test(value);
const typeId = (prefix: string) => pattern(new RegExp(`^${prefix}_[0-7][0-9a-hjkmnp-tv-z]{25}$`));

function conforms(value: unknown, shape: Shape): boolean {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
	const object = value as Record<string, unknown>;
	if (!shape.required.every((key) => key in object)) return false;
	return Object.entries(object).every(([key, field]) => shape.props[key]?.(field) ?? false);
}

const caption: Shape = {
	required: ['format', 'text'],
	props: { format: nonEmpty, text: nonEmpty },
};
const text: Shape = {
	required: ['type', 'format', 'text'],
	props: { type: constant('text'), format: nonEmpty, text: nonEmpty },
};
const attachment: Shape = {
	required: ['type', 'attachmentId'],
	props: {
		type: constant('attachment'),
		attachmentId: typeId('pho_att'),
		metadata: (value) =>
			conforms(value, { required: [], props: { caption: (c) => conforms(c, caption) } }),
	},
};
const voice: Shape = {
	required: ['type', 'attachmentId'],
	props: { type: constant('voice'), attachmentId: typeId('pho_att') },
};
const leaf = (value: unknown) =>
	conforms(value, text) || conforms(value, attachment) || conforms(value, voice);
const group: Shape = {
	required: ['type', 'parts'],
	props: {
		type: constant('group'),
		parts: (value) => Array.isArray(value) && value.length >= 1 && value.every(leaf),
	},
};
const messageUpdate: Shape = {
	required: ['type', 'content'],
	props: {
		type: constant('message.update'),
		content: (value) => leaf(value) || conforms(value, group),
	},
};
const messageDelete: Shape = {
	required: ['type'],
	props: { type: constant('message.delete'), reason: nonEmpty, scope: nonEmpty },
};
const sendContent = (value: unknown) =>
	[text, attachment, voice, group, messageUpdate, messageDelete].some((shape) =>
		conforms(value, shape),
	);
const telegramOptions: Shape = {
	required: [],
	props: {
		richMessage: (value) => typeof value === 'boolean',
		sendAs: constant('file'),
	},
};
const sendMessageRequest: Shape = {
	required: ['content', 'senderId', 'spaceId'],
	props: {
		content: sendContent,
		parentMessageId: typeId('pho_msg'),
		senderId: typeId('pho_usr'),
		spaceId: typeId('pho_spc'),
		telegram: (value) => conforms(value, telegramOptions),
	},
};

const ATT = 'pho_att_01kyx9xp00e008000000000001';
const ATT2 = 'pho_att_01kyx9xp00e008000000000002';
const SPACE = 'pho_spc_01kyx9xp00e008000000000001';
const USER = 'pho_usr_01kyx9xp00e008000000000001';
const MSG = 'pho_msg_01kyx9xp00e008000000000001';

describe('content builders', () => {
	it('builds text with a required format', () => {
		expect(content.text('Hi')).toEqual({ type: 'text', format: 'plain', text: 'Hi' });
		expect(conforms(content.text('**Hi**', 'markdown'), text)).toBe(true);
	});

	it('puts the caption in metadata.caption with format and text', () => {
		expect(content.attachment(ATT)).toEqual({ type: 'attachment', attachmentId: ATT });
		const withCaption = content.attachment(ATT, 'The **receipt**', 'markdown');
		expect(withCaption).toEqual({
			type: 'attachment',
			attachmentId: ATT,
			metadata: { caption: { format: 'markdown', text: 'The **receipt**' } },
		});
		expect(conforms(withCaption, attachment)).toBe(true);
		expect(content.attachment(ATT, '')).not.toHaveProperty('metadata');
	});

	it('builds voice, group, message.update and message.delete', () => {
		expect(conforms(content.voice(ATT), voice)).toBe(true);
		const album = content.group([content.attachment(ATT, 'one'), content.attachment(ATT2)]);
		expect(album).toEqual({
			type: 'group',
			parts: [
				{
					type: 'attachment',
					attachmentId: ATT,
					metadata: { caption: { format: 'plain', text: 'one' } },
				},
				{ type: 'attachment', attachmentId: ATT2 },
			],
		});
		expect(conforms(album, group)).toBe(true);

		const edit = content.textUpdate('Fixed', 'markdown');
		expect(edit).toEqual({
			type: 'message.update',
			content: { type: 'text', format: 'markdown', text: 'Fixed' },
		});
		expect(conforms(edit, messageUpdate)).toBe(true);

		const captionEdit = content.captionUpdate(ATT, 'New caption', 'markdown');
		expect(captionEdit).toEqual({
			type: 'message.update',
			content: {
				type: 'attachment',
				attachmentId: ATT,
				metadata: { caption: { format: 'markdown', text: 'New caption' } },
			},
		});
		expect(conforms(captionEdit, messageUpdate)).toBe(true);
		const cleared = content.captionUpdate(ATT, '');
		expect(cleared).toEqual({ type: 'message.update', content: { type: 'attachment', attachmentId: ATT } });
		expect(conforms(cleared, messageUpdate)).toBe(true);

		expect(content.messageDelete()).toEqual({ type: 'message.delete' });
		const unsend = content.messageDelete('mistake', 'everyone');
		expect(unsend).toEqual({ type: 'message.delete', reason: 'mistake', scope: 'everyone' });
		expect(conforms(unsend, messageDelete)).toBe(true);
	});
});

describe('buildSendBody', () => {
	it('builds a SendMessageRequest', () => {
		const body = buildSendBody({ spaceId: SPACE, senderId: USER, content: content.text('Hi') });
		expect(body).toEqual({ spaceId: SPACE, senderId: USER, content: content.text('Hi') });
		expect(conforms(body, sendMessageRequest)).toBe(true);
	});

	it('adds parentMessageId and Telegram options that apply to the content', () => {
		const reply = buildSendBody({
			spaceId: SPACE,
			senderId: USER,
			content: content.text('Thanks!'),
			parentMessageId: MSG,
			telegram: { richMessage: false, sendAs: 'file' },
		});
		expect(reply).toEqual({
			spaceId: SPACE,
			senderId: USER,
			content: { type: 'text', format: 'plain', text: 'Thanks!' },
			parentMessageId: MSG,
			telegram: { richMessage: false },
		});
		expect(conforms(reply, sendMessageRequest)).toBe(true);

		const file = buildSendBody({
			spaceId: SPACE,
			senderId: USER,
			content: content.attachment(ATT),
			telegram: { richMessage: true, sendAs: 'file' },
		});
		expect(file.telegram).toEqual({ sendAs: 'file' });
		expect(conforms(file, sendMessageRequest)).toBe(true);
	});

	it('leaves telegram out when no option applies', () => {
		const body: IDataObject = buildSendBody({
			spaceId: SPACE,
			senderId: USER,
			content: content.voice(ATT),
			telegram: { richMessage: true },
		});
		expect(body).not.toHaveProperty('telegram');
		expect(
			buildSendBody({ spaceId: SPACE, senderId: USER, content: content.text('x'), telegram: {} }),
		).not.toHaveProperty('telegram');
	});

	it('the structural check rejects unknown fields', () => {
		expect(conforms({ type: 'text', format: 'plain', text: 'x', extra: 1 }, text)).toBe(false);
		expect(conforms({ type: 'text', text: 'x' }, text)).toBe(false);
	});
});
