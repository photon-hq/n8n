import type { IDataObject, IHttpRequestOptions } from 'n8n-workflow';
import { beforeEach, describe, expect, it } from 'vitest';
import { ALL_CHANNELS, IMESSAGE, TELEGRAM } from '../shared/nodes/shared/channels';
import { executeAction } from '../shared/nodes/shared/factory/execute';
import { idempotencyKey, itemIdempotencyKey } from '../shared/nodes/shared/idempotency';
import { SHARED_LINE } from '../shared/nodes/shared/pickers';
import { agentOfSpace, clearRecipientCache } from '../shared/nodes/shared/recipients';
import { fakeContext } from './photonHarness';

const PROJECT = 'pho_prj_01kyx9xp00e008000000000001';
const SPACE = 'pho_spc_01kyx9xp00e008000000000001';
const LINE_USER = 'pho_usr_01kyx9xp00e0080000000000a1';
const OTHER_LINE_USER = 'pho_usr_01kyx9xp00e0080000000000a2';
const HUMAN = 'pho_usr_01kyx9xp00e0080000000000b1';
const TO = '+14155550123';
const LINE_NUMBER = '+14155550000';
const SHARED_NUMBER = '+14155559999';
const SENT = { id: 'pho_msg_01kyx9xp00e008000000000001', status: 'dispatched', createdAt: 'now' };

function executeContext(
	parameters: Record<string, unknown>,
	responses: unknown[],
	extra: { executionId?: string; runIndex?: number } = {},
) {
	const fake = fakeContext(responses, {
		parameters: { project: PROJECT, resource: 'message', ...parameters },
		executionId: extra.executionId,
	});
	Object.assign(fake.ctx, {
		getInputData: () => [{ json: {} }],
		continueOnFail: () => false,
		getWorkflowDataProxy: () => ({ $runIndex: extra.runIndex ?? 0 }),
	});
	return fake;
}

function lastJson(result: Array<Array<{ json: IDataObject }>>): IDataObject {
	return result[0][0].json;
}

function call(calls: IHttpRequestOptions[], method: string, pathEnd: string) {
	return calls.find((c) => c.method === method && String(c.url).endsWith(pathEnd));
}

beforeEach(() => clearRecipientCache());

describe('sendMessage', () => {
	const textSend = { operation: 'send', contentKind: 'text', text: 'Hi' };

	it('sends from a dedicated line: resource, line user, recipient, space, message', async () => {
		const { ctx, calls } = executeContext({ ...textSend, sendTo: 'contact', from: 'res_line', to: TO }, [
			{ id: 'res_line', state: 'active', abilities: ['imessage'], detail: { phoneNumber: LINE_NUMBER } },
			{ id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: { resourceId: 'res_line' } },
			{ id: HUMAN, kind: 'human', handle: TO },
			{ id: SPACE, participantIds: [LINE_USER, HUMAN] },
			SENT,
		]);
		const out = lastJson((await executeAction(ctx, [IMESSAGE])) as never);

		expect(calls.map((c) => `${c.method} ${String(c.url).replace(/^.*\/v1/, '')}`)).toEqual([
			`GET /projects/${PROJECT}/platforms/resources/res_line`,
			`POST /projects/${PROJECT}/users`,
			`POST /projects/${PROJECT}/users`,
			`POST /projects/${PROJECT}/spaces`,
			`POST /projects/${PROJECT}/messages`,
		]);
		expect(calls[1].body).toEqual({ platform: 'imessage', handle: LINE_NUMBER });
		expect(calls[3].body).toEqual({ platform: 'imessage', participantIds: [LINE_USER, HUMAN] });
		expect(calls[4].body).toMatchObject({ spaceId: SPACE, senderId: LINE_USER });
		expect(out).toMatchObject({
			messageId: SENT.id,
			conversationId: SPACE,
			channel: 'imessage',
			from: LINE_NUMBER,
			to: [TO],
			status: 'sent',
		});
	});

	it('sends from the shared line the contact is assigned to', async () => {
		const { ctx, calls } = executeContext(
			{ ...textSend, sendTo: 'contact', from: SHARED_LINE, to: TO },
			[
				{
					assignments: [
						{ assignmentId: 'asg_old', handle: TO, assignedPhoneNumber: '+1999', releasedAt: 'x' },
						{ assignmentId: 'asg_1', handle: TO, assignedPhoneNumber: SHARED_NUMBER },
					],
				},
				{ id: LINE_USER, kind: 'agent', handle: SHARED_NUMBER, details: { type: 'shared' } },
				{ id: HUMAN, kind: 'human', handle: TO },
				{ id: SPACE },
				SENT,
			],
		);
		const out = lastJson((await executeAction(ctx, [IMESSAGE])) as never);

		expect(String(calls[0].url)).toMatch(/\/platforms\/imessage\/assignments$/);
		// The line's number comes from the assignment, so no resource lookup.
		expect(calls.some((c) => String(c.url).includes('/platforms/resources'))).toBe(false);
		expect(calls[1].body).toEqual({ platform: 'imessage', handle: SHARED_NUMBER });
		expect(call(calls, 'POST', '/messages')?.body).toMatchObject({ spaceId: SPACE, senderId: LINE_USER });
		expect(out).toMatchObject({ from: SHARED_NUMBER, to: [TO], conversationId: SPACE });
	});

	it('refuses a shared-line send to a contact who was never added', async () => {
		const { ctx, calls } = executeContext(
			{ ...textSend, sendTo: 'contact', from: SHARED_LINE, to: TO },
			[{ assignments: [] }],
		);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(
			"This contact isn't added to your shared line yet.",
		);
		expect(calls).toHaveLength(1);
	});

	it("replies in a conversation from the project's own line, skipping other projects' lines", async () => {
		const { ctx, calls } = executeContext(
			{ ...textSend, sendTo: 'conversation', conversationId: SPACE, from: '' },
			[
				{ id: SPACE, platform: 'imessage', participantIds: [HUMAN, OTHER_LINE_USER, LINE_USER] },
				{ id: HUMAN, kind: 'human', handle: TO },
				{ id: OTHER_LINE_USER, kind: 'agent', handle: '+1888', details: { managedBy: 'pair_1' } },
				{ id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: { resourceId: 'res_line' } },
				SENT,
			],
		);
		const out = lastJson((await executeAction(ctx, ALL_CHANNELS)) as never);

		expect(call(calls, 'POST', '/messages')?.body).toMatchObject({ spaceId: SPACE, senderId: LINE_USER });
		expect(calls.some((c) => c.method === 'POST' && String(c.url).endsWith('/spaces'))).toBe(false);
		expect(out).toMatchObject({ conversationId: SPACE, channel: 'imessage', from: LINE_NUMBER });
		// The people in the conversation, without the project's or other projects' lines.
		expect(out.to).toEqual([TO]);
	});

	it('refuses to reply when the only line in the conversation is another project\'s', async () => {
		const { ctx } = executeContext(
			{ ...textSend, sendTo: 'conversation', conversationId: SPACE, from: '' },
			[
				{ id: SPACE, platform: 'imessage', participantIds: [HUMAN, OTHER_LINE_USER] },
				{ id: HUMAN, kind: 'human', handle: TO },
				{ id: OTHER_LINE_USER, kind: 'agent', handle: '+1888', details: { managedBy: 'pair_1' } },
			],
		);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(/no line from your project/);
	});
});

