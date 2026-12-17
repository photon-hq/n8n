import { createHash } from 'node:crypto';
import type { IDataObject, IHookFunctions, INode } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../shared/nodes/shared/transport', () => ({
	photonRequest: vi.fn(),
	photonPaginate: vi.fn(),
}));

import { photonPaginate, photonRequest } from '../shared/nodes/shared/transport';
import type { PhotonRequestOptions, StoredDestination } from '../shared/nodes/shared/types';
import {
	DESTINATION_NAME_MAX_LENGTH,
	createDestination,
	deleteDestination,
	destinationExists,
	destinationName,
	isDevHost,
	instanceTag,
	isStaleOwnDestination,
} from '../shared/nodes/shared/webhook/destinations';

const request = vi.mocked(photonRequest);
const paginate = vi.mocked(photonPaginate);

const PROJECT = 'pho_prj_00000000000000000000000001';
const OTHER_PROJECT = 'pho_prj_00000000000000000000000002';
const WEBHOOK_ID = '6f1c2a9e-1111-4222-8333-944445555666';
const URL_PROD = `https://n8n.example.com/webhook/${WEBHOOK_ID}/webhook`;
const URL_TEST = `https://n8n.example.com/webhook-test/${WEBHOOK_ID}/webhook`;
const EVENTS = ['message.received', 'message.failed'];
const INSTANCE_ID = 'instance-a';
const TAG = createHash('sha256').update(INSTANCE_ID).digest('hex').slice(0, 8);
const OTHER_TAG = createHash('sha256').update('instance-b').digest('hex').slice(0, 8);
const NAME = `n8n [${TAG}]: Support inbox / Photon Trigger`;
const OTHER_INSTANCE_NAME = `n8n [${OTHER_TAG}]: Support inbox / Photon Trigger`;
const UNTAGGED_NAME = 'n8n: Support inbox / Photon Trigger';

const node = { name: 'Photon Trigger', webhookId: WEBHOOK_ID } as INode;

