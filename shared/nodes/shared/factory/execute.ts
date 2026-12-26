import { NodeOperationError } from 'n8n-workflow';
import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { uploadBinary } from '../attachments';
import { asNodeError, problemCode, readHttpFailure } from '../errors';
import { ALL_CHANNELS, channelFor, type ChannelDefinition } from '../channels';
import { content, buildSendBody, updateContent } from '../content';
import { itemIdempotencyKey } from '../idempotency';
import { assertSendLimits } from '../limits';
import { SHARED_LINE, assertChannelHasLines } from '../pickers';
import {
	agentOfSpace,
	assertRecipients,
	getUser,
	lineInSpace,
	normalizeHandle,
	otherParticipantHandles,
	parseHandleList,
	resolveSender,
	resolveSpace,
	toNodeOperationError,
} from '../recipients';
import { photonPaginate, photonRequest, type PageFilter } from '../transport';
import { contentText, unwrapUpdate } from '../webhook/events';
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
					result = await markRead(ctx, channels, projectId, itemIndex);
					break;
				case 'message.edit':
				case 'message.delete':
					result = await editOrDelete(ctx, channels, operation, projectId, itemIndex);
					break;
				case 'contact.add':
				case 'contact.remove':
					result = await changeContact(ctx, channels, operation, projectId, itemIndex);
					break;
				case 'contact.find':
					result = await findContact(ctx, channels, projectId, itemIndex);
					break;
				case 'conversation.find':
					result = await findConversations(ctx, channels, projectId, itemIndex);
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

/**
 * The message text, refusing an empty or whitespace-only value before anything is sent. Photon
 * would reject it with a validation error that lists every content type it accepts.
 */
function requireMessageText(ctx: IExecuteFunctions, name: string, itemIndex: number): string {
	const value = ctx.getNodeParameter(name, itemIndex, '') as unknown;
	const text = typeof value === 'string' ? value : value == null ? '' : String(value);
	if (text.trim() === '') throw emptyMessageError(ctx, itemIndex);
	return text;
}

function emptyMessageError(ctx: IExecuteFunctions, itemIndex: number): NodeOperationError {
	return new NodeOperationError(ctx.getNode(), 'The message is empty.', {
		itemIndex,
		description:
			'The text resolved to an empty value for this item. If it comes from an expression, check that the field exists in the input, or filter out items without text first.',
	});
}

/** Meta's customer-service window for WhatsApp Business: 24 hours after the contact's last message. */
const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

