import type { IDataObject } from 'n8n-workflow';
import { beforeEach, describe, expect, it } from 'vitest';
import { ALL_CHANNELS, SMS, TELEGRAM } from '../shared/nodes/shared/channels';
import { executeAction } from '../shared/nodes/shared/factory/execute';
import { clearRecipientCache } from '../shared/nodes/shared/recipients';
import { fakeContext, n8nHttpError, problem } from './photonHarness';

const PROJECT = 'pho_prj_01kyx9xp00e008000000000001';
const SPACE = 'pho_spc_01kyx9xp00e008000000000001';
const MESSAGE = 'pho_msg_01kyx9xp00e008000000000001';
const BOT = 'pho_usr_01kyx9xp00e008000000000002';
const HUMAN = 'pho_usr_01kyx9xp00e008000000000001';

function run(parameters: Record<string, unknown>, responses: unknown[], channels = [TELEGRAM]) {
	const fake = fakeContext(responses, {
		parameters: { project: PROJECT, resource: 'message', messageId: MESSAGE, ...parameters },
	});
	Object.assign(fake.ctx, { getInputData: () => [{ json: {} }], continueOnFail: () => false });
	return {
		...fake,
		result: async () =>
			((await executeAction(fake.ctx, channels)) as Array<Array<{ json: IDataObject }>>)[0][0].json,
	};
}

function sentByBot(platform = 'telegram') {
	return {
		id: MESSAGE,
		platform,
		status: 'delivered',
		content: { type: 'text', text: 'Hi' },
		sentBy: { id: BOT, kind: 'agent', handle: '987654321' },
		space: { id: SPACE },
		createdAt: 'now',
	};
}

/** The empty 202 that PATCH and DELETE answer with. */
const ACCEPTED = { statusCode: 202, body: '' };
const ALREADY_DELETED = { statusCode: 204, body: '' };

beforeEach(() => clearRecipientCache());