function makeCtx(
	opts: {
		url?: string;
		staticData?: IDataObject;
		workflowName?: string;
		getInstanceId?: () => string;
	} = {},
) {
	const staticData: IDataObject = opts.staticData ?? {};
	const ctx = {
		getInstanceId: opts.getInstanceId ?? vi.fn(() => INSTANCE_ID),
		getNodeWebhookUrl: vi.fn(() => ('url' in opts ? opts.url : URL_PROD)),
		getWorkflowStaticData: vi.fn(() => staticData),
		getWorkflow: vi.fn(() => ({
			id: 'wf123',
			name: opts.workflowName ?? 'Support inbox',
			active: true,
		})),
		getNode: vi.fn(() => node),
		getNodeParameter: vi.fn((name: string) => (name === 'project' ? PROJECT : undefined)),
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

function remote(id: string, url: string, name = NAME, extra = {}) {
	return {
		id,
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

	it("is false for another instance's destination stored by a copy of the workflow", async () => {
		const { ctx } = makeCtx({ staticData: { destination: stored() } });
		request.mockResolvedValueOnce(remote('pho_whd_stored', URL_PROD, OTHER_INSTANCE_NAME));
		expect(await destinationExists(ctx)).toBe(false);
	});
});

describe('createDestination', () => {
	it('creates with a fresh idempotency key and stores the secret', async () => {
		const { ctx, staticData } = makeCtx();
		paginate.mockResolvedValue([]);
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) =>
			options.method === 'POST' ? { ...remote('pho_whd_new', URL_PROD), signingSecret: 'whsec_bmV3' } : {},
		);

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
			name: NAME,
			url: URL_PROD,
			apiVersion: '2026-07-01',
			enabledEvents: EVENTS,
		});
		expect(post.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);

		await createDestination(ctx, { projectId: PROJECT, events: EVENTS });
		expect(calls('POST')[1].idempotencyKey).not.toBe(post.idempotencyKey);
	});

	it('rotates the secret when the create comes back as a replay without one', async () => {
		const { ctx, staticData } = makeCtx();
		paginate.mockResolvedValue([]);
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) =>
			options.path.endsWith('/secret-rotations')
				? { signingSecret: 'whsec_cm90YXRlZA', previousSecretExpiresAt: null }
				: { ...remote('pho_whd_new', URL_PROD), signingSecret: null },
		);

		const result = await createDestination(ctx, { projectId: PROJECT, events: EVENTS });

		expect(result.signingSecret).toBe('whsec_cm90YXRlZA');
		expect(staticData.destination).toEqual(result);
		const rotation = calls('POST')[1];
		expect(rotation.path).toBe(
			`/v1/projects/${PROJECT}/webhooks/destinations/pho_whd_new/secret-rotations`,
		);
		expect(rotation.body).toEqual({ overlapSeconds: 0 });
		expect(rotation.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
	});

	it('stores nothing and says how to recover when the rotation has no secret either', async () => {
		const { ctx, staticData } = makeCtx();
		paginate.mockResolvedValue([]);
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) =>
			options.path.endsWith('/secret-rotations')
				? { signingSecret: null, previousSecretExpiresAt: null }
				: { ...remote('pho_whd_new', URL_PROD), signingSecret: null },
		);

		await expect(createDestination(ctx, { projectId: PROJECT, events: EVENTS })).rejects.toThrow(
			'did not return its signing secret',
		);
		expect(staticData.destination).toBeUndefined();
	});

	it('retries a replayed rotation once with a fresh idempotency key', async () => {
		const { ctx } = makeCtx();
		paginate.mockResolvedValue([]);
		let rotations = 0;
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) => {
			if (!options.path.endsWith('/secret-rotations')) {
				return { ...remote('pho_whd_new', URL_PROD), signingSecret: null };
			}
			rotations += 1;
			return { signingSecret: rotations === 1 ? null : 'whsec_cm90YXRlZA', previousSecretExpiresAt: null };
		});

		const result = await createDestination(ctx, { projectId: PROJECT, events: EVENTS });

		expect(result.signingSecret).toBe('whsec_cm90YXRlZA');
		const [, first, second] = calls('POST');
		expect(calls('POST')).toHaveLength(3);
		expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
	});

	it.each([{ destinationId: 'pho_whd_old', signingSecret: 'whsec_x' }, { id: 7, signingSecret: 'whsec_x' }])(
		'fails and stores nothing when the create response has no string id (%j)',
		async (body) => {
			const { ctx, staticData } = makeCtx();
			paginate.mockResolvedValue([]);
			request.mockResolvedValue(body);

			const error = await createDestination(ctx, { projectId: PROJECT, events: EVENTS }).catch((e) => e);

			expect(error).toBeInstanceOf(NodeOperationError);
			expect(error.message).toMatch(/without an id/);
			expect(staticData.destination).toBeUndefined();
			expect(calls('POST')).toHaveLength(1);
		},
	);

	it('never sends a DELETE when a listed destination has no id', async () => {
		const { ctx } = makeCtx();
		const { id: _id, ...noId } = remote('x', URL_PROD);
		paginate.mockResolvedValue([noId]);

		await expect(createDestination(ctx, { projectId: PROJECT, events: EVENTS })).rejects.toThrow(
			/without an id/,
		);
		expect(calls('DELETE')).toHaveLength(0);
		expect(calls('POST')).toHaveLength(0);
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
				return { ...remote('pho_whd_new', URL_PROD), signingSecret: 'whsec_bmV3' };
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
				return { ...remote('pho_whd_new', URL_PROD), signingSecret: 'whsec_bmV3' };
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
			return { ...remote('pho_whd_new', URL_PROD), signingSecret: 'whsec_bmV3' };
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
		expect(name.startsWith(`n8n [${TAG}]: 🚀`)).toBe(true);
	});

	it('names by workflow id when the workflow has no name', () => {
		const { ctx } = makeCtx({ workflowName: '' });
		expect(destinationName(ctx)).toBe(`n8n [${TAG}]: wf123 / Photon Trigger`);
	});

	it('names without a tag when n8n gives no instance ID', () => {
		const missing = makeCtx();
		delete (missing.ctx as { getInstanceId?: unknown }).getInstanceId;
		expect(instanceTag(missing.ctx)).toBeUndefined();
		expect(destinationName(missing.ctx)).toBe('n8n: Support inbox / Photon Trigger');
		const throwing = makeCtx({
			getInstanceId: () => {
				throw new Error('no instance');
			},
		});
		expect(instanceTag(throwing.ctx)).toBeUndefined();
		expect(destinationName(throwing.ctx)).toBe('n8n: Support inbox / Photon Trigger');
	});

	it('never deletes the live destination of an imported copy on another n8n instance', async () => {
		// Production instance A created pho_whd_prod; its static data was exported and imported on
		// staging instance B (same Photon project), which now activates the trigger.
		const prodUrl = `https://n8n.acme.com/webhook/${WEBHOOK_ID}/webhook`;
		const { ctx, staticData } = makeCtx({
			url: `https://staging.acme.com/webhook/${WEBHOOK_ID}/webhook`,
			staticData: { destination: stored({ id: 'pho_whd_prod', url: prodUrl }) },
			getInstanceId: () => 'instance-b',
		});
		paginate.mockResolvedValue([
			remote('pho_whd_prod', prodUrl, NAME),
			// A teammate's tunnel (instance A) running the same workflow JSON. Keep.
			remote('pho_whd_tunnel', `https://a.ngrok.app/webhook/${WEBHOOK_ID}/webhook`, NAME),
		]);
		request.mockResolvedValue({
			...remote('pho_whd_new', URL_PROD),
			signingSecret: 'whsec_bmV3',
		});
		await createDestination(ctx, { projectId: PROJECT, events: EVENTS });
		expect(calls('DELETE')).toHaveLength(0);
		expect(calls('POST')[0].body).toMatchObject({
			name: `n8n [${OTHER_TAG}]: Support inbox / Photon Trigger`,
		});
		expect((staticData.destination as StoredDestination).id).toBe('pho_whd_new');
	});
});

