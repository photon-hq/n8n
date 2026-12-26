import type { IDataObject } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import type { PhotonEvent } from '../shared/nodes/shared/types';
import {
	contentText,
	EVENT_TYPES,
	FAILURE_REASONS,
	flattenEvent,
	isOwnMessage,
	failureReason,
	markSeen,
	SEEN_WEBHOOK_IDS_MAX,
	SEEN_WEBHOOK_RETENTION_MS,
} from '../shared/nodes/shared/webhook/events';

// Fixtures follow the @photon-hq/contracts 2026-07-01 event vectors and the staging OpenAPI
// schemas (<Platform>MessageReceivedEvent, Received<Platform>Message, UserSnapshot, SpaceSnapshot).
const PROJECT = 'pho_prj_00000000000000000000000001';
const LINE_HANDLES: Record<string, string> = {
	imessage: '+14155550100',
	sms: '+14155550100',
	whatsapp_business: '+14155550100',
	telegram: '7000000001',
};
const PERSON_HANDLES: Record<string, string> = {
	imessage: '+12025550101',
	sms: '+12025550101',
	whatsapp_business: '+12025550101',
	telegram: '123456789',
};

function user(platform: string, kind: 'human' | 'agent', handle: string, n: number): IDataObject {
	return {
		details: kind === 'agent' ? { resourceId: 'pho_res_00000000000000000000000001' } : {},
		handle,
		id: `pho_usr_0000000000000000000000000${n}`,
		kind,
		metadata: kind === 'human' ? { displayName: 'Example sender' } : {},
		platform,
		projectId: PROJECT,
	};
}

function space(platform: string, kind = 'direct'): IDataObject {
	return {
		details: {},
		id: 'pho_spc_00000000000000000000000001',
		kind,
		metadata: {},
		participantIds: ['pho_usr_00000000000000000000000001', 'pho_usr_00000000000000000000000002'],
		platform,
		projectId: PROJECT,
	};
}

function received(platform: string, content: IDataObject, spaceKind = 'direct'): PhotonEvent {
	return {
		apiVersion: '2026-07-01',
		id: 'pho_evt_00000000000000000000000001',
		source: `${platform}.photon`,
		timestamp: '2026-07-01T12:00:01.000Z',
		type: 'message.received',
		data: {
			projectId: PROJECT,
			object: {
				content,
				createdAt: '2026-07-01T12:00:00.500Z',
				id: 'pho_msg_00000000000000000000000001',
				metadata: {},
				platform,
				projectId: PROJECT,
				sentBy: user(platform, 'human', PERSON_HANDLES[platform], 1),
				receivedBy: user(platform, 'agent', LINE_HANDLES[platform], 2),
				space: space(platform, spaceKind),
				status: 'received',
				timestamps: { receivedAt: '2026-07-01T12:00:00.000Z' },
				updatedAt: '2026-07-01T12:00:00.500Z',
			},
		},
	};
}

function outbound(
	platform: string,
	type: 'message.delivered' | 'message.failed',
	failure?: IDataObject,
): PhotonEvent {
	const status = type === 'message.failed' ? 'failed' : 'delivered';
	return {
		apiVersion: '2026-07-01',
		id: 'pho_evt_00000000000000000000000002',
		source: `${platform}.photon`,
		timestamp: '2026-07-01T12:00:09.000Z',
		type,
		data: {
			projectId: PROJECT,
			object: {
				content: { format: 'plain', text: 'Your order shipped', type: 'text' },
				createdAt: '2026-07-01T12:00:00.000Z',
				id: 'pho_msg_00000000000000000000000002',
				metadata: {},
				platform,
				projectId: PROJECT,
				sentBy: user(platform, 'agent', LINE_HANDLES[platform], 2),
				addressedTo: user(platform, 'human', PERSON_HANDLES[platform], 1),
				space: space(platform),
				status,
				timestamps:
					status === 'failed'
						? { failedAt: '2026-07-01T12:00:05.000Z' }
						: { dispatchedAt: '2026-07-01T12:00:01.000Z', deliveredAt: '2026-07-01T12:00:05.000Z' },
				...(failure ? { failure } : {}),
				updatedAt: '2026-07-01T12:00:05.000Z',
			},
		},
	};
}

const TEXT = { format: 'plain', text: 'Hello', type: 'text' };