async function sendMessage(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	projectId: string,
	itemIndex: number,
): Promise<IDataObject> {
	const sendTo = ctx.getNodeParameter('sendTo', itemIndex) as 'contact' | 'group' | 'conversation';
	const from = ctx.getNodeParameter('from', itemIndex, '') as string;
	const options = ctx.getNodeParameter('options', itemIndex, {}) as IDataObject;

	// 1. Where the message goes, from the parameters and reads only.
	let channel: ChannelDefinition;
	let space: SpaceInfo | undefined;
	let toHandles: string[] = [];
	if (sendTo === 'conversation') {
		const conversationId = requireString(ctx, 'conversationId', itemIndex);
		space = await getSpace(ctx, projectId, conversationId);
		channel = pickChannel(ctx, channels, space.platform, itemIndex);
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
			// A project without a line for this channel can't pick one: say so, as the From
			// dropdown does, instead of asking for a choice that doesn't exist.
			await assertChannelHasLines(ctx, channel, projectId, itemIndex);
			throw new NodeOperationError(ctx.getNode(), 'Choose a line to send from in "From".', {
				itemIndex,
			});
		}
		if (sendTo === 'group' && !channel.groups) {
			throw new NodeOperationError(
				ctx.getNode(),
				`${channel.displayName} can't send to groups from n8n.`,
				{ itemIndex },
			);
		}
		const raw =
			sendTo === 'group'
				? parseHandleList(ctx.getNodeParameter('recipients', itemIndex) as string)
				: [ctx.getNodeParameter('to', itemIndex) as string];
		// Normalized, de-duplicated and checked against the channel's recipient rules.
		toHandles = assertRecipients(ctx, channel.platform, raw, itemIndex);
		if (from === SHARED_LINE && (sendTo === 'group' || toHandles.length !== 1)) {
			throw new NodeOperationError(ctx.getNode(), "Shared lines can't send to groups.", {
				itemIndex,
				description: 'Get a dedicated line to send to groups.',
			});
		}
	}

	// 2. What the channel can carry, checked before anything is created or uploaded.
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
	const text = kind === 'text' ? requireMessageText(ctx, 'text', itemIndex) : '';
	// A custom idempotency key is checked here, before users, the conversation or files are
	// created, so an invalid key can't leave those behind. The send key covers every step.
	itemIdempotencyKey(ctx, itemIndex, 'message.send', 'send');
	if (kind === 'voice' && replyToMessageId && (channel.voiceReplyTo ?? channel.replyTo) === false) {
		throw new NodeOperationError(
			ctx.getNode(),
			`${channel.displayName} can't send a voice note as a reply to another message.`,
			{
				itemIndex,
				description: 'Remove "Reply to Message ID" from the options, or send the audio as Image or File.',
			},
		);
	}
	// Channels without captions get the caption as text: a text part before the file in the same
	// message where the channel takes one (SMS sends both as one MMS), otherwise a text message
	// right after the file.
	const caption = ctx.getNodeParameter('caption', itemIndex, '') as string;
	const textCaption =
		!channel.captions && (kind === 'file' || kind === 'album') && caption.trim() !== '';
	const captionPart = textCaption && channel.captionAsTextPart === true;
	const separateCaption = textCaption && !captionPart;
	const inlineCaption = channel.captions && caption.trim() !== '' ? caption : '';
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
	// Text Format applies to the text, to captions shown with the file (Telegram) and to a caption
	// sent as its own message (iMessage). An SMS caption is the MMS text part, sent as plain text.
	const format = (options.textFormat as 'plain' | 'markdown' | undefined) ?? undefined;
	await assertSendLimits(ctx, channel, {
		itemIndex,
		kind,
		// A Markdown caption shown with the file is limited by its visible text, which only the API
		// can measure (MESSAGE_TOO_LONG), so its raw length isn't checked here.
		caption:
			kind === 'voice'
				? caption
				: textCaption
					? caption
					: format === 'markdown'
						? ''
						: inlineCaption,
		binaryProperties,
		sendAsFile,
	});

	// 3. The sending line and the conversation.
	let spaceId: string;
	let senderId: string;
	let fromHandle: string | undefined;
	let to: string[] | undefined;
	if (space) {
		spaceId = space.id;
		if (from && from !== SHARED_LINE) {
			({ senderId, handle: fromHandle } = await lineInSpace(ctx, projectId, space, from, itemIndex));
		} else {
			({ senderId, handle: fromHandle } = await agentOfSpace(ctx, projectId, space, itemIndex));
		}
		if (channel.platform === 'whatsapp_business') {
			await assertWhatsAppWindow(ctx, projectId, space.id, senderId, itemIndex);
		}
		try {
			to = await otherParticipantHandles(ctx, projectId, space, senderId);
		} catch {
			to = undefined;
		}
	} else {
		if (from === SHARED_LINE) {
			const line = await sharedLineFor(ctx, channel, projectId, toHandles[0], itemIndex);
			({ senderId, handle: fromHandle } = await resolveSender(ctx, projectId, channel.platform, SHARED_LINE, {
				handle: line,
				itemIndex,
			}));
		} else {
			try {
				({ senderId, handle: fromHandle } = await resolveSender(ctx, projectId, channel.platform, from, {
					itemIndex,
				}));
			} catch (error) {
				// The selected line isn't in this project, e.g. a workflow copied from another
				// project. When this project has no line for the channel at all, say that instead.
				if (readHttpFailure(error).status === 404) {
					await assertChannelHasLines(ctx, channel, projectId, itemIndex);
				}
				throw asNodeError(ctx.getNode(), error, itemIndex);
			}
		}
		({ spaceId } = await resolveSpace(ctx, {
			projectId,
			platform: channel.platform,
			senderId,
			handles: toHandles,
			itemIndex,
			operation: 'message.send',
		}));
		to = toHandles;
	}

	// 4. Upload and send.
	const upload = async (binaryProperty: string, index: number) =>
		await uploadBinary(ctx, {
			projectId,
			itemIndex,
			binaryProperty,
			idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'message.send', `attachment:${index}`),
		});

	let body: IDataObject;
	if (kind === 'text') {
		body = content.text(text, format);
	} else if (kind === 'file') {
		const file = await upload(binaryProperties[0], 0);
		const attachment = content.attachment(file.attachmentId, inlineCaption || undefined, format);
		body = captionPart ? content.group([content.text(caption), attachment]) : attachment;
	} else if (kind === 'voice') {
		const file = await upload(binaryProperties[0], 0);
		body = content.voice(file.attachmentId);
	} else {
		const parts: IDataObject[] = [];
		for (const [index, name] of binaryProperties.entries()) {
			const file = await upload(name, index);
			parts.push(
				content.attachment(
					file.attachmentId,
					index === 0 ? inlineCaption || undefined : undefined,
					format,
				),
			);
		}
		body = content.group(captionPart ? [content.text(caption), ...parts] : parts);
	}

	const sent = await photonRequest<PhotonMessage>(ctx, {
		method: 'POST',
		path: `/v1/projects/${encodeURIComponent(projectId)}/messages`,
		body: buildSendBody({
			spaceId,
			senderId,
			content: body,
			parentMessageId: replyToMessageId,
			telegram: sendAsFile ? { sendAs: 'file' } : undefined,
		}),
		platform: channel.platform,
		idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'message.send', 'send'),
	});

	const result: IDataObject = {
		messageId: sent.id,
		conversationId: spaceId,
		channel: channel.platform,
		from: fromHandle,
		to: to?.length ? to : undefined,
		status: sent.status === 'dispatched' ? 'sent' : sent.status,
		sentAt: sent.createdAt,
	};

	if (separateCaption) {
		// Its own idempotency step, so a retry after the file went out sends only what is missing.
		const captionSent = await photonRequest<PhotonMessage>(ctx, {
			method: 'POST',
			path: `/v1/projects/${encodeURIComponent(projectId)}/messages`,
			body: buildSendBody({ spaceId, senderId, content: content.text(caption, format) }),
			platform: channel.platform,
			idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'message.send', 'caption'),
		});
		result.captionMessageId = captionSent.id;
	}
	return result;
}