describe('createDestination: another instance at the same URL', () => {
	it("refuses to replace another instance's destination for this URL, and deletes nothing", async () => {
		const { ctx, staticData } = makeCtx();
		paginate.mockResolvedValue([
			remote('pho_whd_clone_of_prod', URL_PROD, OTHER_INSTANCE_NAME),
			remote('pho_whd_tunnel', `https://abc.trycloudflare.com/webhook/${WEBHOOK_ID}/webhook`),
		]);
		const error = await createDestination(ctx, { projectId: PROJECT, events: EVENTS }).catch(
			(e) => e,
		);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error.message).toMatch(/Another n8n instance already receives Photon events/);
		expect(error.description).toContain('pho_whd_clone_of_prod');
		expect(error.description).toMatch(/Photon Dashboard/);
		expect(calls('DELETE')).toHaveLength(0);
		expect(calls('POST')).toHaveLength(0);
		expect(staticData.destination).toBeUndefined();
	});
});

describe('createDestination: events changed', () => {
	const NEW_EVENTS = ['message.received', 'message.delivered', 'message.failed'];

	it('updates the events of the working destination in place and keeps its secret', async () => {
		const { ctx, staticData } = makeCtx({ staticData: { destination: stored() } });
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) =>
			options.method === 'GET' ? remote('pho_whd_stored', URL_PROD) : {},
		);

		const result = await createDestination(ctx, { projectId: PROJECT, events: NEW_EVENTS });

		const [patch] = calls('PATCH');
		expect(patch.path).toBe(`/v1/projects/${PROJECT}/webhooks/destinations/pho_whd_stored`);
		expect(patch.body).toEqual({ enabledEvents: NEW_EVENTS });
		expect(patch.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
		expect(calls('DELETE')).toHaveLength(0);
		expect(calls('POST')).toHaveLength(0);
		expect(paginate).not.toHaveBeenCalled();
		expect(result).toEqual({ ...stored(), events: NEW_EVENTS });
		expect(staticData.destination).toEqual(result);
	});

	it('keeps the stored destination when the PATCH fails, instead of deleting it first', async () => {
		const { ctx, staticData } = makeCtx({ staticData: { destination: stored() } });
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) => {
			if (options.method === 'GET') return remote('pho_whd_stored', URL_PROD);
			if (options.method === 'PATCH') throw httpError(500);
			return {};
		});
		await expect(
			createDestination(ctx, { projectId: PROJECT, events: NEW_EVENTS }),
		).rejects.toBeDefined();
		expect(calls('DELETE')).toHaveLength(0);
		expect(staticData.destination).toEqual(stored());
	});

	it("never patches another instance's destination, and reports the conflict instead", async () => {
		const { ctx, staticData } = makeCtx({ staticData: { destination: stored() } });
		const theirs = remote('pho_whd_stored', URL_PROD, OTHER_INSTANCE_NAME);
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) =>
			options.method === 'GET' ? theirs : {},
		);
		paginate.mockResolvedValue([theirs]);
		await expect(createDestination(ctx, { projectId: PROJECT, events: NEW_EVENTS })).rejects.toThrow(
			/Another n8n instance/,
		);
		expect(calls('PATCH')).toHaveLength(0);
		expect(calls('DELETE')).toHaveLength(0);
		expect(staticData.destination).toEqual(stored());
	});

	it('replaces the destination when it is disabled or on another API version', async () => {
		for (const extra of [{ status: 'disabled' }, { apiVersion: '2025-01-01' }]) {
			request.mockReset();
			paginate.mockReset();
			const { ctx, staticData } = makeCtx({ staticData: { destination: stored() } });
			paginate.mockResolvedValue([remote('pho_whd_stored', URL_PROD, NAME, extra)]);
			request.mockImplementation(async (_ctx, options: PhotonRequestOptions) => {
				if (options.method === 'GET') return remote('pho_whd_stored', URL_PROD, NAME, extra);
				if (options.method === 'POST') {
					return { ...remote('pho_whd_new', URL_PROD), signingSecret: 'whsec_bmV3' };
				}
				return {};
			});
			await createDestination(ctx, { projectId: PROJECT, events: NEW_EVENTS });
			expect(calls('PATCH')).toHaveLength(0);
			expect(calls('DELETE').map((c) => c.path.split('/').pop())).toEqual(['pho_whd_stored']);
			expect((staticData.destination as StoredDestination).id).toBe('pho_whd_new');
		}
	});
});

