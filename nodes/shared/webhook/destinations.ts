import { randomUUID } from 'node:crypto';
import type { IDataObject, IHookFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { API_VERSION } from '../constants';
import { photonPaginate, photonRequest } from '../transport';
import type { StoredDestination } from '../types';

/** Destination name prefix, so cleanup only ever touches destinations this package created. */
export const DESTINATION_NAME_PREFIX = 'n8n';

/** Key under getWorkflowStaticData('node') that holds the StoredDestination. */
export const STORED_DESTINATION_KEY = 'destination';

/** CreateWebhookDestinationRequest.name maxLength in the 2026-07-01 OpenAPI spec. */
export const DESTINATION_NAME_MAX_LENGTH = 256;

/** WebhookDestination as returned by GET/LIST/DELETE (only the fields we use). */
interface RemoteDestination {
	destinationId: string;
	name: string;
	url: string;
	enabledEvents: string[];
	status?: string;
	deletedAt?: string | null;
}

interface CreateDestinationResponse {
	destination: RemoteDestination;
	signingSecret: string;
}

const NAME_PREFIX = `${DESTINATION_NAME_PREFIX}: `;

function destinationsPath(projectId: string): string {
	return `/v1/projects/${encodeURIComponent(projectId)}/webhooks/destinations`;
}

function destinationPath(projectId: string, destinationId: string): string {
	return `${destinationsPath(projectId)}/${encodeURIComponent(destinationId)}`;
}

/** Reads the StoredDestination from node static data, or undefined when absent or incomplete. */
export function getStoredDestination(staticData: IDataObject): StoredDestination | undefined {
	const stored = staticData[STORED_DESTINATION_KEY] as Partial<StoredDestination> | undefined;
	if (
		!stored ||
		typeof stored.id !== 'string' ||
		typeof stored.signingSecret !== 'string' ||
		typeof stored.url !== 'string' ||
		typeof stored.projectId !== 'string' ||
		!Array.isArray(stored.events)
	) {
		return undefined;
	}
	return stored as StoredDestination;
}

/** HTTP status of an error thrown by photonRequest (NodeApiError.httpCode) or a raw HTTP error. */
function statusOf(error: unknown): number | undefined {
	if (!error || typeof error !== 'object') return undefined;
	const e = error as {
		httpCode?: unknown;
		statusCode?: unknown;
		status?: unknown;
		response?: { status?: unknown };
		cause?: unknown;
	};
	for (const candidate of [e.httpCode, e.statusCode, e.status, e.response?.status]) {
		const status = Number(candidate);
		if (Number.isInteger(status) && status >= 100) return status;
	}
	return e.cause && e.cause !== error ? statusOf(e.cause) : undefined;
}

/** 404 (never existed) and 410 (deleted) both mean the destination is gone. */
function isGone(error: unknown): boolean {
	const status = statusOf(error);
	return status === 404 || status === 410;
}

function sameEvents(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) return false;
	const sortedA = [...a].sort();
	const sortedB = [...b].sort();
	return sortedA.every((value, index) => value === sortedB[index]);
}

function parseUrl(url: string): URL | undefined {
	try {
		return new URL(url);
	} catch {
		// Not a URL: the caller treats this as "not one of ours".
		return undefined;
	}
}

function trimSlash(pathname: string): string {
	return pathname.replace(/\/+$/, '');
}

function isPrivateIpv4(host: string): boolean {
	const parts = host.split('.').map(Number);
	if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
		return false;
	}
	const [a, b] = parts;
	return (
		a === 127 ||
		a === 10 ||
		a === 0 ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) ||
		(a === 169 && b === 254) ||
		(a === 100 && b >= 64 && b <= 127)
	);
}

const LOCAL_HOSTS = new Set(['localhost', '::1', '[::1]', 'host.docker.internal']);

/** Hostname suffixes of common dev tunnels (URLs that change between runs). */
const TUNNEL_SUFFIXES = [
	'.ngrok.io',
	'.ngrok.app',
	'.ngrok.dev',
	'.ngrok-free.app',
	'.ngrok-free.dev',
	'.trycloudflare.com',
	'.loca.lt',
	'.localtunnel.me',
	'.serveo.net',
	'.lhr.life',
	'.localhost.run',
	'.devtunnels.ms',
	'.hooks.n8n.cloud',
	'.pinggy.link',
	'.pinggy.io',
	'.tunnelmole.net',
	'.sharedwithexpose.com',
];

/** True for localhost, private-network and dev-tunnel hosts. */
export function isDevHost(hostname: string): boolean {
	const host = hostname.toLowerCase();
	return (
		LOCAL_HOSTS.has(host) ||
		host.endsWith('.localhost') ||
		host.endsWith('.local') ||
		host.endsWith('.internal') ||
		isPrivateIpv4(host) ||
		TUNNEL_SUFFIXES.some((suffix) => host.endsWith(suffix))
	);
}