describe('agentOfSpace', () => {
	it("prefers this project's dedicated line over a shared line in the same conversation", async () => {
		const { ctx } = fakeContext([
			{ id: OTHER_LINE_USER, kind: 'agent', handle: '+1888', details: { type: 'shared' } },
			{ id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: { resourceId: 'res_line' } },
		]);
		const space = { id: SPACE, participantIds: [OTHER_LINE_USER, LINE_USER] };
		await expect(agentOfSpace(ctx as never, PROJECT, space, 0)).resolves.toEqual({
			senderId: LINE_USER,
			handle: LINE_NUMBER,
		});
	});

	it('falls back to a shared line when the conversation has no dedicated line', async () => {
		const { ctx } = fakeContext([
			{ id: HUMAN, kind: 'human', handle: TO },
			{ id: LINE_USER, kind: 'agent', handle: SHARED_NUMBER, details: { type: 'shared' } },
		]);
		const space = { id: SPACE, participantIds: [HUMAN, LINE_USER] };
		await expect(agentOfSpace(ctx as never, PROJECT, space, 0)).resolves.toEqual({
			senderId: LINE_USER,
			handle: SHARED_NUMBER,
		});
	});

	it('looks a conversation up once per execution', async () => {
		const { ctx, calls } = fakeContext([
			{ id: HUMAN, kind: 'human', handle: TO },
			{ id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: { resourceId: 'res_line' } },
		]);
		const space = { id: SPACE, participantIds: [HUMAN, LINE_USER] };
		const first = await agentOfSpace(ctx as never, PROJECT, space, 0);
		const second = await agentOfSpace(ctx as never, PROJECT, space, 1);
		expect(first).toEqual({ senderId: LINE_USER, handle: LINE_NUMBER });
		expect(second).toEqual(first);
		expect(calls).toHaveLength(2);
	});
});