/**
 * WhatsApp Business only delivers within 24 hours of the contact's last message, and outside it a
 * send is accepted and fails later. Before replying in a conversation, look at the newest message
 * the line received there: only when one is found and it is older than 24 hours is the send
 * refused. Any doubt (the lookup fails, nothing received in the newest 100 messages) lets the send
 * go ahead.
 */
async function assertWhatsAppWindow(
	ctx: IExecuteFunctions,
	projectId: string,
	spaceId: string,
	lineUserId: string,
	itemIndex: number,
): Promise<void> {
	let messages: PhotonMessage[];
	try {
		const page = await photonRequest<IDataObject>(ctx, {
			method: 'GET',
			path: `/v1/projects/${encodeURIComponent(projectId)}/messages`,
			// No `direction` filter: it routes the query to the eventually consistent message mirror,
			// which may not have the contact's message yet when a trigger replies at once. The space
			// and perspective query reads the authoritative store; received messages are picked out
			// below, and a large page keeps the line's own recent replies from hiding the last one.
			qs: {
				spaceId,
				perspectiveUserId: lineUserId,
				orderBy: 'created_at',
				order: 'desc',
				pageSize: 100,
			},
		});
		messages = Array.isArray(page?.items) ? (page.items as PhotonMessage[]) : [];
	} catch {
		return;
	}
	// The newest received message in the page, taking the newest time rather than trusting the
	// page order.
	const at = Math.max(
		...messages
			.filter((message) => message?.status === 'received')
			.map((message) => Date.parse(message.createdAt))
			.filter((time) => Number.isFinite(time)),
	);
	if (!Number.isFinite(at)) return;
	const age = Date.now() - at;
	if (age <= WHATSAPP_WINDOW_MS) return;
	const hours = Math.floor(age / (60 * 60 * 1000));
	const ago = hours < 48 ? `${hours} hours` : `${Math.floor(hours / 24)} days`;
	throw new NodeOperationError(
		ctx.getNode(),
		`WhatsApp only allows messages within 24 hours of the contact's last message. Their last message here was ${ago} ago.`,
		{
			itemIndex,
			description:
				"Wait for the contact to message you again, then reply. Meta refuses messages sent outside this window. Locations, contact cards, reactions and button replies aren't listed by Photon yet, so they aren't counted: if the contact sent one recently, send with Send To = Contact and their phone number, which skips this check.",
		},
	);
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
	// Read receipts (Mark as Read) are stored as messages but aren't ones, so they are dropped
	// before they count toward the Limit.
	let paging: PageFilter<PhotonMessage> = { keep: (message) => !isReadReceipt(message) };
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
				keep: (message) => isRecent(message) && !isReadReceipt(message),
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

/** A read receipt that Mark as Read created: content type `message.read`, no text. */
function isReadReceipt(message: PhotonMessage): boolean {
	return (message.content as IDataObject | undefined)?.type === 'message.read';
}

/** The channels that can mark messages as read, for errors: "iMessage". */
const READABLE_CHANNELS = ALL_CHANNELS.filter((channel) =>
	channel.operations.includes('message.markRead'),
)
	.map((channel) => channel.displayName)
	.join(' and ');

/**
 * Marks a received message as read: POST /spaces/{spaceId}/read marks its whole conversation read
 * (there is no per-message read receipt), as the line that received the message. The message is
 * fetched first, for its conversation and line, so a single-channel node refuses another channel's
 * message and the API's OPERATION_UNAVAILABLE can be worded for the message's channel: the API
 * answers it both for a channel that can't mark conversations as read and, on iMessage, for a group.
 */
async function markRead(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	projectId: string,
	itemIndex: number,
) {
	const message = await getOwnChannelMessage(ctx, channels, projectId, itemIndex);
	const messageId = requireString(ctx, 'messageId', itemIndex);
	const channel = channelFor(message.platform);
	const spaceId = message.space?.id;
	if (!spaceId) {
		throw new NodeOperationError(ctx.getNode(), "This message has no conversation, so it can't be marked as read.", {
			itemIndex,
		});
	}
	// The line that received the message reads it. Without one, Photon picks the project's line
	// in the conversation.
	const receivedBy = message.receivedBy;
	const line =
		receivedBy?.kind === 'agent' && typeof receivedBy.id === 'string' ? receivedBy.id : undefined;
	try {
		await photonRequest(ctx, {
			method: 'POST',
			path: `/v1/projects/${encodeURIComponent(projectId)}/spaces/${encodeURIComponent(spaceId)}/read`,
			qs: line ? { actorId: line } : undefined,
			platform: channel?.platform,
			idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'message.markRead'),
		});
	} catch (error) {
		if (problemCode(error) !== 'OPERATION_UNAVAILABLE') {
			throw asNodeError(ctx.getNode(), error, itemIndex);
		}
		if (message.platform === 'imessage') {
			throw new NodeOperationError(
				ctx.getNode(),
				'iMessage can only mark messages as read in direct conversations, not in groups.',
				{
					itemIndex,
					description:
						'Skip Mark as Read for group messages, for example with an If node on "isGroup" from the trigger.',
				},
			);
		}
		throw new NodeOperationError(
			ctx.getNode(),
			`${channel?.displayName ?? 'This channel'} can't mark messages as read.`,
			{
				itemIndex,
				description: `Only ${READABLE_CHANNELS} messages can be marked as read.`,
			},
		);
	}
	return { messageId, conversationId: spaceId, read: true };
}

