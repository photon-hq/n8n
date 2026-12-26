import type { IDataObject } from 'n8n-workflow';
import type { PhotonEvent } from '../types';

/** Event types the trigger subscribes to (Photon names). */
export const EVENT_TYPES = {
	received: 'message.received',
	delivered: 'message.delivered',
	failed: 'message.failed',
	updated: 'message.updated',
	deleted: 'message.deleted',
} as const;

/**
 * How long an accepted webhook-id is remembered. Photon retries a delivery whose response was
 * lost for up to four days, with the same id and a fresh signature, so ids are kept for five.
 */
export const SEEN_WEBHOOK_RETENTION_MS = 5 * 24 * 60 * 60 * 1000;

/**
 * Most webhook-ids kept, whatever their age. n8n saves the whole static data after each delivery,
 * so it can't grow without bound; past this, the oldest id goes first.
 */
export const SEEN_WEBHOOK_IDS_MAX = 2000;

/**
 * Friendly text for every `failure.code` in the 2026-07-01 messageFailureCatalog of
 * @photon-hq/contracts. Producers and readers reject codes outside the catalog, but we still
 * fall back to `failure.message` for forward compatibility.
 */
export const FAILURE_REASONS: Record<string, string> = {
	message_blocked:
		'The message was blocked by messaging policy. Review the content and whether this recipient may be messaged before trying again.',
	message_blocked_by_carrier:
		'The carrier blocked the message as spam. Pause sending, then review recipient consent and the message content before trying again.',
	message_content_invalid:
		'The message content is invalid. Correct the content or its encoding and try again.',
	message_delivery_failed:
		'The message could not be delivered to every recipient. Check the outcome before resending; do not automatically resend a whole group message.',
	message_expired:
		'The message expired before it could be delivered. Check whether sending a new message is still appropriate.',
	message_failed:
		'Photon could not complete the message. Check the outcome or contact Photon support before resending.',
	message_rate_limited:
		'The message could not be sent within the available sending limits. Slow down the sending rate before trying again.',
	message_rejected:
		'The message was rejected. Review the request, and contact Photon support if needed.',
	message_submission_unknown:
		'Photon could not confirm whether the message was sent. Do not resend automatically; check the outcome first.',
	message_too_large: 'The message is larger than the supported size limit. Make it smaller.',
	message_type_unsupported:
		'This type of message is not supported between this sender and recipient. Use a supported message type.',
	messaging_unavailable:
		'Photon messaging is currently unavailable. Contact Photon support if this keeps happening.',
	recipient_invalid: 'The recipient address is invalid. Correct the phone number or handle.',
	recipient_opted_out:
		'The recipient has opted out of messages. Stop sending to them until they opt back in.',
	recipient_unreachable:
		'The recipient could not be reached. Check the address, that it can be reached, and that it supports this channel.',
	sender_not_authorized:
		'This sender is not authorized for your Photon project. Send from a line that belongs to the project.',
	sender_registration_required:
		'This sender needs registration or verification before it can send. Complete it in the Photon Dashboard.',
	sender_unavailable:
		'This sender cannot send messages right now. Check the line setup, and contact Photon support if this keeps happening.',
};

const TELEGRAM_START_CHAT =
	'The person has not started a chat with your Telegram bot, or has blocked it. Telegram bots can only message people who have opened the bot and pressed Start first.';

/**
 * Meta's 24-hour window has no send-time error: the send is accepted, then Meta reports the
 * message failed. whatsapp-business-service finalizes that as `message_delivery_failed` (a
 * rejection at submission is `message_rejected`).
 */
const WHATSAPP_WINDOW =
	"WhatsApp did not deliver the message. Most often Meta's 24-hour window has closed: WhatsApp only allows messages within 24 hours of the contact's last message. Wait for the contact to message you again, then reply.";

/**
 * `recipient_unreachable` on WhatsApp has two common causes, and the event doesn't say which:
 * the number is not on WhatsApp, or the 24-hour window has closed.
 */
const WHATSAPP_UNREACHABLE =
	"WhatsApp could not reach this person. Either the number is not on WhatsApp, or Meta's 24-hour window has closed: WhatsApp only allows messages within 24 hours of the contact's last message. Check the number. If it is on WhatsApp, wait for the contact to message you again, then reply.";

