import { NodeApiError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import {
	PROBLEM_MESSAGES,
	problemCode,
	pruneValidationIssues,
	readHttpFailure,
	toNodeApiError,
} from '../shared/nodes/shared/errors';
import { LEAK_CANARY, n8nHttpError, node, problem } from './photonHarness';

function fullText(error: NodeApiError): string {
	return JSON.stringify({
		message: error.message,
		description: error.description,
		messages: error.messages,
		context: error.context,
		errorResponse: error.errorResponse,
	});
}

const CASES: Array<[code: string, status: number, message: RegExp, description: RegExp]> = [
	['NOT_AUTHENTICATED', 401, /^Your Photon connection has expired\.$/, /reconnect/i],
	[
		'SHARED_LINE_NOT_ASSIGNED',
		403,
		/^This contact isn't added to your shared line yet\.$/,
		/Contact > Add/,
	],
	[
		'SHARED_LINE_INBOUND_REQUIRED',
		403,
		/^Shared lines can only reply\. This contact needs to text your line first\.$/,
		/dedicated line/,
	],
	['SHARED_LINE_GROUP_UNSUPPORTED', 422, /^Shared lines can't send to groups\.$/, /dedicated line/],
	[
		'SHARED_LINE_CAP_EXCEEDED',
		409,
		/^Your plan's shared-line seats are full\.$/,
		/Upgrade.*remove a contact/,
	],
	[
		'BILLING_SUSPENDED',
		402,
		/^Sending is paused because of a billing problem on your Photon account\.$/,
		/billing/,
	],
	[
		'SMS_CAMPAIGN_NOT_ELIGIBLE',
		409,
		/^This number can't send SMS until it has an approved campaign\.$/,
		/campaign/,
	],
	['OPERATION_UNAVAILABLE', 422, /^This channel doesn't support this action\.$/, /operation/],
	['MESSAGE_NOT_READABLE', 409, /^This message can't be marked as read\.$/, /received/],
	['UNSUPPORTED_CONTENT', 422, /^This channel can't send this kind of content\.$/, /content/],
	['MESSAGE_TOO_LONG', 422, /too long/, /Shorten/],
	['SPACE_NOT_SENDABLE', 409, /can't send messages to this conversation/, /conversation/],
	['INSUFFICIENT_SCOPE', 403, /doesn't have permission/, /Reconnect.*approve all/],
	['project_not_authorized', 403, /doesn't have permission/, /Reconnect.*approve all/],
	['IDEMPOTENCY_KEY_REUSED', 422, /idempotency key was already used/, /unique/],
	['VALIDATION_FAILED', 422, /rejected some of the values/, /Check the fields/],
	['ASSIGNMENT_EXISTS', 409, /^This contact is already on your shared line\.$/, /Contact > Remove/],
	['IMESSAGE_MODE_DEDICATED', 409, /dedicated iMessage line/, /dedicated line in "From"/],
	['SHARED_LINE_POOL_EXHAUSTED', 503, /no free shared line/, /Try again later/],
	['BILLING_NOT_PROVISIONED', 503, /Billing for this Photon project isn't set up yet/, /try again/],
	['BILLING_ENTITLEMENTS_PENDING', 503, /still applying this project's plan/, /try again/],
	['ATTACHMENT_CONFLICT', 409, /conflicts with an earlier upload/, /Idempotency Key/],
];

describe('toNodeApiError: API version problems', () => {
	it.each([
		['INVALID_API_VERSION', 400, /doesn't accept the API version/],
		['RETIRED_API_VERSION', 410, /retired the API version/],
	] as const)('shows %s with its detail and the supported dates', (code, status, message) => {
		const error = toNodeApiError(
			node,
			n8nHttpError(
				status,
				problem(code, status, {
					detail: 'The Photon-Version header is required.',
					supportedVersions: ['2026-07-01', '2027-01-01'],
				}),
			),
		);
		expect(error.message).toMatch(message);
		expect(error.description).toContain('Update this Photon community node package');
		expect(error.description).toContain('The Photon-Version header is required.');
		expect(error.description).toContain('Supported API versions: 2026-07-01, 2027-01-01');
		expect(error.httpCode).toBe(String(status));
	});
});

describe('toNodeApiError', () => {
	it.each(CASES)('maps %s', (code, status, message, description) => {
		expect(PROBLEM_MESSAGES[code]).toBeDefined();
		const error = toNodeApiError(
			node,
			n8nHttpError(status, problem(code, status), { 'x-request-id': 'hdr' }),
		);
		expect(error).toBeInstanceOf(NodeApiError);
		expect(error.message).toMatch(message);
		expect(error.description).toMatch(description);
		expect(error.description).toContain(`(${code})`);
		expect(error.description).toContain('Request ID: req_123');
		expect(error.httpCode).toBe(String(status));
		expect(fullText(error)).not.toContain(LEAK_CANARY);
	});

	it('uses the Telegram message for SPACE_NOT_SENDABLE on Telegram', () => {
		const error = toNodeApiError(node, n8nHttpError(409, problem('SPACE_NOT_SENDABLE', 409)), {
			platform: 'telegram',
			itemIndex: 2,
		});
		expect(error.message).toBe('Telegram bots can only send to private chats.');
		expect(error.context.itemIndex).toBe(2);
	});

	it('lists validation issues', () => {
		const body = problem('VALIDATION_FAILED', 422, {
			issues: [
				{
					code: 'invalid_type',
					location: 'json',
					message: 'Expected a string.',
					path: '/content/text',
				},
			],
		});
		const error = toNodeApiError(node, n8nHttpError(422, body));
		expect(error.description).toContain('/content/text: Expected a string.');
	});

	it('drops anyOf branch noise and keeps the specific issue (staging, empty text)', () => {
		// The start of the real response to an empty text message (60 issues in all).
		const issue = (path: string, message: string) => ({ code: 'invalid_value', location: 'json', path, message });
		const branchNoise = [
			issue('/content/attachmentId', "must have required property 'attachmentId'"),
			issue('/content', 'must NOT have additional properties'),
			issue('/content', 'must NOT have additional properties'),
			issue('/content/type', 'must be equal to constant'),
			issue('/content/reaction', "must have required property 'reaction'"),
		];
		const issues = [
			issue('/content/text', 'must NOT have fewer than 1 characters'),
			...branchNoise,
			...branchNoise,
			...branchNoise,
			issue('/content', 'must match a schema in anyOf'),
		];
		const error = toNodeApiError(node, n8nHttpError(422, problem('VALIDATION_FAILED', 422, { issues })));
		expect(error.description).toContain('/content/text: must NOT have fewer than 1 characters');
		expect(error.description).not.toContain('attachmentId');
		expect(error.description).not.toContain('anyOf');
		expect(error.description).not.toContain('more');
	});

	it('keeps anyOf issues when no specific issue explains them', () => {
		const issues = [
			{ path: '/content/type', message: 'must be equal to constant' },
			{ path: '/content', message: 'must match a schema in anyOf' },
		];
		expect(pruneValidationIssues(issues)).toEqual(issues);
	});

	it('only prunes under the anyOf path, and removes duplicates', () => {
		const issues = [
			{ path: '/to', message: "must have required property 'handle'" },
			{ path: '/content/text', message: 'must NOT have more than 10000 characters' },
			{ path: '/content/type', message: 'must be equal to constant' },
			{ path: '/content', message: 'must match a schema in anyOf' },
			{ path: '/content/text', message: 'must NOT have more than 10000 characters' },
		];
		expect(pruneValidationIssues(issues)).toEqual([
			{ path: '/to', message: "must have required property 'handle'" },
			{ path: '/content/text', message: 'must NOT have more than 10000 characters' },
		]);
	});

	it('treats any 401 as an expired connection, even without a problem body', () => {
		const error = toNodeApiError(node, n8nHttpError(401, 'Unauthorized'));
		expect(error.message).toBe('Your Photon connection has expired.');
		expect(error.description).toMatch(/reconnect/i);
		expect(fullText(error)).not.toContain(LEAK_CANARY);
	});

	it('treats a revoked refresh token (OAuth invalid_grant) as expired', () => {
		const refreshFailure = Object.assign(new Error('invalid_grant'), {
			code: 'EAUTH',
			status: 400,
			body: { error: 'invalid_grant', error_description: 'The refresh token was revoked.' },
		});
		const error = toNodeApiError(node, new NodeApiError(node, refreshFailure as never));
		expect(error.message).toBe('Your Photon connection has expired.');
	});

	it('falls back to title, detail, code and request ID for unknown problems', () => {
		const body = problem('SOMETHING_NEW', 409, {
			title: 'Something New',
			detail: 'It broke in a new way.',
		});
		const error = toNodeApiError(node, n8nHttpError(409, body));
		expect(error.message).toBe('Something New');
		expect(error.description).toContain('It broke in a new way.');
		expect(error.description).toContain('(SOMETHING_NEW)');
		expect(error.description).toContain('Request ID: req_123');
	});

	it('reads the request ID from X-Request-ID when the problem lacks one', () => {
		const body = { ...problem('SOMETHING_NEW', 500), requestId: undefined };
		const error = toNodeApiError(node, n8nHttpError(500, body, { 'X-Request-ID': 'hdr_9' }));
		expect(error.description).toContain('Request ID: hdr_9');
	});

	it('handles a non-problem HTTP error body', () => {
		const error = toNodeApiError(node, n8nHttpError(502, '<html>Bad gateway</html>'));
		expect(error.message).toBe('Photon returned HTTP 502');
		expect(error.httpCode).toBe('502');
		expect(fullText(error)).not.toContain(LEAK_CANARY);
	});

	it('parses a problem body that arrived as a string', () => {
		const error = toNodeApiError(
			node,
			n8nHttpError(402, JSON.stringify(problem('BILLING_SUSPENDED', 402))),
		);
		expect(error.message).toMatch(/billing problem/);
	});

	it('keeps network errors as they are', () => {
		const network = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), {
			code: 'ECONNREFUSED',
		});
		const error = toNodeApiError(node, network);
		expect(error).toBeInstanceOf(NodeApiError);
		expect(error.message).toMatch(/refused/);

		// What httpRequestWithAuthentication throws for the same failure is passed through.
		const wrapped = new NodeApiError(node, network as never);
		expect(toNodeApiError(node, wrapped, { itemIndex: 1 })).toBe(wrapped);
		expect(wrapped.context.itemIndex).toBe(1);
	});

	it('redacts bearer tokens that end up in a detail', () => {
		const body = problem('SOMETHING_NEW', 400, { detail: `bad header Bearer ${LEAK_CANARY}` });
		const error = toNodeApiError(node, n8nHttpError(400, body));
		expect(error.description).not.toContain(LEAK_CANARY);
		expect(error.description).toContain('Bearer [redacted]');
		// Nowhere on the error, including the problem body it keeps as errorResponse.
		expect(JSON.stringify(error.errorResponse)).not.toContain(LEAK_CANARY);
		expect(JSON.stringify({ ...error, message: error.message })).not.toContain(LEAK_CANARY);
	});
});

describe('readHttpFailure', () => {
	it('reads status, headers and body from n8n’s wrapped axios error', () => {
		const failure = readHttpFailure(
			n8nHttpError(429, problem('RATE_LIMITED', 429), { 'Retry-After': '7' }),
		);
		expect(failure.status).toBe(429);
		expect(failure.headers['retry-after']).toBe('7');
		expect(failure.body).toMatchObject({ code: 'RATE_LIMITED' });
	});

	it('reads a request-promise style error', () => {
		const failure = readHttpFailure({
			statusCode: 503,
			error: problem('BILLING_NOT_PROVISIONED', 503),
			response: { headers: { 'retry-after': '3' } },
		});
		expect(failure.status).toBe(503);
		expect(failure.headers['retry-after']).toBe('3');
		expect(failure.body).toMatchObject({ code: 'BILLING_NOT_PROVISIONED' });
	});
});

describe('problemCode', () => {
	it('reads the code from the raw HTTP error and from the NodeApiError made of it', () => {
		const raw = n8nHttpError(409, problem('ASSIGNMENT_EXISTS', 409));
		expect(problemCode(raw)).toBe('ASSIGNMENT_EXISTS');
		expect(problemCode(toNodeApiError(node, raw))).toBe('ASSIGNMENT_EXISTS');
	});

	it('is undefined for errors without a problem body', () => {
		expect(problemCode(new Error('network down'))).toBeUndefined();
	});
});
