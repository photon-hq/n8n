import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { CREDENTIAL_NAME } from './constants';
import { idempotencyKey, runIndexOf } from './idempotency';
import { photonRequest } from './transport';
import type { Platform, PhotonResource } from './types';

// ---------------------------------------------------------------------------
// Handles
// ---------------------------------------------------------------------------

/**
 * Thrown by `normalizeHandle` and `parseHandleList`, which have no node to attach a
 * NodeOperationError to. `resolveSpace` turns it into a NodeOperationError; callers that use
 * `normalizeHandle` directly should do the same (see `toNodeOperationError`).
 */
export class InvalidHandleError extends Error {
	constructor(
		message: string,
		readonly description?: string,
	) {
		super(message);
		this.name = 'InvalidHandleError';
	}
}

/** Wraps an InvalidHandleError in a NodeOperationError for the item; rethrows anything else. */
export function toNodeOperationError(
	ctx: IExecuteFunctions,
	error: unknown,
	itemIndex: number,
): unknown {
	if (error instanceof InvalidHandleError) {
		return new NodeOperationError(ctx.getNode(), error.message, {
			itemIndex,
			description: error.description,
		});
	}
	return error;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164_PATTERN = /^\+[1-9]\d{6,14}$/;
const PHONE_PUNCTUATION = /[\s\-.()\u2010-\u2015\u2212]/g;
/** Invisible direction marks that phone apps add around copied numbers. */
const INVISIBLE_MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
/**
 * A national trunk prefix written after the country code: "+44 (0)7700 900123". Italy, San Marino
 * and Vatican City (+39, +378, +379) keep the 0 in international numbers, so it stays there.
 */
const TRUNK_PREFIX =
	/^\(?(\+(?!39\b|378\b|379\b)\d{1,3})\)?[\s\-.\u2010-\u2015\u2212]*\(\s*0\s*\)/;

/**
 * Normalizes a phone number to E.164 (default country US when no `+`) or lowercases an email.
 * Telegram handles pass through unchanged. Throws InvalidHandleError on invalid input.
 * - Invisible direction marks are removed, and a "(0)" trunk prefix after the country code
 *   ("+44 (0)7700 900123") is dropped.
 * - Spaces, dashes (including Unicode dashes), dots and parentheses are removed.
 * - 10 digits → `+1` + digits; 11 digits starting with 1 → `+` + digits (iMessage and SMS).
 * - WhatsApp is used worldwide, so its numbers must carry a `+` and country code: a 10-digit
 *   number is as likely to be Indian as American.
 * - Emails are accepted for iMessage only.
 */
export function normalizeHandle(platform: Platform, raw: string): string {
	const value = String(raw ?? '')
		.replace(INVISIBLE_MARKS, '')
		.trim()
		.replace(TRUNK_PREFIX, '$1');
	if (platform === 'telegram') {
		if (value === '') throw new InvalidHandleError('The recipient is empty.');
		return value;
	}
	if (value === '') throw new InvalidHandleError('The recipient is empty.');

	if (value.includes('@')) {
		if (platform !== 'imessage') {
			throw new InvalidHandleError(
				`"${value}" is an email address. Email addresses only work with iMessage.`,
				'Use a phone number with the country code, for example +14155550123.',
			);
		}
		if (!EMAIL_PATTERN.test(value)) {
			throw new InvalidHandleError(`"${value}" is not a valid email address.`);
		}
		return value.toLowerCase();
	}

	const compact = value.replace(PHONE_PUNCTUATION, '');
	if (/[a-z]/i.test(compact)) {
		throw new InvalidHandleError(
			`"${value}" is not a valid phone number.`,
			'Phone numbers can only contain digits, with an optional + and country code, for example +14155550123.',
		);
	}
	let e164: string;
	if (compact.startsWith('+')) {
		e164 = compact;
	} else if (platform === 'whatsapp_business') {
		throw new InvalidHandleError(
			`"${value}" has no country code. WhatsApp numbers need one.`,
			'Start the number with + and the country code, for example +14155550123 (US) or +447700900123 (UK).',
		);
	} else if (/^\d{10}$/.test(compact)) {
		e164 = `+1${compact}`;
	} else if (/^1\d{10}$/.test(compact)) {
		e164 = `+${compact}`;
	} else {
		throw new InvalidHandleError(
			`"${value}" is not a valid phone number.`,
			'Add the country code with a +, for example +447700900123. Numbers without one are read as US numbers and need 10 digits.',
		);
	}
	if (!E164_PATTERN.test(e164)) {
		throw new InvalidHandleError(
			`"${value}" is not a valid phone number.`,
			'Use the international format with a + and country code, for example +14155550123.',
		);
	}
	return e164;
}

/** Splits the group "To" field on commas, semicolons and newlines. Empty entries are dropped. */
export function parseHandleList(raw: string | string[]): string[] {
	const values = Array.isArray(raw) ? raw : [raw];
	return values
		.flatMap((value) => String(value ?? '').split(/[,;\r\n]+/))
		.map((value) => value.trim())
		.filter((value) => value !== '');
}

// ---------------------------------------------------------------------------
// North American numbers (SMS country rules)
// ---------------------------------------------------------------------------

/** Canadian NANP area codes (geographic and Canadian non-geographic). */
const CANADA_AREA_CODES = new Set(
	(
		'204 226 236 249 250 257 263 289 306 343 354 365 367 368 382 387 403 416 418 428 431 437 ' +
		'438 450 460 468 474 506 514 519 537 548 579 581 584 587 600 604 613 622 633 639 644 647 ' +
		'655 672 677 683 688 705 709 742 753 778 780 782 807 819 825 867 873 879 902 905 942'
	).split(' '),
);

/** Other NANP countries (Caribbean, Bermuda). US territories (PR, USVI, Guam, ...) count as US. */
const OTHER_NANP_AREA_CODES = new Set(
	'242 246 264 268 284 345 441 473 649 658 664 721 758 767 784 809 829 849 868 869 876'.split(' '),
);

/** Country of an E.164 number for the SMS rules: US, CA, or other. */
export function smsCountry(e164: string): 'US' | 'CA' | 'other' {
	const match = /^\+1([2-9]\d{2})[2-9]\d{6}$/.exec(e164);
	if (!match) return 'other';
	const areaCode = match[1];
	if (CANADA_AREA_CODES.has(areaCode)) return 'CA';
	if (OTHER_NANP_AREA_CODES.has(areaCode)) return 'other';
	return 'US';
}

// ---------------------------------------------------------------------------
// Participant limits
// ---------------------------------------------------------------------------

/**
 * Recipients per space, not counting the sending line. From CreateOrGetSpaceRequest:
 * iMessage 2-1000 participants, WhatsApp exactly 2, SMS 2-9 (group MMS: 8 recipients plus the
 * sender). Telegram spaces cannot be created through the API.
 */
export const RECIPIENT_LIMITS: Record<
	Exclude<Platform, 'telegram'>,
	{ min: number; max: number }
> = {
	imessage: { min: 1, max: 999 },
	whatsapp_business: { min: 1, max: 1 },
	sms: { min: 1, max: 8 },
};

/**
 * Normalizes and de-duplicates recipients and checks the platform's participant limits and SMS
 * country rules, without calling the API. Throws a NodeOperationError for the item.
 */
export function assertRecipients(
	ctx: IExecuteFunctions,
	platform: Platform,
	handles: string[],
	itemIndex: number,
): string[] {
	try {
		const unique = [...new Set(handles.map((handle) => normalizeHandle(platform, handle)))];
		checkRecipients(platform, unique);
		return unique;
	} catch (error) {
		throw toNodeOperationError(ctx, error, itemIndex);
	}
}

function checkRecipients(platform: Platform, handles: string[]): void {
	if (platform === 'telegram') {
		throw new InvalidHandleError(
			'Telegram bots cannot start new chats.',
			'A Telegram bot can only reply in a private chat that someone started with it. Reply to a received message (use its space ID) instead of sending to a handle.',
		);
	}
	const limits = RECIPIENT_LIMITS[platform];
	if (handles.length < limits.min) {
		throw new InvalidHandleError('Add at least one recipient.');
	}
	if (handles.length > limits.max) {
		if (platform === 'whatsapp_business') {
			throw new InvalidHandleError(
				'WhatsApp messages can go to one person at a time.',
				'WhatsApp Business does not support group messages. Send one message per recipient.',
			);
		}
		if (platform === 'sms') {
			throw new InvalidHandleError(
				'Group MMS can include at most 8 people.',
				`This message has ${handles.length} recipients. Split them into smaller groups.`,
			);
		}
		throw new InvalidHandleError(
			`An iMessage group can include at most ${limits.max} people.`,
			`This message has ${handles.length} recipients.`,
		);
	}
	if (platform === 'sms') {
		if (handles.length === 1) {
			if (smsCountry(handles[0]) !== 'US') {
				throw new InvalidHandleError(
					'SMS can only be sent to US mobile numbers.',
					`${handles[0]} is not a US number.`,
				);
			}
		} else {
			const outside = handles.filter((handle) => smsCountry(handle) === 'other');
			if (outside.length > 0) {
				throw new InvalidHandleError(
					'Group MMS can only include US and Canadian mobile numbers.',
					`Not supported: ${outside.join(', ')}.`,
				);
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Per-execution cache
// ---------------------------------------------------------------------------

interface ExecutionCache {
	senders: Map<string, Promise<{ senderId: string; handle: string }>>;
	users: Map<string, Promise<string>>;
	spaces: Map<string, Promise<{ spaceId: string; participantIds: string[] }>>;
	/** Space ID → the project's line in it (see agentOfSpace). */
	agents: Map<string, Promise<{ senderId: string; handle: string }>>;
	/** User ID → GET /users/{id}. */
	userRecords: Map<string, Promise<IDataObject>>;
}

/**
 * Lookups are cached per execution so that many items to the same contact make one users/spaces
 * call. Entries are keyed by execution ID; when a new execution starts, older executions are
 * dropped. A few recent executions are kept so that executions running concurrently in the same
 * process do not keep clearing each other's cache.
 */
const executionCaches = new Map<string, ExecutionCache>();
const MAX_CACHED_EXECUTIONS = 4;

function executionCache(ctx: IExecuteFunctions): ExecutionCache {
	// Per execution and credential: nodes using credentials for different Photon APIs (a Custom
	// API URL) must not share user or conversation lookups.
	const credentialId = ctx.getNode().credentials?.[CREDENTIAL_NAME]?.id ?? '';
	const executionId = `${ctx.getExecutionId() ?? ''}|${credentialId}`;
	let cache = executionCaches.get(executionId);
	if (!cache) {
		cache = {
			senders: new Map(),
			users: new Map(),
			spaces: new Map(),
			agents: new Map(),
			userRecords: new Map(),
		};
		executionCaches.set(executionId, cache);
		while (executionCaches.size > MAX_CACHED_EXECUTIONS) {
			const oldest = executionCaches.keys().next().value as string;
			executionCaches.delete(oldest);
		}
	}
	return cache;
}

/** Clears every cached lookup. For tests. */
export function clearRecipientCache(): void {
	executionCaches.clear();
}

/** Shares one in-flight lookup per key; a failed lookup is not cached. */
function cached<T>(map: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
	const existing = map.get(key);
	if (existing) return existing;
	const promise = load();
	map.set(key, promise);
	promise.catch(() => {
		if (map.get(key) === promise) map.delete(key);
	});
	return promise;
}

// ---------------------------------------------------------------------------
// Sender
// ---------------------------------------------------------------------------

/** The handle POST /users needs for a line: its phone number (iMessage, SMS, WhatsApp Business). */
export function lineHandle(resource: Pick<PhotonResource, 'detail'>): string | undefined {
	const phoneNumber = resource.detail?.phoneNumber;
	return typeof phoneNumber === 'string' && phoneNumber !== '' ? phoneNumber : undefined;
}

function userDetails(user: IDataObject): IDataObject {
	return user.details && typeof user.details === 'object' ? (user.details as IDataObject) : {};
}

/** GET /users/{id}, cached per execution. */
export async function getUser(
	ctx: IExecuteFunctions,
	projectId: string,
	userId: string,
): Promise<IDataObject> {
	return await cached(executionCache(ctx).userRecords, `${projectId}|${userId}`, async () => {
		const user = await photonRequest<IDataObject>(ctx, {
			method: 'GET',
			path: `/v1/projects/${encodeURIComponent(projectId)}/users/${encodeURIComponent(userId)}`,
		});
		return user ?? {};
	});
}

/**
 * Resolves the agent user that sends from a line (resource), for `senderId`.
 *
 * - iMessage, SMS, WhatsApp Business: POST /users `{platform, handle: <line phone number>}`.
 *   For a number the project's line owns, the API classifies the user as `kind: "agent"` with
 *   `details.resourceId` = the line (shared iMessage lines: `details.type: "shared"`, no
 *   resourceId). The phone number comes from `options.handle` or the resource's `detail.phoneNumber`
 *   (GET /platforms/resources/{id}).
 * - Telegram: POST /users is unavailable (422 OPERATION_UNAVAILABLE) and the bot's user handle
 *   (its numeric bot ID) is not public. The bot user is found among the participants of the chat
 *   being replied to, so `options.spaceId` is required.
 *
 * Cached per execution.
 */
export async function resolveSender(
	ctx: IExecuteFunctions,
	projectId: string,
	platform: Platform,
	resourceId: string,
	options: { handle?: string; spaceId?: string; itemIndex?: number } = {},
): Promise<{ senderId: string; handle: string }> {
	const cache = executionCache(ctx);
	const itemIndex = options.itemIndex;
	const fail = (message: string, description?: string) =>
		new NodeOperationError(ctx.getNode(), message, { itemIndex, description });

	if (platform === 'telegram') {
		const spaceId = options.spaceId;
		if (!spaceId) {
			throw fail(
				'Telegram bots can only reply to an existing chat.',
				'Pass the space ID of a received Telegram message.',
			);
		}
		// Keyed by chat too: the bot has to be checked against every chat it replies in.
		return await cached(cache.senders, `${projectId}|telegram|${resourceId}|${spaceId}`, async () => {
			const space = await photonRequest<IDataObject>(ctx, {
				method: 'GET',
				path: `/v1/projects/${encodeURIComponent(projectId)}/spaces/${encodeURIComponent(spaceId)}`,
			});
			const participantIds = Array.isArray(space?.participantIds)
				? (space.participantIds as string[])
				: [];
			for (const userId of participantIds) {
				const user = await getUser(ctx, projectId, userId);
				if (user?.kind === 'agent' && userDetails(user).resourceId === resourceId) {
					return { senderId: String(user.id), handle: String(user.handle ?? '') };
				}
			}
			throw fail(
				'This Telegram chat is not with the selected bot.',
				'Choose the bot that received the message you are replying to.',
			);
		});
	}

	return await cached(cache.senders, `${projectId}|${platform}|${resourceId}|${options.handle ?? ''}`, async () => {
		let handle = options.handle;
		if (!handle) {
			const resource = await photonRequest<PhotonResource>(ctx, {
				method: 'GET',
				path: `/v1/projects/${encodeURIComponent(projectId)}/platforms/resources/${encodeURIComponent(resourceId)}`,
			});
			if (resource?.state && resource.state !== 'active') {
				throw fail(
					'The selected line is not active.',
					'Choose another line, or check its status in the Photon Dashboard.',
				);
			}
			if (Array.isArray(resource?.abilities) && !resource.abilities.includes(platform)) {
				throw fail('The selected line cannot send on this channel.', 'Choose another line.');
			}
			handle = resource ? lineHandle(resource) : undefined;
			if (!handle) {
				throw fail('Could not find the phone number of the selected line.');
			}
		}

		const user = await photonRequest<IDataObject>(ctx, {
			method: 'POST',
			path: `/v1/projects/${encodeURIComponent(projectId)}/users`,
			body: { platform, handle },
		});
		const details = userDetails(user ?? {});
		if (user?.kind !== 'agent' || typeof user.id !== 'string') {
			throw fail(
				'Photon does not recognize the selected line as a sender for this project.',
				'Check that the line is assigned to this project in the Photon Dashboard.',
			);
		}
		if (
			details.managedBy !== undefined ||
			(details.resourceId && details.resourceId !== resourceId)
		) {
			throw fail(
				'The selected line belongs to another project.',
				'Choose a line from this project.',
			);
		}
		return { senderId: user.id, handle: String(user.handle ?? handle) };
	});
}

/**
 * The project's own line in a conversation, used as sender or perspective.
 * - A dedicated line of this project exposes `details.resourceId`; it wins.
 * - Lines of other projects carry `details.managedBy` and are skipped.
 * - Shared lines expose neither (`details.type: "shared"`), so one is used only when the
 *   conversation has no dedicated line of this project.
 * Cached per execution.
 */
export async function agentOfSpace(
	ctx: IExecuteFunctions,
	projectId: string,
	space: { id: string; participantIds?: string[] },
	itemIndex?: number,
): Promise<{ senderId: string; handle: string }> {
	const cache = executionCache(ctx);
	return await cached(cache.agents, `${projectId}|${space.id}`, async () => {
		let shared: { senderId: string; handle: string } | undefined;
		for (const userId of space.participantIds ?? []) {
			const user = await getUser(ctx, projectId, userId);
			if (user?.kind !== 'agent' || typeof user.id !== 'string') continue;
			const details = userDetails(user);
			if (details.managedBy !== undefined && details.managedBy !== null && details.managedBy !== '') {
				continue;
			}
			const agent = { senderId: user.id, handle: String(user.handle ?? '') };
			if (typeof details.resourceId === 'string' && details.resourceId !== '') return agent;
			shared ??= agent;
		}
		if (shared) return shared;
		throw new NodeOperationError(
			ctx.getNode(),
			"This conversation has no line from your project, so it can't be replied to.",
			{ itemIndex },
		);
	});
}

/**
 * The line `resourceId` (From) among a conversation's participants, for a reply with an explicit
 * From. Only reads the participants, so nothing is created when From is wrong. When the line is not
 * in the conversation, the error names the conversation's own line instead of leaving it to the
 * API's vague "can't send messages to this conversation".
 */
export async function lineInSpace(
	ctx: IExecuteFunctions,
	projectId: string,
	space: { id: string; platform?: string; participantIds?: string[] },
	resourceId: string,
	itemIndex?: number,
): Promise<{ senderId: string; handle: string }> {
	for (const userId of space.participantIds ?? []) {
		const user = await getUser(ctx, projectId, userId);
		if (
			user?.kind === 'agent' &&
			typeof user.id === 'string' &&
			userDetails(user).resourceId === resourceId
		) {
			return { senderId: user.id, handle: String(user.handle ?? '') };
		}
	}
	if (space.platform === 'telegram') {
		throw new NodeOperationError(ctx.getNode(), 'This Telegram chat is not with the selected bot.', {
			itemIndex,
			description:
				'Choose the bot that received the message you are replying to, or set "From" to "Line in the Conversation (Automatic)".',
		});
	}
	let line: string | undefined;
	try {
		line = (await agentOfSpace(ctx, projectId, space, itemIndex)).handle || undefined;
	} catch {
		line = undefined;
	}
	if (line) {
		throw new NodeOperationError(
			ctx.getNode(),
			`This conversation is with your line ${line}, not the line in "From".`,
			{ itemIndex, description: `Set "From" to "Line in the Conversation (Automatic)" to reply from ${line}, or pick ${line}.` },
		);
	}
	throw new NodeOperationError(ctx.getNode(), 'The line in "From" is not part of this conversation.', {
		itemIndex,
		description: 'Set "From" to "Line in the Conversation (Automatic)" to reply from the line in the conversation.',
	});
}

/**
 * Handles of the people in a conversation, other than `exceptUserId` (the sending line) and other
 * lines, for the Send output's `to`. Lookups are cached per execution, and usually already made
 * while finding the line. Larger groups give undefined rather than being looked up one person at a
 * time.
 */
export async function otherParticipantHandles(
	ctx: IExecuteFunctions,
	projectId: string,
	space: { participantIds?: string[] },
	exceptUserId: string,
	max = 10,
): Promise<string[] | undefined> {
	const others = (space.participantIds ?? []).filter((userId) => userId !== exceptUserId);
	if (others.length === 0 || others.length > max) return undefined;
	const handles: string[] = [];
	for (const userId of others) {
		const user = await getUser(ctx, projectId, userId);
		if (user.kind === 'agent') continue;
		if (typeof user.handle !== 'string' || user.handle === '') return undefined;
		handles.push(user.handle);
	}
	return handles;
}

// ---------------------------------------------------------------------------
// Space
// ---------------------------------------------------------------------------

/**
 * Handles → users (POST /users) → space (POST /spaces with the sender plus the users), idempotent.
 * Handles are normalized and de-duplicated, and the platform's participant limits and SMS country
 * rules are checked first. The sender is the first participant (iMessage uses it as the creator).
 * Cached per execution.
 */
export async function resolveSpace(
	ctx: IExecuteFunctions,
	args: {
		projectId: string;
		platform: Platform;
		senderId: string;
		handles: string[];
		itemIndex: number;
		operation: string;
		/** The sending line's own handle, so it can be refused as a recipient. */
		senderHandle?: string;
	},
): Promise<{ spaceId: string; participantIds: string[] }> {
	const { projectId, platform, senderId, itemIndex } = args;
	const cache = executionCache(ctx);

	let handles: string[];
	try {
		handles = [...new Set(args.handles.map((handle) => normalizeHandle(platform, handle)))];
		if (args.senderHandle !== undefined) {
			const own = normalizeHandle(platform, args.senderHandle);
			if (handles.includes(own)) {
				throw new InvalidHandleError(
					`${own} is the line this message is sent from.`,
					'Remove it from the recipients.',
				);
			}
		}
		checkRecipients(platform, handles);
	} catch (error) {
		throw toNodeOperationError(ctx, error, itemIndex);
	}

	const userIds: string[] = [];
	for (const handle of handles) {
		const userId = await cached(cache.users, `${projectId}|${platform}|${handle}`, async () => {
			const user = await photonRequest<IDataObject>(ctx, {
				method: 'POST',
				path: `/v1/projects/${encodeURIComponent(projectId)}/users`,
				body: { platform, handle },
			});
			if (!user || typeof user.id !== 'string') {
				throw new NodeOperationError(ctx.getNode(), `Photon did not return a user for ${handle}.`, {
					itemIndex,
				});
			}
			return user.id;
		});
		if (userId === senderId) {
			throw new NodeOperationError(
				ctx.getNode(),
				`${handle} is the line this message is sent from.`,
				{ itemIndex, description: 'Remove it from the recipients.' },
			);
		}
		if (!userIds.includes(userId)) userIds.push(userId);
	}

	const participantIds = [senderId, ...userIds];
	const spaceKey = `${projectId}|${platform}|${senderId}|${[...userIds].sort().join(',')}`;
	return await cached(cache.spaces, spaceKey, async () => {
		const space = await photonRequest<IDataObject>(ctx, {
			method: 'POST',
			path: `/v1/projects/${encodeURIComponent(projectId)}/spaces`,
			body: { platform, participantIds },
			idempotencyKey: idempotencyKey({
				executionId: ctx.getExecutionId(),
				nodeId: ctx.getNode().id,
				itemIndex,
				runIndex: runIndexOf(ctx, itemIndex),
				operation: args.operation,
				step: 'space',
			}),
		});
		if (!space || typeof space.id !== 'string') {
			throw new NodeOperationError(ctx.getNode(), 'Photon did not return a conversation.', {
				itemIndex,
			});
		}
		return {
			spaceId: space.id,
			participantIds: Array.isArray(space.participantIds)
				? (space.participantIds as string[])
				: participantIds,
		};
	});
}
