import { createHash } from 'node:crypto';
import { NodeOperationError } from 'n8n-workflow';
import type { IExecuteFunctions } from 'n8n-workflow';

export interface IdempotencyParts {
	executionId: string;
	nodeId: string;
	itemIndex: number;
	operation: string;
	/** Distinguishes several writes made for one item (e.g. "space", "attachment:0", "send"). */
	step?: string;
}

/** What Photon accepts in `Idempotency-Key`: 1-255 visible ASCII characters. */
const VALID_KEY = /^[\x21-\x7e]{1,255}$/;

/** sha256 over the parts, hex, prefixed `n8n_`. Stable across n8n "Retry on fail" for the same item. */
export function idempotencyKey(parts: IdempotencyParts): string {
	const fields = [parts.executionId, parts.nodeId, String(parts.itemIndex), parts.operation];
	if (parts.step) fields.push(parts.step);
	return `n8n_${createHash('sha256').update(fields.join('|')).digest('hex')}`;
}

/** Builds the key from an execute context. Honours an optional `options.idempotencyKey` override. */
export function itemIdempotencyKey(
	ctx: IExecuteFunctions,
	itemIndex: number,
	operation: string,
	step?: string,
): string {
	const override = ctx.getNodeParameter('options.idempotencyKey', itemIndex, '') as unknown;
	const custom = typeof override === 'string' ? override.trim() : '';
	if (custom !== '') {
		const key = step ? `${custom}:${step}` : custom;
		if (!VALID_KEY.test(key)) {
			throw new NodeOperationError(ctx.getNode(), 'The idempotency key is not valid.', {
				description:
					'Use visible ASCII characters only, without spaces, and keep it under 200 characters.',
				itemIndex,
			});
		}
		return key;
	}
	return idempotencyKey({
		executionId: ctx.getExecutionId(),
		nodeId: ctx.getNode().id,
		itemIndex,
		operation,
		step,
	});
}