/** Platform-specific overrides, keyed by platform then failure code. */
const PLATFORM_FAILURE_REASONS: Record<string, Record<string, string>> = {
	whatsapp_business: {
		message_delivery_failed: WHATSAPP_WINDOW,
		message_rejected: WHATSAPP_WINDOW,
		recipient_unreachable: WHATSAPP_UNREACHABLE,
	},
	telegram: {
		sender_not_authorized: TELEGRAM_START_CHAT,
		recipient_unreachable: TELEGRAM_START_CHAT,
	},
};

/** Friendly text for a failure code, with platform-specific advice where it matters. */
export function failureReason(
	code: string | undefined,
	platform: string | undefined,
	fallback?: string,
): string | undefined {
	if (!code) return fallback;
	// Own entries only: a code such as "constructor" must not find Object.prototype members.
	const own = (catalog: Record<string, string> | undefined) =>
		catalog && Object.prototype.hasOwnProperty.call(catalog, code) ? catalog[code] : undefined;
	const platformCatalog =
		platform && Object.prototype.hasOwnProperty.call(PLATFORM_FAILURE_REASONS, platform)
			? PLATFORM_FAILURE_REASONS[platform]
			: undefined;
	return own(platformCatalog) ?? own(FAILURE_REASONS) ?? fallback ?? code;
}

type Obj = Record<string, unknown>;

function asObject(value: unknown): Obj | undefined {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Obj)
		: undefined;
}

