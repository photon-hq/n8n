import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { PhotonMessaging } from '../packages/n8n-nodes-photon/nodes/PhotonMessaging/PhotonMessaging.node';
import { PhotonMessagingTrigger } from '../packages/n8n-nodes-photon/nodes/PhotonMessaging/PhotonMessagingTrigger.node';
import { PhotonSms } from '../packages/n8n-nodes-sms/nodes/PhotonSms/PhotonSms.node';
import { PhotonSmsTrigger } from '../packages/n8n-nodes-sms/nodes/PhotonSms/PhotonSmsTrigger.node';
import { ALL_CHANNELS, channelFor, SMS } from '../shared/nodes/shared/channels';
import { PROBLEM_MESSAGES } from '../shared/nodes/shared/errors';
import { executeAction } from '../shared/nodes/shared/factory/execute';
import { makeGetLines } from '../shared/nodes/shared/pickers';
import { fakeContext } from './photonHarness';

function prop(properties: INodeProperties[], name: string, resource?: string): INodeProperties {
	const found = properties.find(
		(property) =>
			property.name === name &&
			(resource === undefined ||
				(property.displayOptions?.show?.resource as string[] | undefined)?.includes(resource)),
	);
	if (!found) throw new Error(`no property ${name}`);
	return found;
}

function values(property: INodeProperties): string[] {
	return ((property.options ?? []) as INodePropertyOptions[]).map((option) => String(option.value));
}

function sendOptionNames(properties: INodeProperties[]): string[] {
	return ((prop(properties, 'options').options ?? []) as INodeProperties[]).map((option) => option.name);
}

describe('SMS channel definition', () => {
	it('describes SMS and is listed in ALL_CHANNELS after iMessage', () => {
		expect(SMS.platform).toBe('sms');
		expect(SMS.operations).toEqual([
			'message.send',
			'message.get',
			'message.getAll',
			'contact.find',
			'conversation.find',
		]);
		expect(SMS.contentKinds).toEqual(['text', 'file', 'voice']);
		expect(SMS.groups).toBe(true);
		expect(SMS.maxRecipients).toBe(8);
		expect(SMS.captions).toBe(false);
		expect(SMS.replyTo).toBe(false);
		expect(SMS.assignmentsSegment).toBeUndefined();
		expect(ALL_CHANNELS.map((channel) => channel.platform)).toContain('sms');
		expect(channelFor('sms')).toBe(SMS);
	});

	it('links the empty From state to buying a number and explains filtered verification codes', () => {
		expect(SMS.emptyState.url).toBe('https://app.beta.photon.codes/project/platforms/sms');
		expect(SMS.triggerNotice).toMatch(/verification codes/);
		expect(SMS.triggerNotice).toMatch(/filtered/);
	});

	it('links campaign setup from the campaign error', () => {
		expect(PROBLEM_MESSAGES.SMS_CAMPAIGN_NOT_ELIGIBLE.description).toContain(
			'https://app.beta.photon.codes/organization/10dlc',
		);
	});
});

describe('SMS node', () => {
	const { description } = new PhotonSms();

	it('is named after its file and class', () => {
		expect(description.name).toBe('photonSms');
		expect(description.displayName).toBe('SMS');
		expect(description.icon).toEqual({ light: 'file:sms.svg', dark: 'file:sms.dark.svg' });
	});

	it('says why to pick it over the built-in SMS nodes', () => {
		expect(description.description).toMatch(/fallback when an iMessage fails/);
	});

	it('offers Send, Get and Get Many on messages, and Find on contacts and conversations', () => {
		const operation = prop(description.properties, 'operation', 'message');
		expect(values(operation)).toEqual(['send', 'get', 'getAll']);
		expect(values(prop(description.properties, 'resource'))).toEqual(['message', 'contact', 'conversation']);
		expect(values(prop(description.properties, 'operation', 'contact'))).toEqual(['find']);
		expect(values(prop(description.properties, 'operation', 'conversation'))).toEqual(['find']);
		expect(
			(operation.options as INodePropertyOptions[]).find((option) => option.value === 'send')?.action,
		).toBe('Send or reply with an SMS');
	});

	it('offers Group, Text, Image or File and Voice Note, and a caption sent as the MMS text, without album', () => {
		expect(values(prop(description.properties, 'sendTo'))).toEqual(['contact', 'group', 'conversation']);
		expect(values(prop(description.properties, 'contentKind'))).toEqual(['text', 'file', 'voice']);
		const names = description.properties.map((property) => property.name);
		expect(names).toContain('recipients');
		expect(names).toContain('caption');
		expect(names).not.toContain('albumBinaryProperties');
	});

	it('hides Reply to Message ID', () => {
		expect(sendOptionNames(description.properties)).not.toContain('replyToMessageId');
		expect(sendOptionNames(description.properties)).toContain('idempotencyKey');
	});

	it('shows the send notice', () => {
		expect(prop(description.properties, 'sendNotice').displayName).toMatch(/US numbers only/);
	});
});

describe('SMS trigger', () => {
	const { description } = new PhotonSmsTrigger();

	it('is named after its file and class, with the verification-code notice', () => {
		expect(description.name).toBe('photonSmsTrigger');
		expect(prop(description.properties, 'setupNotice').displayName).toBe(SMS.triggerNotice);
	});

	it('triggers on New Message, Delivered and Failed', () => {
		expect(values(prop(description.properties, 'events'))).toEqual([
			'message.received',
			'message.delivered',
			'message.failed',
		]);
	});
});

describe('Messaging (Photon) with SMS', () => {
	it('lists SMS as a channel in the node and the trigger', () => {
		const action = new PhotonMessaging().description.properties;
		expect(values(prop(action, 'channel'))).toContain('sms');
		const trigger = new PhotonMessagingTrigger().description.properties;
		expect(values(prop(trigger, 'channel'))).toContain('sms');
	});

	it('keeps Reply to Message ID because another channel supports it', () => {
		const action = new PhotonMessaging().description.properties;
		expect(sendOptionNames(action)).toContain('replyToMessageId');
	});

	it('refuses Reply to Message ID when the conversation is on SMS, before sending', async () => {
		const { ctx, calls } = fakeContext(
			[
				{ id: 'pho_spc_1', platform: 'sms', participantIds: ['pho_usr_agent'] },
				{ id: 'pho_usr_agent', handle: '+14155550100', kind: 'agent' },
			],
			{
				parameters: {
					resource: 'message',
					operation: 'send',
					project: 'pho_prj_1',
					channel: 'imessage',
					sendTo: 'conversation',
					conversationId: 'pho_spc_1',
					from: '',
					contentKind: 'text',
					text: 'hi',
					options: { replyToMessageId: 'pho_msg_1' },
				},
			},
		);
		Object.assign(ctx, { getInputData: () => [{ json: {} }], continueOnFail: () => false });
		await expect(executeAction(ctx, ALL_CHANNELS)).rejects.toThrow(
			"SMS messages can't be sent as a reply to another message.",
		);
		expect(calls.some((call) => call.method === 'POST')).toBe(false);
	});
});

describe('SMS From list', () => {
	it('links to buying a number when the project has none', async () => {
		const { ctx } = fakeContext([{ resources: [] }], {
			currentParameters: { project: 'pho_prj_1' },
		});
		const getLines = makeGetLines(SMS.platform, SMS.emptyState);
		await expect(getLines.call(ctx)).rejects.toMatchObject({
			message: 'This project has no SMS number yet. Buy one in the Photon Dashboard.',
			description: expect.stringContaining('https://app.beta.photon.codes/project/platforms/sms'),
		});
	});
});