/**
 * Edit is PATCH /messages/{id} with the content after the edit, Delete is DELETE /messages/{id}.
 * The API accepts both (an empty 202) before the channel applies them, so the output reports
 * `accepted`, and the outcome arrives later as the trigger's Edited or Deleted event. A Delete of a
 * message that is already deleted answers 204, reported as `deleted`.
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
	assertChangeable(ctx, original, operation, itemIndex);
	const path = `/v1/projects/${encodeURIComponent(projectId)}/messages/${encodeURIComponent(messageId)}`;
	const result = { messageId, conversationId: original.space.id, channel: original.platform };
	if (operation === 'edit') {
		const options = ctx.getNodeParameter('options', itemIndex, {}) as IDataObject;
		const format = (options.textFormat as 'plain' | 'markdown' | undefined) ?? undefined;
		const text = ctx.getNodeParameter('text', itemIndex) as string;
		await photonRequest(ctx, {
			method: 'PATCH',
			path,
			body: { content: editContent(ctx, original, text, format, itemIndex) },
			platform,
			idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'message.edit'),
		});
		return { ...result, status: 'accepted' };
	}
	// DELETE takes no Idempotency-Key: repeating it is safe (202 while pending, 204 once deleted).
	const response = await photonRequest<{ statusCode?: number }>(ctx, {
		method: 'DELETE',
		path,
		platform,
		returnFullResponse: true,
	});
	return { ...result, status: response?.statusCode === 204 ? 'deleted' : 'accepted' };
}

/** Statuses of a message Photon has accepted but Telegram hasn't confirmed yet. */
const IN_FLIGHT_STATUSES = new Set(['accepted', 'queued', 'pending', 'dispatched', 'sending']);

