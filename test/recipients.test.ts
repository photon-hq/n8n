import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

vi.mock('../shared/nodes/shared/transport', () => ({ photonRequest: vi.fn() }));
vi.mock('../shared/nodes/shared/idempotency', () => ({
	idempotencyKey: vi.fn((parts: Record<string, unknown>) => `key:${JSON.stringify(parts)}`),
	runIndexOf: vi.fn(() => 0),
}));

import { photonRequest } from '../shared/nodes/shared/transport';
import { idempotencyKey } from '../shared/nodes/shared/idempotency';
import {
	InvalidHandleError,
	clearRecipientCache,
	normalizeHandle,
	parseHandleList,
	resolveSender,
	resolveSpace,
	smsCountry,
} from '../shared/nodes/shared/recipients';

const request = vi.mocked(photonRequest);
const PROJECT = 'pho_prj_01kyx9xp00e008000000000001';
const RESOURCE = 'pho_res_01kyx9xp00e008000000000001';
const SENDER = 'pho_usr_01kyx9xp00e00800000000000a';

function makeCtx(executionId = 'exec-1'): IExecuteFunctions {
	return {
		getExecutionId: () => executionId,
		getNode: () => ({
			id: 'node-1',
			name: 'Photon',
			type: 'n8n-nodes-photon.photon',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
	} as unknown as IExecuteFunctions;
}

/** Fake API: POST /users returns a stable ID per handle, POST /spaces echoes participants. */
function fakeApi() {
	request.mockImplementation(async (_ctx, options) => {
		const body = (options.body ?? {}) as Record<string, unknown>;
		if (options.method === 'POST' && options.path.endsWith('/users')) {
			const handle = String(body.handle);
			if (handle === '+14155550100') {
				return {
					id: SENDER,
					handle,
					kind: 'agent',
					details: { resourceId: RESOURCE },
				};
			}
			return { id: `pho_usr_${handle.replace(/\W/g, '')}`, handle, kind: 'human', details: {} };
		}
		if (options.method === 'POST' && options.path.endsWith('/spaces')) {
			return { id: 'pho_spc_1', participantIds: body.participantIds };
		}
		if (options.method === 'GET' && options.path.includes('/platforms/resources/')) {
			return {
				resourceId: RESOURCE,
				state: 'active',
				abilities: ['imessage', 'sms'],
				detail: { phoneNumber: '+14155550100' },
			};
		}
		throw new Error(`unexpected ${options.method} ${options.path}`);
	});
}

beforeEach(() => {
	request.mockReset();
	vi.mocked(idempotencyKey).mockClear();
	clearRecipientCache();
});

describe('normalizeHandle', () => {
	it.each([
		['(415) 555-0123', '+14155550123'],
		['415.555.0123', '+14155550123'],
		['4155550123', '+14155550123'],
		['1 415 555 0123', '+14155550123'],
		['+1 (415) 555-0123', '+14155550123'],
		['+44 7700 900123', '+447700900123'],
	])('normalizes %s to %s', (raw, expected) => {
		expect(normalizeHandle('sms', raw)).toBe(expected);
	});

	it('drops invisible marks, Unicode dashes and a (0) trunk prefix', () => {
		expect(normalizeHandle('sms', '\u202a+1 (415) 555-0123\u202c')).toBe('+14155550123');
		expect(normalizeHandle('sms', '+1 415\u2011555\u20110123')).toBe('+14155550123');
		expect(normalizeHandle('whatsapp_business', '+44 (0)7700 900123')).toBe('+447700900123');
		for (const written of ['+44-(0)20-7946-0958', '+44.(0)20.7946.0958', '(+44) (0)20 7946 0958', '+44 ( 0 ) 20 7946 0958']) {
			expect(normalizeHandle('whatsapp_business', written)).toBe('+442079460958');
		}
		// A 0 that belongs to the number stays.
		expect(normalizeHandle('whatsapp_business', '+39 06 1234 5678')).toBe('+390612345678');
		// Italy keeps the 0 in international numbers, even when it is written as "(0)".
		expect(normalizeHandle('whatsapp_business', '+39 (0)2 1234 5678')).toBe('+390212345678');
	});

	it('rejects letters and short numbers', () => {
		expect(() => normalizeHandle('sms', '415-CALL-NOW')).toThrow(InvalidHandleError);
		expect(() => normalizeHandle('sms', '555-0123')).toThrow(/not a valid phone number/);
		expect(() => normalizeHandle('sms', '+0123456789')).toThrow(InvalidHandleError);
		expect(() => normalizeHandle('sms', '  ')).toThrow(/empty/);
	});

	it('lowercases emails and allows them only for iMessage', () => {
		expect(normalizeHandle('imessage', ' Kelly@Example.COM ')).toBe('kelly@example.com');
		expect(() => normalizeHandle('sms', 'kelly@example.com')).toThrow(/only work with iMessage/);
		expect(() => normalizeHandle('whatsapp_business', 'a@b.co')).toThrow(InvalidHandleError);
		expect(() => normalizeHandle('imessage', 'not@an')).toThrow(/not a valid email/);
	});

	it('needs a country code for WhatsApp, and keeps the US default for SMS and iMessage', () => {
		expect(() => normalizeHandle('whatsapp_business', '4155550123')).toThrow(
			'"4155550123" has no country code. WhatsApp numbers need one.',
		);
		expect(() => normalizeHandle('whatsapp_business', '14155550123')).toThrow(/no country code/);
		expect(normalizeHandle('whatsapp_business', '+91 98765 43210')).toBe('+919876543210');
		expect(normalizeHandle('sms', '4155550123')).toBe('+14155550123');
		expect(normalizeHandle('imessage', '4155550123')).toBe('+14155550123');
	});

	it('passes Telegram handles through', () => {
		expect(normalizeHandle('telegram', '@SomeUser')).toBe('@SomeUser');
	});
});

describe('parseHandleList', () => {
	it('splits on commas, semicolons and newlines', () => {
		expect(parseHandleList('+14155550123, +14155550124;+14155550125\n\r\n +14155550126,')).toEqual([
			'+14155550123',
			'+14155550124',
			'+14155550125',
			'+14155550126',
		]);
	});
	it('accepts arrays', () => {
		expect(parseHandleList(['a@b.co, c@d.co', 'e@f.co'])).toEqual(['a@b.co', 'c@d.co', 'e@f.co']);
	});
});

describe('smsCountry', () => {
	it('classifies NANP numbers', () => {
		expect(smsCountry('+14155550123')).toBe('US');
		expect(smsCountry('+14165550123')).toBe('CA');
		expect(smsCountry('+18765550123')).toBe('other');
		expect(smsCountry('+447700900123')).toBe('other');
	});
});

describe('resolveSender', () => {
	it('reads the line phone number and resolves the agent user with POST /users', async () => {
		fakeApi();
		const ctx = makeCtx();
		const sender = await resolveSender(ctx, PROJECT, 'imessage', RESOURCE);
		expect(sender).toEqual({ senderId: SENDER, handle: '+14155550100' });
		expect(request).toHaveBeenCalledWith(ctx, {
			method: 'GET',
			path: `/v1/projects/${PROJECT}/platforms/resources/${RESOURCE}`,
		});
		expect(request).toHaveBeenCalledWith(ctx, {
			method: 'POST',
			path: `/v1/projects/${PROJECT}/users`,
			body: { platform: 'imessage', handle: '+14155550100' },
		});

		await resolveSender(ctx, PROJECT, 'imessage', RESOURCE);
		expect(request).toHaveBeenCalledTimes(2);
	});

	it('skips the resource read when the handle is given', async () => {
		fakeApi();
		await resolveSender(makeCtx(), PROJECT, 'sms', RESOURCE, { handle: '+14155550100' });
		expect(request).toHaveBeenCalledTimes(1);
	});

	it('refuses a handle that is not one of the project lines', async () => {
		request.mockResolvedValue({ id: 'pho_usr_x', handle: '+14155550199', kind: 'human' });
		await expect(
			resolveSender(makeCtx(), PROJECT, 'sms', RESOURCE, { handle: '+14155550199' }),
		).rejects.toThrow(NodeOperationError);
	});

	it('refuses a line owned by another project', async () => {
		request.mockResolvedValue({
			id: 'pho_usr_x',
			handle: '+14155550199',
			kind: 'agent',
			details: { managedBy: 'pho_mgr_x' },
		});
		await expect(
			resolveSender(makeCtx(), PROJECT, 'sms', RESOURCE, { handle: '+14155550199' }),
		).rejects.toThrow(/another project/);
	});

	it('does not cache a failure', async () => {
		request.mockRejectedValueOnce(new Error('boom'));
		await expect(
			resolveSender(makeCtx(), PROJECT, 'sms', RESOURCE, { handle: '+14155550100' }),
		).rejects.toThrow('boom');
		fakeApi();
		await expect(
			resolveSender(makeCtx(), PROJECT, 'sms', RESOURCE, { handle: '+14155550100' }),
		).resolves.toEqual({ senderId: SENDER, handle: '+14155550100' });
	});

	it('finds the Telegram bot among the chat participants', async () => {
		request.mockImplementation(async (_ctx, options) => {
			if (options.path.endsWith('/spaces/pho_spc_tg')) {
				return { id: 'pho_spc_tg', participantIds: ['pho_usr_human', 'pho_usr_bot'] };
			}
			if (options.path.endsWith('/users/pho_usr_human')) {
				return { id: 'pho_usr_human', handle: '42', kind: 'human', details: {} };
			}
			if (options.path.endsWith('/users/pho_usr_bot')) {
				return {
					id: 'pho_usr_bot',
					handle: '999',
					kind: 'agent',
					details: { resourceId: RESOURCE },
				};
			}
			throw new Error(`unexpected ${options.path}`);
		});
		await expect(
			resolveSender(makeCtx(), PROJECT, 'telegram', RESOURCE, { spaceId: 'pho_spc_tg' }),
		).resolves.toEqual({ senderId: 'pho_usr_bot', handle: '999' });
		await expect(resolveSender(makeCtx('exec-2'), PROJECT, 'telegram', RESOURCE)).rejects.toThrow(
			/reply to an existing chat/,
		);
	});
});

describe('resolveSpace', () => {
	const base = {
		projectId: PROJECT,
		senderId: SENDER,
		operation: 'message:send',
	};

	it('makes one users call and one spaces call for 100 items to the same contact', async () => {
		fakeApi();
		const ctx = makeCtx();
		for (let itemIndex = 0; itemIndex < 100; itemIndex++) {
			const space = await resolveSpace(ctx, {
				...base,
				platform: 'imessage',
				handles: ['(415) 555-0123'],
				itemIndex,
			});
			expect(space.spaceId).toBe('pho_spc_1');
		}
		const calls = request.mock.calls.map(([, options]) => `${options.method} ${options.path}`);
		expect(calls).toEqual([
			`POST /v1/projects/${PROJECT}/users`,
			`POST /v1/projects/${PROJECT}/spaces`,
		]);
	});

	it('puts the sender first, dedupes handles and sends the space idempotency key', async () => {
		fakeApi();
		const result = await resolveSpace(makeCtx(), {
			...base,
			platform: 'imessage',
			handles: ['4155550123', '+1 415 555 0123', 'A@Example.com', 'a@example.com'],
			itemIndex: 3,
		});
		expect(result.participantIds).toEqual([SENDER, 'pho_usr_14155550123', 'pho_usr_aexamplecom']);
		expect(idempotencyKey).toHaveBeenCalledWith({
			executionId: 'exec-1',
			nodeId: 'node-1',
			itemIndex: 3,
			runIndex: 0,
			operation: 'message:send',
			step: 'space',
		});
		const spaceCall = request.mock.calls.find(([, options]) => options.path.endsWith('/spaces'));
		expect(spaceCall?.[1]).toMatchObject({
			method: 'POST',
			body: { platform: 'imessage', participantIds: result.participantIds },
			idempotencyKey: expect.stringContaining('"step":"space"'),
		});
	});

	it('starts a fresh cache for a new execution', async () => {
		fakeApi();
		const args = { ...base, platform: 'sms' as const, handles: ['4155550123'], itemIndex: 0 };
		await resolveSpace(makeCtx('exec-a'), args);
		await resolveSpace(makeCtx('exec-b'), args);
		expect(request).toHaveBeenCalledTimes(4);
	});

	it('enforces participant limits with friendly errors', async () => {
		fakeApi();
		const ctx = makeCtx();
		const nine = Array.from({ length: 9 }, (_, i) => `+1415555012${i}`);
		await expect(
			resolveSpace(ctx, { ...base, platform: 'sms', handles: nine, itemIndex: 0 }),
		).rejects.toThrow('Group MMS can include at most 8 people.');
		await expect(
			resolveSpace(ctx, {
				...base,
				platform: 'whatsapp_business',
				handles: ['+14155550123', '+14155550124'],
				itemIndex: 0,
			}),
		).rejects.toThrow('WhatsApp messages can go to one person at a time.');
		await expect(
			resolveSpace(ctx, { ...base, platform: 'imessage', handles: [], itemIndex: 0 }),
		).rejects.toThrow('Add at least one recipient.');
		await expect(
			resolveSpace(ctx, { ...base, platform: 'telegram', handles: ['42'], itemIndex: 0 }),
		).rejects.toThrow(/cannot start new chats/);
		expect(request).not.toHaveBeenCalled();
	});

	it('applies SMS country rules: US only for SMS, US and Canada for group MMS', async () => {
		fakeApi();
		const ctx = makeCtx();
		const sms = { ...base, platform: 'sms' as const, itemIndex: 0 };
		await expect(resolveSpace(ctx, { ...sms, handles: ['+14165550123'] })).rejects.toThrow(
			'SMS can only be sent to US mobile numbers.',
		);
		await expect(resolveSpace(ctx, { ...sms, handles: ['+447700900123'] })).rejects.toThrow(
			'SMS can only be sent to US mobile numbers.',
		);
		await expect(
			resolveSpace(ctx, { ...sms, handles: ['+14155550123', '+18765550123'] }),
		).rejects.toThrow(/Group MMS can only include US and Canadian/);
		await expect(
			resolveSpace(ctx, { ...sms, handles: ['+14155550123', '+14165550123'] }),
		).resolves.toMatchObject({ spaceId: 'pho_spc_1' });
	});

	it('reports invalid handles as NodeOperationError for the item', async () => {
		const error = await resolveSpace(makeCtx(), {
			...base,
			platform: 'sms',
			handles: ['hello'],
			itemIndex: 7,
		}).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as NodeOperationError).context.itemIndex).toBe(7);
	});

	it('refuses sending to the line itself', async () => {
		fakeApi();
		await expect(
			resolveSpace(makeCtx(), {
				...base,
				platform: 'sms',
				handles: ['+14155550100'],
				itemIndex: 0,
			}),
		).rejects.toThrow(/line this message is sent from/);
		await expect(
			resolveSpace(makeCtx(), {
				...base,
				platform: 'sms',
				handles: ['(415) 555-0100'],
				senderHandle: '+14155550100',
				itemIndex: 0,
			}),
		).rejects.toThrow(/line this message is sent from/);
	});
});
