import { NodeOperationError } from 'n8n-workflow';
import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { uploadBinary } from '../attachments';
import { asNodeError } from '../errors';
import { channelFor, type ChannelDefinition } from '../channels';
import { content, buildSendBody } from '../content';
import { itemIdempotencyKey } from '../idempotency';
import { assertSendLimits } from '../limits';
import { SHARED_LINE } from '../pickers';
import {
	agentOfSpace,
	normalizeHandle,
	parseHandleList,
	resolveSender,
	resolveSpace,
	toNodeOperationError,
} from '../recipients';
import { photonPaginate, photonRequest, type PageFilter } from '../transport';
import type { PhotonMessage, Platform } from '../types';

interface SpaceInfo {
	id: string;
	platform: Platform;
	participantIds: string[];
}

/**
 * Runs an action node built for `channels`. With several channels (Messaging (Photon)) the
 * channel comes from the `channel` parameter, or from the conversation when replying.
 */
export async function executeAction(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
): Promise<INodeExecutionData[][]> {
	const items = ctx.getInputData();
	const out: INodeExecutionData[] = [];

	for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
		try {
			const resource = ctx.getNodeParameter('resource', itemIndex) as string;
			const operation = ctx.getNodeParameter('operation', itemIndex) as string;
			const projectId = ctx.getNodeParameter('project', itemIndex) as string;
			const key = `${resource}.${operation}`;

			let result: IDataObject | IDataObject[];
			switch (key) {
				case 'message.send':
					result = await sendMessage(ctx, channels, projectId, itemIndex);
					break;
				case 'message.get':
					result = await getMessage(ctx, channels, projectId, itemIndex);
					break;
				case 'message.getAll':
					result = await listMessages(ctx, channels, projectId, itemIndex);
					break;
				case 'message.markRead':
					result = await markRead(ctx, projectId, itemIndex);
					break;
				case 'message.edit':
				case 'message.delete':
					result = await editOrDelete(ctx, channels, operation, projectId, itemIndex);
					break;
				case 'contact.add':
				case 'contact.remove':
					result = await changeContact(ctx, channels, operation, projectId, itemIndex);
					break;
				case 'conversation.typing':
					result = await setTyping(ctx, channels, projectId, itemIndex);
					break;
				default:
					throw new NodeOperationError(ctx.getNode(), `Unsupported operation "${key}"`, {
						itemIndex,
					});
			}

			const rows = Array.isArray(result) ? result : [result];
			for (const json of rows) out.push({ json, pairedItem: { item: itemIndex } });
		} catch (error) {
			if (ctx.continueOnFail()) {
				out.push({ json: { error: (error as Error).message }, pairedItem: { item: itemIndex } });
				continue;
			}
			throw asNodeError(ctx.getNode(), error, itemIndex);
		}
	}
	return [out];
}

// ── Send ──────────────────────────────────────────────────────────────────────

