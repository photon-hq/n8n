import { NodeOperationError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import {
	getProjects,
	lineLabel,
	listLines,
	makeGetChannelLines,
	makeGetLines,
	resourceHandle,
	SHARED_LINE,
} from '../shared/nodes/shared/pickers';
import { IMESSAGE, SMS, WHATSAPP } from '../shared/nodes/shared/channels';
import type { PhotonResource } from '../shared/nodes/shared/types';
import { fakeContext } from './photonHarness';

function resource(
	type: string,
	detail: Record<string, unknown>,
	abilities: string[],
): PhotonResource {
	return {
		id: `res_${type}`,
		projectId: 'pho_prj_1',
		type,
		state: 'active',
		abilities,
		detail: detail as PhotonResource['detail'],
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
	};
}

// Detail shapes as projected by platforms/apps/service/src/rpc/messages.ts (DETAIL_PROJECTIONS).
const imessageLine = resource(
	'cosmos_line',
	{
		phoneNumber: '+14155550100',
		imessageHealth: { overallStatus: 'healthy' },
		whatsappHealth: { overallStatus: 'healthy' },
	},
	['imessage'],
);
const smsNumber = resource(
	'voip_line',
	{ phoneNumber: '+14155550101', activationState: 'active' },
	['sms', 'pstn_voice'],
);
const smsActivating = resource(
	'voip_line',
	{ phoneNumber: '+14155550102', activationState: 'activating' },
	['sms'],
);
const whatsappNumber = resource(
	'whatsapp_sender',
	{
		phoneNumber: '+14155550103',
		phoneNumberId: '123',
		displayName: 'Acme Support',
		account: { wabaId: '9' },
	},
	['whatsapp_business'],
);
const telegramBot = resource(
	'telegram_bot',
	{ username: 'acme_bot', displayName: 'Acme', url: 'https://t.me/acme_bot' },
	['telegram'],
);
const emailDomain = resource('email_domain', { domain: 'mail.acme.com', healthy: true }, ['email']);

describe('lineLabel and resourceHandle', () => {
	it.each([
		[imessageLine, '+14155550100', '+14155550100'],
		[smsNumber, '+14155550101', '+14155550101'],
		[smsActivating, '+14155550102 (activating)', '+14155550102'],
		[whatsappNumber, 'Acme Support (+14155550103)', '+14155550103'],
		[telegramBot, '@acme_bot (Acme)', 'acme_bot'],
		[emailDomain, 'mail.acme.com', 'mail.acme.com'],
	])('labels %#', (line, label, handle) => {
		expect(lineLabel(line)).toBe(label);
		expect(resourceHandle(line)).toBe(handle);
	});

	it('falls back to the resource ID when detail is empty', () => {
		const bare = resource('cosmos_line', {}, ['imessage']);
		expect(lineLabel(bare)).toBe('res_cosmos_line');
		expect(resourceHandle(bare)).toBeUndefined();
	});

	it('labels a WhatsApp number without a display name by its number', () => {
		const line = resource('whatsapp_sender', { phoneNumber: '+1555' }, ['whatsapp_business']);
		expect(lineLabel(line)).toBe('+1555');
	});
});

describe('getProjects', () => {
	it('reads the current organization, then pages its projects', async () => {
		const { ctx, calls } = fakeContext([
			{ organizationId: 'org_1', name: 'Acme' },
			{ projects: [{ projectId: 'pho_prj_b', name: 'Beta', slug: 'beta' }], nextPageToken: 'n' },
			{ projects: [{ projectId: 'pho_prj_a', name: 'Alpha', slug: 'alpha' }] },
		]);
		const options = await getProjects.call(ctx);
		expect(options).toEqual([
			{ name: 'Alpha', value: 'pho_prj_a', description: 'alpha' },
			{ name: 'Beta', value: 'pho_prj_b', description: 'beta' },
		]);
		expect(calls.map((c) => c.url)).toEqual([
			'https://api.staging.photon.codes/v1/organizations/current',
			'https://api.staging.photon.codes/v1/organizations/org_1/projects',
			'https://api.staging.photon.codes/v1/organizations/org_1/projects',
		]);
		expect(calls[2].qs).toMatchObject({ pageToken: 'n' });
	});
});

describe('listLines / makeGetLines', () => {
	it('asks for active resources with the platform ability', async () => {
		const { ctx, calls } = fakeContext([{ resources: [smsNumber] }]);
		const lines = await listLines(ctx, 'pho_prj_1', 'sms');
		expect(lines).toEqual([smsNumber]);
		expect(calls[0].url).toBe(
			'https://api.staging.photon.codes/v1/projects/pho_prj_1/platforms/resources',
		);
		expect(calls[0].qs).toMatchObject({ ability: 'sms', state: 'active' });
	});

	it('returns options for the selected project', async () => {
		const { ctx } = fakeContext([{ resources: [telegramBot] }], {
			currentParameters: { project: { __rl: true, mode: 'list', value: 'pho_prj_1' } },
		});
		const getLines = makeGetLines('telegram', { message: 'No bot yet', url: 'https://x' });
		await expect(getLines.call(ctx)).resolves.toEqual([
			{ name: '@acme_bot (Acme)', value: 'res_telegram_bot' },
		]);
	});

	it('uses the resource id from the API as the option value (staging response shape)', async () => {
		// Trimmed from GET /platforms/resources on staging: the ID field is `id`, not `resourceId`.
		const smsLine = {
			abilities: ['pstn_voice', 'sms'],
			createdAt: '2026-09-17T19:32:40.296Z',
			detail: { activationState: 'active', phoneNumber: '+16282437997' },
			id: 'pho_res_01m2rdpp78e06vf7wpt62amwyj',
			projectId: 'pho_prj_01m2nmezfwfvqvh1zd5mj3vrey',
			state: 'active',
			type: 'voip_line',
			updatedAt: '2026-09-17T19:32:40.614Z',
		};
		const { ctx } = fakeContext([{ resources: [smsLine] }], {
			currentParameters: { project: 'pho_prj_01m2nmezfwfvqvh1zd5mj3vrey' },
		});
		const getLines = makeGetLines('sms', { message: 'No number yet', url: 'https://x' });
		await expect(getLines.call(ctx)).resolves.toEqual([
			{ name: '+16282437997', value: 'pho_res_01m2rdpp78e06vf7wpt62amwyj' },
		]);
	});

	it('asks to pick a project first', async () => {
		const { ctx, http } = fakeContext([]);
		const getLines = makeGetLines('sms', { message: 'No SMS number', url: 'https://x' });
		await expect(getLines.call(ctx)).rejects.toThrow(/Pick a project first/);
		expect(http).not.toHaveBeenCalled();
	});

	it('explains how to get a line when there is none', async () => {
		const { ctx } = fakeContext([{ resources: [] }], {
			currentParameters: { project: 'pho_prj_1' },
		});
		const getLines = makeGetLines('sms', {
			message: "This project doesn't have an SMS number yet.",
			url: 'https://app.beta.photon.codes/sms',
		});
		const error = await getLines.call(ctx).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as NodeOperationError).message).toBe(
			"This project doesn't have an SMS number yet.",
		);
		expect((error as NodeOperationError).description).toContain('https://app.beta.photon.codes/sms');
	});
});

