import type { IDataObject, IHookFunctions, INode } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../nodes/shared/transport', () => ({
	photonRequest: vi.fn(),
	photonPaginate: vi.fn(),
}));

import { photonPaginate, photonRequest } from '../nodes/shared/transport';
import type { PhotonRequestOptions, StoredDestination } from '../nodes/shared/types';
import {
	DESTINATION_NAME_MAX_LENGTH,
	createDestination,
	deleteDestination,
	destinationExists,
	destinationName,
	isDevHost,
	isStaleOwnDestination,
} from '../nodes/shared/webhook/destinations';

const request = vi.mocked(photonRequest);
const paginate = vi.mocked(photonPaginate);

const PROJECT = 'pho_prj_00000000000000000000000001';
const OTHER_PROJECT = 'pho_prj_00000000000000000000000002';
const WEBHOOK_ID = '6f1c2a9e-1111-4222-8333-944445555666';
const URL_PROD = `https://n8n.example.com/webhook/${WEBHOOK_ID}/webhook`;
const URL_TEST = `https://n8n.example.com/webhook-test/${WEBHOOK_ID}/webhook`;
const EVENTS = ['message.received', 'message.failed'];

const node = { name: 'Photon Trigger', webhookId: WEBHOOK_ID } as INode;

function makeCtx(opts: { url?: string; staticData?: IDataObject; workflowName?: string } = {}) {
	const staticData: IDataObject = opts.staticData ?? {};
	const ctx = {
		getNodeWebhookUrl: vi.fn(() => ('url' in opts ? opts.url : URL_PROD)),
		getWorkflowStaticData: vi.fn(() => staticData),
		getWorkflow: vi.fn(() => ({
			id: 'wf123',
			name: opts.workflowName ?? 'Support inbox',
			active: true,
		})),
		getNode: vi.fn(() => node),
	};
	return { ctx: ctx as unknown as IHookFunctions, staticData };
}

function stored(overrides: Partial<StoredDestination> = {}): StoredDestination {
	return {
		id: 'pho_whd_stored',
		signingSecret: 'whsec_c2VjcmV0',
		url: URL_PROD,
		projectId: PROJECT,
		events: [...EVENTS],
		...overrides,
	};
}

function remote(id: string, url: string, name = 'n8n: Support inbox / Photon Trigger', extra = {}) {
	return {
		destinationId: id,
		name,
		url,
		enabledEvents: [...EVENTS],
		status: 'enabled',
		deletedAt: null,
		apiVersion: '2026-07-01',
		...extra,
	};
}

function httpError(status: number) {
	return new NodeApiError(node, { message: 'error' }, { httpCode: String(status) });
}

function calls(method: string) {
	return request.mock.calls
		.map(([, options]) => options as PhotonRequestOptions)
		.filter((options) => options.method === method);
}

beforeEach(() => {
	request.mockReset();
	paginate.mockReset();
});