async function sendMessage(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	projectId: string,
	itemIndex: number,
): Promise<IDataObject> {
	const sendTo = ctx.getNodeParameter('sendTo', itemIndex) as 'contact' | 'group' | 'conversation';
	const from = ctx.getNodeParameter('from', itemIndex, '') as string;
	const options = ctx.getNodeParameter('options', itemIndex, {}) as IDataObject;

	let channel: ChannelDefinition;
	let spaceId: string;
	let senderId: string;
	let fromHandle: string | undefined;
	let toHandles: string[] = [];

	if (sendTo === 'conversation') {
		const conversationId = requireString(ctx, 'conversationId', itemIndex);
		const space = await getSpace(ctx, projectId, conversationId);
		channel = pickChannel(ctx, channels, space.platform, itemIndex);
		spaceId = space.id;
		if (from && from !== SHARED_LINE) {
			({ senderId, handle: fromHandle } = await resolveSender(ctx, projectId, channel.platform, from, {
				spaceId: space.id,
				itemIndex,
			}));
		} else {
			({ senderId, handle: fromHandle } = await agentOfSpace(ctx, projectId, space, itemIndex));
		}
	} else {
		channel = pickChannel(ctx, channels, selectedPlatform(ctx, channels, itemIndex), itemIndex);
		if (channel.startsConversations === false) {
			throw new NodeOperationError(
				ctx.getNode(),
				channel.replyOnlyMessage ??
					`${channel.displayName} can only reply in existing conversations.`,
				{
					itemIndex,
					description:
						'Set "Send To" to "This Conversation" and reply to a message your trigger received.',
				},
			);
		}
		if (!from) {
			throw new NodeOperationError(ctx.getNode(), 'Choose a line to send from in "From".', {
				itemIndex,
			});
		}
		const raw =
			sendTo === 'group'
				? parseHandleList(ctx.getNodeParameter('recipients', itemIndex) as string)
				: [ctx.getNodeParameter('to', itemIndex) as string];
		if (sendTo === 'group' && !channel.groups) {
			throw new NodeOperationError(
				ctx.getNode(),
				`${channel.displayName} can't send to groups from n8n.`,
				{ itemIndex },
			);
		}
		try {
			toHandles = raw.map((handle) => normalizeHandle(channel.platform, handle));
		} catch (error) {
			throw toNodeOperationError(ctx, error, itemIndex);
		}
		if (from === SHARED_LINE) {
			if (sendTo === 'group' || toHandles.length !== 1) {
				throw new NodeOperationError(ctx.getNode(), "Shared lines can't send to groups.", {
					itemIndex,
					description: 'Get a dedicated line to send to groups.',
				});
			}
			const line = await sharedLineFor(ctx, channel, projectId, toHandles[0], itemIndex);
			({ senderId, handle: fromHandle } = await resolveSender(ctx, projectId, channel.platform, SHARED_LINE, {
				handle: line,
				itemIndex,
			}));
		} else {
			({ senderId, handle: fromHandle } = await resolveSender(ctx, projectId, channel.platform, from, {
				itemIndex,
			}));
		}
		({ spaceId } = await resolveSpace(ctx, {
			projectId,
			platform: channel.platform,
			senderId,
			handles: toHandles,
			itemIndex,
			operation: 'message.send',
		}));
	}

	const replyToMessageId = (options.replyToMessageId as string) || undefined;
	if (replyToMessageId && channel.replyTo === false) {
		throw new NodeOperationError(
			ctx.getNode(),
			`${channel.displayName} messages can't be sent as a reply to another message.`,
			{ itemIndex, description: 'Remove "Reply to Message ID" from the options and send again.' },
		);
	}

	const kind = ctx.getNodeParameter('contentKind', itemIndex) as string;
	if (!channel.contentKinds.includes(kind as never)) {
		throw new NodeOperationError(
			ctx.getNode(),
			`${channel.displayName} can't send this kind of content.`,
			{ itemIndex },
		);
	}
	const caption = channel.captions ? (ctx.getNodeParameter('caption', itemIndex, '') as string) : '';
	const sendAsFile = channel.platform === 'telegram' && options.telegramSendAsFile === true;
	const binaryProperties =
		kind === 'album'
			? (ctx.getNodeParameter('albumBinaryProperties', itemIndex) as string)
					.split(',')
					.map((name) => name.trim())
					.filter(Boolean)
			: kind === 'file' || kind === 'voice'
				? [ctx.getNodeParameter('binaryProperty', itemIndex) as string]
				: [];
	await assertSendLimits(ctx, channel, { itemIndex, kind, caption, binaryProperties, sendAsFile });
	const upload = async (binaryProperty: string, index: number) =>
		await uploadBinary(ctx, {
			projectId,
			itemIndex,
			binaryProperty,
			idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'message.send', `attachment:${index}`),
		});

	let body: IDataObject;
	if (kind === 'text') {
		const format = (options.textFormat as 'plain' | 'markdown' | undefined) ?? undefined;
		body = content.text(ctx.getNodeParameter('text', itemIndex) as string, format);
	} else if (kind === 'file') {
		const file = await upload(binaryProperties[0], 0);
		body = content.attachment(file.attachmentId, caption || undefined);
	} else if (kind === 'voice') {
		const file = await upload(binaryProperties[0], 0);
		body = content.voice(file.attachmentId);
	} else {
		const parts: IDataObject[] = [];
		for (const [index, name] of binaryProperties.entries()) {
			const file = await upload(name, index);
			parts.push(content.attachment(file.attachmentId, index === 0 ? caption || undefined : undefined));
		}
		body = content.group(parts);
	}

	const request = buildSendBody({
		spaceId,
		senderId,
		content: body,
		parentMessageId: replyToMessageId,
		telegram: sendAsFile ? { sendAs: 'file' } : undefined,
	});
	const sent = await photonRequest<PhotonMessage>(ctx, {
		method: 'POST',
		path: `/v1/projects/${encodeURIComponent(projectId)}/messages`,
		body: request,
		platform: channel.platform,
		idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'message.send', 'send'),
	});

	return {
		messageId: sent.id,
		conversationId: spaceId,
		channel: channel.platform,
		from: fromHandle,
		to: toHandles.length ? toHandles : undefined,
		status: sent.status === 'dispatched' ? 'sent' : sent.status,
		sentAt: sent.createdAt,
	};
}