describe('makeGetChannelLines', () => {
	const project = 'pho_prj_1';
	const current = (channel: string | undefined) => ({ currentParameters: { project, channel } });

	it('asks to choose a channel first when the channel is unknown', async () => {
		for (const channel of [undefined, '', 'carrier-pigeon']) {
			const { ctx, http } = fakeContext([], current(channel));
			const error = await makeGetChannelLines().call(ctx).catch((e: unknown) => e);
			expect(error).toBeInstanceOf(NodeOperationError);
			expect((error as Error).message).toBe('Choose a channel first.');
			expect(http).not.toHaveBeenCalled();
		}
	});

	it('offers only the automatic conversation line, without a request, for an unknown channel', async () => {
		const { ctx, http } = fakeContext([], current(undefined));
		const options = await makeGetChannelLines({ conversationLine: true }).call(ctx);
		expect(options).toEqual([expect.objectContaining({ value: '' })]);
		expect(options[0].name).toBe('Line in the Conversation (Automatic)');
		expect(http).not.toHaveBeenCalled();
	});

	it('offers the shared line only on channels with shared lines', async () => {
		const imessage = fakeContext([{ resources: [] }], current(IMESSAGE.platform));
		const options = await makeGetChannelLines({ sharedLine: true }).call(imessage.ctx);
		expect(options.map((option) => option.value)).toEqual([SHARED_LINE]);
		// SMS and WhatsApp Business have no shared lines: nothing to offer, so the empty state shows.
		for (const channel of [SMS, WHATSAPP]) {
			const { ctx } = fakeContext([{ resources: [] }], current(channel.platform));
			await expect(makeGetChannelLines({ sharedLine: true }).call(ctx), channel.platform).rejects.toThrow(
				channel.emptyState.message,
			);
		}
		const withLine = fakeContext([{ resources: [smsNumber] }], current(SMS.platform));
		const smsOptions = await makeGetChannelLines({ sharedLine: true }).call(withLine.ctx);
		expect(smsOptions.map((option) => option.value)).toEqual(['res_voip_line']);
	});

	it('lists the conversation line, then the shared line, then the lines', async () => {
		const { ctx } = fakeContext([{ resources: [imessageLine] }], current(IMESSAGE.platform));
		const options = await makeGetChannelLines({ conversationLine: true, sharedLine: true }).call(ctx);
		expect(options.map((option) => option.value)).toEqual(['', SHARED_LINE, 'res_cosmos_line']);
	});

	it('omits the shared line for the trigger variant, which lists the project lines only', async () => {
		const { ctx } = fakeContext([{ resources: [imessageLine] }], current(IMESSAGE.platform));
		const options = await makeGetChannelLines().call(ctx);
		expect(options.map((option) => option.value)).toEqual(['res_cosmos_line']);
	});

	it('errors for the trigger on an iMessage project that has only the shared line', async () => {
		const { ctx } = fakeContext([{ resources: [] }], current(IMESSAGE.platform));
		const error = await makeGetChannelLines().call(ctx).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as Error).message).toBe(IMESSAGE.emptyState.message);
		expect((error as NodeOperationError).description).toContain(IMESSAGE.emptyState.url);
	});
});
