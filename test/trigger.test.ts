import { createHmac } from 'node:crypto';
import type { IDataObject, IHookFunctions, IWebhookFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { PhotonImessageTrigger } from '../nodes/PhotonImessage/PhotonImessageTrigger.node';
import { PhotonImessage } from '../nodes/PhotonImessage/PhotonImessage.node';
import { PhotonMessaging } from '../nodes/PhotonMessaging/PhotonMessaging.node';
import { ALL_CHANNELS, IMESSAGE, SMS } from '../nodes/shared/channels';
import { handleWebhook, triggerWebhookMethods } from '../nodes/shared/factory/trigger';
import { SHARED_LINE } from '../nodes/shared/pickers';
import { fakeContext } from './photonHarness';

const PROJECT = 'pho_prj_01kyx9xp00e008000000000001';
const SECRET_BYTES = Buffer.from('trigger-test-secret');
const SECRET = `whsec_${SECRET_BYTES.toString('base64')}`;

interface DeliveryOptions {
	type?: string;
	platform?: string;
	sentByKind?: 'human' | 'agent';
	id?: string;
	headerId?: string;
	signWith?: Buffer;
	events?: string[];
	channels?: string[];
	options?: IDataObject;
	staticData?: IDataObject;
}

function delivery(opts: DeliveryOptions = {}) {
	const event = {
		id: opts.id ?? 'evt_01',
		type: opts.type ?? 'message.received',
		apiVersion: '2026-07-01',
		timestamp: new Date().toISOString(),
		data: {
			projectId: PROJECT,
			object: {
				id: 'pho_msg_01',
				platform: opts.platform ?? 'imessage',
				status: 'received',
				content: { type: 'text', format: 'plain', text: 'hello' },
				sentBy: {
					id: 'pho_usr_h',
					handle: '+14155550123',
					kind: opts.sentByKind ?? 'human',
					details: opts.sentByKind === 'agent' ? { resourceId: 'res_line' } : {},
				},
				receivedBy: { id: 'pho_usr_l', handle: '+14155550000', kind: 'agent', details: {} },
				space: { id: 'pho_spc_01', kind: 'direct' },
				timestamps: { receivedAt: '2026-11-25T00:00:00.000Z' },
			},
		},
	};
	const body = Buffer.from(JSON.stringify(event));
	const headerId = opts.headerId ?? event.id;
	const timestamp = String(Math.floor(Date.now() / 1000));
	const signature = createHmac('sha256', opts.signWith ?? SECRET_BYTES)
		.update(`${headerId}.${timestamp}.`)
		.update(body)
		.digest('base64');
	const staticData: IDataObject = opts.staticData ?? {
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
		events: opts.events ?? ['message.received'],
		channels: opts.channels ?? [],
		options: opts.options ?? {},
	};
	const ctx = {
		getResponseObject: () => ({ status }),
		getRequestObject: () => ({ rawBody: body }),
		getWorkflowStaticData: () => staticData,
		getHeaderData: () => ({
			'webhook-id': headerId,
			'webhook-timestamp': timestamp,
			'webhook-signature': `v1,${signature}`,
		}),
		getNodeParameter: (name: string, fallback?: unknown) => parameters[name] ?? fallback,
		getNode: () => ({ name: 'Trigger' }),
		helpers: { returnJsonArray: (items: IDataObject[]) => items.map((item) => ({ json: item })) },
	} as unknown as IWebhookFunctions;
	return { ctx, status, json, staticData };
}

describe('handleWebhook', () => {
	it('outputs the flattened message on the happy path', async () => {
		const { ctx } = delivery();
		const result = await handleWebhook(ctx, [IMESSAGE]);
		const [[item]] = result.workflowData as Array<Array<{ json: IDataObject }>>;
		expect(item.json).toMatchObject({
			event: 'message.received',
			channel: 'imessage',
			conversationId: 'pho_spc_01',
			messageId: 'pho_msg_01',
			from: '+14155550123',
			to: '+14155550000',
			text: 'hello',
			isGroup: false,
		});
		expect(item.json.raw).toBeUndefined();
	});

	it('returns 401 for a bad signature', async () => {
		const { ctx, status } = delivery({ signWith: Buffer.from('someone-else') });
		const result = await handleWebhook(ctx, [IMESSAGE]);
		expect(result.workflowData).toBeUndefined();
		expect(status).toHaveBeenCalledWith(401);
	});

	it('returns 401 when the signed webhook-id is not the event id', async () => {
		const { ctx, status, json } = delivery({ headerId: 'evt_other' });
		const result = await handleWebhook(ctx, [IMESSAGE]);
		expect(result.workflowData).toBeUndefined();
		expect(status).toHaveBeenCalledWith(401);
		expect(json).toHaveBeenCalledWith({ error: 'webhook-id does not match the event.' });
	});

	it('returns 410 when the trigger has no stored destination', async () => {
		const { ctx, status } = delivery({ staticData: {} });
		await handleWebhook(ctx, [IMESSAGE]);
		expect(status).toHaveBeenCalledWith(410);
	});

	it('skips a delivery it has already seen', async () => {
		const { ctx, json, staticData } = delivery();
		expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeDefined();
		const again = delivery({ staticData });
		const result = await handleWebhook(again.ctx, [IMESSAGE]);
		expect(result.workflowData).toBeUndefined();
		expect(again.json).toHaveBeenCalledWith({ received: true, duplicate: true });
		expect(json).not.toHaveBeenCalled();
	});

	it('skips events that are not selected', async () => {
		const { ctx, json } = delivery({ type: 'message.delivered', events: ['message.received'] });
		expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeUndefined();
		expect(json).toHaveBeenCalledWith({ received: true, skipped: 'event' });
	});

	it("skips other channels' messages on a single-channel trigger", async () => {
		const { ctx, json } = delivery({ platform: 'sms' });
		expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeUndefined();
		expect(json).toHaveBeenCalledWith({ received: true, skipped: 'channel' });
	});

	it('applies the Channels filter on the Messaging trigger', async () => {
		const skipped = delivery({ platform: 'sms', channels: ['imessage'] });
		expect((await handleWebhook(skipped.ctx, ALL_CHANNELS)).workflowData).toBeUndefined();
		expect(skipped.json).toHaveBeenCalledWith({ received: true, skipped: 'channel' });

		const kept = delivery({ platform: 'sms', channels: ['sms'] });
		expect((await handleWebhook(kept.ctx, ALL_CHANNELS)).workflowData).toBeDefined();
		expect((await handleWebhook(delivery({ platform: 'sms', id: 'evt_2' }).ctx, [SMS])).workflowData).toBeDefined();
	});

	it('skips messages sent by the project unless told not to', async () => {
		const own = delivery({ sentByKind: 'agent' });
		expect((await handleWebhook(own.ctx, [IMESSAGE])).workflowData).toBeUndefined();
		expect(own.json).toHaveBeenCalledWith({ received: true, skipped: 'own message' });

		const allowed = delivery({ sentByKind: 'agent', options: { ignoreOwn: false } });
		expect((await handleWebhook(allowed.ctx, [IMESSAGE])).workflowData).toBeDefined();
	});

	it('adds the raw event when asked', async () => {
		const { ctx } = delivery({ options: { includeRaw: true } });
		const result = await handleWebhook(ctx, [IMESSAGE]);
		const [[item]] = result.workflowData as Array<Array<{ json: IDataObject }>>;
		expect((item.json.raw as IDataObject).id).toBe('evt_01');
	});
});

describe('trigger create', () => {
	it('refuses an empty Trigger On list before calling the API', async () => {
		const http = vi.fn();
		const ctx = {
			getNodeParameter: (name: string) => (name === 'events' ? [] : PROJECT),
			getNode: () => ({ name: 'Trigger' }),
			helpers: { httpRequestWithAuthentication: http },
		} as unknown as IHookFunctions;
		const error = await triggerWebhookMethods.default.create.call(ctx).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as Error).message).toBe('Choose at least one event in Trigger On.');
		expect(http).not.toHaveBeenCalled();
	});
});