// ── Messages by ID ────────────────────────────────────────────────────────────

async function getMessage(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	projectId: string,
	itemIndex: number,
) {
	const message = await getOwnChannelMessage(ctx, channels, projectId, itemIndex);
	return simplifyMessage(message);
}

/**
 * GET a message by the `messageId` parameter. A single-channel node refuses a message from
 * another channel, and words API errors for its channel; Messaging (Photon) takes any channel.
 */
async function getOwnChannelMessage(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	projectId: string,
	itemIndex: number,
): Promise<PhotonMessage> {
	const messageId = requireString(ctx, 'messageId', itemIndex);
	const only = channels.length === 1 ? channels[0] : undefined;
	const message = await photonRequest<PhotonMessage>(ctx, {
		method: 'GET',
		path: `/v1/projects/${encodeURIComponent(projectId)}/messages/${encodeURIComponent(messageId)}`,
		platform: only?.platform,
	});
	assertOwnChannel(ctx, only, 'message', message.platform, itemIndex);
	return message;
}

/** Refuses a message or conversation from another channel on a single-channel node. */
function assertOwnChannel(
	ctx: IExecuteFunctions,
	only: ChannelDefinition | undefined,
	what: 'message' | 'conversation',
	platform: string | undefined,
	itemIndex: number,
): void {
	if (!only || !platform || platform === only.platform) return;
	const other = channelFor(platform)?.displayName ?? platform;
	throw new NodeOperationError(
		ctx.getNode(),
		`This ${what} is on ${other}, not ${only.displayName}.`,
		{
			itemIndex,
			description: `Use the ID of a ${only.displayName} ${what}, or the ${other} node.`,
		},
	);
}

async function listMessages(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	projectId: string,
	itemIndex: number,
) {
	const returnAll = ctx.getNodeParameter('returnAll', itemIndex) as boolean;
	const limit = returnAll ? undefined : (ctx.getNodeParameter('limit', itemIndex) as number);
	const filters = ctx.getNodeParameter('filters', itemIndex, {}) as IDataObject;
	const qs: IDataObject = { orderBy: 'created_at', order: 'desc' };
	if (filters.direction) qs.direction = filters.direction;
	if (limit) qs.pageSize = Math.min(limit, 100);
	const createdSince = filters.createdSince
		? new Date(filters.createdSince as string).toISOString()
		: undefined;

	const conversationId = String(filters.conversationId ?? '').trim();
	let paging: PageFilter<PhotonMessage> | undefined;
	if (conversationId) {
		// The API lists one conversation only from a participant's point of view, and then takes
		// no platform or time window: the project's line in it is the perspective, and Created
		// After is applied here.
		const space = await getSpace(ctx, projectId, conversationId);
		pickChannel(ctx, channels, space.platform, itemIndex);
		const { senderId } = await agentOfSpace(ctx, projectId, space, itemIndex);
		qs.spaceId = space.id;
		qs.perspectiveUserId = senderId;
		if (createdSince) {
			const since = Date.parse(createdSince);
			const isRecent = (message: PhotonMessage) => Date.parse(message.createdAt) >= since;
			// Newest first, so once a page ends before the bound, later pages are older still.
			paging = {
				keep: isRecent,
				done: (page) => page.length > 0 && !isRecent(page[page.length - 1]),
			};
		}
	} else {
		if (createdSince) qs.createdSince = createdSince;
		qs.platform = selectedPlatform(ctx, channels, itemIndex);
	}

	const messages = await photonPaginate<PhotonMessage>(
		ctx,
		{ method: 'GET', path: `/v1/projects/${encodeURIComponent(projectId)}/messages`, qs },
		'items',
		limit,
		paging,
	);
	return messages.map(simplifyMessage);
}