/**
 * Telegram only edits or deletes a message once it is delivered (Photon answers "Target must be a
 * delivered outgoing Telegram Message"). Says so before the call, for a message that is still on
 * its way or failed. Other statuses, and other channels, are left to the API.
 */
function assertChangeable(
	ctx: IExecuteFunctions,
	message: PhotonMessage,
	operation: string,
	itemIndex: number,
): void {
	if (message.platform !== 'telegram') return;
	const verb = operation === 'edit' ? 'edited' : 'deleted';
	if (message.status === 'failed') {
		throw new NodeOperationError(ctx.getNode(), `This message failed, so it can't be ${verb}.`, {
			itemIndex,
			description: 'Telegram never received it. Send a new message instead.',
		});
	}
	if (IN_FLIGHT_STATUSES.has(message.status)) {
		throw new NodeOperationError(
			ctx.getNode(),
			`This message isn't delivered yet, so it can't be ${verb}.`,
			{
				itemIndex,
				description:
					"Telegram only changes delivered messages. Run this step after the trigger's Delivered event for the message, or add a Wait node before it.",
			},
		);
	}
}

/**
 * The content after an edit. The API only lets an edit change a text message's text or a file's
 * caption, and requires the content to keep the target's type (and, for a file, its attachment),
 * so it is built from the original message.
 */
function editContent(
	ctx: IExecuteFunctions,
	original: PhotonMessage,
	text: string,
	format: 'plain' | 'markdown' | undefined,
	itemIndex: number,
): IDataObject {
	const target = original.content as IDataObject | undefined;
	const type = target?.type;
	if (type === 'text') {
		// A text message can't be emptied (an empty New Text only removes a file's caption).
		if (typeof text !== 'string' || text.trim() === '') throw emptyMessageError(ctx, itemIndex);
		return updateContent.text(text, format);
	}
	if (type === 'attachment' && typeof target?.attachmentId === 'string' && target.attachmentId) {
		// An empty New Text removes the caption.
		return updateContent.caption(target.attachmentId, text.trim() === '' ? '' : text, format);
	}
	const reason =
		type === 'voice'
			? 'Voice messages cannot be edited.'
			: type === 'group'
				? 'Messages with several files (albums) cannot be edited.'
				: 'Only text messages and files you sent can be edited.';
	throw new NodeOperationError(ctx.getNode(), reason, {
		itemIndex,
		description:
			'Edit changes the text of a text message or the caption of a single file. To change anything else, delete the message and send a new one.',
	});
}

// ── Find contacts and conversations ──────────────────────────────────────────

interface StoredSpace extends SpaceInfo {
	kind?: string;
	createdAt?: string;
	updatedAt?: string;
}

/**
 * The channel a Find runs on, refusing one that can't look people up: the API matches phone
 * numbers and emails only, so Telegram (usernames and numeric IDs) has no Find.
 */
function findChannel(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	operation: 'contact.find' | 'conversation.find',
	itemIndex: number,
): Platform {
	const platform = selectedPlatform(ctx, channels, itemIndex);
	const channel = channelFor(platform);
	if (!channel?.operations.includes(operation)) {
		throw new NodeOperationError(
			ctx.getNode(),
			`${channel?.displayName ?? platform} contacts and conversations can't be found by phone number or email.`,
			{ itemIndex, description: 'Use the conversation ID from a trigger instead.' },
		);
	}
	return platform;
}

