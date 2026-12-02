import { NodeApiError } from 'n8n-workflow';
import type {
	IExecuteFunctions,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INode,
} from 'n8n-workflow';
import { vi } from 'vitest';

/** Stands in for the OAuth access token; must never appear in an error shown to the user. */
export const LEAK_CANARY = 'canary-value-abc123';

export const node: INode = {
	id: 'node-uuid-1',
	name: 'Photon',
	type: 'n8n-nodes-photon.photon',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

/** Same shape and constructor name as axios' AxiosError, which NodeApiError looks for. */
class AxiosError extends Error {
	isAxiosError = true;

	constructor(
		message: string,
		public code: string,
		public config: unknown,
		public response: unknown,
	) {
		super(message);
		this.name = 'AxiosError';
	}
}

/** Like AxiosHeaders: keeps the casing it was given and flattens itself with toJSON. */
function axiosHeaders(headers: Record<string, string>): Record<string, string> {
	const proto = {
		toJSON(this: Record<string, string>) {
			return { ...this };
		},
	};
	return Object.assign(Object.create(proto) as Record<string, string>, headers);
}

/**
 * Builds the error n8n throws from `httpRequestWithAuthentication` for an HTTP failure:
 * axios rejects with an AxiosError (response = status/headers/data, config carrying the
 * Authorization header), and n8n-core wraps it as `new NodeApiError(node, axiosError)`.
 */
export function n8nHttpError(
	status: number,
	data: unknown,
	headers: Record<string, string> = {},
): NodeApiError {
	const config = {
		url: 'https://api.staging.photon.codes/v1/x',
		method: 'post',
		headers: axiosHeaders({ Authorization: `Bearer ${LEAK_CANARY}` }),
	};
	const response = { status, statusText: 'Error', headers: axiosHeaders(headers), data, config };
	const axiosError = new AxiosError(
		`Request failed with status code ${status}`,
		status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
		config,
		response,
	);
	return new NodeApiError(node, axiosError as never);
}

export function problem(code: string, status: number, extra: Record<string, unknown> = {}) {
	return {
		type: `https://photon.codes/docs/problems/${code.toLowerCase()}`,
		title: code
			.toLowerCase()
			.split('_')
			.map((w) => w[0].toUpperCase() + w.slice(1))
			.join(' '),
		status,
		code,
		requestId: 'req_123',
		...extra,
	};
}

type Responder = unknown | Error | ((options: IHttpRequestOptions) => unknown);

export interface FakeContext {
	ctx: IExecuteFunctions & ILoadOptionsFunctions;
	calls: IHttpRequestOptions[];
	http: ReturnType<typeof vi.fn>;
}

export function fakeContext(
	responses: Responder[],
	opts: {
		customApiUrl?: string;
		parameters?: Record<string, unknown>;
		currentParameters?: Record<string, unknown>;
		executionId?: string;
	} = {},
): FakeContext {
	const calls: IHttpRequestOptions[] = [];
	const queue = [...responses];
	const http = vi.fn(async function (_credential: string, options: IHttpRequestOptions) {
		const body = Buffer.isBuffer(options.body) ? '<buffer>' : options.body;
		calls.push(JSON.parse(JSON.stringify({ ...options, body })) as IHttpRequestOptions);
		if (queue.length === 0) throw new Error('unexpected request');
		const next = queue.shift();
		if (next instanceof Error) throw next;
		return typeof next === 'function'
			? (next as (o: IHttpRequestOptions) => unknown)(options)
			: next;
	});
	const ctx = {
		helpers: { httpRequestWithAuthentication: http },
		getCredentials: vi.fn(async () => ({
			useCustomApiUrl: true,
			customApiUrl: opts.customApiUrl ?? 'https://api.staging.photon.codes',
			oauthTokenData: { access_token: LEAK_CANARY },
		})),
		getNode: () => node,
		getExecutionId: () => opts.executionId ?? 'exec-1',
		getNodeParameter: (name: string, _itemIndex: number, fallback?: unknown) =>
			opts.parameters && name in opts.parameters ? opts.parameters[name] : fallback,
		getCurrentNodeParameter: (name: string) => opts.currentParameters?.[name],
	} as unknown as IExecuteFunctions & ILoadOptionsFunctions;
	return { ctx, calls, http };
}
