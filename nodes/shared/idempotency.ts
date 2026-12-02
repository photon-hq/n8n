import { createHash } from 'node:crypto';
import { NodeOperationError } from 'n8n-workflow';
import type { IExecuteFunctions } from 'n8n-workflow';

export interface IdempotencyParts {
	executionId: string;
	nodeId: string;
	itemIndex: number;
	/**
	 * How many times this node already ran in the execution (loops, AI tool calls).
	 * Without it, the second run of a node inside a loop would reuse the first run's keys.
	 */
	runIndex?: number;
	operation: string;
	/** Distinguishes several writes made for one item (e.g. "space", "attachment:0", "send"). */
	step?: string;
}

/** The longest custom idempotency key: 255 minus room for the step suffixes this package adds. */
const MAX_CUSTOM_KEY_LENGTH = 240;

/** What Photon accepts in `Idempotency-Key`: 1-255 visible ASCII characters. */
const VALID_KEY = /^[\x21-\x7e]{1,255}$/;

/** sha256 over the parts, hex, prefixed `n8n_`. Stable across n8n "Retry on fail" for the same item. */
export function idempotencyKey(parts: IdempotencyParts): string {
	const fields = [parts.executionId, parts.nodeId, String(parts.itemIndex), parts.operation];
	// Appended (not inserted) so keys for the first run stay as they were.
	if (parts.runIndex) fields.push(`run:${parts.runIndex}`);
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
		// 240 for the key itself leaves room for the longest step suffix (":attachment:9") within
		// the API's 255, so a key that works for one step works for every step of the send.
		if (custom.length > MAX_CUSTOM_KEY_LENGTH || !VALID_KEY.test(key)) {
			throw new NodeOperationError(ctx.getNode(), 'The idempotency key is not valid.', {
				description:
					'Use visible ASCII characters only, without spaces, at most 240 characters. Use an expression so each message gets its own key.',
				itemIndex,
			});
		}
		return key;
	}
	return idempotencyKey({
		executionId: ctx.getExecutionId(),
		nodeId: ctx.getNode().id,
		itemIndex,
		runIndex: runIndexOf(ctx, itemIndex),
		operation,
		step,
	});
}

/** The node's run index in this execution: 0 on the first run, 1 on the next loop iteration, ... */
export function runIndexOf(ctx: IExecuteFunctions, itemIndex: number): number {
	const proxy =
		typeof ctx.getWorkflowDataProxy === 'function' ? ctx.getWorkflowDataProxy(itemIndex) : undefined;
	const runIndex = proxy?.$runIndex;
	return typeof runIndex === 'number' && runIndex > 0 ? runIndex : 0;
}