/** The path from the segment before `webhookId` on: "webhook/<id>/webhook" for "/n8n/webhook/<id>/webhook". */
function pathFromWebhookSegment(path: string, webhookId: string): string | undefined {
	const segments = path.split('/');
	const index = segments.indexOf(webhookId);
	if (index < 1) return undefined;
	return segments.slice(index - 1).join('/');
}

/**
 * Whether `remote` is a stale destination this package created for this same trigger node,
 * and so is safe to delete before creating a new one.
 *
 * All of these must hold:
 * 1. Its name starts with "n8n: " (only destinations this package created).
 * 2. Its URL path matches the current webhook URL path, which contains this node's webhookId:
 *    exactly, or, for the destination we stored for this node, from the segment before the
 *    webhookId on (n8n's path prefix, WEBHOOK_URL or N8N_ENDPOINT_WEBHOOK, may have changed).
 *    Either way the segment before the webhookId must match, which keeps n8n's test URL
 *    (/webhook-test/<id>/...) and production URL (/webhook/<id>/...) apart, so clicking
 *    "Listen for test event" never deletes the active workflow's destination, or the reverse.
 * 3. One of:
 *    a. it is the destination we stored for this node (only the host or path prefix changed), or
 *    b. its origin equals the current one (an exact duplicate of our URL), or
 *    c. its host is localhost, a private address or a dev tunnel, whose URLs change on restart.
 *
 * A destination on another public host is never deleted, even with the same webhookId: an
 * imported copy of this workflow on another n8n instance keeps the node's webhookId, and its
 * destination is live. v1 deleted every localhost/tunnel webhook on the project, including other
 * workflows'; rule 2 prevents that.
 */
export function isStaleOwnDestination(
	remote: Pick<RemoteDestination, 'destinationId' | 'name' | 'url'>,
	currentUrl: string,
	webhookId: string | undefined,
	storedId?: string,
): boolean {
	if (!webhookId || typeof remote.name !== 'string' || !remote.name.startsWith(NAME_PREFIX)) {
		return false;
	}
	const current = parseUrl(currentUrl);
	const candidate = parseUrl(remote.url);
	if (!current || !candidate) return false;
	const currentPath = trimSlash(current.pathname);
	if (!currentPath.split('/').includes(webhookId)) return false;
	const candidatePath = trimSlash(candidate.pathname);
	const isStored = storedId !== undefined && remote.destinationId === storedId;
	if (isStored) {
		const tail = pathFromWebhookSegment(currentPath, webhookId);
		return tail !== undefined && tail === pathFromWebhookSegment(candidatePath, webhookId);
	}
	if (candidatePath !== currentPath) return false;
	return candidate.origin === current.origin || isDevHost(candidate.hostname);
}

/** `n8n: <workflow name or id> / <node name>`, cut to the API's maximum name length. */
export function destinationName(ctx: IHookFunctions): string {
	const workflow = ctx.getWorkflow();
	const workflowLabel = workflow.name || workflow.id || 'workflow';
	const name = `${NAME_PREFIX}${workflowLabel} / ${ctx.getNode().name}`;
	// The limit counts characters (code points), not UTF-16 units.
	const chars = Array.from(name);
	return chars.length > DESTINATION_NAME_MAX_LENGTH
		? `${chars.slice(0, DESTINATION_NAME_MAX_LENGTH - 3).join('')}...`
		: name;
}

function requireWebhookUrl(ctx: IHookFunctions): string {
	const url = ctx.getNodeWebhookUrl('default');
	if (!url) {
		throw new NodeOperationError(
			ctx.getNode(),
			'n8n did not provide a webhook URL for this trigger',
		);
	}
	return url;
}

/**
 * Resolves to undefined when the request fails with 404/410 (destination gone); every other
 * error propagates unchanged. photonRequest already throws NodeApiError, so nothing is re-wrapped.
 */
function unlessGone<T>(request: Promise<T>): Promise<T | undefined> {
	return request.catch((error: unknown) => {
		if (isGone(error)) return undefined;
		throw error;
	});
}

async function getRemote(
	ctx: IHookFunctions,
	projectId: string,
	destinationId: string,
	tolerateStatuses: number[] = [],
): Promise<RemoteDestination | undefined> {
	return await photonRequest<RemoteDestination>(ctx, {
		method: 'GET',
		path: destinationPath(projectId, destinationId),
	}).catch((error: unknown) => {
		const status = statusOf(error);
		if (status === 404 || status === 410 || tolerateStatuses.includes(status ?? 0)) {
			return undefined;
		}
		// Already a NodeApiError from photonRequest; propagate unchanged.
		throw error;
	});
}

async function deleteRemote(
	ctx: IHookFunctions,
	projectId: string,
	destinationId: string,
): Promise<void> {
	await unlessGone(
		photonRequest(ctx, { method: 'DELETE', path: destinationPath(projectId, destinationId) }),
	);
}

/**
 * True when the stored destination exists remotely (GET, 404/410 → false) with the same URL and
 * events. Returns false when static data is missing, the webhook URL changed, the project or
 * events differ from `expected`, or the remote is deleted, disabled or changed.
 */