/** The Find handle for the item, normalized for the channel (E.164, or a lowercased email). */
function findHandle(ctx: IExecuteFunctions, platform: Platform, itemIndex: number): string {
	const raw = ctx.getNodeParameter('handle', itemIndex, '') as string;
	try {
		return normalizeHandle(platform, raw);
	} catch (error) {
		throw toNodeOperationError(ctx, error, itemIndex);
	}
}

/** Same handle, compared after normalizing; a handle that can't be normalized never matches. */
function sameHandle(platform: Platform, candidate: unknown, handle: string): boolean {
	if (typeof candidate !== 'string' || candidate === '') return false;
	try {
		return normalizeHandle(platform, candidate) === handle;
	} catch {
		return false;
	}
}

/**
 * GET /spaces filtered by a participant's phone or email on one channel, most recently active
 * first. Read-only: nothing is created for a handle Photon hasn't seen.
 */
async function spacesWith(
	ctx: IExecuteFunctions,
	projectId: string,
	platform: Platform,
	handle: string,
	limit?: number,
): Promise<StoredSpace[]> {
	return await photonPaginate<StoredSpace>(
		ctx,
		{
			method: 'GET',
			path: `/v1/projects/${encodeURIComponent(projectId)}/spaces`,
			qs: {
				participantHandle: handle,
				platform,
				orderBy: 'last_message_created_at',
				order: 'desc',
				pageSize: Math.min(limit ?? 100, 100),
			},
		},
		'items',
		limit,
	);
}

/**
 * Conversation > Find: the conversations a phone number or email is in on the channel, most
 * recently active first. `contacts` are the people in it, `lines` the project's own numbers.
 */
async function findConversations(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	projectId: string,
	itemIndex: number,
): Promise<IDataObject[]> {
	const platform = findChannel(ctx, channels, 'conversation.find', itemIndex);
	const handle = findHandle(ctx, platform, itemIndex);
	const returnAll = ctx.getNodeParameter('returnAll', itemIndex, false) as boolean;
	const limit = returnAll ? undefined : (ctx.getNodeParameter('limit', itemIndex, 50) as number);
	const spaces = await spacesWith(ctx, projectId, platform, handle, limit);

	const out: IDataObject[] = [];
	for (const space of spaces) {
		const contacts: string[] = [];
		const lines: string[] = [];
		for (const userId of space.participantIds ?? []) {
			const user = await getUser(ctx, projectId, userId);
			if (typeof user.handle !== 'string' || user.handle === '') continue;
			// A line another project manages is neither this project's line nor a contact.
			const managedBy = ((user.details ?? {}) as IDataObject).managedBy;
			const otherProject = managedBy !== undefined && managedBy !== null && managedBy !== '';
			if (user.kind === 'agent' && otherProject) continue;
			(user.kind === 'agent' ? lines : contacts).push(user.handle);
		}
		out.push({
			conversationId: space.id,
			channel: space.platform,
			isGroup: space.kind === 'group',
			contacts,
			lines,
			createdAt: space.createdAt,
			updatedAt: space.updatedAt,
		});
	}
	return out;
}

/**
 * Contact > Find: the contact with this phone number or email on the channel. Read-only, so a
 * contact is only found once it is in a conversation of the project; otherwise `found` is false.
 */