describe('destinationExists', () => {
	it('is false without static data, without calling the API', async () => {
		const { ctx } = makeCtx();
		expect(await destinationExists(ctx)).toBe(false);
		expect(request).not.toHaveBeenCalled();
	});

	it('is true when the remote matches the stored URL and events', async () => {
		const { ctx } = makeCtx({ staticData: { destination: stored() } });
		request.mockResolvedValueOnce(
			remote('pho_whd_stored', URL_PROD, undefined, { enabledEvents: [...EVENTS].reverse() }),
		);
		expect(await destinationExists(ctx, { projectId: PROJECT, events: EVENTS })).toBe(true);
		expect(calls('GET')[0].path).toBe(
			`/v1/projects/${PROJECT}/webhooks/destinations/pho_whd_stored`,
		);
	});

	it('is false when the webhook URL changed', async () => {
		const { ctx } = makeCtx({ url: URL_TEST, staticData: { destination: stored() } });
		expect(await destinationExists(ctx)).toBe(false);
		expect(request).not.toHaveBeenCalled();
	});

	it('is false when the selected events or project changed', async () => {
		const { ctx } = makeCtx({ staticData: { destination: stored() } });
		expect(await destinationExists(ctx, { events: ['message.received'] })).toBe(false);
		expect(await destinationExists(ctx, { projectId: OTHER_PROJECT })).toBe(false);
		expect(request).not.toHaveBeenCalled();
	});

	it.each([404, 410])('is false when the remote returns %i', async (status) => {
		const { ctx } = makeCtx({ staticData: { destination: stored() } });
		request.mockRejectedValueOnce(httpError(status));
		expect(await destinationExists(ctx)).toBe(false);
	});

	it('rethrows other API errors', async () => {
		const { ctx } = makeCtx({ staticData: { destination: stored() } });
		request.mockRejectedValueOnce(httpError(403));
		await expect(destinationExists(ctx)).rejects.toBeInstanceOf(NodeApiError);
	});

	it('is false when the remote was edited or disabled', async () => {
		const { ctx } = makeCtx({ staticData: { destination: stored() } });
		request.mockResolvedValueOnce(remote('pho_whd_stored', URL_TEST));
		expect(await destinationExists(ctx)).toBe(false);
		request.mockResolvedValueOnce(
			remote('pho_whd_stored', URL_PROD, undefined, { enabledEvents: ['*'] }),
		);
		expect(await destinationExists(ctx)).toBe(false);
		request.mockResolvedValueOnce(
			remote('pho_whd_stored', URL_PROD, undefined, { status: 'disabled' }),
		);
		expect(await destinationExists(ctx)).toBe(false);
	});
});