describe('line pickers and shared lines', () => {
	const noLines = { resources: [] };

	it('the iMessage trigger lists nothing, without an error, on a shared-line-only project', async () => {
		const { ctx } = fakeContext([noLines], { currentParameters: { project: PROJECT } });
		const getLines = new PhotonImessageTrigger().methods.loadOptions.getLines;
		await expect(getLines.call(ctx)).resolves.toEqual([]);
	});

	it('the iMessage action offers the shared line when there is no dedicated line', async () => {
		const { ctx } = fakeContext([noLines], { currentParameters: { project: PROJECT } });
		const getLines = new PhotonImessage().methods.loadOptions.getLines;
		const options = await getLines.call(ctx);
		expect(options.map((option) => option.value)).toEqual([SHARED_LINE]);
	});

	it('Messaging (Photon) offers the shared line for iMessage only', async () => {
		const getLines = new PhotonMessaging().methods.loadOptions.getLines;
		const imessage = fakeContext([noLines], {
			currentParameters: { project: PROJECT, channel: 'imessage' },
		});
		expect((await getLines.call(imessage.ctx)).map((option) => option.value)).toEqual([SHARED_LINE]);

		const sms = fakeContext([noLines], { currentParameters: { project: PROJECT, channel: 'sms' } });
		await expect(getLines.call(sms.ctx)).rejects.toThrow(/no SMS number yet/);
	});
});
