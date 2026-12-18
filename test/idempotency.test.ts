import { createHash } from 'node:crypto';
import { NodeOperationError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { idempotencyKey, itemIdempotencyKey } from '../shared/nodes/shared/idempotency';
import { fakeContext } from './photonHarness';

const parts = {
	executionId: 'exec-1',
	nodeId: 'node-uuid-1',
	itemIndex: 0,
	operation: 'message.send',
};

describe('idempotencyKey', () => {
	it('is n8n_ + sha256 hex over the parts', () => {
		const expected = createHash('sha256')
			.update('exec-1|node-uuid-1|0|message.send|send')
			.digest('hex');
		expect(idempotencyKey({ ...parts, step: 'send' })).toBe(`n8n_${expected}`);
		expect(idempotencyKey(parts)).toMatch(/^n8n_[0-9a-f]{64}$/);
	});

	it('is stable for the same parts and differs when any part changes', () => {
		const key = idempotencyKey(parts);
		expect(idempotencyKey({ ...parts })).toBe(key);
		expect(idempotencyKey({ ...parts, executionId: 'exec-2' })).not.toBe(key);
		expect(idempotencyKey({ ...parts, nodeId: 'other' })).not.toBe(key);
		expect(idempotencyKey({ ...parts, itemIndex: 1 })).not.toBe(key);
		expect(idempotencyKey({ ...parts, operation: 'space.create' })).not.toBe(key);
		expect(idempotencyKey({ ...parts, step: 'attachment:0' })).not.toBe(key);
	});
});

describe('itemIdempotencyKey', () => {
	it('derives the key from the execution, node and item', () => {
		const { ctx } = fakeContext([]);
		const key = itemIdempotencyKey(ctx, 0, 'message.send', 'send');
		expect(key).toBe(idempotencyKey({ ...parts, step: 'send' }));
		// A retry of the same item in the same execution gets the same key.
		expect(itemIdempotencyKey(ctx, 0, 'message.send', 'send')).toBe(key);
	});

	it('uses options.idempotencyKey when set, appending the step', () => {
		const { ctx } = fakeContext([], { parameters: { 'options.idempotencyKey': ' order-42 ' } });
		expect(itemIdempotencyKey(ctx, 0, 'message.send')).toBe('order-42');
		expect(itemIdempotencyKey(ctx, 0, 'message.send', 'attachment:0')).toBe(
			'order-42:attachment:0',
		);
	});

	it('ignores an empty override', () => {
		const { ctx } = fakeContext([], { parameters: { 'options.idempotencyKey': '' } });
		expect(itemIdempotencyKey(ctx, 0, 'message.send')).toMatch(/^n8n_/);
	});

	it('rejects an override Photon would refuse', () => {
		const { ctx } = fakeContext([], {
			parameters: { 'options.idempotencyKey': 'has spaces in it' },
		});
		expect(() => itemIdempotencyKey(ctx, 0, 'message.send')).toThrow(NodeOperationError);
	});
});

describe('custom idempotency key length', () => {
	it('allows 240 characters for every step, and refuses 241 even where the API would take it', () => {
		const ok = 'k'.repeat(240);
		const { ctx: okCtx } = fakeContext([], { parameters: { 'options.idempotencyKey': ok } });
		expect(itemIdempotencyKey(okCtx, 0, 'message.send')).toBe(ok);
		expect(itemIdempotencyKey(okCtx, 0, 'message.send', 'attachment:9')).toBe(`${ok}:attachment:9`);
		const { ctx } = fakeContext([], { parameters: { 'options.idempotencyKey': 'k'.repeat(241) } });
		expect(() => itemIdempotencyKey(ctx, 0, 'message.send')).toThrow(NodeOperationError);
	});
});