async function markRead(ctx: IExecuteFunctions, projectId: string, itemIndex: number) {
	const messageId = requireString(ctx, 'messageId', itemIndex);
	await photonRequest(ctx, {
		method: 'POST',
		path: `/v1/projects/${encodeURIComponent(projectId)}/messages/${encodeURIComponent(messageId)}/read`,
		idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'message.markRead'),
	});
	return { messageId, read: true };
}

/**
 * Edit and Delete are sent as messages (`message.update`, `message.delete`) that point at the
 * original. The API accepts them (202, status `dispatched`) before the channel applies them, so
 * the output reports that status, and the outcome arrives later as a Delivered or Failed event.
 */
async function editOrDelete(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	operation: string,
	projectId: string,
	itemIndex: number,
) {
	const original = await getOwnChannelMessage(ctx, channels, projectId, itemIndex);
	const messageId = requireString(ctx, 'messageId', itemIndex);
	const platform = original.platform as Platform;
	const senderId = original.sentBy?.id;
	if (!senderId || original.sentBy?.kind === 'human') {
		throw new NodeOperationError(ctx.getNode(), 'Only messages your project sent can be changed.', {
			itemIndex,
		});
	}
	let body: IDataObject;
	if (operation === 'edit') {
		const options = ctx.getNodeParameter('options', itemIndex, {}) as IDataObject;
		const format = (options.textFormat as 'plain' | 'markdown' | undefined) ?? undefined;
		body = content.textUpdate(ctx.getNodeParameter('text', itemIndex) as string, format);
	} else {
		body = content.messageDelete();
	}
	const sent = await photonRequest<PhotonMessage>(ctx, {
		method: 'POST',
		path: `/v1/projects/${encodeURIComponent(projectId)}/messages`,
		body: buildSendBody({
			spaceId: original.space.id,
			senderId,
			content: body,
			parentMessageId: messageId,
		}),
		platform,
		idempotencyKey: itemIdempotencyKey(ctx, itemIndex, `message.${operation}`),
	});
	return {
		messageId,
		conversationId: original.space.id,
		channel: original.platform,
		actionMessageId: sent.id,
		status: sent.status === 'dispatched' ? 'sent' : sent.status,
	};
}

// ── Contacts on shared lines ──────────────────────────────────────────────────

interface Assignment {
	assignmentId: string;
	assignedPhoneNumber?: string;
	handle: string;
	platform?: string;
	releasedAt?: string;
	optIn?: IDataObject;
}

async function changeContact(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	operation: string,
	projectId: string,
	itemIndex: number,
) {
	const channel = channels.find((candidate) => candidate.assignmentsSegment);
	if (!channel?.assignmentsSegment) {
		throw new NodeOperationError(ctx.getNode(), 'This channel has no shared lines.', { itemIndex });
	}
	const base = `/v1/projects/${encodeURIComponent(projectId)}/platforms/${channel.assignmentsSegment}/assignments`;
	let handle: string;
	try {
		handle = normalizeHandle(channel.platform, ctx.getNodeParameter('handle', itemIndex) as string);
	} catch (error) {
		throw toNodeOperationError(ctx, error, itemIndex);
	}

	if (operation === 'add') {
		const fields = ctx.getNodeParameter('contactFields', itemIndex, {}) as IDataObject;
		const body: IDataObject = { handle };
		for (const field of ['email', 'firstName', 'lastName']) {
			if (fields[field]) body[field] = fields[field];
		}
		const assignment = await photonRequest<Assignment>(ctx, {
			method: 'POST',
			path: base,
			body,
			idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'contact.add'),
		});
		return {
			contactId: assignment.assignmentId,
			handle: assignment.handle,
			lineNumber: assignment.assignedPhoneNumber,
			waitingForFirstText: (assignment.optIn?.state as string | undefined) !== 'received',
			instructions: assignment.assignedPhoneNumber
				? `Text ${assignment.assignedPhoneNumber} from ${assignment.handle} to start the conversation.`
				: undefined,
		};
	}

	const assignments = await photonPaginate<Assignment>(
		ctx,
		{ method: 'GET', path: base, qs: { pageSize: 100 } },
		'assignments',
	);
	const match = assignments.find((assignment) => assignment.handle === handle && !assignment.releasedAt);
	if (!match) {
		return { handle, removed: false, reason: 'This contact is not on your shared line.' };
	}
	await photonRequest(ctx, {
		method: 'DELETE',
		path: `${base}/${encodeURIComponent(match.assignmentId)}`,
	});
	return { handle, removed: true, contactId: match.assignmentId };
}

