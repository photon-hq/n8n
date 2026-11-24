import type { IExecuteFunctions } from 'n8n-workflow';

export interface IdempotencyParts {
	executionId: string;
	nodeId: string;
	itemIndex: number;
	operation: string;
	/** Distinguishes several writes made for one item (e.g. "space", "attachment:0", "send"). */
	step?: string;
}

/** sha256 over the parts, hex, prefixed `n8n_`. Stable across n8n "Retry on fail" for the same item. */
export function idempotencyKey(_parts: IdempotencyParts): string {
	throw new Error('not implemented');
}

/** Builds the key from an execute context. Honours an optional `options.idempotencyKey` override. */
export function itemIdempotencyKey(
	_ctx: IExecuteFunctions,
	_itemIndex: number,
	_operation: string,
	_step?: string,
): string {
	throw new Error('not implemented');
}
