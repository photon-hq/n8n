import { NodeOperationError, sleep } from 'n8n-workflow';
import type { IDataObject, IHttpRequestOptions } from 'n8n-workflow';
import { CREDENTIAL_NAME, DEFAULT_API_BASE_URL, USER_AGENT } from './constants';
import { readHttpFailure, toNodeApiError } from './errors';
import type { HttpFailure } from './errors';
import type { PhotonContext, PhotonRequestOptions } from './types';

/** How many times a rate-limited (or briefly unavailable) request is sent again. */
export const MAX_RETRIES = 3;
/** Longest wait between attempts, whatever Retry-After asks for. */
export const MAX_RETRY_DELAY_SECONDS = 30;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The API base URL for a credential's Custom API URL: trimmed, without trailing slashes, and
 * Photon's API when empty. Undefined when it isn't an https URL (http only for a local server).
 */
export function apiBaseUrl(customApiUrl: unknown): string | undefined {
	const raw = typeof customApiUrl === 'string' ? customApiUrl.trim().replace(/\/+$/, '') : '';
	if (raw === '') return DEFAULT_API_BASE_URL;
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return undefined;
	}
	if (url.protocol === 'https:') return raw;
	if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return raw;
	return undefined;
}

async function baseUrl(ctx: PhotonContext): Promise<string> {
	const credentials = await ctx.getCredentials(CREDENTIAL_NAME);
	const url = apiBaseUrl(credentials?.useCustomApiUrl === true ? credentials.customApiUrl : undefined);
	if (url === undefined) {
		throw new NodeOperationError(
			ctx.getNode(),
			"The Custom API URL in the Photon credential isn't a valid https URL.",
			{
				description:
					'Open the Photon credential and fix Custom API URL, or leave it empty to use Photon.',
			},
		);
	}
	return url;
}

/** Retry-After as seconds: either delta-seconds or an HTTP date. */
export function parseRetryAfter(value: string | undefined, now = Date.now()): number | undefined {
	if (value === undefined) return undefined;
	const trimmed = value.trim();
	if (trimmed === '') return undefined;
	if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
	const date = Date.parse(trimmed);
	if (Number.isNaN(date)) return undefined;
	return Math.max(0, (date - now) / 1000);
}

/**
 * Seconds to wait before sending again, or undefined when the failure isn't retryable.
 * 429 is always retried (falling back to 1 s, 2 s, 4 s without Retry-After); 503 only when
 * the server says when to come back.
 */
export function retryDelaySeconds(failure: HttpFailure, attempt: number): number | undefined {
	const retryAfter = parseRetryAfter(failure.headers['retry-after']);
	if (failure.status === 429) {
		return Math.min(retryAfter ?? 2 ** attempt, MAX_RETRY_DELAY_SECONDS);
	}
	if (failure.status === 503 && retryAfter !== undefined) {
		return Math.min(retryAfter, MAX_RETRY_DELAY_SECONDS);
	}
	return undefined;
}

function parseIfJson(value: unknown): unknown {
	if (typeof value !== 'string') return value;
	const trimmed = value.trim();
	if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return value;
	try {
		return JSON.parse(trimmed) as unknown;
	} catch {
		return value;
	}
}

/**
 * Makes an authenticated request to the Photon API with the `photonOAuth2Api` credential.
 * - Base URL from the credential's Custom API URL when "Use Custom API URL" is on, else Photon's
 *   API (see `apiBaseUrl`).
 * - Sets `User-Agent: USER_AGENT` and `Idempotency-Key` when given.
 * - Retries 429 (and 503 with Retry-After) using `Retry-After`, with `sleep` from n8n-workflow.
 * - Maps problem+json errors through `toNodeApiError` (errors.ts).
 */
export async function photonRequest<T = unknown>(
	ctx: PhotonContext,
	options: PhotonRequestOptions,
): Promise<T> {
	const url = `${await baseUrl(ctx)}${options.path}`;
	const headers: IDataObject = {
		Accept: 'application/json',
		...(options.headers ?? {}),
		'User-Agent': USER_AGENT,
	};
	if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

	const request: IHttpRequestOptions = {
		method: options.method,
		url,
		headers,
		returnFullResponse: options.returnFullResponse === true,
	};
	if (options.qs && Object.keys(options.qs).length > 0) request.qs = options.qs;
	if (options.rawBody !== undefined) {
		request.body = options.rawBody;
		request.json = false;
	} else {
		request.json = true;
		if (options.body !== undefined) request.body = options.body;
	}

	for (let attempt = 0; ; attempt++) {
		try {
			const response = (await ctx.helpers.httpRequestWithAuthentication.call(
				ctx,
				CREDENTIAL_NAME,
				request,
			)) as unknown;
			if (options.rawBody === undefined) return response as T;
			// With json: false the body may come back as text; uploads still answer in JSON.
			if (options.returnFullResponse && typeof response === 'object' && response !== null) {
				const full = response as IDataObject;
				return { ...full, body: parseIfJson(full.body) } as T;
			}
			return parseIfJson(response) as T;
		} catch (error) {
			const delay =
				attempt < MAX_RETRIES ? retryDelaySeconds(readHttpFailure(error), attempt) : undefined;
			if (delay === undefined) {
				throw toNodeApiError(ctx.getNode(), error, { platform: options.platform });
			}
			await sleep(delay * 1000);
		}
	}
}

/** Client-side filtering while paging: `keep` drops items, `done` stops after a page. */
export interface PageFilter<T> {
	keep: (item: T) => boolean;
	done?: (page: T[]) => boolean;
}

/**
 * Follows `nextPageToken` (passed back as `pageToken`) and collects `itemsKey` from each page.
 * Keeps following while `nextPageToken` is present even if a page is empty. Stops at `limit` items,
 * or when `filter.done` says so.
 */
export async function photonPaginate<T = unknown>(
	ctx: PhotonContext,
	options: PhotonRequestOptions,
	itemsKey: string,
	limit?: number,
	filter?: PageFilter<T>,
): Promise<T[]> {
	const items: T[] = [];
	const seenTokens = new Set<string>();
	let pageToken: string | undefined;
	do {
		const qs: IDataObject = { ...(options.qs ?? {}) };
		if (pageToken !== undefined) qs.pageToken = pageToken;
		const page = await photonRequest<IDataObject>(ctx, {
			...options,
			qs,
			returnFullResponse: false,
		});
		const pageItems = page?.[itemsKey];
		const pageList = Array.isArray(pageItems) ? (pageItems as T[]) : [];
		items.push(...(filter ? pageList.filter(filter.keep) : pageList));
		if (limit !== undefined && items.length >= limit) return items.slice(0, limit);
		if (filter?.done?.(pageList)) return items;
		const next = page?.nextPageToken;
		pageToken = typeof next === 'string' && next !== '' ? next : undefined;
		// A server that hands back a token it already gave would loop forever.
		if (pageToken !== undefined) {
			if (seenTokens.has(pageToken)) {
				throw new NodeOperationError(
					ctx.getNode(),
					`Photon returned the same page twice while listing ${itemsKey}.`,
					{ description: 'Try again. If it keeps happening, contact Photon support.' },
				);
			}
			seenTokens.add(pageToken);
		}
	} while (pageToken !== undefined);
	return items;
}