describe('flattenEvent', () => {
	it.each(['imessage', 'sms', 'whatsapp_business', 'telegram'])(
		'flattens a received text event on %s',
		(platform) => {
			expect(flattenEvent(received(platform, TEXT))).toEqual({
				event: 'message.received',
				channel: platform,
				conversationId: 'pho_spc_00000000000000000000000001',
				messageId: 'pho_msg_00000000000000000000000001',
				from: PERSON_HANDLES[platform],
				to: LINE_HANDLES[platform],
				text: 'Hello',
				attachments: [],
				isGroup: false,
				receivedAt: '2026-07-01T12:00:00.000Z',
				status: 'received',
				isEdit: false,
			});
		},
	);

	it('handles the minimal contracts vector (no receivedBy, empty participants)', () => {
		const event = received('imessage', TEXT);
		delete (event.data.object as IDataObject).receivedBy;
		(event.data.object.space as IDataObject).participantIds = [];
		const out = flattenEvent(event);
		expect(out.from).toBe('+12025550101');
		expect(out.to).toBeNull();
	});

	it('flattens a single attachment and a voice note', () => {
		const attachment = flattenEvent(
			received('whatsapp_business', {
				attachmentId: 'pho_att_00000000000000000000000001',
				type: 'attachment',
			}),
		);
		expect(attachment.text).toBeNull();
		expect(attachment.attachments).toEqual([
			{
				attachmentId: 'pho_att_00000000000000000000000001',
				type: 'attachment',
				contentType: null,
				filename: null,
				sizeBytes: null,
			},
		]);
		const voice = flattenEvent(
			received('telegram', {
				attachmentId: 'pho_att_00000000000000000000000002',
				metadata: { voice: { durationMs: 12400, waveform: [0.1, 0.4, 0.8] } },
				type: 'voice',
			}),
		);
		expect(voice.attachments).toEqual([
			expect.objectContaining({
				attachmentId: 'pho_att_00000000000000000000000002',
				type: 'voice',
			}),
		]);
	});

	it('joins text and collects every attachment of a group (album) in a group chat', () => {
		const out = flattenEvent(
			received(
				'imessage',
				{
					type: 'group',
					parts: [
						{ format: 'plain', text: 'Look at these', type: 'text' },
						{ attachmentId: 'pho_att_00000000000000000000000001', type: 'attachment' },
						{
							attachmentId: 'pho_att_00000000000000000000000002',
							type: 'attachment',
							contentType: 'image/jpeg',
							filename: 'beach.jpg',
							sizeBytes: 2048,
						},
						{ format: 'markdown', text: '**so nice**', type: 'text' },
						{ type: 'space.typing.update', typing: false },
					],
				},
				'group',
			),
		);
		expect(out.text).toBe('Look at these\n**so nice**');
		expect(out.isGroup).toBe(true);
		expect(out.attachments).toEqual([
			{
				attachmentId: 'pho_att_00000000000000000000000001',
				type: 'attachment',
				contentType: null,
				filename: null,
				sizeBytes: null,
			},
			{
				attachmentId: 'pho_att_00000000000000000000000002',
				type: 'attachment',
				contentType: 'image/jpeg',
				filename: 'beach.jpg',
				sizeBytes: 2048,
			},
		]);
	});

	it.each([
		['direct', false],
		['group', true],
		['thread', true],
		['some_future_kind', true],
	])('sets isGroup for a %s space to %s', (kind, isGroup) => {
		expect(flattenEvent(received('telegram', TEXT, kind)).isGroup).toBe(isGroup);
	});

	it('sets isGroup to false when the space kind is missing', () => {
		const event = received('imessage', TEXT);
		delete (event.data.object.space as IDataObject).kind;
		expect(flattenEvent(event).isGroup).toBe(false);
	});

	it('uses the caption of a received photo as text', () => {
		const out = flattenEvent(
			received('telegram', {
				attachmentId: 'pho_att_00000000000000000000000001',
				metadata: { caption: { format: 'plain', text: 'Our new office' } },
				type: 'attachment',
			}),
		);
		expect(out.text).toBe('Our new office');
		expect(out.attachments).toHaveLength(1);
	});

	it('joins the non-empty captions of an album', () => {
		const out = flattenEvent(
			received('telegram', {
				type: 'group',
				parts: [
					{
						attachmentId: 'pho_att_00000000000000000000000001',
						metadata: { caption: { format: 'plain', text: 'Front' } },
						type: 'attachment',
					},
					{ attachmentId: 'pho_att_00000000000000000000000002', type: 'attachment' },
					{
						attachmentId: 'pho_att_00000000000000000000000003',
						metadata: { caption: { format: 'plain', text: '' } },
						type: 'attachment',
					},
					{
						attachmentId: 'pho_att_00000000000000000000000004',
						metadata: { caption: { format: 'markdown', text: 'Back' } },
						type: 'attachment',
					},
				],
			}),
		);
		expect(out.text).toBe('Front\nBack');
		expect(out.attachments).toHaveLength(4);
	});

	it('prefers text parts over captions', () => {
		const out = flattenEvent(
			received('telegram', {
				type: 'group',
				parts: [
					{ format: 'plain', text: 'Look', type: 'text' },
					{
						attachmentId: 'pho_att_00000000000000000000000001',
						metadata: { caption: { format: 'plain', text: 'Ignored' } },
						type: 'attachment',
					},
				],
			}),
		);
		expect(out.text).toBe('Look');
	});

	it('applies one text rule: whitespace-only texts and captions are skipped, voice captions count', () => {
		const photo = (text: string) => ({
			attachmentId: 'pho_att_00000000000000000000000001',
			metadata: { caption: { format: 'plain', text } },
			type: 'attachment',
		});
		expect(contentText({ type: 'group', parts: [{ type: 'text', format: 'plain', text: '  ' }, photo('Cap')] })).toBe(
			'Cap',
		);
		expect(contentText(photo('   '))).toBeUndefined();
		expect(
			contentText({
				attachmentId: 'pho_att_00000000000000000000000001',
				metadata: { caption: { format: 'plain', text: 'Listen' } },
				type: 'voice',
			}),
		).toBe('Listen');
		expect(contentText(undefined)).toBeUndefined();
	});

	describe('message.updated and message.deleted', () => {
		function changed(type: 'message.updated' | 'message.deleted'): PhotonEvent {
			const event = received('imessage', { type: 'text', format: 'plain', text: 'See you at 7' });
			event.type = type;
			if (type === 'message.deleted') event.data.object.deletedAt = '2026-07-01T12:03:00.000Z';
			return event;
		}

		it('reports an edit as the Message itself after the edit', () => {
			const out = flattenEvent(changed('message.updated'));
			expect(out).toMatchObject({
				event: 'message.updated',
				messageId: 'pho_msg_00000000000000000000000001',
				text: 'See you at 7',
				isEdit: true,
				editedMessageId: 'pho_msg_00000000000000000000000001',
				editedAt: '2026-07-01T12:00:00.500Z',
				receivedAt: '2026-07-01T12:00:00.000Z',
			});
			expect(out).not.toHaveProperty('deletedAt');
		});

		it('reports a deletion with its time, keeping the content', () => {
			const out = flattenEvent(changed('message.deleted'));
			expect(out).toMatchObject({
				event: 'message.deleted',
				text: 'See you at 7',
				isEdit: false,
				deletedAt: '2026-07-01T12:03:00.000Z',
			});
			expect(out).not.toHaveProperty('editedMessageId');
		});
	});

	describe('old edit Messages in history (message.update)', () => {
		const EDITED = 'pho_msg_00000000000000000000000009';
		function edit(
			inner: IDataObject,
			type: 'message.received' | 'message.delivered' = 'message.received',
		): PhotonEvent {
			const event = type === 'message.received' ? received('telegram', {}) : outbound('telegram', type);
			event.data.object.content = { type: 'message.update', content: inner };
			event.data.object.parentMessageId = EDITED;
			return event;
		}

		it('gives the new text of an edited text message, marked as an edit', () => {
			const out = flattenEvent(edit({ type: 'text', format: 'plain', text: 'See you at 7, not 6' }));
			expect(out).toMatchObject({
				event: 'message.received',
				text: 'See you at 7, not 6',
				attachments: [],
				isEdit: true,
				editedMessageId: EDITED,
			});
			expect(out).not.toHaveProperty('replyToMessageId');
		});

		it('gives the new caption and the file of an edited caption', () => {
			const out = flattenEvent(
				edit({
					type: 'attachment',
					attachmentId: 'pho_att_00000000000000000000000001',
					metadata: { caption: { format: 'plain', text: 'New caption' } },
				}),
			);
			expect(out.text).toBe('New caption');
			expect(out.attachments).toEqual([
				expect.objectContaining({ attachmentId: 'pho_att_00000000000000000000000001', type: 'attachment' }),
			]);
			expect(out.isEdit).toBe(true);
		});

		it('gives null text for a cleared caption', () => {
			const out = flattenEvent(
				edit({ type: 'attachment', attachmentId: 'pho_att_00000000000000000000000001' }),
			);
			expect(out).toMatchObject({ text: null, isEdit: true, editedMessageId: EDITED });
		});

		it('unwraps an edited group', () => {
			const out = flattenEvent(
				edit({
					type: 'group',
					parts: [
						{
							type: 'attachment',
							attachmentId: 'pho_att_00000000000000000000000001',
							metadata: { caption: { format: 'plain', text: 'Live photo' } },
						},
						{ type: 'attachment', attachmentId: 'pho_att_00000000000000000000000002' },
					],
				}),
			);
			expect(out.text).toBe('Live photo');
			expect(out.attachments).toHaveLength(2);
		});

		it("marks the bot's own edit on a Delivered event", () => {
			const out = flattenEvent(edit({ type: 'text', format: 'plain', text: 'Fixed' }, 'message.delivered'));
			expect(out).toMatchObject({ event: 'message.delivered', text: 'Fixed', isEdit: true, editedMessageId: EDITED });
			expect(out).not.toHaveProperty('replyToMessageId');
		});
	});

	it('includes replyToMessageId and the raw event when asked', () => {
		const event = received('sms', TEXT);
		event.data.object.parentMessageId = 'pho_msg_00000000000000000000000009';
		const out = flattenEvent(event, { includeRaw: true });
		expect(out.replyToMessageId).toBe('pho_msg_00000000000000000000000009');
		expect(out.raw).toBe(event);
		expect(flattenEvent(received('sms', TEXT))).not.toHaveProperty('raw');
	});

	it('flattens a delivered event: from is the line, to is the recipient', () => {
		const out = flattenEvent(outbound('sms', 'message.delivered'));
		expect(out).toMatchObject({
			event: 'message.delivered',
			from: '+14155550100',
			to: '+12025550101',
			text: 'Your order shipped',
			status: 'delivered',
			receivedAt: '2026-07-01T12:00:05.000Z',
		});
		expect(out).not.toHaveProperty('failureCode');
	});

	it('maps the WhatsApp Business 24-hour window', () => {
		const out = flattenEvent(
			outbound('whatsapp_business', 'message.failed', {
				code: 'recipient_unreachable',
				message: 'The recipient could not be reached.',
			}),
		);
		expect(out.status).toBe('failed');
		expect(out.receivedAt).toBe('2026-07-01T12:00:05.000Z');
		expect(out.failureCode).toBe('recipient_unreachable');
		expect(out.failureReason).toMatch(/24-hour/);
		expect(out.failureReason).toMatch(/message you again/);
		// The code also means the number is not on WhatsApp, so the window is not the only cause.
		expect(out.failureReason).toMatch(/not on WhatsApp/);
	});

	it.each(['sender_not_authorized', 'recipient_unreachable'])(
		'maps Telegram %s to "start a chat with the bot first"',
		(code) => {
			const out = flattenEvent(outbound('telegram', 'message.failed', { code, message: 'x' }));
			expect(out.failureCode).toBe(code);
			expect(out.failureReason).toMatch(/Start/);
			expect(out.failureReason).toMatch(/bot/);
		},
	);

	it('uses the generic reason for the same codes on other platforms', () => {
		const sms = flattenEvent(
			outbound('sms', 'message.failed', { code: 'recipient_unreachable', message: 'x' }),
		);
		expect(sms.failureReason).toBe(FAILURE_REASONS.recipient_unreachable);
		expect(sms.failureReason).not.toMatch(/24-hour|bot/);
	});

	it('covers every failure code in the contracts catalog', () => {
		const catalog = [
			'message_blocked',
			'message_blocked_by_carrier',
			'message_content_invalid',
			'message_delivery_failed',
			'message_expired',
			'message_failed',
			'message_rate_limited',
			'message_rejected',
			'message_submission_unknown',
			'message_too_large',
			'message_type_unsupported',
			'messaging_unavailable',
			'recipient_invalid',
			'recipient_opted_out',
			'recipient_unreachable',
			'sender_not_authorized',
			'sender_registration_required',
			'sender_unavailable',
		];
		expect(Object.keys(FAILURE_REASONS).sort()).toEqual(catalog);
	});

	it('falls back to failure.message for an unknown code', () => {
		const out = flattenEvent(
			outbound('imessage', 'message.failed', { code: 'brand_new_code', message: 'Something new.' }),
		);
		expect(out.failureCode).toBe('brand_new_code');
		expect(out.failureReason).toBe('Something new.');
	});
});

