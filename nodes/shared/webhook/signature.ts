import { createHmac, timingSafeEqual } from 'node:crypto';

export class WebhookVerificationError extends Error {
	constructor(
		readonly code:
			| 'invalid_configuration'
			| 'invalid_webhook_headers'
			| 'timestamp_out_of_tolerance'
			| 'invalid_signature',
		message: string,
	) {
		super(message);
	}
}

export type HeaderBag = Record<string, string | string[] | undefined>;

const DEFAULT_TOLERANCE_SECONDS = 300;
const SECRET_PREFIX = 'whsec_';

/**
 * Case-insensitive header lookup. A header that appears under more than one casing is
 * ambiguous and counts as missing (same rule as the contracts verifier).
 */
function header(headers: HeaderBag, name: string): string | undefined {
	const matches = Object.keys(headers).filter((key) => key.toLowerCase() === name);
	if (matches.length !== 1) return undefined;
	const value = headers[matches[0]];
	return typeof value === 'string' ? value : value?.join(' ');
}

/** Strict base64 decode: rejects anything that does not round-trip exactly. */
function decodeBase64(value: string): Buffer | undefined {
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return undefined;
	const decoded = Buffer.from(value, 'base64');
	return decoded.toString('base64').replace(/=+$/, '') === value.replace(/=+$/, '')
		? decoded
		: undefined;
}

function decodeSecret(secret: string): Buffer {
	const key = secret.startsWith(SECRET_PREFIX)
		? decodeBase64(secret.slice(SECRET_PREFIX.length))
		: undefined;
	if (!key?.length) {
		throw new WebhookVerificationError(
			'invalid_configuration',
			'Webhook secret must contain a whsec_-prefixed base64 key',
		);
	}
	return key;
}

function digest(key: Buffer, id: string, timestamp: string, body: Buffer | string): Buffer {
	return createHmac('sha256', key).update(`${id}.${timestamp}.`).update(body).digest();
}

/**
 * Standard Webhooks verification, ported from @photon-hq/contracts runtime/webhook.ts.
 * HMAC-SHA256(base64decode(whsec_ secret), `${id}.${timestamp}.${body}`), base64, compared against
 * every `v1,<sig>` token in `webhook-signature` with timingSafeEqual. Tolerance 300 s by default.
 *
 * Pass the raw request body exactly as received; re-serialised JSON will not verify.
 * An array of secrets supports rotation: the webhook passes if any secret matches any token.
 */
export function verifyWebhookSignature(
	rawBody: Buffer | string,
	headers: HeaderBag,
	secret: string | string[],
	options: { toleranceSeconds?: number; nowSeconds?: number } = {},
): { webhookId: string; timestamp: number } {
	const secrets = typeof secret === 'string' ? [secret] : secret;
	if (!secrets.length) {
		throw new WebhookVerificationError(
			'invalid_configuration',
			'At least one webhook secret is required',
		);
	}
	const keys = secrets.map(decodeSecret);
	const tolerance = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
	if (!Number.isFinite(tolerance) || tolerance <= 0) {
		throw new WebhookVerificationError(
			'invalid_configuration',
			'Replay tolerance must be positive',
		);
	}

	const id = header(headers, 'webhook-id');
	const timestamp = header(headers, 'webhook-timestamp');
	const signature = header(headers, 'webhook-signature');
	if (!id || !timestamp || !signature || !/^[0-9]+$/.test(timestamp)) {
		throw new WebhookVerificationError(
			'invalid_webhook_headers',
			'Required webhook headers are missing or malformed',
		);
	}

	const seconds = Number(timestamp);
	const now = options.nowSeconds ?? Date.now() / 1000;
	if (!Number.isSafeInteger(seconds) || !Number.isFinite(now)) {
		throw new WebhookVerificationError('invalid_webhook_headers', 'Invalid webhook timestamp');
	}
	if (Math.abs(now - seconds) > tolerance) {
		throw new WebhookVerificationError(
			'timestamp_out_of_tolerance',
			'Webhook is outside the accepted replay window',
		);
	}

	// Malformed tokens (wrong version, missing value, bad base64) are skipped, not fatal.
	const candidates: Buffer[] = [];
	for (const token of signature.trim().split(/\s+/)) {
		const pieces = token.split(',');
		const decoded =
			pieces.length === 2 && pieces[0] === 'v1' && pieces[1] ? decodeBase64(pieces[1]) : undefined;
		if (decoded) candidates.push(decoded);
	}

	let matches = false;
	for (const key of keys) {
		const expected = digest(key, id, timestamp, rawBody);
		for (const candidate of candidates) {
			// No early exit, so timing does not reveal which secret or token matched.
			if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
				matches = true;
			}
		}
	}
	if (!matches) {
		throw new WebhookVerificationError('invalid_signature', 'Webhook signature is invalid');
	}

	return { webhookId: id, timestamp: seconds };
}