describe('createDestination', () => {
	it('creates with a fresh idempotency key and stores the secret', async () => {
		const { ctx, staticData } = makeCtx();
		paginate.mockResolvedValue([]);
		request.mockResolvedValue({
			destination: remote('pho_whd_new', URL_PROD),
			signingSecret: 'whsec_bmV3',
		});

		const result = await createDestination(ctx, { projectId: PROJECT, events: EVENTS });

		expect(result).toEqual({
			id: 'pho_whd_new',
			signingSecret: 'whsec_bmV3',
			url: URL_PROD,
			projectId: PROJECT,
			events: EVENTS,
		});
		expect(staticData.destination).toEqual(result);
		const [post] = calls('POST');
		expect(post.path).toBe(`/v1/projects/${PROJECT}/webhooks/destinations`);
		expect(post.body).toEqual({
			name: 'n8n: Support inbox / Photon Trigger',
			url: URL_PROD,
			apiVersion: '2026-07-01',
			enabledEvents: EVENTS,
		});
		expect(post.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);

		await createDestination(ctx, { projectId: PROJECT, events: EVENTS });
		expect(calls('POST')[1].idempotencyKey).not.toBe(post.idempotencyKey);
	});

	it('refuses a non-https webhook URL with a NodeOperationError', async () => {
		const { ctx } = makeCtx({ url: `http://localhost:5678/webhook/${WEBHOOK_ID}/webhook` });
		const error = await createDestination(ctx, { projectId: PROJECT, events: EVENTS }).catch(
			(e) => e,
		);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error.message).toMatch(/https/);
		expect(error.description).toMatch(/WEBHOOK_URL/);
		expect(error.description).toMatch(/n8n Cloud/);
		expect(request).not.toHaveBeenCalled();
		expect(paginate).not.toHaveBeenCalled();
	});

	it('deletes only stale destinations for this node, never other workflows or instances', async () => {
		const { ctx, staticData } = makeCtx({
			staticData: {
				destination: stored({ url: `https://old.ngrok-free.app/webhook/${WEBHOOK_ID}/webhook` }),
			},
		});
		paginate.mockResolvedValue([
			// Stored one: tunnel host changed. Delete.
			remote('pho_whd_stored', `https://old.ngrok-free.app/webhook/${WEBHOOK_ID}/webhook`),
			// Exact duplicate of our URL. Delete.
			remote('pho_whd_dup', URL_PROD),
			// Another dev tunnel, same node path. Delete.
			remote('pho_whd_tunnel', `https://abc.trycloudflare.com/webhook/${WEBHOOK_ID}/webhook`),
			// Same node, test URL: belongs to a "Listen for test event" session. Keep.
			remote('pho_whd_test', URL_TEST),
			// Same webhookId on another public host (an imported copy elsewhere). Keep.
			remote('pho_whd_other_instance', `https://n8n.other.com/webhook/${WEBHOOK_ID}/webhook`),
			// Another workflow's node on a tunnel (v1 deleted these). Keep.
			remote(
				'pho_whd_other_node',
				'https://old.ngrok-free.app/webhook/aaaaaaaa-0000-4000-8000-000000000000/webhook',
			),
			// Not created by this package. Keep.
			remote('pho_whd_manual', URL_PROD, 'My manual webhook'),
		]);
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) => {
			if (options.method === 'POST') {
				return { destination: remote('pho_whd_new', URL_PROD), signingSecret: 'whsec_bmV3' };
			}
			if (options.path.endsWith('pho_whd_tunnel')) throw httpError(410);
			return {};
		});

		await createDestination(ctx, { projectId: PROJECT, events: EVENTS });

		expect(paginate).toHaveBeenCalledWith(
			ctx,
			expect.objectContaining({
				method: 'GET',
				path: `/v1/projects/${PROJECT}/webhooks/destinations`,
			}),
			'destinations',
		);
		expect(calls('DELETE').map((c) => c.path.split('/').pop())).toEqual([
			'pho_whd_stored',
			'pho_whd_dup',
			'pho_whd_tunnel',
		]);
		expect(calls('GET')).toHaveLength(0);
		expect((staticData.destination as StoredDestination).id).toBe('pho_whd_new');
	});

	it('looks up and deletes the stored destination in its old project', async () => {
		const { ctx } = makeCtx({ staticData: { destination: stored({ projectId: OTHER_PROJECT }) } });
		paginate.mockResolvedValue([]);
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) => {
			if (options.method === 'GET') return remote('pho_whd_stored', URL_PROD);
			if (options.method === 'POST') {
				return { destination: remote('pho_whd_new', URL_PROD), signingSecret: 'whsec_bmV3' };
			}
			return {};
		});
		await createDestination(ctx, { projectId: PROJECT, events: EVENTS });
		expect(calls('GET')[0].path).toBe(
			`/v1/projects/${OTHER_PROJECT}/webhooks/destinations/pho_whd_stored`,
		);
		expect(calls('DELETE')[0].path).toBe(
			`/v1/projects/${OTHER_PROJECT}/webhooks/destinations/pho_whd_stored`,
		);
	});

	it('still creates when the old project is no longer accessible (403)', async () => {
		const { ctx, staticData } = makeCtx({
			staticData: { destination: stored({ projectId: OTHER_PROJECT }) },
		});
		paginate.mockResolvedValue([]);
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) => {
			if (options.method === 'GET') throw httpError(403);
			return { destination: remote('pho_whd_new', URL_PROD), signingSecret: 'whsec_bmV3' };
		});
		await createDestination(ctx, { projectId: PROJECT, events: EVENTS });
		expect(calls('DELETE')).toHaveLength(0);
		expect((staticData.destination as StoredDestination).id).toBe('pho_whd_new');
	});

	it('does not tolerate 403 on the stored destination in the same project', async () => {
		const { ctx } = makeCtx({ staticData: { destination: stored() } });
		paginate.mockResolvedValue([]);
		request.mockRejectedValueOnce(httpError(403));
		await expect(
			createDestination(ctx, { projectId: PROJECT, events: EVENTS }),
		).rejects.toBeInstanceOf(NodeApiError);
		expect(calls('POST')).toHaveLength(0);
	});

	it('propagates a failed cleanup delete and does not create', async () => {
		const { ctx } = makeCtx();
		paginate.mockResolvedValue([remote('pho_whd_dup', URL_PROD)]);
		request.mockRejectedValueOnce(httpError(403));
		await expect(
			createDestination(ctx, { projectId: PROJECT, events: EVENTS }),
		).rejects.toBeInstanceOf(NodeApiError);
		expect(calls('POST')).toHaveLength(0);
	});

	it('truncates long names to the API maximum', () => {
		const { ctx } = makeCtx({ workflowName: '🚀'.repeat(400) });
		const name = destinationName(ctx);
		expect(Array.from(name)).toHaveLength(DESTINATION_NAME_MAX_LENGTH);
		expect(name.startsWith('n8n: 🚀')).toBe(true);
	});

	it('names by workflow id when the workflow has no name', () => {
		const { ctx } = makeCtx({ workflowName: '' });
		expect(destinationName(ctx)).toBe('n8n: wf123 / Photon Trigger');
	});
});