describe('deleteDestination', () => {
	it('deletes the stored destination and clears static data', async () => {
		const { ctx, staticData } = makeCtx({
			staticData: { destination: stored(), seenWebhooks: [['a', 1]] },
		});
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) =>
			options.method === 'GET' ? remote('pho_whd_stored', URL_PROD) : {},
		);
		expect(await deleteDestination(ctx)).toBe(true);
		expect(calls('DELETE')[0].path).toBe(
			`/v1/projects/${PROJECT}/webhooks/destinations/pho_whd_stored`,
		);
		expect(staticData).toEqual({ seenWebhooks: [['a', 1]] });
	});

	it('forgets, but never deletes, a destination stored for another URL (a copied workflow)', async () => {
		// A database clone of production, running on localhost: static data holds production's
		// destination, and n8n runs delete after the failed activation.
		const { ctx, staticData } = makeCtx({
			staticData: { destination: stored() },
			url: 'http://localhost:5678/webhook/' + WEBHOOK_ID + '/webhook',
		});
		expect(await deleteDestination(ctx)).toBe(true);
		expect(calls('DELETE')).toHaveLength(0);
		expect(staticData.destination).toBeUndefined();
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

	it('without stored data, deletes only this instance\'s destination for exactly this URL', async () => {
		// A failed activation: n8n runs delete with static data saved before the destination existed.
		const { ctx } = makeCtx();
		paginate.mockResolvedValueOnce([
			remote('d_ours', URL_PROD),
			remote('d_other_instance', URL_PROD, OTHER_INSTANCE_NAME),
			remote('d_test', URL_TEST),
		]);
		expect(await deleteDestination(ctx)).toBe(true);
		expect(calls('DELETE').map((call) => call.path)).toEqual([
			`/v1/projects/${PROJECT}/webhooks/destinations/d_ours`,
		]);
	});

	it('after deleting the stored destination, also deletes a newer unsaved one for the same URL', async () => {
		// A failed re-publish: the stored D1 is from before it, the D2 it created was never saved.
		const { ctx } = makeCtx({ staticData: { destination: stored() } });
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) =>
			options.method === 'GET' ? remote('pho_whd_stored', URL_PROD) : {},
		);
		paginate.mockResolvedValueOnce([remote('d2_unsaved', URL_PROD), { id: 'x', url: URL_PROD }]);
		expect(await deleteDestination(ctx)).toBe(true);
		expect(calls('DELETE').map((call) => call.path)).toEqual([
			`/v1/projects/${PROJECT}/webhooks/destinations/pho_whd_stored`,
			`/v1/projects/${PROJECT}/webhooks/destinations/d2_unsaved`,
		]);
	});

	it("never deletes another instance's live destination stored by a copy of the workflow", async () => {
		// A clone with production's WEBHOOK_URL and project: its static data holds production's ID.
		const { ctx, staticData } = makeCtx({ staticData: { destination: stored() } });
		request.mockImplementation(async (_ctx, options: PhotonRequestOptions) =>
			options.method === 'GET' ? remote('pho_whd_stored', URL_PROD, OTHER_INSTANCE_NAME) : {},
		);
		paginate.mockResolvedValueOnce([remote('pho_whd_stored', URL_PROD, OTHER_INSTANCE_NAME)]);
		expect(await deleteDestination(ctx)).toBe(true);
		expect(calls('DELETE')).toHaveLength(0);
		expect(staticData.destination).toBeUndefined();
	});

	it('never fails deactivation when the cleanup lookup fails', async () => {
		const { ctx } = makeCtx();
		paginate.mockRejectedValueOnce(httpError(500));
		expect(await deleteDestination(ctx)).toBe(true);
	});
});

