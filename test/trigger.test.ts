import { createHmac } from 'node:crypto';
import type { IDataObject, IHookFunctions, IWebhookFunctions } from 'n8n-workflow';
import { NodeHelpers, NodeOperationError } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { PhotonImessageTrigger } from '../packages/n8n-nodes-imessage/nodes/PhotonImessage/PhotonImessageTrigger.node';
import { PhotonImessage } from '../packages/n8n-nodes-imessage/nodes/PhotonImessage/PhotonImessage.node';
import { PhotonMessaging } from '../packages/n8n-nodes-photon/nodes/PhotonMessaging/PhotonMessaging.node';
import { ALL_CHANNELS, IMESSAGE, SMS, TELEGRAM } from '../shared/nodes/shared/channels';
import {
	buildTriggerProperties,
	handleWebhook,
	makeTriggerWebhookMethods,
} from '../shared/nodes/shared/factory/trigger';
import { SHARED_LINE } from '../shared/nodes/shared/pickers';
import { fakeContext, n8nHttpError, problem } from './photonHarness';

const imessageHooks = makeTriggerWebhookMethods([IMESSAGE]).default;
const messagingHooks = makeTriggerWebhookMethods(ALL_CHANNELS).default;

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
	channel?: string;
	channels?: string[];
	lines?: unknown;
	options?: IDataObject;
	staticData?: IDataObject;
	content?: IDataObject;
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
				content: opts.content ?? { type: 'text', format: 'plain', text: 'hello' },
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
	const setHeader = vi.fn();
	status.mockReturnValue({ json });
	const parameters: Record<string, unknown> = {
		events: opts.events ?? ['message.received'],
		channel: opts.channel,
		channels: opts.channels,
		lines: opts.lines,
		options: opts.options ?? {},
	};
	const ctx = {
		getResponseObject: () => ({ status, setHeader }),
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
	return { ctx, status, json, setHeader, staticData };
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

	it('asks Photon to retry (503, never 410) while no destination is stored yet', async () => {
		const { ctx, status, setHeader } = delivery({ staticData: {} });
		await handleWebhook(ctx, [IMESSAGE]);
		expect(status).toHaveBeenCalledWith(503);
		expect(setHeader).toHaveBeenCalledWith('Retry-After', '5');
		expect(status).not.toHaveBeenCalledWith(410);
	});

	it('does not record a rejected delivery, so its retry is processed', async () => {
		const rejected = delivery({ headerId: 'evt_other' });
		await handleWebhook(rejected.ctx, [IMESSAGE]);
		expect(rejected.status).toHaveBeenCalledWith(401);
		expect(rejected.staticData.seenWebhooks).toBeUndefined();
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

	it('skips typing indicators, read receipts and profile shares, which are not messages', async () => {
		for (const content of [
			{ type: 'typing', active: true },
			{ type: 'profile' },
			{ type: 'space.typing.update', typing: true },
			{ type: 'message.read' },
		]) {
			const { ctx, json } = delivery({
				type: 'message.failed',
				events: ['message.failed'],
				sentByKind: 'agent',
				content,
			});
			expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeUndefined();
			expect(json).toHaveBeenCalledWith({ received: true, skipped: 'not a message' });
		}
	});

	it("skips the project's own edits and deletions unless that option is off", async () => {
		for (const type of ['message.updated', 'message.deleted']) {
			const own = delivery({ type, events: [type], sentByKind: 'agent' });
			expect((await handleWebhook(own.ctx, [IMESSAGE])).workflowData).toBeUndefined();
			expect(own.json).toHaveBeenCalledWith({ received: true, skipped: 'own message' });

			const allowed = delivery({
				type,
				events: [type],
				sentByKind: 'agent',
				options: { ignoreOwn: false },
			});
			expect((await handleWebhook(allowed.ctx, [IMESSAGE])).workflowData).toBeDefined();
		}
	});

	it('runs Deleted for a message', async () => {
		const { ctx } = delivery({ type: 'message.deleted', events: ['message.deleted'] });
		const result = await handleWebhook(ctx, [IMESSAGE]);
		const [[item]] = result.workflowData as Array<Array<{ json: IDataObject }>>;
		expect(item.json).toMatchObject({ event: 'message.deleted', messageId: 'pho_msg_01', isEdit: false });
	});

	it('skips poll and vote updates, which are not edits', async () => {
		for (const content of [{ type: 'poll', question: 'Lunch?' }, { type: 'poll.vote' }]) {
			const { ctx, json } = delivery({ type: 'message.updated', events: ['message.updated'], content });
			expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeUndefined();
			expect(json).toHaveBeenCalledWith({ received: true, skipped: 'not an edit' });
		}
	});

	it("runs Edited for a received message and matches the line that received it", async () => {
		const { ctx } = delivery({
			type: 'message.updated',
			events: ['message.updated'],
			options: { lines: ['pho_res_line_1'] },
		});
		ctx.getWorkflowStaticData('node').lineHandles = { pho_res_line_1: '+14155550000' };
		const result = await handleWebhook(ctx, [IMESSAGE]);
		const [[item]] = result.workflowData as Array<Array<{ json: IDataObject }>>;
		expect(item.json).toMatchObject({
			event: 'message.updated',
			messageId: 'pho_msg_01',
			isEdit: true,
			editedMessageId: 'pho_msg_01',
		});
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

	it('only runs for the chosen Channel on the Messaging trigger', async () => {
		const lineHandles = { pho_res_1: '+14155550000' };
		const staticData = () => ({
			destination: {
				id: 'dst_1',
				signingSecret: SECRET,
				url: 'https://n8n.example/webhook',
				projectId: PROJECT,
				events: ['message.received'],
			},
			lineHandles,
		});
		const skipped = delivery({
			platform: 'sms',
			channel: 'imessage',
			lines: ['pho_res_1'],
			staticData: staticData(),
		});
		expect((await handleWebhook(skipped.ctx, ALL_CHANNELS)).workflowData).toBeUndefined();
		expect(skipped.json).toHaveBeenCalledWith({ received: true, skipped: 'channel' });

		const noChannel = delivery({ platform: 'sms', lines: ['pho_res_1'], staticData: staticData() });
		expect((await handleWebhook(noChannel.ctx, ALL_CHANNELS)).workflowData).toBeUndefined();
		expect(noChannel.json).toHaveBeenCalledWith({ received: true, skipped: 'channel' });

		const kept = delivery({
			platform: 'sms',
			channel: 'sms',
			lines: ['pho_res_1'],
			staticData: staticData(),
		});
		expect((await handleWebhook(kept.ctx, ALL_CHANNELS)).workflowData).toBeDefined();
		expect((await handleWebhook(delivery({ platform: 'sms', id: 'evt_2' }).ctx, [SMS])).workflowData).toBeDefined();
	});

	it("only runs for the chosen Lines on the Messaging trigger, ignoring a channel trigger's option", async () => {
		const staticData = () => ({
			destination: {
				id: 'dst_1',
				signingSecret: SECRET,
				url: 'https://n8n.example/webhook',
				projectId: PROJECT,
				events: ['message.received'],
			},
			lineHandles: { pho_res_1: '+14155550000', pho_res_2: '+14155559999' },
		});
		const kept = delivery({ channel: 'imessage', lines: ['pho_res_1'], staticData: staticData() });
		expect((await handleWebhook(kept.ctx, ALL_CHANNELS)).workflowData).toBeDefined();

		const other = delivery({
			channel: 'imessage',
			lines: ['pho_res_2'],
			// "Only These Lines" belongs to the channel triggers; the Messaging trigger reads Lines.
			options: { lines: ['pho_res_1'] },
			staticData: staticData(),
		});
		expect((await handleWebhook(other.ctx, ALL_CHANNELS)).workflowData).toBeUndefined();
		expect(other.json).toHaveBeenCalledWith({ received: true, skipped: 'line' });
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

describe('Only These Lines filter', () => {
	const LINE = 'pho_res_line_1';

	it('keeps filtering when the selected line has no stored handle', async () => {
		// receivedBy carries neither the handle nor the resourceId of the selected line.
		const { ctx, json } = delivery({
			options: { lines: [LINE] },
			staticData: {
				destination: {
					id: 'dst_1',
					signingSecret: SECRET,
					url: 'https://n8n.example/webhook',
					projectId: PROJECT,
					events: ['message.received'],
				},
				lineHandles: {},
			},
		});
		expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeUndefined();
		expect(json).toHaveBeenCalledWith({ received: true, skipped: 'line' });
	});

	it('reads a comma-separated string from an expression as a list of lines', async () => {
		const { ctx } = delivery({ options: { lines: `pho_res_other, ${LINE}` } });
		const staticData = ctx.getWorkflowStaticData('node');
		staticData.lineHandles = { [LINE]: '+14155550000' };
		expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeDefined();

		const other = delivery({ options: { lines: 'pho_res_other' } });
		other.ctx.getWorkflowStaticData('node').lineHandles = { pho_res_other: '+14155559999' };
		expect((await handleWebhook(other.ctx, [IMESSAGE])).workflowData).toBeUndefined();
	});

	it('runs for a message to a selected line, by handle', async () => {
		const { ctx } = delivery({ options: { lines: [LINE] } });
		const staticData = ctx.getWorkflowStaticData('node');
		staticData.lineHandles = { [LINE]: '+14155550000' };
		expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeDefined();
	});

	it('ignores the stored handle of a line no longer selected', async () => {
		// The trigger was activated with LINE; the selection later changed without create() running.
		const { ctx, json } = delivery({ options: { lines: ['pho_res_other'] } });
		const staticData = ctx.getWorkflowStaticData('node');
		staticData.lineHandles = { [LINE]: '+14155550000' };
		expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeUndefined();
		expect(json).toHaveBeenCalledWith({ received: true, skipped: 'line' });
	});

	it('matches a line selected after activation by its resource ID', async () => {
		const { ctx } = delivery({
			type: 'message.delivered',
			events: ['message.delivered'],
			sentByKind: 'agent',
			options: { lines: ['res_line'] },
		});
		const staticData = ctx.getWorkflowStaticData('node');
		staticData.lineHandles = { [LINE]: '+14155550123' };
		expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeDefined();
	});

	it('treats the old array format as no stored handles', async () => {
		const { ctx, json } = delivery({ options: { lines: [LINE] } });
		const staticData = ctx.getWorkflowStaticData('node');
		staticData.lineHandles = ['+14155550000'];
		expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeUndefined();
		expect(json).toHaveBeenCalledWith({ received: true, skipped: 'line' });
	});

	it('runs for every line when no line is selected', async () => {
		const { ctx } = delivery({ options: { lines: [] } });
		expect((await handleWebhook(ctx, [IMESSAGE])).workflowData).toBeDefined();
	});
});

/** A hook context whose requests answer from `responses`, in order. */
function hookContext(parameters: Record<string, unknown>, responses: unknown[]) {
	const staticData: IDataObject = {};
	const queue = [...responses];
	const calls: Array<{ method?: string; url: string }> = [];
	const http = vi.fn(async (_credential: string, options: { method?: string; url: string }) => {
		calls.push({ method: options.method, url: options.url });
		const next = queue.shift();
		if (next === undefined) throw new Error('unexpected request');
		if (next instanceof Error) throw next;
		return next;
	});
	const ctx = {
		getNodeParameter: (name: string, fallback?: unknown) => parameters[name] ?? fallback,
		getNode: () => ({ name: 'Trigger' }),
		getWorkflowStaticData: () => staticData,
		getNodeWebhookUrl: () => 'https://n8n.example/webhook/abc',
		getWorkflow: () => ({ id: 'wf_1', name: 'Workflow' }),
		getCredentials: async () => ({
			useCustomApiUrl: true,
			customApiUrl: 'https://api.staging.photon.codes',
		}),
		helpers: { httpRequestWithAuthentication: http },
	} as unknown as IHookFunctions;
	return { ctx, calls, staticData };
}

describe('trigger create with Only These Lines', () => {
	const parameters = (lines: string[]) => ({
		project: PROJECT,
		events: ['message.received'],
		options: { lines },
	});

	it('resolves the selected lines before creating the webhook destination', async () => {
		const { ctx, calls, staticData } = hookContext(parameters(['pho_res_1']), [
			{ resourceId: 'pho_res_1', type: 'cosmos_line', detail: { phoneNumber: '+14155550000' } },
			new Error('stop after the line lookup'),
		]);
		await expect(imessageHooks.create.call(ctx)).rejects.toThrow();
		expect(calls[0].method).toBe('GET');
		expect(calls[0].url).toContain('/platforms/resources/pho_res_1');
		expect(staticData.lineHandles).toEqual({ pho_res_1: '+14155550000' });
	});

	it('fails activation, without creating a destination, when a line has no handle', async () => {
		const { ctx, calls } = hookContext(parameters(['pho_res_1']), [
			{ resourceId: 'pho_res_1', type: 'cosmos_line', detail: {} },
		]);
		const error = await imessageHooks.create.call(ctx).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as Error).message).toBe(
			'The line "pho_res_1" in Only These Lines has no phone number or username yet.',
		);
		expect(calls).toHaveLength(1);
	});

	it('fails activation with a clear error when a selected line no longer exists', async () => {
		const { ctx, calls } = hookContext(parameters(['pho_res_gone']), [
			n8nHttpError(404, problem('RESOURCE_NOT_FOUND', 404)),
		]);
		const error = await imessageHooks.create.call(ctx).catch((e: unknown) => e);
		expect((error as Error).message).toBe(
			'The line "pho_res_gone" in Only These Lines was not found in this project.',
		);
		expect(calls).toHaveLength(1);
	});
});

describe('Messaging (Photon) trigger create', () => {
	const parameters = (lines: unknown) => ({
		project: PROJECT,
		events: ['message.received'],
		channel: 'sms',
		lines,
		options: {},
	});

	it.each([[[]], [''], [undefined]])(
		'fails activation, without calling the API, when Lines is %j',
		async (lines) => {
			const { ctx, calls } = hookContext(parameters(lines), []);
			const error = await messagingHooks.create.call(ctx).catch((e: unknown) => e);
			expect(error).toBeInstanceOf(NodeOperationError);
			expect((error as Error).message).toBe('Choose at least one line in Lines.');
			expect(calls).toHaveLength(0);
		},
	);

	it('resolves Lines, not the Only These Lines option, before creating the destination', async () => {
		const { ctx, calls, staticData } = hookContext(
			{ ...parameters(['pho_res_1']), options: { lines: ['pho_res_other'] } },
			[
				{ resourceId: 'pho_res_1', type: 'cosmos_line', detail: { phoneNumber: '+14155550000' } },
				new Error('stop after the line lookup'),
			],
		);
		await expect(messagingHooks.create.call(ctx)).rejects.toThrow();
		expect(calls[0].url).toContain('/platforms/resources/pho_res_1');
		expect(staticData.lineHandles).toEqual({ pho_res_1: '+14155550000' });
	});

	it('names the Lines field when a line is not found', async () => {
		const { ctx } = hookContext(parameters(['pho_res_gone']), [
			n8nHttpError(404, problem('RESOURCE_NOT_FOUND', 404)),
		]);
		const error = await messagingHooks.create.call(ctx).catch((e: unknown) => e);
		expect((error as Error).message).toBe(
			'The line "pho_res_gone" in Lines was not found in this project.',
		);
	});
});

describe('Messaging (Photon) trigger create with lines of another channel', () => {
	const parameters = (channel: string, lines: string[]) => ({
		project: PROJECT,
		events: ['message.received'],
		channel,
		lines,
		options: {},
	});
	const line = (abilities: unknown) => ({
		id: 'pho_res_1',
		type: 'voip_line',
		state: 'active',
		abilities,
		detail: { phoneNumber: '+14155550000' },
	});

	it('fails activation, without creating a destination, for a line of another channel', async () => {
		const { ctx, calls, staticData } = hookContext(parameters('sms', ['pho_res_1']), [
			line(['imessage']),
		]);
		const error = await messagingHooks.create.call(ctx).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as Error).message).toBe('The line "pho_res_1" in Lines is not on SMS.');
		expect(calls).toHaveLength(1);
		expect(staticData.lineHandles).toBeUndefined();
	});

	it('fails activation, without calling the API, for a channel that matches no known channel', async () => {
		const { ctx, calls } = hookContext(parameters('SMS', ['pho_res_1']), []);
		const error = await messagingHooks.create.call(ctx).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as Error).message).toBe('Unknown Channel "SMS".');
		expect((error as { description?: string }).description).toMatch(/must be one of: .*\bsms\b/);
		expect(calls).toHaveLength(0);
	});

	it('accepts a number with several abilities on any of its channels', async () => {
		const abilities = ['sms', 'pstn_voice'];
		const { ctx, staticData } = hookContext(parameters('sms', ['pho_res_1']), [
			line(abilities),
			new Error('stop after the line lookup'),
		]);
		await expect(messagingHooks.create.call(ctx)).rejects.toThrow('stop after the line lookup');
		expect(staticData.lineHandles).toEqual({ pho_res_1: '+14155550000' });
	});

	it('accepts a line that lists no abilities', async () => {
		const { ctx } = hookContext(parameters('sms', ['pho_res_1']), [
			line(undefined),
			new Error('stop after the line lookup'),
		]);
		await expect(messagingHooks.create.call(ctx)).rejects.toThrow('stop after the line lookup');
	});

	it('does not check the channel of "Only These Lines" on a channel trigger', async () => {
		const { ctx } = hookContext(
			{ project: PROJECT, events: ['message.received'], options: { lines: ['pho_res_1'] } },
			[line(['sms']), new Error('stop after the line lookup')],
		);
		await expect(imessageHooks.create.call(ctx)).rejects.toThrow('stop after the line lookup');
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
		const error = await imessageHooks.create.call(ctx).catch((e: unknown) => e);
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
		const { loadOptions } = new PhotonImessage().methods;
		const reply = fakeContext([noLines], { currentParameters: { project: PROJECT } });
		const options = await loadOptions.getReplyLines.call(reply.ctx);
		expect(options.map((option) => option.value)).toEqual(['', SHARED_LINE]);
		expect(options[0].name).toBe('Line in the Conversation (Automatic)');
		// A new conversation needs a line: no automatic choice there.
		const contact = fakeContext([noLines], { currentParameters: { project: PROJECT } });
		expect((await loadOptions.getLines.call(contact.ctx)).map((option) => option.value)).toEqual([
			SHARED_LINE,
		]);
	});

	it('Messaging (Photon) offers the shared line for iMessage only', async () => {
		const { getLines, getReplyLines } = new PhotonMessaging().methods.loadOptions;
		const imessage = fakeContext([noLines], {
			currentParameters: { project: PROJECT, channel: 'imessage' },
		});
		expect((await getReplyLines.call(imessage.ctx)).map((option) => option.value)).toEqual([
			'',
			SHARED_LINE,
		]);
		const imessageContact = fakeContext([noLines], {
			currentParameters: { project: PROJECT, channel: 'imessage' },
		});
		expect((await getLines.call(imessageContact.ctx)).map((option) => option.value)).toEqual([
			SHARED_LINE,
		]);

		const sms = fakeContext([noLines], { currentParameters: { project: PROJECT, channel: 'sms' } });
		await expect(getLines.call(sms.ctx)).rejects.toThrow(/no SMS number yet/);
	});
});

describe('trigger properties', () => {
	const properties = buildTriggerProperties([IMESSAGE], { multiChannel: false });
	const notice = properties.find((property) => property.name === 'replyLoopNotice');

	it.each([
		[['message.received'], false],
		[['message.delivered'], false],
		[['message.failed', 'message.delivered'], false],
		[['message.received', 'message.delivered'], true],
		[['message.failed', 'message.received'], true],
	])('shows the reply-loop notice for %j: %s', (events, shown) => {
		expect(notice).toBeDefined();
		expect(NodeHelpers.displayParameter({ events }, notice!, null, null)).toBe(shown);
	});

	it('does not promise that an auto-reply can never trigger itself', () => {
		const options = properties.find((property) => property.name === 'options');
		const ignoreOwn = options?.options?.find((option) => option.name === 'ignoreOwn') as
			| { description?: string }
			| undefined;
		expect(ignoreOwn?.description).toMatch(/shared line are not skipped/);
		expect(ignoreOwn?.description).toMatch(/Delivered and Failed events always run/);
		expect(ignoreOwn?.description).not.toMatch(/never/);
	});
});

describe('Messaging (Photon) trigger properties', () => {
	const properties = buildTriggerProperties(ALL_CHANNELS, { multiChannel: true });
	const notice = properties.find((property) => property.name === 'telegramNotice');

	it.each([
		['telegram', true],
		['imessage', false],
		['sms', false],
	])('shows the Telegram group notice for Channel %j: %s', (channel, shown) => {
		expect(notice?.type).toBe('notice');
		expect(notice?.displayName).toMatch(/isGroup/);
		expect(NodeHelpers.displayParameter({ channel }, notice!, null, null)).toBe(shown);
	});

	it('requires a Channel and its Lines, right after the project', () => {
		const names = properties.map((property) => property.name);
		expect(names.slice(0, 3)).toEqual(['project', 'channel', 'lines']);
		const channel = properties.find((property) => property.name === 'channel');
		expect(channel).toMatchObject({ type: 'options', required: true });
		expect(channel?.options?.map((option) => (option as { value: string }).value)).toEqual(
			ALL_CHANNELS.map((each) => each.platform),
		);
		const lines = properties.find((property) => property.name === 'lines');
		expect(lines).toMatchObject({
			type: 'multiOptions',
			required: true,
			typeOptions: { loadOptionsMethod: 'getLines', loadOptionsDependsOn: ['project', 'channel'] },
		});
		expect(names).not.toContain('channels');
		const options = properties.find((property) => property.name === 'options');
		expect(options?.options?.map((option) => option.name)).not.toContain('lines');
	});

	it('shows the Telegram notice on the Telegram trigger only through its own notice', () => {
		const telegram = buildTriggerProperties([TELEGRAM], { multiChannel: false });
		expect(telegram.find((property) => property.name === 'telegramNotice')).toBeUndefined();
		expect(telegram.find((property) => property.name === 'setupNotice')?.displayName).toMatch(
			/privacy mode/,
		);
	});
});