describe('Edit and Delete on Telegram before delivery', () => {
	for (const operation of ['edit', 'delete']) {
		it(`refuses to ${operation} a message that is not delivered yet, before changing anything`, async () => {
			const { calls, result } = run({ operation, text: 'Updated' }, [
				{ ...sentByBot(), status: 'dispatched' },
			]);
			await expect(result()).rejects.toThrow(/isn't delivered yet/);
			expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
		});

		it(`refuses to ${operation} a message that failed`, async () => {
			const { result } = run({ operation, text: 'Updated' }, [{ ...sentByBot(), status: 'failed' }]);
			await expect(result()).rejects.toThrow(/This message failed/);
		});
	}
});

describe('Edit', () => {
	it('patches the message with the new text in the chosen format', async () => {
		const { calls, result } = run(
			{ operation: 'edit', text: '*Updated*', options: { textFormat: 'markdown' } },
			[sentByBot(), ACCEPTED],
		);
		await result();
		expect(calls[1].method).toBe('PATCH');
		expect(String(calls[1].url)).toMatch(new RegExp(`/v1/projects/${PROJECT}/messages/${MESSAGE}$`));
		expect(calls[1].body).toEqual({
			content: { type: 'text', format: 'markdown', text: '*Updated*' },
		});
		expect((calls[1].headers as IDataObject)['Idempotency-Key']).toBeTruthy();
	});

	it('sends plain text without a format option', async () => {
		const { calls, result } = run({ operation: 'edit', text: 'Updated' }, [sentByBot(), ACCEPTED]);
		await result();
		expect((calls[1].body as IDataObject).content).toEqual({
			type: 'text',
			format: 'plain',
			text: 'Updated',
		});
	});

	it('refuses to empty a text message before sending anything', async () => {
		const { calls, result } = run({ operation: 'edit', text: '  ' }, [sentByBot()]);
		await expect(result()).rejects.toThrow('The message is empty.');
		expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
	});

	it('reports an accepted edit, not a finished one', async () => {
		const { result } = run({ operation: 'edit', text: 'Updated' }, [sentByBot(), ACCEPTED]);
		expect(await result()).toEqual({
			messageId: MESSAGE,
			conversationId: SPACE,
			channel: 'telegram',
			status: 'accepted',
		});
	});
});

describe('Edit on a file', () => {
	const ATTACHMENT = 'pho_att_01kyx9xp00e008000000000001';
	const withContent = (content: IDataObject) => ({ ...sentByBot(), content });

	it("changes a file's caption, keeping the file", async () => {
		const { calls, result } = run(
			{ operation: 'edit', text: 'New caption', options: { textFormat: 'markdown' } },
			[
				withContent({
					type: 'attachment',
					attachmentId: ATTACHMENT,
					metadata: { caption: { format: 'plain', text: 'Old' } },
				}),
				ACCEPTED,
			],
		);
		await result();
		expect((calls[1].body as IDataObject).content).toEqual({
			type: 'attachment',
			attachmentId: ATTACHMENT,
			metadata: { caption: { format: 'markdown', text: 'New caption' } },
		});
	});

	it('removes the caption when the new text is empty', async () => {
		const { calls, result } = run({ operation: 'edit', text: ' ' }, [
			withContent({ type: 'attachment', attachmentId: ATTACHMENT }),
			ACCEPTED,
		]);
		await result();
		expect((calls[1].body as IDataObject).content).toEqual({
			type: 'attachment',
			attachmentId: ATTACHMENT,
		});
	});

	it.each([
		['a voice message', { type: 'voice', attachmentId: ATTACHMENT }, 'Voice messages cannot be edited.'],
		[
			'an album',
			{ type: 'group', parts: [{ type: 'attachment', attachmentId: ATTACHMENT }] },
			'Messages with several files (albums) cannot be edited.',
		],
		[
			'an edit',
			{ type: 'message.update', content: { type: 'text', format: 'plain', text: 'x' } },
			'Only text messages and files you sent can be edited.',
		],
	])('refuses %s before sending', async (_name, content, message) => {
		const { calls, result } = run({ operation: 'edit', text: 'New' }, [withContent(content)]);
		await expect(result()).rejects.toThrow(message);
		expect(calls).toHaveLength(1);
	});
});

describe('Delete', () => {
	it('deletes the message itself and reports an accepted delete, not a finished one', async () => {
		const { calls, result } = run({ operation: 'delete' }, [sentByBot(), ACCEPTED]);
		const out = await result();
		expect(calls[1].method).toBe('DELETE');
		expect(String(calls[1].url)).toMatch(new RegExp(`/v1/projects/${PROJECT}/messages/${MESSAGE}$`));
		expect(calls[1].body).toBeUndefined();
		expect((calls[1].headers as IDataObject)['Idempotency-Key']).toBeUndefined();
		expect(out).toEqual({
			messageId: MESSAGE,
			conversationId: SPACE,
			channel: 'telegram',
			status: 'accepted',
		});
	});

	it('reports a message that is already deleted', async () => {
		const { result } = run({ operation: 'delete' }, [sentByBot(), ALREADY_DELETED]);
		expect(await result()).toMatchObject({ messageId: MESSAGE, status: 'deleted' });
	});

	it('refuses a message from another channel before changing anything', async () => {
		const { calls, result } = run({ operation: 'delete' }, [sentByBot('whatsapp_business')]);
		await expect(result()).rejects.toThrow('This message is on WhatsApp Business, not Telegram.');
		expect(calls).toHaveLength(1);
	});

	it('still refuses a message a person sent', async () => {
		const received = { ...sentByBot(), sentBy: { id: HUMAN, kind: 'human' } };
		const { result } = run({ operation: 'delete' }, [received]);
		await expect(result()).rejects.toThrow('Only messages your project sent can be changed.');
	});

	it("words the API's errors for Telegram", async () => {
		const { result } = run({ operation: 'delete' }, [
			sentByBot(),
			n8nHttpError(422, problem('SPACE_NOT_SENDABLE', 422)),
		]);
		await expect(result()).rejects.toThrow('Telegram bots can only send to private chats.');
	});
});

describe('Get', () => {
	it('refuses a message from another channel on a single-channel node', async () => {
		const { result } = run({ operation: 'get' }, [sentByBot('telegram')], [SMS]);
		await expect(result()).rejects.toThrow('This message is on Telegram, not SMS.');
	});

	it('gets a message on any channel from Messaging (Photon)', async () => {
		const { calls, result } = run({ operation: 'get' }, [sentByBot('telegram')], ALL_CHANNELS);
		expect(await result()).toMatchObject({ messageId: MESSAGE, channel: 'telegram' });
		expect(calls).toHaveLength(1);
	});

	it('reports an edit as the content it carries, with isEdit and editedMessageId', async () => {
		const EDITED = 'pho_msg_01kyx9xp00e008000000000009';
		const edit = {
			...sentByBot(),
			status: 'received',
			sentBy: { id: HUMAN, kind: 'human', handle: '123456789' },
			parentMessageId: EDITED,
			content: { type: 'message.update', content: { type: 'text', format: 'plain', text: 'Fixed' } },
		};
		const out = await run({ operation: 'get' }, [edit]).result();
		expect(out).toMatchObject({ text: 'Fixed', contentType: 'text', isEdit: true, editedMessageId: EDITED });
		expect(out.replyToMessageId).toBeUndefined();
	});

	it('keeps replyToMessageId for a reply and uses the trigger text rule', async () => {
		const reply = {
			...sentByBot(),
			parentMessageId: 'pho_msg_01kyx9xp00e008000000000009',
			content: {
				type: 'group',
				parts: [
					{ type: 'text', format: 'plain', text: '   ' },
					{ type: 'attachment', attachmentId: 'a', metadata: { caption: { format: 'plain', text: 'Cap' } } },
				],
			},
		};
		const out = await run({ operation: 'get' }, [reply]).result();
		expect(out).toMatchObject({
			text: 'Cap',
			contentType: 'group',
			isEdit: false,
			replyToMessageId: 'pho_msg_01kyx9xp00e008000000000009',
		});
		expect(out.editedMessageId).toBeUndefined();
	});

	it("words the API's errors for the node's channel", async () => {
		const { result } = run({ operation: 'get' }, [
			n8nHttpError(422, problem('SPACE_NOT_SENDABLE', 422)),
		]);
		await expect(result()).rejects.toThrow('Telegram bots can only send to private chats.');
	});
});

describe('Show Typing', () => {
	const typing = { resource: 'conversation', operation: 'typing', conversationId: SPACE, typing: true };

	it('refuses a conversation from another channel', async () => {
		const { calls, result } = run(typing, [
			{ id: SPACE, platform: 'imessage', participantIds: [HUMAN, BOT] },
		]);
		await expect(result()).rejects.toThrow('This conversation is on iMessage, not Telegram.');
		expect(calls).toHaveLength(1);
	});

	it("shows typing from the bot in the conversation, with Telegram's error wording", async () => {
		const { calls, result } = run(typing, [
			{ id: SPACE, platform: 'telegram', participantIds: [HUMAN, BOT] },
			{ id: HUMAN, handle: '123456789', kind: 'human' },
			{ id: BOT, handle: '987654321', kind: 'agent', details: { resourceId: 'res_bot' } },
			n8nHttpError(422, problem('SPACE_NOT_SENDABLE', 422)),
		]);
		await expect(result()).rejects.toThrow('Telegram bots can only send to private chats.');
		expect(calls[3].method).toBe('POST');
		expect(String(calls[3].url)).toMatch(new RegExp(`/v1/projects/${PROJECT}/messages$`));
		expect(calls[3].body).toEqual({
			spaceId: SPACE,
			senderId: BOT,
			content: { type: 'typing', active: true },
		});
	});
});