export async function destinationExists(
	ctx: IHookFunctions,
	expected: { projectId?: string; events?: string[] } = {},
): Promise<boolean> {
	const stored = getStoredDestination(ctx.getWorkflowStaticData('node'));
	if (!stored) return false;
	const url = ctx.getNodeWebhookUrl('default');
	if (!url || stored.url !== url) return false;
	if (expected.projectId !== undefined && expected.projectId !== stored.projectId) return false;
	if (expected.events !== undefined && !sameEvents(expected.events, stored.events)) return false;

	const remote = await getRemote(ctx, stored.projectId, stored.id);
	if (!remote || remote.deletedAt) return false;
	if (remote.status === 'disabled') return false;
	if (remote.url !== url) return false;
	if (!Array.isArray(remote.enabledEvents) || !sameEvents(remote.enabledEvents, stored.events)) {
		return false;
	}
	return true;
}

/** Deletes stale destinations for this node (see isStaleOwnDestination) before a create. */
async function deleteStaleDestinations(
	ctx: IHookFunctions,
	projectId: string,
	url: string,
	stored: StoredDestination | undefined,
): Promise<void> {
	const webhookId = ctx.getNode().webhookId;
	const candidates = await photonPaginate<RemoteDestination>(
		ctx,
		{ method: 'GET', path: destinationsPath(projectId), qs: { pageSize: 100 } },
		'destinations',
	);
	const deletions: Array<{ projectId: string; id: string }> = candidates
		.filter((remote) => isStaleOwnDestination(remote, url, webhookId, stored?.id))
		.map((remote) => ({ projectId, id: remote.destinationId }));

	// The stored destination may belong to a project this node no longer uses, or be missing
	// from the listing (for example when it is disabled), so look it up directly.
	if (
		stored &&
		!(stored.projectId === projectId && candidates.some((r) => r.destinationId === stored.id))
	) {
		// In another project the credential may no longer have access (401/403), e.g. after
		// switching to another organization. We cannot clean that one up, and it must not block
		// creating the new destination, so treat it like a destination that is already gone.
		const remote = await getRemote(
			ctx,
			stored.projectId,
			stored.id,
			stored.projectId === projectId ? [] : [401, 403],
		);
		if (remote && !remote.deletedAt && isStaleOwnDestination(remote, url, webhookId, stored.id)) {
			deletions.push({ projectId: stored.projectId, id: stored.id });
		}
	}

	for (const deletion of deletions) {
		await deleteRemote(ctx, deletion.projectId, deletion.id);
	}
}

/**
 * Creates the destination (POST /webhooks/destinations, apiVersion API_VERSION) and stores
 * {id, signingSecret, url, projectId, events} in getWorkflowStaticData('node').
 * Before creating, deletes stale destinations this package created for the same n8n node
 * (see isStaleOwnDestination for the exact rule).
 */
export async function createDestination(
	ctx: IHookFunctions,
	args: { projectId: string; events: string[] },
): Promise<StoredDestination> {
	const url = requireWebhookUrl(ctx);
	if (parseUrl(url)?.protocol !== 'https:') {
		throw new NodeOperationError(
			ctx.getNode(),
			`Photon can only send events to an https URL, but this trigger's webhook URL is ${url}`,
			{
				description:
					'Make n8n reachable over public https and set the WEBHOOK_URL environment variable to that address, then activate the workflow again. ' +
					'For local testing, start a tunnel such as ngrok (ngrok http 5678) or Cloudflare Tunnel (cloudflared tunnel --url http://localhost:5678) and set WEBHOOK_URL to the https address it prints. ' +
					'n8n Cloud already uses https.',
			},
		);
	}

	const staticData = ctx.getWorkflowStaticData('node');
	const stored = getStoredDestination(staticData);
	await deleteStaleDestinations(ctx, args.projectId, url, stored);
	// Whatever was stored is either deleted now or belongs elsewhere; never reuse its secret.
	delete staticData[STORED_DESTINATION_KEY];

	const response = await photonRequest<CreateDestinationResponse>(ctx, {
		method: 'POST',
		path: destinationsPath(args.projectId),
		// New key per activation: a retry inside photonRequest replays the same create (and its
		// secret), while the next activation creates a new destination.
		idempotencyKey: randomUUID(),
		body: {
			name: destinationName(ctx),
			url,
			apiVersion: API_VERSION,
			enabledEvents: args.events,
		},
	});

	const destination: StoredDestination = {
		id: response.destination.destinationId,
		signingSecret: response.signingSecret,
		url,
		projectId: args.projectId,
		events: [...args.events],
	};
	staticData[STORED_DESTINATION_KEY] = destination as unknown as IDataObject;
	return destination;
}

/** Deletes the stored destination (404/410 count as success) and clears static data. */
export async function deleteDestination(ctx: IHookFunctions): Promise<boolean> {
	const staticData = ctx.getWorkflowStaticData('node');
	const stored = getStoredDestination(staticData);
	if (stored) {
		await deleteRemote(ctx, stored.projectId, stored.id);
	}
	delete staticData[STORED_DESTINATION_KEY];
	return true;
}
