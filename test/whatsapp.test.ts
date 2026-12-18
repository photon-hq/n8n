import type { IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { PhotonMessaging } from '../packages/n8n-nodes-photon/nodes/PhotonMessaging/PhotonMessaging.node';
import { PhotonMessagingTrigger } from '../packages/n8n-nodes-photon/nodes/PhotonMessaging/PhotonMessagingTrigger.node';
import { PhotonWhatsapp } from '../packages/n8n-nodes-whatsapp/nodes/PhotonWhatsapp/PhotonWhatsapp.node';
import { PhotonWhatsappTrigger } from '../packages/n8n-nodes-whatsapp/nodes/PhotonWhatsapp/PhotonWhatsappTrigger.node';
import { ALL_CHANNELS, channelFor, IMESSAGE, WHATSAPP } from '../shared/nodes/shared/channels';
import { executeAction } from '../shared/nodes/shared/factory/execute';
import { makeGetLines } from '../shared/nodes/shared/pickers';
import { RECIPIENT_LIMITS } from '../shared/nodes/shared/recipients';
import { failureReason } from '../shared/nodes/shared/webhook/events';
import { fakeContext } from './photonHarness';

const WINDOW_SENTENCE =
	"WhatsApp only allows messages within 24 hours of the contact's last message.";

function property(properties: INodeProperties[], name: string, resource = 'message') {
	return properties.find(
		(candidate) =>
			candidate.name === name &&
			(candidate.displayOptions?.show?.resource === undefined ||
				candidate.displayOptions.show.resource.includes(resource)),
	);
}

function optionValues(prop: INodeProperties | undefined): unknown[] {
	return ((prop?.options ?? []) as Array<{ value?: unknown }>).map((option) => option.value);
}

describe('WHATSAPP channel definition', () => {
	it('is WhatsApp Business with one recipient, no groups and no shared lines', () => {
		expect(WHATSAPP.platform).toBe('whatsapp_business');
		expect(WHATSAPP.groups).toBe(false);
		expect(WHATSAPP.maxRecipients).toBe(1);
		expect(WHATSAPP.maxRecipients).toBe(RECIPIENT_LIMITS.whatsapp_business.max);
		expect(WHATSAPP.assignmentsSegment).toBeUndefined();
		expect(WHATSAPP.captions).toBe(false);
	});

	it('offers only what the WhatsApp Business send path supports: text, no typing or mark read', () => {
		expect(WHATSAPP.contentKinds).toEqual(['text']);
		expect(WHATSAPP.operations).toEqual([
			'message.send',
			'message.get',
			'message.getAll',
			'contact.find',
			'conversation.find',
		]);
		expect(WHATSAPP.operations).not.toContain('conversation.typing');
		expect(WHATSAPP.operations).not.toContain('message.markRead');
	});

	it('links the empty From state to WhatsApp setup in the Photon Dashboard', () => {
		expect(WHATSAPP.emptyState.url).toBe(
			'https://app.beta.photon.codes/project/platforms/whatsapp-business',
		);
		expect(WHATSAPP.emptyState.message).toMatch(/Photon Dashboard/);
		expect(WHATSAPP.emptyState.message).toMatch(/inside n8n/);
	});

	it('warns about the 24-hour window on Send', () => {
		expect(WHATSAPP.sendNotice).toContain(WINDOW_SENTENCE);
	});

	it('comes right after iMessage in ALL_CHANNELS', () => {
		expect(ALL_CHANNELS.indexOf(WHATSAPP)).toBe(ALL_CHANNELS.indexOf(IMESSAGE) + 1);
		expect(channelFor('whatsapp_business')).toBe(WHATSAPP);
	});
});

describe('WhatsApp Business node', () => {
	const description = new PhotonWhatsapp().description;
	const properties = description.properties;

	it('is named for its file and class', () => {
		expect(description.name).toBe('photonWhatsapp');
		expect(description.icon).toEqual({ light: 'file:whatsapp.svg', dark: 'file:whatsapp.dark.svg' });
		expect(description.usableAsTool).toMatchObject({
			replacements: { description: expect.stringContaining('24 hours') },
		});
	});

	it('says why to pick it over the built-in WhatsApp node', () => {
		expect(description.description).toMatch(/No Meta app/);
		expect(description.description).toMatch(/no expiring tokens/);
	});

	it('offers Send, Get and Get Many on messages, and Find on contacts and conversations', () => {
		expect(optionValues(property(properties, 'resource'))).toEqual(['message', 'contact', 'conversation']);
		expect(optionValues(property(properties, 'operation'))).toEqual(['send', 'get', 'getAll']);
	});

	it('does not offer typing or Mark as Read anywhere', () => {
		const json = JSON.stringify(properties);
		expect(json).not.toMatch(/typing/i);
		expect(json).not.toContain('markRead');
	});

	it('sends text to one contact or replies in this conversation', () => {
		const sendTo = property(properties, 'sendTo');
		expect(optionValues(sendTo)).toEqual(['contact', 'conversation']);
		expect(sendTo?.default).toBe('conversation');
		expect(optionValues(property(properties, 'contentKind'))).toEqual(['text']);
		expect(property(properties, 'recipients')).toBeUndefined();
		expect(property(properties, 'caption')).toBeUndefined();
	});

	it('shows the 24-hour notice on Send', () => {
		const notice = property(properties, 'sendNotice');
		expect(notice?.type).toBe('notice');
		expect(notice?.displayName).toContain(WINDOW_SENTENCE);
	});

	it('has a trigger for new, delivered and failed messages', () => {
		const trigger = new PhotonWhatsappTrigger().description;
		expect(trigger.name).toBe('photonWhatsappTrigger');
		expect(optionValues(property(trigger.properties, 'events'))).toEqual([
			'message.received',
			'message.delivered',
			'message.failed',
		]);
		expect(property(trigger.properties, 'setupNotice')?.type).toBe('notice');
	});
});

describe('Messaging (Photon) lists WhatsApp Business', () => {
	it('in the action node channel list', () => {
		const channel = property(new PhotonMessaging().description.properties, 'channel');
		expect(channel?.options).toContainEqual({ name: 'WhatsApp Business', value: 'whatsapp_business' });
	});

	it('in the trigger channel filter', () => {
		const channels = property(new PhotonMessagingTrigger().description.properties, 'channel');
		expect(channels?.options).toContainEqual({
			name: 'WhatsApp Business',
			value: 'whatsapp_business',
		});
	});
});

describe('WhatsApp Business behaviour', () => {
	it('explains an empty From list with the dashboard link', async () => {
		const { ctx } = fakeContext([{ resources: [] }], {
			currentParameters: { project: 'pho_prj_1' },
		});
		const getLines = makeGetLines(WHATSAPP.platform, WHATSAPP.emptyState);
		const error = await getLines.call(ctx).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as NodeOperationError).message).toBe(WHATSAPP.emptyState.message);
		expect((error as NodeOperationError).description).toContain(WHATSAPP.emptyState.url);
	});

	it('replies in this conversation from the line in it', async () => {
		const { ctx, calls } = fakeContext(
			[
				{
					id: 'pho_spc_1',
					platform: 'whatsapp_business',
					participantIds: ['pho_usr_contact', 'pho_usr_line'],
				},
				{ id: 'pho_usr_contact', handle: '+14155550123', kind: 'human' },
				{ id: 'pho_usr_line', handle: '+14155550100', kind: 'agent' },
				// The 24-hour window lookup: the contact wrote a minute ago.
				{ items: [{ id: 'pho_msg_0', status: 'received', createdAt: new Date(Date.now() - 60_000).toISOString() }] },
				{ id: 'pho_msg_1', status: 'dispatched', createdAt: '2026-07-01T12:00:00.000Z' },
			],
			{
				parameters: {
					resource: 'message',
					operation: 'send',
					project: 'pho_prj_1',
					sendTo: 'conversation',
					conversationId: 'pho_spc_1',
					from: '',
					options: {},
					contentKind: 'text',
					text: 'Thanks, we are on it.',
				},
			},
		);
		Object.assign(ctx, {
			getInputData: () => [{ json: {} }],
			continueOnFail: () => false,
		});

		const [items] = await executeAction(ctx as IExecuteFunctions, [WHATSAPP]);

		expect(calls.at(-1)?.method).toBe('POST');
		expect(calls.at(-1)?.url).toMatch(/\/v1\/projects\/pho_prj_1\/messages$/);
		expect(calls.at(-1)?.body).toEqual({
			spaceId: 'pho_spc_1',
			senderId: 'pho_usr_line',
			content: { type: 'text', format: 'plain', text: 'Thanks, we are on it.' },
		});
		expect(items[0].json).toMatchObject({
			messageId: 'pho_msg_1',
			conversationId: 'pho_spc_1',
			channel: 'whatsapp_business',
			from: '+14155550100',
			to: ['+14155550123'],
			status: 'sent',
		});
		expect(calls[3].qs).toEqual({
			spaceId: 'pho_spc_1',
			perspectiveUserId: 'pho_usr_line',
			orderBy: 'created_at',
			order: 'desc',
			pageSize: 100,
		});
	});

	it.each(['message_delivery_failed', 'message_rejected', 'recipient_unreachable'])(
		'explains the 24-hour window when a message fails with %s',
		(code) => {
			expect(failureReason(code, 'whatsapp_business')).toContain(WINDOW_SENTENCE);
		},
	);
});