describe('isOwnMessage', () => {
	it('is true only for agent senders', () => {
		expect(isOwnMessage(received('imessage', TEXT))).toBe(false);
		expect(isOwnMessage(outbound('imessage', 'message.delivered'))).toBe(true);
		const malformed = { ...received('sms', TEXT), data: { projectId: PROJECT, object: {} } };
		expect(isOwnMessage(malformed)).toBe(false);
	});

	it("is false for another project's line, which carries details.managedBy", () => {
		const event = received('imessage', TEXT);
		const object = event.data.object as Record<string, unknown>;
		object.sentBy = { id: 'pho_usr_x', handle: '+18885550100', kind: 'agent', details: { managedBy: 'pair_1' } };
		expect(isOwnMessage(event)).toBe(false);
	});

	it("is false for another project's line even when it also carries a resourceId", () => {
		const event = outbound('imessage', 'message.delivered');
		const object = event.data.object as Record<string, unknown>;
		object.sentBy = {
			id: 'pho_usr_x',
			handle: '+18885550100',
			kind: 'agent',
			details: { managedBy: 'pair_1', resourceId: 'pho_res_00000000000000000000000009' },
		};
		expect(isOwnMessage(event)).toBe(false);
	});

	it('is false for a shared line, which carries no resourceId', () => {
		const event = received('imessage', TEXT);
		const object = event.data.object as Record<string, unknown>;
		object.sentBy = { id: 'pho_usr_x', handle: '+18885550100', kind: 'agent', details: { type: 'shared' } };
		expect(isOwnMessage(event)).toBe(false);
	});
});

