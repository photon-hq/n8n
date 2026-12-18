import type { IDataObject, IWebhookFunctions } from 'n8n-workflow';
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { PhotonMessagingTrigger } from '../packages/n8n-nodes-photon/nodes/PhotonMessaging/PhotonMessagingTrigger.node';
import { ALL_CHANNELS } from '../shared/nodes/shared/channels';
import { handleWebhook } from '../shared/nodes/shared/factory/trigger';

const PROJECT = 'pho_prj_01kyx9xp00e008000000000001';
const SECRET_BYTES = Buffer.from('trigger-test-secret');
const SECRET = `whsec_${SECRET_BYTES.toString('base64')}`;

describe('Messaging (Photon) Trigger', () => {
	it('is a plain node of version 1', () => {
		const { description } = new PhotonMessagingTrigger();
		expect(description).toMatchObject({
			name: 'photonMessagingTrigger',
			displayName: 'Messaging (Photon) Trigger',
			version: 1,
		});
	});

	it('requires a Channel and its Lines', () => {
		const { properties } = new PhotonMessagingTrigger().description;
		expect(properties.map((property) => property.name)).not.toContain('channels');
		expect(properties.find((p) => p.name === 'channel')?.required).toBe(true);
		expect(properties.find((p) => p.name === 'lines')?.required).toBe(true);
	});
});

function delivery(opts: {
	platform: string;
	id?: string;
	extra?: Record<string, unknown>;
}) {
	const event = {
		id: opts.id ?? 'evt_01',
		type: 'message.received',
		apiVersion: '2026-07-01',
		timestamp: new Date().toISOString(),
		data: {
			projectId: PROJECT,
			object: {
				id: 'pho_msg_01',
				platform: opts.platform,
				status: 'received',
				content: { type: 'text', format: 'plain', text: 'hello' },
				sentBy: { id: 'pho_usr_h', handle: '+14155550123', kind: 'human', details: {} },
				receivedBy: { id: 'pho_usr_l', handle: '+14155550000', kind: 'agent', details: {} },
				space: { id: 'pho_spc_01', kind: 'direct' },
				timestamps: { receivedAt: '2026-11-25T00:00:00.000Z' },
			},
		},
	};
	const body = Buffer.from(JSON.stringify(event));
	const timestamp = String(Math.floor(Date.now() / 1000));
	const signature = createHmac('sha256', SECRET_BYTES)
		.update(`${event.id}.${timestamp}.`)
		.update(body)
		.digest('base64');
	const staticData: IDataObject = {
		destination: {
			id: 'dst_1',
			signingSecret: SECRET,
			url: 'https://n8n.example/webhook',
			projectId: PROJECT,
			events: ['message.received'],
		},
	};
	const status = vi.fn();
	const json = vi.fn();
	status.mockReturnValue({ json });
	const parameters: Record<string, unknown> = {
		events: ['message.received'],
		options: {},
		...opts.extra,
	};
	const ctx = {
		getResponseObject: () => ({ status, setHeader: vi.fn() }),
		getRequestObject: () => ({ rawBody: body }),
		getWorkflowStaticData: () => staticData,
		getHeaderData: () => ({
			'webhook-id': event.id,
			'webhook-timestamp': timestamp,
			'webhook-signature': `v1,${signature}`,
		}),
		getNodeParameter: (name: string, fallback?: unknown) => parameters[name] ?? fallback,
		getNode: () => ({ name: 'Trigger' }),
		helpers: { returnJsonArray: (items: IDataObject[]) => items.map((item) => ({ json: item })) },
	} as unknown as IWebhookFunctions;
	return { ctx, json };
}

describe('Messaging (Photon) Trigger with no lines at delivery', () => {
	it('skips when lines are required and empty', async () => {
		const { ctx, json } = delivery({
			platform: 'sms',
			extra: { channel: 'sms', lines: [] },
		});
		expect((await handleWebhook(ctx, ALL_CHANNELS)).workflowData).toBeUndefined();
		expect(json).toHaveBeenCalledWith({ received: true, skipped: 'line' });
	});

	it('emits when lines are optional and empty (single-channel trigger)', async () => {
		const sms = ALL_CHANNELS.filter((channel) => channel.platform === 'sms');
		const { ctx } = delivery({ platform: 'sms', extra: { options: {} } });
		expect((await handleWebhook(ctx, sms)).workflowData).toBeDefined();
	});
});