async function findContact(
	ctx: IExecuteFunctions,
	channels: ChannelDefinition[],
	projectId: string,
	itemIndex: number,
): Promise<IDataObject> {
	const platform = findChannel(ctx, channels, 'contact.find', itemIndex);
	const handle = findHandle(ctx, platform, itemIndex);
	// The most recently active conversations first; a direct one names the contact as soon as any.
	const spaces = await spacesWith(ctx, projectId, platform, handle, 20);
	for (const space of spaces) {
		for (const userId of space.participantIds ?? []) {
			const user = await getUser(ctx, projectId, userId);
			if (user.kind === 'agent' || !sameHandle(platform, user.handle, handle)) continue;
			return {
				found: true,
				contactId: user.id,
				handle: user.handle,
				channel: platform,
				latestConversationId: space.id,
			};
		}
	}
	return { found: false, handle, channel: platform };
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
		let assignment: Assignment;
		let alreadyAdded = false;
		try {
			assignment = await photonRequest<Assignment>(ctx, {
				method: 'POST',
				path: base,
				body,
				idempotencyKey: itemIdempotencyKey(ctx, itemIndex, 'contact.add'),
			});
		} catch (error) {
			// Already on the shared line: return that assignment, so the line number is still known.
			// platforms checks the seat cap before duplicates, so on a full plan an existing contact
			// is answered SHARED_LINE_CAP_EXCEEDED, not ASSIGNMENT_EXISTS; with no active assignment
			// for the handle, that error stands.
			const code = problemCode(error);
			if (code !== 'ASSIGNMENT_EXISTS' && code !== 'SHARED_LINE_CAP_EXCEEDED') {
				throw asNodeError(ctx.getNode(), error, itemIndex);
			}
			const existing = await activeAssignment(ctx, base, handle).catch(() => undefined);
			if (!existing) throw asNodeError(ctx.getNode(), error, itemIndex);
			assignment = existing;
			alreadyAdded = true;
		}
		return {
			contactId: assignment.assignmentId,
			handle: assignment.handle,
			lineNumber: assignment.assignedPhoneNumber,
			alreadyAdded,
			waitingForFirstText: (assignment.optIn?.state as string | undefined) !== 'received',
			instructions: assignment.assignedPhoneNumber
				? `Text ${assignment.assignedPhoneNumber} from ${assignment.handle} to start the conversation.`
				: undefined,
		};
	}

	const match = await activeAssignment(ctx, base, handle);
	if (!match) {
		return { handle, removed: false, reason: 'This contact is not on your shared line.' };
	}
	await photonRequest(ctx, {
		method: 'DELETE',
		path: `${base}/${encodeURIComponent(match.assignmentId)}`,
	});
	return { handle, removed: true, contactId: match.assignmentId };
}

/** The contact's current (not released) assignment, from the assignments list at `base`. */
async function activeAssignment(
	ctx: IExecuteFunctions,
	base: string,
	handle: string,
): Promise<Assignment | undefined> {
	const assignments = await photonPaginate<Assignment>(
		ctx,
		{ method: 'GET', path: base, qs: { pageSize: 100 } },
		'assignments',
	);
	return assignments.find((assignment) => assignment.handle === handle && !assignment.releasedAt);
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
	const match = await activeAssignment(
		ctx,
		`/v1/projects/${encodeURIComponent(projectId)}/platforms/${channel.assignmentsSegment}/assignments`,
		handle,
	);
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
	// Typing is send content: `{ type: "typing", active }`, from the project's line in the conversation.
	await photonRequest(ctx, {
		method: 'POST',
		path: `/v1/projects/${encodeURIComponent(projectId)}/messages`,
		body: buildSendBody({ spaceId: space.id, senderId, content: content.typing(typing) }),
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
	// An expression (an AI agent's $fromAI('channel'), a missing {{ $json.channel }}) can give
	// anything; only a known channel is used.
	const value = ctx.getNodeParameter('channel', itemIndex, '') as unknown;
	const channel = channels.find((candidate) => candidate.platform === value);
	if (channel) return channel.platform;
	const got = value === undefined || value === null || value === '' ? 'nothing' : `"${String(value)}"`;
	throw new NodeOperationError(
		ctx.getNode(),
		`Channel must be one of ${channels.map((candidate) => candidate.platform).join(', ')} (got ${got}).`,
		{ itemIndex },
	);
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

/**
 * Get and List output. `text` follows the trigger's rule (contentText). An edit (`message.update`)
 * reports the content it carries: `contentType` is that content's type, `isEdit` is true and the
 * edited message is `editedMessageId` rather than `replyToMessageId`.
 */
function simplifyMessage(message: PhotonMessage): IDataObject {
	const body = message.content as IDataObject | undefined;
	const isEdit = body?.type === 'message.update';
	const inner = isEdit ? (unwrapUpdate(body) as IDataObject | undefined) : body;
	return {
		messageId: message.id,
		conversationId: message.space?.id,
		channel: message.platform,
		status: message.status === 'dispatched' ? 'sent' : message.status,
		direction: message.status === 'received' ? 'received' : 'sent',
		from: message.sentBy?.handle,
		text: contentText(body),
		contentType: inner?.type,
		isEdit,
		replyToMessageId: isEdit ? undefined : message.parentMessageId,
		editedMessageId: isEdit ? message.parentMessageId : undefined,
		failureCode: message.failure?.code,
		createdAt: message.createdAt,
	};
}