/** The shared line a contact is assigned to, from the assignments list. */
async function sharedLineFor(
	ctx: IExecuteFunctions,
	channel: ChannelDefinition,
	projectId: string,
	handle: string,
	itemIndex: number,
): Promise<string> {
	if (!channel.assignmentsSegment) {
		throw new NodeOperationError(ctx.getNode(), `${channel.displayName} has no shared lines.`, {
			itemIndex,
		});
	}
	const assignments = await photonPaginate<Assignment>(
		ctx,
		{
			method: 'GET',
			path: `/v1/projects/${encodeURIComponent(projectId)}/platforms/${channel.assignmentsSegment}/assignments`,
			qs: { pageSize: 100 },
		},
		'assignments',
	);
	const match = assignments.find((assignment) => assignment.handle === handle && !assignment.releasedAt);
	if (!match?.assignedPhoneNumber) {
		throw new NodeOperationError(ctx.getNode(), "This contact isn't added to your shared line yet.", {
			itemIndex,
			description: 'Add them with Contact > Add first, then ask them to text the line.',
		});
	}
	return match.assignedPhoneNumber;
}

// ── Typing ────────────────────────────────────────────────────────────────────

async function setTyping(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	projectId: string,
	itemIndex: number,
) {
	const conversationId = requireString(ctx, 'conversationId', itemIndex);
	const typing = ctx.getNodeParameter('typing', itemIndex) as boolean;
	const space = await getSpace(ctx, projectId, conversationId);
	assertOwnChannel(
		ctx,
		channels.length === 1 ? channels[0] : undefined,
		'conversation',
		space.platform,
		itemIndex,
	);
	const { senderId } = await agentOfSpace(ctx, projectId, space, itemIndex);
	await photonRequest(ctx, {
		method: 'POST',
		path: `/v1/projects/${encodeURIComponent(projectId)}/spaces/${encodeURIComponent(conversationId)}/typing`,
		body: { senderId, typing },
		platform: space.platform,
		idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'conversation.typing', String(typing)),
	});
	return { conversationId, typing };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function requireString(ctx: IExecuteFunctions, name: string, itemIndex: number): string {
	const value = String(ctx.getNodeParameter(name, itemIndex, '') ?? '').trim();
	if (!value) {
		throw new NodeOperationError(ctx.getNode(), `"${name}" is empty.`, { itemIndex });
	}
	return value;
}

function selectedPlatform(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	itemIndex: number,
): Platform {
	if (channels.length === 1) return channels[0].platform;
	return ctx.getNodeParameter('channel', itemIndex) as Platform;
}

function pickChannel(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	platform: string,
	itemIndex: number,
): ChannelDefinition {
	const channel = channels.find((candidate) => candidate.platform === platform);
	if (channel) return channel;
	const other = channelFor(platform)?.displayName ?? platform;
	throw new NodeOperationError(
		ctx.getNode(),
		`This conversation is on ${other}. Use the ${other} node or Messaging (Photon) to reply.`,
		{ itemIndex },
	);
}

async function getSpace(ctx: IExecuteFunctions, projectId: string, spaceId: string): Promise<SpaceInfo> {
	return await photonRequest<SpaceInfo>(ctx, {
		method: 'GET',
		path: `/v1/projects/${encodeURIComponent(projectId)}/spaces/${encodeURIComponent(spaceId)}`,
	});
}

function simplifyMessage(message: PhotonMessage): IDataObject {
	const body = message.content as IDataObject;
	return {
		messageId: message.id,
		conversationId: message.space?.id,
		channel: message.platform,
		status: message.status === 'dispatched' ? 'sent' : message.status,
		direction: message.status === 'received' ? 'received' : 'sent',
		from: message.sentBy?.handle,
		text: typeof body.text === 'string' ? body.text : undefined,
		contentType: body.type,
		replyToMessageId: message.parentMessageId,
		failureCode: message.failure?.code,
		createdAt: message.createdAt,
	};
}
