import { NodeApiError, sleep } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { API_VERSION, USER_AGENT } from '../shared/nodes/shared/constants';
import { apiBaseUrl, parseRetryAfter, photonPaginate, photonRequest } from '../shared/nodes/shared/transport';
import { fakeContext, n8nHttpError, problem } from './photonHarness';

vi.mock('n8n-workflow', async (importOriginal) => {
	const actual = await importOriginal<typeof import('n8n-workflow')>();
	return { ...actual, sleep: vi.fn(async () => undefined) };
});

const sleepMock = vi.mocked(sleep);

beforeEach(() => {
	sleepMock.mockClear();
});

describe('photonRequest', () => {
	it('builds the URL from the Custom API URL and sets the standard headers', async () => {
		const { ctx, calls, http } = fakeContext([{ ok: true }]);
		const result = await photonRequest(ctx, {
			method: 'POST',
			path: '/v1/projects/p/messages',
			body: { text: 'hi' },
			qs: { a: 1 },
			idempotencyKey: 'n8n_abc',
		});
		expect(result).toEqual({ ok: true });
		expect(http.mock.calls[0][0]).toBe('photonOAuth2Api');
		expect(calls[0]).toMatchObject({
			method: 'POST',
			url: 'https://api.staging.photon.codes/v1/projects/p/messages',
			qs: { a: 1 },
			body: { text: 'hi' },
			json: true,
			headers: {
				Accept: 'application/json',
				'User-Agent': USER_AGENT,
				'Photon-Version': API_VERSION,
				'Idempotency-Key': 'n8n_abc',
			},
		});
	});

	it('always pins Photon-Version, even over a caller header', async () => {
		const { ctx, calls } = fakeContext([{}]);
		await photonRequest(ctx, {
			method: 'GET',
			path: '/v1/organizations/current',
			headers: { 'Photon-Version': '2020-01-01' },
		});
		expect(calls[0].headers).toMatchObject({ 'Photon-Version': '2026-07-01' });
	});

	it('uses production by default', async () => {
		const { ctx, calls } = fakeContext([{}]);
		(ctx.getCredentials as ReturnType<typeof vi.fn>).mockResolvedValue({});
		await photonRequest(ctx, { method: 'GET', path: '/v1/organizations/current' });
		expect(calls[0].url).toBe('https://api.photon.codes/v1/organizations/current');
		expect(calls[0].headers).not.toHaveProperty('Idempotency-Key');
	});

	it('uses production when the Custom API URL is blank', async () => {
		const { ctx, calls } = fakeContext([{}], { customApiUrl: '   ' });
		await photonRequest(ctx, { method: 'GET', path: '/v1/organizations/current' });
		expect(calls[0].url).toBe('https://api.photon.codes/v1/organizations/current');
	});

	it('ignores the Custom API URL while "Use Custom API URL" is off', async () => {
		const { ctx, calls } = fakeContext([{}]);
		(ctx.getCredentials as ReturnType<typeof vi.fn>).mockResolvedValue({
			useCustomApiUrl: false,
			customApiUrl: 'https://api.staging.photon.codes',
		});
		await photonRequest(ctx, { method: 'GET', path: '/v1/organizations/current' });
		expect(calls[0].url).toBe('https://api.photon.codes/v1/organizations/current');
	});

	it('trims the Custom API URL and drops trailing slashes', async () => {
		const { ctx, calls } = fakeContext([{}], { customApiUrl: ' https://api.staging.photon.codes// ' });
		await photonRequest(ctx, { method: 'GET', path: '/v1/organizations/current' });
		expect(calls[0].url).toBe('https://api.staging.photon.codes/v1/organizations/current');
	});

	it('refuses a Custom API URL that is not https before sending anything', async () => {
		for (const customApiUrl of ['http://api.example.com', 'ftp://api.example.com', 'not a url']) {
			const { ctx, http } = fakeContext([{}], { customApiUrl });
			await expect(
				photonRequest(ctx, { method: 'GET', path: '/v1/organizations/current' }),
			).rejects.toThrow("The Custom API URL in the Photon credential isn't a valid https URL.");
			expect(http).not.toHaveBeenCalled();
		}
	});

	it('sends rawBody as-is with the caller headers and json: false', async () => {
		const { ctx, calls } = fakeContext(['{"attachmentId":"att_1"}']);
		const result = await photonRequest(ctx, {
			method: 'POST',
			path: '/v1/projects/p/attachments',
			rawBody: Buffer.from('--b\r\n'),
			headers: { 'Content-Type': 'multipart/form-data; boundary=b' },
			idempotencyKey: 'k',
		});
		expect(result).toEqual({ attachmentId: 'att_1' });
		expect(calls[0]).toMatchObject({
			json: false,
			body: '<buffer>',
			headers: {
				'Content-Type': 'multipart/form-data; boundary=b',
				'User-Agent': USER_AGENT,
				'Idempotency-Key': 'k',
			},
		});
	});

	it('retries a 429 after Retry-After seconds, then succeeds', async () => {
		const rateLimited = () =>
			n8nHttpError(429, problem('RATE_LIMITED', 429), { 'Retry-After': '2' });
		const { ctx, http } = fakeContext([rateLimited(), rateLimited(), { done: true }]);
		const result = await photonRequest(ctx, { method: 'GET', path: '/v1/x' });
		expect(result).toEqual({ done: true });
		expect(http).toHaveBeenCalledTimes(3);
		expect(sleepMock.mock.calls).toEqual([[2000], [2000]]);
	});

	it('caps Retry-After at 30 seconds', async () => {
		const { ctx } = fakeContext([
			n8nHttpError(429, problem('RATE_LIMITED', 429), { 'Retry-After': '120' }),
			{},
		]);
		await photonRequest(ctx, { method: 'GET', path: '/v1/x' });
		expect(sleepMock.mock.calls).toEqual([[30000]]);
	});

	it('gives up after 3 retries and throws the mapped error', async () => {
		const rateLimited = () =>
			n8nHttpError(429, problem('RATE_LIMITED', 429), { 'Retry-After': '1' });
		const { ctx, http } = fakeContext([rateLimited(), rateLimited(), rateLimited(), rateLimited()]);
		const error = await photonRequest(ctx, { method: 'GET', path: '/v1/x' }).catch(
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(NodeApiError);
		expect((error as NodeApiError).message).toMatch(/too many requests/i);
		expect(http).toHaveBeenCalledTimes(4);
		expect(sleepMock).toHaveBeenCalledTimes(3);
	});

	it('retries 503 only when it has Retry-After', async () => {
		const withHeader = fakeContext([
			n8nHttpError(503, problem('IDEMPOTENCY_UNAVAILABLE', 503), { 'Retry-After': '1' }),
			{ ok: 1 },
		]);
		await expect(photonRequest(withHeader.ctx, { method: 'GET', path: '/v1/x' })).resolves.toEqual({
			ok: 1,
		});

		const withoutHeader = fakeContext([
			n8nHttpError(503, problem('IDEMPOTENCY_UNAVAILABLE', 503)),
			{ ok: 1 },
		]);
		await expect(
			photonRequest(withoutHeader.ctx, { method: 'GET', path: '/v1/x' }),
		).rejects.toBeInstanceOf(NodeApiError);
		expect(withoutHeader.http).toHaveBeenCalledTimes(1);
	});

	it('does not retry other errors', async () => {
		const { ctx, http } = fakeContext([n8nHttpError(402, problem('BILLING_SUSPENDED', 402))]);
		await expect(photonRequest(ctx, { method: 'POST', path: '/v1/x', body: {} })).rejects.toThrow(
			/billing problem/,
		);
		expect(http).toHaveBeenCalledTimes(1);
		expect(sleepMock).not.toHaveBeenCalled();
	});
});

describe('parseRetryAfter', () => {
	it('reads seconds and HTTP dates', () => {
		expect(parseRetryAfter('5')).toBe(5);
		expect(
			parseRetryAfter('Wed, 21 Oct 2015 07:28:10 GMT', Date.parse('Wed, 21 Oct 2015 07:28:00 GMT')),
		).toBe(10);
		expect(parseRetryAfter('soon')).toBeUndefined();
		expect(parseRetryAfter(undefined)).toBeUndefined();
	});
});

describe('photonPaginate', () => {
	it('follows nextPageToken across pages, including an empty middle page', async () => {
		const { ctx, calls } = fakeContext([
			{ resources: [{ id: 1 }, { id: 2 }], nextPageToken: 't1' },
			{ resources: [], nextPageToken: 't2' },
			{ resources: [{ id: 3 }] },
		]);
		const items = await photonPaginate(
			ctx,
			{ method: 'GET', path: '/v1/r', qs: { state: 'active' } },
			'resources',
		);
		expect(items).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
		expect(calls.map((c) => c.qs)).toEqual([
			{ state: 'active' },
			{ state: 'active', pageToken: 't1' },
			{ state: 'active', pageToken: 't2' },
		]);
	});

	it('stops at the limit', async () => {
		const { ctx, http } = fakeContext([
			{ resources: [{ id: 1 }, { id: 2 }], nextPageToken: 't1' },
			{ resources: [{ id: 3 }, { id: 4 }], nextPageToken: 't2' },
		]);
		const items = await photonPaginate(ctx, { method: 'GET', path: '/v1/r' }, 'resources', 3);
		expect(items).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
		expect(http).toHaveBeenCalledTimes(2);
	});

	it('refuses a page token that repeats', async () => {
		const { ctx } = fakeContext([
			{ resources: [], nextPageToken: 'same' },
			{ resources: [], nextPageToken: 'same' },
		]);
		await expect(
			photonPaginate(ctx, { method: 'GET', path: '/v1/r' }, 'resources'),
		).rejects.toThrow(/same page twice/);
	});
});

describe('apiBaseUrl', () => {
	it('defaults to Photon and keeps https URLs', () => {
		expect(apiBaseUrl(undefined)).toBe('https://api.photon.codes');
		expect(apiBaseUrl('')).toBe('https://api.photon.codes');
		expect(apiBaseUrl('https://api.staging.photon.codes/')).toBe('https://api.staging.photon.codes');
	});

	it('allows http only for a local server', () => {
		expect(apiBaseUrl('http://localhost:3000')).toBe('http://localhost:3000');
		expect(apiBaseUrl('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080');
		expect(apiBaseUrl('http://api.example.com')).toBeUndefined();
	});
});