function asString(value: unknown): string | undefined {
	return typeof value === 'string' && value !== '' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * The content an old edit carries. Before the Unified API an edit was a Message whose content is
 * `{ type: "message.update", content: <the edited Message's complete content> }` and whose
 * parentMessageId is the edited Message. Photon no longer creates these (an edit now changes the
 * Message itself and arrives as `message.updated`), but message history still holds them. Other
 * content is returned unchanged.
 */
export function unwrapUpdate(content: Obj | undefined): Obj | undefined {
	if (content?.type === 'message.update') return asObject(content.content);
	return content;
}

/**
 * Leaf content parts: the content itself, or the parts of a `group` (album / text + media). An edit
 * (`message.update`) is unwrapped to the content it carries first.
 */
export function contentParts(content: Obj | undefined): Obj[] {
	const inner = unwrapUpdate(content);
	if (!inner) return [];
	if (inner.type === 'group' && Array.isArray(inner.parts)) {
		return inner.parts.map(asObject).filter((part): part is Obj => part !== undefined);
	}
	return [inner];
}

function attachmentOf(part: Obj): IDataObject | undefined {
	if (part.type !== 'attachment' && part.type !== 'voice') return undefined;
	const attachmentId = asString(part.attachmentId);
	if (!attachmentId) return undefined;
	// Message events only carry the attachment ID; contentType, filename and sizeBytes live on
	// the Attachment resource (GET /v1/projects/{id}/attachments/{attachmentId}). We pass them
	// through when a producer includes them and otherwise leave them null.
	const meta = asObject(part.metadata);
	const attachmentMeta = asObject(meta?.attachment);
	return {
		attachmentId,
		type: part.type,
		contentType: asString(part.contentType) ?? asString(attachmentMeta?.contentType) ?? null,
		filename: asString(part.filename) ?? asString(attachmentMeta?.filename) ?? null,
		sizeBytes: asNumber(part.sizeBytes) ?? asNumber(attachmentMeta?.sizeBytes) ?? null,
	};
}

function hasText(value: unknown): value is string {
	return typeof value === 'string' && value.trim() !== '';
}

/**
 * The message's text, shared by the trigger output and the Get/List message output: the `text`
 * parts joined with new lines, else the captions (`metadata.caption.text`) of the `attachment` and
 * `voice` parts joined with new lines, else undefined. Empty and whitespace-only texts and captions
 * are skipped. An edit (`message.update`) gives the text of the content it carries.
 */
export function contentText(content: unknown): string | undefined {
	const parts = contentParts(asObject(content));
	const texts = parts
		.filter((part) => part.type === 'text')
		.map((part) => part.text)
		.filter(hasText);
	if (texts.length) return texts.join('\n');
	const captions = parts
		.filter((part) => part.type === 'attachment' || part.type === 'voice')
		.map((part) => asObject(asObject(part.metadata)?.caption)?.text)
		.filter(hasText);
	return captions.length ? captions.join('\n') : undefined;
}

/**
 * The time the event's fact happened: receivedAt for inbound messages, otherwise the
 * timestamp matching the Message status (deliveredAt, failedAt, ...), else the event time.
 */
function eventTime(message: Obj, event: PhotonEvent): string | undefined {
	const timestamps = asObject(message.timestamps) ?? {};
	const status = asString(message.status);
	return (
		asString(timestamps.receivedAt) ??
		(status ? asString(timestamps[`${status}At`]) : undefined) ??
		asString(event.timestamp)
	);
}

/**
 * Flattens a message.* event into the plan's trigger output:
 * { event, channel, conversationId, messageId, from, to, text, attachments, isGroup, receivedAt,
 *   status, isEdit, failureCode?, failureReason?, replyToMessageId?, editedMessageId? }.
 * failureReason is friendly text for failure.code (including the WhatsApp 24-hour window and
 * Telegram bot-not-started cases).
 *
 * Field sources (Message = event.data.object):
 * - from: Message.sentBy.handle. Inbound: the person; outbound (delivered/failed): your line.
 * - to: inbound → Message.receivedBy.handle (your line); outbound → Message.addressedTo.handle
 *   (the recipient). The API only sets receivedBy on received Messages and addressedTo on the
 *   others. Space snapshots list participant IDs only, never handles, so they cannot fill `to`.
 * - text: contentText (shared with simplifyMessage): the `text` parts joined with newlines, else
 *   the captions of the attachment and voice parts (a captioned photo or album).
 * - attachments: `attachment` / `voice` content, or all such parts of a `group`.
 * - isEdit / editedMessageId: isEdit is true, and editedMessageId set, for a `message.updated`
 *   event: the Message itself after the edit, so editedMessageId is its own messageId. An old
 *   edit Message (`message.update` content, still in history) counts too: its text and
 *   attachments are the edited Message's content after the edit, and parentMessageId (the edited
 *   Message) becomes editedMessageId instead of replyToMessageId.
 * - editedAt: set on a `message.updated` event, when the edit happened (receivedAt stays the
 *   message's own time).
 * - deletedAt: set on a `message.deleted` event, when the deletion was confirmed. The Message keeps
 *   its content.
 * - isGroup: true for every space kind except `direct`, so it answers "is this more than a
 *   one-to-one chat?". Kinds seen: direct, group (Telegram groups and forum topics too), thread
 *   (email).
 */
export function flattenEvent(
	event: PhotonEvent,
	options: { includeRaw?: boolean } = {},
): IDataObject {
	const message = asObject(event.data?.object) ?? {};
	const sentBy = asObject(message.sentBy);
	const receivedBy = asObject(message.receivedBy);
	const addressedTo = asObject(message.addressedTo);
	const space = asObject(message.space);
	const platform = asString(message.platform);
	const status = asString(message.status);

	const counterpart = status === 'received' ? receivedBy : addressedTo;
	const to = asString(counterpart?.handle) ?? asString((receivedBy ?? addressedTo)?.handle);

	const rawContent = asObject(message.content);
	const parts = contentParts(rawContent);
	const text = contentText(rawContent);
	const attachments = parts
		.map(attachmentOf)
		.filter((attachment): attachment is IDataObject => attachment !== undefined);

	const spaceKind = asString(space?.kind) ?? asString(space?.type);

	const output: IDataObject = {
		event: event.type,
		channel: platform ?? null,
		conversationId: asString(space?.id) ?? null,
		messageId: asString(message.id) ?? null,
		from: asString(sentBy?.handle) ?? null,
		to: to ?? null,
		text: text ?? null,
		attachments,
		isGroup: spaceKind !== undefined && spaceKind !== 'direct',
		receivedAt: eventTime(message, event) ?? null,
		status: status ?? null,
		isEdit: event.type === EVENT_TYPES.updated || rawContent?.type === 'message.update',
	};
	const deletedAt = asString(message.deletedAt);
	if (deletedAt) output.deletedAt = deletedAt;

	const failure = asObject(message.failure);
	if (failure) {
		const code = asString(failure.code);
		output.failureCode = code ?? null;
		output.failureReason = failureReason(code, platform, asString(failure.message)) ?? null;
	}

	const parentMessageId = asString(message.parentMessageId);
	if (event.type === EVENT_TYPES.updated) {
		output.editedMessageId = output.messageId;
		// receivedAt stays the message's own time; editedAt is when it changed.
		output.editedAt = asString(message.updatedAt) ?? asString(event.timestamp) ?? null;
		if (parentMessageId) output.replyToMessageId = parentMessageId;
	} else if (output.isEdit) {
		output.editedMessageId = parentMessageId ?? null;
	} else if (parentMessageId) {
		output.replyToMessageId = parentMessageId;
	}

	if (options.includeRaw) output.raw = event as unknown as IDataObject;

	return output;
}

/**
 * True when the Message was sent by one of this project's dedicated lines, for the trigger's
 * "ignore messages sent by this project" option. Same rules as resolveSender and agentOfSpace in
 * recipients.ts:
 * - another project's line carries details.managedBy and never counts, even if it also carries a
 *   resourceId;
 * - this project's dedicated lines carry details.resourceId and count;
 * - shared lines (details.type "shared") carry neither and can't be attributed to a project, so
 *   they don't count. A message this project's shared line sent is therefore not skipped.
 */
export function isOwnMessage(event: PhotonEvent): boolean {
	const sentBy = asObject(asObject(event.data?.object)?.sentBy);
	if (sentBy?.kind !== 'agent') return false;
	const details = asObject(sentBy.details);
	const managedBy = details?.managedBy;
	if (managedBy !== undefined && managedBy !== null && managedBy !== '') return false;
	const resourceId = details?.resourceId;
	return typeof resourceId === 'string' && resourceId !== '';
}

/** The remembered [id, seen-at] pairs still within SEEN_WEBHOOK_RETENTION_MS, oldest first. */
function freshSeen(staticData: IDataObject, now: number): Array<[string, number]> {
	const entries: Array<[string, number]> = [];
	if (Array.isArray(staticData.seenWebhooks)) {
		for (const entry of staticData.seenWebhooks as unknown[]) {
			if (
				Array.isArray(entry) &&
				typeof entry[0] === 'string' &&
				typeof entry[1] === 'number' &&
				Number.isFinite(entry[1])
			) {
				entries.push([entry[0], entry[1]]);
			}
		}
	}
	// The old format (a list of ids, no times): count them as seen now.
	if (Array.isArray(staticData.seenWebhookIds)) {
		for (const id of staticData.seenWebhookIds as unknown[]) {
			if (typeof id === 'string') entries.push([id, now]);
		}
	}
	return entries.filter(([, seenAt]) => now - seenAt < SEEN_WEBHOOK_RETENTION_MS);
}

/** Whether the webhook-id was accepted within SEEN_WEBHOOK_RETENTION_MS. Doesn't record it. */
export function hasSeen(staticData: IDataObject, webhookId: string, now: number = Date.now()): boolean {
	return freshSeen(staticData, now).some(([id]) => id === webhookId);
}

/**
 * Remembers an accepted webhook-id in `staticData.seenWebhooks` as [id, seen-at in ms] pairs,
 * oldest first, for SEEN_WEBHOOK_RETENTION_MS and at most `max` of them. Returns true if the id was
 * already seen within that time. Ids from the old `seenWebhookIds` list are kept as seen now.
 * Call it only once a delivery is accepted, so a rejected one can be retried.
 */
export function markSeen(
	staticData: IDataObject,
	webhookId: string,
	max: number = SEEN_WEBHOOK_IDS_MAX,
	now: number = Date.now(),
): boolean {
	const fresh = freshSeen(staticData, now);
	delete staticData.seenWebhookIds;
	const wasSeen = fresh.some(([id]) => id === webhookId);
	const kept = fresh.filter(([id]) => id !== webhookId);
	kept.push([webhookId, now]);
	const limit = Math.max(1, Math.floor(max));
	if (kept.length > limit) kept.splice(0, kept.length - limit);
	staticData.seenWebhooks = kept as unknown as IDataObject[];
	return wasSeen;
}
