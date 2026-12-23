import { createHash, randomUUID } from 'node:crypto';
import type { IDataObject, IHookFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { API_VERSION } from '../constants';
import { photonPaginate, photonRequest } from '../transport';
import type { StoredDestination } from '../types';

/**
 * Destination name prefix, so cleanup only ever touches destinations this package created.
 * Names are `n8n [<instance tag>]: ...`, or `n8n: ...` when n8n gives no instance ID.
 */
export const DESTINATION_NAME_PREFIX = 'n8n';

/** Key under getWorkflowStaticData('node') that holds the StoredDestination. */
export const STORED_DESTINATION_KEY = 'destination';

/** CreateWebhookDestinationRequest.name maxLength in the 2026-07-01 OpenAPI spec. */
export const DESTINATION_NAME_MAX_LENGTH = 256;

/** WebhookDestination as returned by GET/LIST/DELETE (only the fields we use). */
interface RemoteDestination {
	id: string;
	name: string;
	url: string;
	enabledEvents: string[];
	status?: string;
	deletedAt?: string | null;
	apiVersion?: string;
}

/**
 * The created destination, flat, with its one-time signing secret beside its fields. The secret
 * is null when Photon answers a retried create as an idempotent replay: it is never sent twice.
 */
interface CreateDestinationResponse extends RemoteDestination {
	signingSecret: string | null;
}

/** A rotation's answer; the secret is null on an idempotent replay, as on create. */
interface RotateSecretResponse {
	signingSecret: string | null;
}

const UNTAGGED_NAME_PREFIX = `${DESTINATION_NAME_PREFIX}: `;
const TAGGED_NAME_PREFIX = `${DESTINATION_NAME_PREFIX} [`;

function taggedNamePrefix(tag: string): string {
	return `${TAGGED_NAME_PREFIX}${tag}]: `;
}

/** Whether this package created the destination (its name starts with "n8n [" or "n8n: "). */
function isOwnName(name: unknown): name is string {
	return (
		typeof name === 'string' &&
		(name.startsWith(UNTAGGED_NAME_PREFIX) || name.startsWith(TAGGED_NAME_PREFIX))
	);
}

/**
 * Whether this n8n instance created the destination: its name carries this instance's tag, or,
 * for an instance without an ID, it is untagged. Static data (with the stored destination ID) is
 * copied with a workflow to other instances, so the ID alone doesn't prove ownership.
 */
function ownedByThisInstance(name: unknown, tag: string | undefined): boolean {
	if (typeof name !== 'string') return false;
	return tag !== undefined ? name.startsWith(taggedNamePrefix(tag)) : name.startsWith(UNTAGGED_NAME_PREFIX);
}

/**
 * Short tag for the n8n instance: the first 8 hex chars of sha256(instance ID), so the ID itself
 * is not exposed in Photon. Undefined when n8n provides no instance ID.
 */
export function instanceTag(ctx: IHookFunctions): string | undefined {
	const getInstanceId = (ctx as Partial<Pick<IHookFunctions, 'getInstanceId'>>).getInstanceId;
	if (typeof getInstanceId !== 'function') return undefined;
	let instanceId: unknown;
	try {
		instanceId = getInstanceId.call(ctx);
	} catch {
		// No instance ID: name the destination without a tag.
		return undefined;
	}
	if (typeof instanceId !== 'string' || instanceId === '') return undefined;
	return createHash('sha256').update(instanceId).digest('hex').slice(0, 8);
}

function destinationsPath(projectId: string): string {
	return `/v1/projects/${encodeURIComponent(projectId)}/webhooks/destinations`;
}

function destinationPath(projectId: string, destinationId: string): string {
	return `${destinationsPath(projectId)}/${encodeURIComponent(destinationId)}`;
}

/**
 * The destination's `id`. The 2026-07-01 API always sends a string `id`; anything else means the
 * response is not that shape, and acting on it would store or DELETE an "undefined" destination.
 */
function requireDestinationId(ctx: IHookFunctions, destination: { id?: unknown }): string {
	if (typeof destination.id === 'string' && destination.id !== '') return destination.id;
	throw new NodeOperationError(
		ctx.getNode(),
		'Photon returned a webhook destination without an id',
		{
			description: `This node reads the \`id\` field of API version ${API_VERSION}. Check that the credential points at an API that serves this version, then try again.`,
		},
	);
}

/** Lists the project's destinations, each checked to carry an id (see requireDestinationId). */
async function listDestinations(ctx: IHookFunctions, projectId: string): Promise<RemoteDestination[]> {
	const destinations = await photonPaginate<RemoteDestination>(
		ctx,
		{ method: 'GET', path: destinationsPath(projectId), qs: { pageSize: 100 } },
		'destinations',
	);
	for (const destination of destinations) requireDestinationId(ctx, destination);
	return destinations;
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
 * 1. Its name starts with "n8n [" or "n8n: " (only destinations this package created).
 * 2. The current webhook URL path contains this node's webhookId.
 * 3. One of:
 *    a. Stored ID: it is the destination stored in this node's static data, its name carries this
 *       n8n instance's tag ("n8n [<tag>]: "), its path matches the current path from the segment
 *       before the webhookId on, and it is on the current origin or a dev host. This cleans up after
 *       a change of the WEBHOOK_URL path prefix (https://a.com/webhook/<id>/... to
 *       https://a.com/n8n/webhook/<id>/...) or of a dev host. A destination on another public host
 *       is never deleted this way: n8n derives the instance ID from the encryption key, so a
 *       database clone of production (same key, same tag, same static data) on another host
 *       would otherwise delete production's live destination. After a public host change the old
 *       destination is left as an orphan, which only collects failed deliveries.
 *    b. Duplicate: its origin and path equal the current URL's exactly, and it carries this
 *       instance's tag (or both it and this instance are untagged). A same-URL destination of
 *       another instance is never deleted: a clone of production that kept production's
 *       WEBHOOK_URL would otherwise replace production's live destination with one whose secret
 *       production doesn't know. createDestination reports it as a conflict instead.
 *    c. Dev host: its name carries this instance's tag, its host is localhost, a private address
 *       or a dev tunnel (URLs that change on restart), and its path equals the current path exactly.
 *
 * The tag requirement in 3a and 3c protects other n8n instances: static data (and with it the
 * stored ID) and the webhookId are copied by `n8n export:workflow`/`import:workflow`, the public
 * API or a database clone, so a copy of this workflow on another instance, or a teammate's
 * tunnel running the same workflow JSON against the same Photon project, has a live destination
 * that matches everything but the tag. An untagged "n8n: " name never matches 3a or 3c.
 * n8n derives the instance ID from the encryption key, so instances that share a key (a database
 * clone, or setups that keep a sample key) count as the same instance here.
 *
 * Every branch compares the segment before the webhookId, which keeps n8n's test URL
 * (/webhook-test/<id>/...) and production URL (/webhook/<id>/...) apart, so "Listen for test
 * event" never deletes the active workflow's destination, or the reverse. A change of that
 * segment (N8N_ENDPOINT_WEBHOOK or N8N_ENDPOINT_WEBHOOK_TEST) is therefore not cleaned up and
 * leaves the old destination as an orphan to delete by hand in Photon.
 * A destination of another workflow's node is never deleted (v1 deleted every localhost/tunnel
 * webhook on the project); rule 2 and the path match prevent that.
 */
export function isStaleOwnDestination(
	remote: Pick<RemoteDestination, 'id' | 'name' | 'url'>,
	currentUrl: string,
	webhookId: string | undefined,
	storedId: string | undefined,
	tag: string | undefined,
): boolean {
	if (!webhookId || !isOwnName(remote.name)) return false;
	const current = parseUrl(currentUrl);
	const candidate = parseUrl(remote.url);
	if (!current || !candidate) return false;
	const currentPath = trimSlash(current.pathname);
	if (!currentPath.split('/').includes(webhookId)) return false;
	const candidatePath = trimSlash(candidate.pathname);
	const sameInstance = tag !== undefined && remote.name.startsWith(taggedNamePrefix(tag));
	if (sameInstance && storedId !== undefined && remote.id === storedId) {
		const tail = pathFromWebhookSegment(currentPath, webhookId);
		const samePlace = candidate.origin === current.origin || isDevHost(candidate.hostname);
		if (samePlace && tail !== undefined && tail === pathFromWebhookSegment(candidatePath, webhookId)) {
			return true;
		}
	}
	if (candidatePath !== currentPath) return false;
	if (candidate.origin === current.origin) {
		return sameInstance || (tag === undefined && remote.name.startsWith(UNTAGGED_NAME_PREFIX));
	}
	return sameInstance && isDevHost(candidate.hostname);
}

/**
 * A destination this package created for exactly the current URL (same origin and path) that
 * isStaleOwnDestination may not delete: another n8n instance's, or one whose instance is unknown.
 * Creating a second destination for the URL would sign each event twice with different secrets.
 */
function isConflictingDestination(
	remote: Pick<RemoteDestination, 'id' | 'name' | 'url'>,
	currentUrl: string,
	webhookId: string | undefined,
	storedId: string | undefined,
	tag: string | undefined,
): boolean {
	if (!isOwnName(remote.name)) return false;
	const current = parseUrl(currentUrl);
	const candidate = parseUrl(remote.url);
	if (!current || !candidate) return false;
	if (candidate.origin !== current.origin) return false;
	if (trimSlash(candidate.pathname) !== trimSlash(current.pathname)) return false;
	return !isStaleOwnDestination(remote, currentUrl, webhookId, storedId, tag);
}

/**
 * `n8n [<instance tag>]: <workflow name or id> / <node name>` (`n8n: ...` without an instance ID),
 * cut to the API's maximum name length.
 */
export function destinationName(ctx: IHookFunctions): string {
	const workflow = ctx.getWorkflow();
	const workflowLabel = workflow.name || workflow.id || 'workflow';
	const tag = instanceTag(ctx);
	const prefix = tag === undefined ? UNTAGGED_NAME_PREFIX : taggedNamePrefix(tag);
	const name = `${prefix}${workflowLabel} / ${ctx.getNode().name}`;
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
	// A copy of the workflow on another instance stores the original's destination: not ours, so
	// activation goes on to createDestination, which reports the conflict.
	if (!ownedByThisInstance(remote.name, instanceTag(ctx))) return false;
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
	const tag = instanceTag(ctx);
	const candidates = await listDestinations(ctx, projectId);
	const conflict = candidates.find(
		(remote) => !remote.deletedAt && isConflictingDestination(remote, url, webhookId, stored?.id, tag),
	);
	if (conflict) {
		throw new NodeOperationError(
			ctx.getNode(),
			'Another n8n instance already receives Photon events at this webhook URL.',
			{
				description:
					`The Photon destination "${conflict.name}" (${conflict.id}) in this project already sends to ${url}. ` +
					'If that n8n instance is gone, delete the destination in the Photon Dashboard under Webhooks, then activate the workflow again. ' +
					'If it is still running, give this n8n instance its own WEBHOOK_URL.',
			},
		);
	}
	const deletions: Array<{ projectId: string; id: string }> = candidates
		.filter((remote) => isStaleOwnDestination(remote, url, webhookId, stored?.id, tag))
		.map((remote) => ({ projectId, id: remote.id }));

	// The stored destination may belong to a project this node no longer uses, or be missing
	// from the listing (for example when it is disabled), so look it up directly.
	if (
		stored &&
		!(stored.projectId === projectId && candidates.some((r) => r.id === stored.id))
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
		if (
			remote &&
			!remote.deletedAt &&
			isStaleOwnDestination(remote, url, webhookId, stored.id, tag)
		) {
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
	// Only the events changed: update the working destination in place, which keeps its secret,
	// rather than delete it and depend on the create that follows.
	const updated = stored ? await updateEvents(ctx, stored, url, args) : undefined;
	if (updated) {
		staticData[STORED_DESTINATION_KEY] = updated as unknown as IDataObject;
		return updated;
	}
	await deleteStaleDestinations(ctx, args.projectId, url, stored);
	// Whatever was stored is either deleted now or belongs elsewhere; never reuse its secret.
	delete staticData[STORED_DESTINATION_KEY];

	const response = await photonRequest<CreateDestinationResponse>(ctx, {
		method: 'POST',
		path: destinationsPath(args.projectId),
		// New key per activation: a retry inside photonRequest replays the same create (without
		// its secret; see rotateSecret), while the next activation creates a new destination.
		idempotencyKey: randomUUID(),
		body: {
			name: destinationName(ctx),
			url,
			apiVersion: API_VERSION,
			enabledEvents: args.events,
		},
	});

	const id = requireDestinationId(ctx, response);
	const destination: StoredDestination = {
		id,
		signingSecret: response.signingSecret ?? (await rotateSecret(ctx, args.projectId, id)),
		url,
		projectId: args.projectId,
		events: [...args.events],
	};
	staticData[STORED_DESTINATION_KEY] = destination as unknown as IDataObject;
	return destination;
}

/**
 * Mints a new signing secret for a destination whose create came back without one. A create
 * that photonRequest sent again (after a 429, or a 503 with Retry-After) can be answered as an
 * idempotent replay, which carries no secret; without one the trigger would refuse every
 * delivery until Photon disables the destination. Nobody ever held the lost secret, so the old
 * one stops at once (overlapSeconds 0).
 */
async function rotateSecret(
	ctx: IHookFunctions,
	projectId: string,
	destinationId: string,
): Promise<string> {
	// A second attempt with a fresh key: if the first rotation was processed but answered with a
	// 503 + Retry-After, photonRequest's retry replays it and the secret comes back null.
	for (let attempt = 0; attempt < 2; attempt++) {
		const rotated = await photonRequest<RotateSecretResponse>(ctx, {
			method: 'POST',
			path: `${destinationPath(projectId, destinationId)}/secret-rotations`,
			idempotencyKey: randomUUID(),
			body: { overlapSeconds: 0 },
		});
		if (rotated.signingSecret) return rotated.signingSecret;
	}
	throw new NodeOperationError(
		ctx.getNode(),
		"Photon created this trigger's webhook destination but did not return its signing secret",
		{ description: 'Activate the workflow again to create a new destination.' },
	);
}

/**
 * PATCHes the events of the stored destination when it still serves this node as it is: same
 * project and URL, live (not deleted or disabled), on API_VERSION (which a PATCH can't change) and
 * named by this package. Returns the destination to store, or undefined when it must be replaced.
 */
async function updateEvents(
	ctx: IHookFunctions,
	stored: StoredDestination,
	url: string,
	args: { projectId: string; events: string[] },
): Promise<StoredDestination | undefined> {
	if (stored.projectId !== args.projectId || stored.url !== url) return undefined;
	const remote = await getRemote(ctx, stored.projectId, stored.id);
	if (
		!remote ||
		remote.deletedAt ||
		remote.status === 'disabled' ||
		remote.url !== url ||
		remote.apiVersion !== API_VERSION ||
		// Another instance's (a copy of this workflow): never patched. The replacement path then
		// reports the conflict.
		!ownedByThisInstance(remote.name, instanceTag(ctx))
	) {
		return undefined;
	}
	if (!Array.isArray(remote.enabledEvents) || !sameEvents(remote.enabledEvents, args.events)) {
		await photonRequest(ctx, {
			method: 'PATCH',
			path: destinationPath(stored.projectId, stored.id),
			idempotencyKey: randomUUID(),
			body: { enabledEvents: args.events },
		});
	}
	return { ...stored, events: [...args.events] };
}

/**
 * Deletes the stored destination (404/410 count as success) and clears static data.
 *
 * Only a destination stored for this node's current webhook URL is deleted. Static data is copied
 * with the workflow (export/import, the public API, a database clone with the same encryption
 * key), and n8n also runs this hook after a failed activation, so a copy on another instance must
 * not delete the original's live destination. A stored destination for another URL is forgotten,
 * not deleted; the create-time cleanup (isStaleOwnDestination) removes it when that is safe.
 * This instance's other destinations for exactly the current URL are deleted too (see
 * deleteUnsavedDestination).
 */
export async function deleteDestination(ctx: IHookFunctions): Promise<boolean> {
	const staticData = ctx.getWorkflowStaticData('node');
	const stored = getStoredDestination(staticData);
	const url = ctx.getNodeWebhookUrl('default');
	if (stored && stored.url === url) {
		// Only this instance's: a copy of the workflow on another instance with the same project and
		// WEBHOOK_URL stores the original's destination ID, and must not delete its live destination.
		const remote = await getRemote(ctx, stored.projectId, stored.id);
		if (remote && !remote.deletedAt && ownedByThisInstance(remote.name, instanceTag(ctx))) {
			await deleteRemote(ctx, stored.projectId, stored.id);
		}
	}
	// Also after deleting the stored one: a failed re-activation may have created a newer
	// destination for the same URL that was never saved.
	if (url) await deleteUnsavedDestination(ctx, url);
	delete staticData[STORED_DESTINATION_KEY];
	return true;
}

/**
 * After a failed activation n8n runs the delete hook with the static data saved before it, so a
 * destination created during that activation isn't stored. Deletes this instance's destinations
 * for exactly this node's current URL in the node's project, which only this node can own.
 * Best effort: a failure leaves an orphan, which the next activation's cleanup removes.
 */
async function deleteUnsavedDestination(ctx: IHookFunctions, url: string): Promise<void> {
	const tag = instanceTag(ctx);
	if (tag === undefined) return;
	try {
		const projectId = String(ctx.getNodeParameter('project', '') ?? '');
		if (!projectId) return;
		const candidates = await listDestinations(ctx, projectId);
		for (const remote of candidates) {
			if (
				remote.url === url &&
				typeof remote.name === 'string' &&
				remote.name.startsWith(taggedNamePrefix(tag))
			) {
				await deleteRemote(ctx, projectId, remote.id);
			}
		}
	} catch {
		// Best effort, see above.
	}
}
