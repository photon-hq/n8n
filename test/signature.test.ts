import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	verifyWebhookSignature,
	WebhookVerificationError,
	type HeaderBag,
} from '../shared/nodes/shared/webhook/signature';

// Copied verbatim from @photon-hq/contracts 0.24.0 schemas/test-vectors/standard-webhooks.json
// (a synthetic interoperability vector, not a credential).
import vector from './fixtures/standard-webhooks.json';

const NOW = Date.parse(vector.now) / 1000;

const SECRET_B = `whsec_${Buffer.alloc(32, 9).toString('base64')}`;

function sign(secret: string, id: string, timestamp: number, body: string): string {
	const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
	return createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
}

function headersFor(secret: string, timestamp: number, body: string, id = 'msg_1'): HeaderBag {
	return {
		'webhook-id': id,
		'webhook-timestamp': String(timestamp),
		'webhook-signature': `v1,${sign(secret, id, timestamp, body)}`,
	};
}

function codeOf(fn: () => unknown): string | undefined {
	try {
		fn();
	} catch (error) {
		expect(error).toBeInstanceOf(WebhookVerificationError);
		return (error as WebhookVerificationError).code;
	}
	return undefined;
}

describe('verifyWebhookSignature', () => {
	it('accepts the contracts test vector at its own "now"', () => {
		const result = verifyWebhookSignature(vector.body, vector.headers, vector.secret, {
			nowSeconds: NOW,
		});
		expect(result).toEqual({ webhookId: 'synthetic-vector', timestamp: 1767225600 });
	});

	it('accepts a Buffer body', () => {
		expect(() =>
			verifyWebhookSignature(Buffer.from(vector.body, 'utf8'), vector.headers, vector.secret, {
				nowSeconds: NOW,
			}),
		).not.toThrow();
	});

	it('looks headers up case-insensitively and accepts array values', () => {
		const headers = {
			'Webhook-Id': vector.headers['webhook-id'],
			'WEBHOOK-TIMESTAMP': vector.headers['webhook-timestamp'],
			'webhook-signature': ['v1,AAAA', vector.headers['webhook-signature']],
		};
		expect(() =>
			verifyWebhookSignature(vector.body, headers, vector.secret, { nowSeconds: NOW }),
		).not.toThrow();
	});

	it('rejects a tampered body', () => {
		expect(
			codeOf(() =>
				verifyWebhookSignature(
					vector.body.replace('Hello', 'Hullo'),
					vector.headers,
					vector.secret,
					{
						nowSeconds: NOW,
					},
				),
			),
		).toBe('invalid_signature');
	});

	it('rejects a wrong secret', () => {
		expect(
			codeOf(() =>
				verifyWebhookSignature(vector.body, vector.headers, SECRET_B, { nowSeconds: NOW }),
			),
		).toBe('invalid_signature');
	});

	it('rejects a stale timestamp and a future timestamp beyond the 300 s tolerance', () => {
		expect(
			codeOf(() =>
				verifyWebhookSignature(vector.body, vector.headers, vector.secret, {
					nowSeconds: NOW + 301,
				}),
			),
		).toBe('timestamp_out_of_tolerance');
		expect(
			codeOf(() =>
				verifyWebhookSignature(vector.body, vector.headers, vector.secret, {
					nowSeconds: NOW - 301,
				}),
			),
		).toBe('timestamp_out_of_tolerance');
		// Exactly at the edge is still fine, in both directions.
		expect(() =>
			verifyWebhookSignature(vector.body, vector.headers, vector.secret, { nowSeconds: NOW + 300 }),
		).not.toThrow();
		expect(() =>
			verifyWebhookSignature(vector.body, vector.headers, vector.secret, { nowSeconds: NOW - 300 }),
		).not.toThrow();
	});

	it('honours a custom tolerance and rejects a non-positive one', () => {
		expect(
			codeOf(() =>
				verifyWebhookSignature(vector.body, vector.headers, vector.secret, {
					nowSeconds: NOW + 11,
					toleranceSeconds: 10,
				}),
			),
		).toBe('timestamp_out_of_tolerance');
		expect(
			codeOf(() =>
				verifyWebhookSignature(vector.body, vector.headers, vector.secret, {
					nowSeconds: NOW,
					toleranceSeconds: 0,
				}),
			),
		).toBe('invalid_configuration');
	});

	it('supports rotation: two secrets and two signatures', () => {
		const body = '{"type":"message.received"}';
		const ts = Math.floor(NOW);
		const oldSig = sign(vector.secret, 'msg_rot', ts, body);
		const newSig = sign(SECRET_B, 'msg_rot', ts, body);
		const both = {
			'webhook-id': 'msg_rot',
			'webhook-timestamp': String(ts),
			'webhook-signature': `v1,${oldSig} v1,${newSig}`,
		};
		const opts = { nowSeconds: NOW };
		expect(() => verifyWebhookSignature(body, both, [vector.secret, SECRET_B], opts)).not.toThrow();
		expect(() => verifyWebhookSignature(body, both, [SECRET_B], opts)).not.toThrow();
		expect(() => verifyWebhookSignature(body, both, vector.secret, opts)).not.toThrow();
		// Only the new signature, but the receiver still knows both secrets.
		const onlyNew = { ...both, 'webhook-signature': `v1,${newSig}` };
		expect(() =>
			verifyWebhookSignature(body, onlyNew, [vector.secret, SECRET_B], opts),
		).not.toThrow();
		expect(codeOf(() => verifyWebhookSignature(body, onlyNew, [vector.secret], opts))).toBe(
			'invalid_signature',
		);
	});

	it('skips malformed signature tokens', () => {
		const body = 'x';
		const ts = Math.floor(NOW);
		const good = headersFor(vector.secret, ts, body);
		const headers = {
			...good,
			'webhook-signature': `v2,abc v1, v1,!!!notbase64 junk v1,a,b ${good['webhook-signature']}`,
		};
		expect(() =>
			verifyWebhookSignature(body, headers, vector.secret, { nowSeconds: NOW }),
		).not.toThrow();
		expect(
			codeOf(() =>
				verifyWebhookSignature(
					body,
					{ ...good, 'webhook-signature': 'v2,abc junk' },
					vector.secret,
					{
						nowSeconds: NOW,
					},
				),
			),
		).toBe('invalid_signature');
	});

	it('rejects missing, duplicated or malformed headers', () => {
		const opts = { nowSeconds: NOW };
		for (const name of ['webhook-id', 'webhook-timestamp', 'webhook-signature'] as const) {
			const headers: HeaderBag = { ...vector.headers };
			delete headers[name];
			expect(codeOf(() => verifyWebhookSignature(vector.body, headers, vector.secret, opts))).toBe(
				'invalid_webhook_headers',
			);
		}
		// Present under two casings: ambiguous, so treated as missing.
		const duplicated = { ...vector.headers, 'Webhook-Id': 'other' };
		expect(codeOf(() => verifyWebhookSignature(vector.body, duplicated, vector.secret, opts))).toBe(
			'invalid_webhook_headers',
		);
		for (const timestamp of ['1767225600.5', '-1767225600', ' 1767225600', '0x1', '']) {
			const headers = { ...vector.headers, 'webhook-timestamp': timestamp };
			expect(codeOf(() => verifyWebhookSignature(vector.body, headers, vector.secret, opts))).toBe(
				'invalid_webhook_headers',
			);
		}
	});

	it('rejects secrets that are not whsec_ plus strict base64', () => {
		const opts = { nowSeconds: NOW };
		for (const secret of [
			'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=',
			'whsec_',
			'whsec_not base64',
			'whsec_BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwd=',
		]) {
			expect(codeOf(() => verifyWebhookSignature(vector.body, vector.headers, secret, opts))).toBe(
				'invalid_configuration',
			);
		}
		expect(codeOf(() => verifyWebhookSignature(vector.body, vector.headers, [], opts))).toBe(
			'invalid_configuration',
		);
	});
});
