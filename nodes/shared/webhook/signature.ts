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

/**
 * Standard Webhooks verification, ported from @photon-hq/contracts runtime/webhook.ts.
 * HMAC-SHA256(base64decode(whsec_ secret), `${id}.${timestamp}.${body}`), base64, compared against
 * every `v1,<sig>` token in `webhook-signature` with timingSafeEqual. Tolerance 300 s by default.
 */
export function verifyWebhookSignature(
	_rawBody: Buffer | string,
	_headers: HeaderBag,
	_secret: string | string[],
	_options?: { toleranceSeconds?: number; nowSeconds?: number },
): { webhookId: string; timestamp: number } {
	throw new Error('not implemented');
}