describe('deleteDestination', () => {
	it('deletes the stored destination and clears static data', async () => {
		const { ctx, staticData } = makeCtx({
			staticData: { destination: stored(), seenWebhookIds: ['a'] },
		});
		request.mockResolvedValueOnce(remote('pho_whd_stored', URL_PROD));
		expect(await deleteDestination(ctx)).toBe(true);
		expect(calls('DELETE')[0].path).toBe(
			`/v1/projects/${PROJECT}/webhooks/destinations/pho_whd_stored`,
		);
		expect(staticData).toEqual({ seenWebhookIds: ['a'] });
	});

	it.each([404, 410])('treats %i as already deleted', async (status) => {
		const { ctx, staticData } = makeCtx({ staticData: { destination: stored() } });
		request.mockRejectedValueOnce(httpError(status));
		expect(await deleteDestination(ctx)).toBe(true);
		expect(staticData.destination).toBeUndefined();
	});

	it('keeps static data and rethrows other errors, so a retry can still delete', async () => {
		const { ctx, staticData } = makeCtx({ staticData: { destination: stored() } });
		request.mockRejectedValueOnce(httpError(500));
		await expect(deleteDestination(ctx)).rejects.toBeInstanceOf(NodeApiError);
		expect(staticData.destination).toEqual(stored());
	});

	it('is a no-op without stored data', async () => {
		const { ctx } = makeCtx();
		expect(await deleteDestination(ctx)).toBe(true);
		expect(request).not.toHaveBeenCalled();
	});
});

describe('isStaleOwnDestination / isDevHost', () => {
	it('requires the node webhookId', () => {
		expect(isStaleOwnDestination(remote('x', URL_PROD), URL_PROD, undefined)).toBe(false);
	});

	it('deletes the stored destination after the webhook path prefix changed, but never across test and production', () => {
		const moved = `https://n8n.example.com/n8n/webhook/${WEBHOOK_ID}/webhook`;
		expect(isStaleOwnDestination(remote('d1', URL_PROD), moved, WEBHOOK_ID, 'd1')).toBe(true);
		expect(isStaleOwnDestination(remote('d1', URL_PROD), URL_TEST, WEBHOOK_ID, 'd1')).toBe(false);
		expect(isStaleOwnDestination(remote('d1', URL_TEST), moved, WEBHOOK_ID, 'd1')).toBe(false);
		// Not the stored one: the path must still match exactly.
		expect(isStaleOwnDestination(remote('d2', URL_PROD), moved, WEBHOOK_ID, 'd1')).toBe(false);
	});

	it('recognises local, private and tunnel hosts', () => {
		for (const host of [
			'localhost',
			'127.0.0.1',
			'10.0.0.5',
			'192.168.1.2',
			'172.20.0.1',
			'abc.ngrok-free.app',
			'x.trycloudflare.com',
			'n8n.local',
		]) {
			expect(isDevHost(host)).toBe(true);
		}
		for (const host of ['n8n.example.com', '172.32.0.1', '8.8.8.8', 'ngrok-free.app.evil.com']) {
			expect(isDevHost(host)).toBe(false);
		}
	});
});