describe('EVENT_TYPES', () => {
	it('uses the Photon event names', () => {
		expect(EVENT_TYPES).toEqual({
			received: 'message.received',
			delivered: 'message.delivered',
			failed: 'message.failed',
			updated: 'message.updated',
			deleted: 'message.deleted',
		});
	});
});

describe('markSeen', () => {
	const ids = (data: IDataObject) => (data.seenWebhooks as Array<[string, number]>).map(([id]) => id);

	it('returns false the first time and true after', () => {
		const data: IDataObject = {};
		expect(markSeen(data, 'a')).toBe(false);
		expect(markSeen(data, 'a')).toBe(true);
		expect(ids(data)).toEqual(['a']);
	});

	it('evicts the least recently seen id past the cap', () => {
		const data: IDataObject = {};
		markSeen(data, 'a', 3);
		markSeen(data, 'b', 3);
		markSeen(data, 'c', 3);
		markSeen(data, 'a', 3); // refresh a: b is now the oldest
		expect(markSeen(data, 'd', 3)).toBe(false);
		expect(ids(data)).toEqual(['c', 'a', 'd']);
		expect(markSeen(data, 'b', 3)).toBe(false);
		expect(markSeen(data, 'a', 3)).toBe(true);
	});

	it("remembers an id through Photon's retry period, whatever came in between, then forgets it", () => {
		const data: IDataObject = {};
		const start = Date.parse('2026-12-01T00:00:00Z');
		const hour = 60 * 60 * 1000;
		markSeen(data, 'retried', SEEN_WEBHOOK_IDS_MAX, start);
		// 1,500 other deliveries over four days: more than the old 500-id list kept.
		for (let i = 0; i < 1500; i++) markSeen(data, `id-${i}`, SEEN_WEBHOOK_IDS_MAX, start + i * 230_000);
		expect(markSeen(data, 'retried', SEEN_WEBHOOK_IDS_MAX, start + 4 * 24 * hour)).toBe(true);
		// Past the retention, ids are dropped.
		const later = start + 4 * 24 * hour + SEEN_WEBHOOK_RETENTION_MS;
		expect(markSeen(data, 'id-0', SEEN_WEBHOOK_IDS_MAX, later)).toBe(false);
		expect(ids(data)).toEqual(['id-0']);
	});

	it('keeps ids from the old list as seen, and tolerates junk in static data', () => {
		const data: IDataObject = {
			seenWebhookIds: [1, null, 'x'] as unknown as string[],
			seenWebhooks: [['ok', 5], 'junk', ['bad', 'time']] as unknown as IDataObject[],
		};
		const now = 10;
		expect(markSeen(data, 'x', SEEN_WEBHOOK_IDS_MAX, now)).toBe(true);
		expect(data.seenWebhookIds).toBeUndefined();
		expect(markSeen(data, 'ok', SEEN_WEBHOOK_IDS_MAX, now)).toBe(true);
		for (let i = 0; i < SEEN_WEBHOOK_IDS_MAX + 100; i++) markSeen(data, `id-${i}`, SEEN_WEBHOOK_IDS_MAX, now);
		expect(ids(data)).toHaveLength(SEEN_WEBHOOK_IDS_MAX);
		expect(ids(data)[0]).toBe('id-100');
	});
});

describe('failureReason', () => {
	it('never returns inherited Object members for unknown codes', () => {
		expect(failureReason('constructor', 'imessage', 'Photon said no')).toBe('Photon said no');
		expect(failureReason('toString', 'not_a_platform')).toBe('toString');
		expect(failureReason('message_expired', '__proto__')).toMatch(/expired/);
	});
});
