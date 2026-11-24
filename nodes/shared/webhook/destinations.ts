import type { IHookFunctions } from 'n8n-workflow';
import type { StoredDestination } from '../types';

/** Destination name prefix, so cleanup only ever touches destinations this package created. */
export const DESTINATION_NAME_PREFIX = 'n8n';

/** True when the stored destination exists remotely (GET, 404/410 → false) with the same URL and events. */
export async function destinationExists(_ctx: IHookFunctions): Promise<boolean> {
	throw new Error('not implemented');
}

/**
 * Creates the destination (POST /webhooks/destinations, apiVersion API_VERSION) and stores
 * {id, signingSecret, url, projectId, events} in getWorkflowStaticData('node').
 * Before creating, deletes stale destinations this package created for the same n8n node
 * (same webhookId in the URL) or on localhost / dev-tunnel URLs.
 */
export async function createDestination(
	_ctx: IHookFunctions,
	_args: { projectId: string; events: string[] },
): Promise<StoredDestination> {
	throw new Error('not implemented');
}

/** Deletes the stored destination (404/410 count as success) and clears static data. */
export async function deleteDestination(_ctx: IHookFunctions): Promise<boolean> {
	throw new Error('not implemented');
}