describe('Get Many', () => {
	const base = { operation: 'getAll', returnAll: true };

	it('lists by project and platform without a conversation', async () => {
		const { ctx, calls } = executeContext(
			{ ...base, filters: { createdSince: '2026-11-01T00:00:00.000Z' } },
			[{ items: [] }],
		);
		await executeAction(ctx, [IMESSAGE]);
		expect(calls[0].qs).toEqual({
			orderBy: 'created_at',
			order: 'desc',
			platform: 'imessage',
			createdSince: '2026-11-01T00:00:00.000Z',
		});
	});

	it("lists a conversation from the project line's perspective, without platform or window", async () => {
		const recent = (n: number, at: string) => ({
			id: `pho_msg_${n}`,
			platform: 'telegram',
			status: 'received',
			createdAt: at,
			content: { type: 'text', text: `m${n}` },
			space: { id: SPACE },
		});
		const { ctx, calls } = executeContext(
			{
				...base,
				channel: 'imessage',
				filters: { conversationId: SPACE, direction: 'inbound', createdSince: '2026-11-10T00:00:00Z' },
			},
			[
				{ id: SPACE, platform: 'telegram', participantIds: [HUMAN, LINE_USER] },
				{ id: HUMAN, kind: 'human', handle: '123' },
				{ id: LINE_USER, kind: 'agent', handle: '456', details: { resourceId: 'res_bot' } },
				{
					items: [recent(3, '2026-11-12T00:00:00Z'), recent(2, '2026-11-11T00:00:00Z')],
					nextPageToken: 'p2',
				},
				{
					items: [recent(1, '2026-11-10T00:00:00Z'), recent(0, '2026-11-09T00:00:00Z')],
					nextPageToken: 'p3',
				},
			],
		);
		const result = (await executeAction(ctx, ALL_CHANNELS)) as Array<Array<{ json: IDataObject }>>;

		const lists = calls.filter((c) => String(c.url).endsWith('/messages'));
		// Stops after the page that reaches past Created After; p3 is never fetched.
		expect(lists).toHaveLength(2);
		expect(lists[0].qs).toEqual({
			orderBy: 'created_at',
			order: 'desc',
			direction: 'inbound',
			spaceId: SPACE,
			perspectiveUserId: LINE_USER,
		});
		expect(result[0].map((item) => item.json.messageId)).toEqual([
			'pho_msg_3',
			'pho_msg_2',
			'pho_msg_1',
		]);
	});

	it('refuses a conversation on a channel this node does not handle', async () => {
		const { ctx } = executeContext({ ...base, filters: { conversationId: SPACE } }, [
			{ id: SPACE, platform: 'telegram', participantIds: [] },
		]);
		await expect(executeAction(ctx, [IMESSAGE])).rejects.toThrow(/This conversation is on Telegram/);
	});

	it('still lists Telegram conversations from the Telegram node', async () => {
		const { ctx, calls } = executeContext({ ...base, filters: { conversationId: SPACE } }, [
			{ id: SPACE, platform: 'telegram', participantIds: [LINE_USER] },
			{ id: LINE_USER, kind: 'agent', handle: '456', details: { resourceId: 'res_bot' } },
			{ items: [] },
		]);
		await executeAction(ctx, [TELEGRAM]);
		expect(calls[2].qs).toMatchObject({ spaceId: SPACE, perspectiveUserId: LINE_USER });
		expect(calls[2].qs).not.toHaveProperty('platform');
	});
});

describe('idempotency keys across runs', () => {
	it('differ between run indexes of the same node in one execution', () => {
		const run0 = executeContext({}, [], { runIndex: 0 }).ctx;
		const run1 = executeContext({}, [], { runIndex: 1 }).ctx;
		const first = itemIdempotencyKey(run0, 0, 'message.send', 'send');
		const second = itemIdempotencyKey(run1, 0, 'message.send', 'send');
		expect(first).not.toBe(second);
		// Run 0 keeps the key it had before run indexes were added.
		expect(first).toBe(
			idempotencyKey({
				executionId: 'exec-1',
				nodeId: 'node-uuid-1',
				itemIndex: 0,
				operation: 'message.send',
				step: 'send',
			}),
		);
	});

	it('are the same for a retry of the same run', () => {
		const a = executeContext({}, [], { runIndex: 2 }).ctx;
		const b = executeContext({}, [], { runIndex: 2 }).ctx;
		expect(itemIdempotencyKey(a, 0, 'message.send')).toBe(itemIdempotencyKey(b, 0, 'message.send'));
	});

	it('reach the send request', async () => {
		const sends: string[] = [];
		for (const runIndex of [0, 1]) {
			clearRecipientCache();
			const { ctx, calls } = executeContext(
				{ operation: 'send', contentKind: 'text', text: 'Hi', sendTo: 'conversation', conversationId: SPACE, from: '' },
				[
					{ id: SPACE, platform: 'imessage', participantIds: [LINE_USER] },
					{ id: LINE_USER, kind: 'agent', handle: LINE_NUMBER, details: {} },
					SENT,
				],
				{ runIndex },
			);
			await executeAction(ctx, [IMESSAGE]);
			const headers = call(calls, 'POST', '/messages')?.headers as Record<string, string>;
			sends.push(headers['Idempotency-Key'] ?? headers['idempotency-key']);
		}
		expect(sends[0]).toMatch(/^n8n_/);
		expect(sends[0]).not.toBe(sends[1]);
	});
});