describe('isStaleOwnDestination / isDevHost', () => {
	const MOVED = `https://n8n.example.com/n8n/webhook/${WEBHOOK_ID}/webhook`;
	const TUNNEL = `https://a.ngrok.app/webhook/${WEBHOOK_ID}/webhook`;
	const TUNNEL_TEST = `https://a.ngrok.app/webhook-test/${WEBHOOK_ID}/webhook`;
	const CURRENT_TUNNEL = `https://b.ngrok.app/webhook/${WEBHOOK_ID}/webhook`;

	it('requires the node webhookId', () => {
		expect(isStaleOwnDestination(remote('x', URL_PROD), URL_PROD, undefined, undefined, TAG)).toBe(
			false,
		);
	});

	it('ignores destinations this package did not create', () => {
		const manual = remote('d1', URL_PROD, 'My manual webhook');
		expect(isStaleOwnDestination(manual, URL_PROD, WEBHOOK_ID, 'd1', TAG)).toBe(false);
		const lookalike = remote('d1', URL_PROD, 'n8nfoo: x');
		expect(isStaleOwnDestination(lookalike, URL_PROD, WEBHOOK_ID, 'd1', TAG)).toBe(false);
	});

	it('deletes the stored destination of this instance after the path prefix changed, but not on another public host', () => {
		expect(isStaleOwnDestination(remote('d1', URL_PROD), MOVED, WEBHOOK_ID, 'd1', TAG)).toBe(true);
		// A database clone of production has the same instance tag and stored ID: production's live
		// destination on its own public host must survive.
		const otherHost = `https://new.example.org/webhook/${WEBHOOK_ID}/webhook`;
		expect(isStaleOwnDestination(remote('d1', URL_PROD), otherHost, WEBHOOK_ID, 'd1', TAG)).toBe(
			false,
		);
		// A stored destination on a dev host (a restarted tunnel) is cleaned up.
		const tunnel = remote('d1', `https://old.ngrok-free.app/webhook/${WEBHOOK_ID}/webhook`);
		expect(isStaleOwnDestination(tunnel, otherHost, WEBHOOK_ID, 'd1', TAG)).toBe(true);
		// Not the stored one: the path must still match exactly.
		expect(isStaleOwnDestination(remote('d2', URL_PROD), MOVED, WEBHOOK_ID, 'd1', TAG)).toBe(false);
	});

	it('keeps the stored destination when another instance created it (imported workflow)', () => {
		const prod = remote(
			'd1',
			`https://n8n.acme.com/webhook/${WEBHOOK_ID}/webhook`,
			OTHER_INSTANCE_NAME,
		);
		const staging = `https://staging.acme.com/webhook/${WEBHOOK_ID}/webhook`;
		expect(isStaleOwnDestination(prod, staging, WEBHOOK_ID, 'd1', TAG)).toBe(false);
		const moved = remote('d1', URL_PROD, OTHER_INSTANCE_NAME);
		expect(isStaleOwnDestination(moved, MOVED, WEBHOOK_ID, 'd1', TAG)).toBe(false);
	});

	it("deletes this instance's old tunnel but not a teammate's", () => {
		expect(
			isStaleOwnDestination(remote('t', TUNNEL), CURRENT_TUNNEL, WEBHOOK_ID, undefined, TAG),
		).toBe(true);
		expect(
			isStaleOwnDestination(
				remote('t', TUNNEL, OTHER_INSTANCE_NAME),
				CURRENT_TUNNEL,
				WEBHOOK_ID,
				undefined,
				TAG,
			),
		).toBe(false);
	});

	it('never applies the stored-ID or dev-host rule to an untagged name or without a tag', () => {
		const untagged = (id: string, url: string) => remote(id, url, UNTAGGED_NAME);
		expect(isStaleOwnDestination(untagged('d1', URL_PROD), MOVED, WEBHOOK_ID, 'd1', TAG)).toBe(
			false,
		);
		expect(
			isStaleOwnDestination(untagged('t', TUNNEL), CURRENT_TUNNEL, WEBHOOK_ID, 'd1', TAG),
		).toBe(false);
		expect(isStaleOwnDestination(remote('d1', URL_PROD), MOVED, WEBHOOK_ID, 'd1', undefined)).toBe(
			false,
		);
		expect(
			isStaleOwnDestination(remote('t', TUNNEL), CURRENT_TUNNEL, WEBHOOK_ID, 'd1', undefined),
		).toBe(false);
	});

	it("deletes an exact duplicate of the current URL only when it is this instance's", () => {
		expect(
			isStaleOwnDestination(remote('x', URL_PROD, NAME), URL_PROD, WEBHOOK_ID, undefined, TAG),
		).toBe(true);
		// Another instance's, or one whose instance is unknown: never deleted.
		for (const name of [OTHER_INSTANCE_NAME, UNTAGGED_NAME]) {
			expect(
				isStaleOwnDestination(remote('x', URL_PROD, name), URL_PROD, WEBHOOK_ID, undefined, TAG),
			).toBe(false);
		}
		// An instance without an ID can only recognise untagged destinations.
		expect(
			isStaleOwnDestination(remote('x', URL_PROD, UNTAGGED_NAME), URL_PROD, WEBHOOK_ID, undefined, undefined),
		).toBe(true);
		expect(
			isStaleOwnDestination(remote('x', URL_PROD), URL_PROD, WEBHOOK_ID, undefined, undefined),
		).toBe(false);
	});

	it('never deletes across test and production URLs', () => {
		// Stored ID, same instance.
		expect(isStaleOwnDestination(remote('d1', URL_PROD), URL_TEST, WEBHOOK_ID, 'd1', TAG)).toBe(
			false,
		);
		expect(isStaleOwnDestination(remote('d1', URL_TEST), MOVED, WEBHOOK_ID, 'd1', TAG)).toBe(false);
		// Same origin.
		expect(isStaleOwnDestination(remote('x', URL_TEST), URL_PROD, WEBHOOK_ID, undefined, TAG)).toBe(
			false,
		);
		// Dev host, same instance.
		expect(
			isStaleOwnDestination(remote('t', TUNNEL_TEST), CURRENT_TUNNEL, WEBHOOK_ID, undefined, TAG),
		).toBe(false);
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
