import type { PhotonContext, PhotonRequestOptions } from './types';

/**
 * Makes an authenticated request to the Photon API with the `photonOAuth2Api` credential.
 * - Base URL from the credential's `environment` (see ENVIRONMENTS in constants.ts).
 * - Sets `User-Agent: USER_AGENT` and `Idempotency-Key` when given.
 * - Retries 429 (and 503 with Retry-After) using `Retry-After`, with `sleep` from n8n-workflow.
 * - Maps problem+json errors through `toNodeApiError` (errors.ts).
 */
export async function photonRequest<T = unknown>(
	_ctx: PhotonContext,
	_options: PhotonRequestOptions,
): Promise<T> {
	throw new Error('not implemented');
}

/**
 * Follows `nextPageToken` (passed back as `pageToken`) and collects `itemsKey` from each page.
 * Keeps following while `nextPageToken` is present even if a page is empty. Stops at `limit` items.
 */
export async function photonPaginate<T = unknown>(
	_ctx: PhotonContext,
	_options: PhotonRequestOptions,
	_itemsKey: string,
	_limit?: number,
): Promise<T[]> {
	throw new Error('not implemented');
}
