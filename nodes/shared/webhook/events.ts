import type { IDataObject } from 'n8n-workflow';
import type { PhotonEvent } from '../types';

/**
 * Flattens a message.* event into the plan's trigger output:
 * { event, channel, conversationId, messageId, from, to, text, attachments, isGroup, receivedAt,
 *   status, failureCode?, failureReason?, replyToMessageId? }.
 * failureReason is friendly text for failure.code (including the WhatsApp 24-hour window and
 * Telegram bot-not-started cases).
 */
export function flattenEvent(_event: PhotonEvent, _options?: { includeRaw?: boolean }): IDataObject {
	throw new Error('not implemented');
}

/**
 * Remembers recent webhook-ids in `staticData.seenWebhookIds` (LRU, max 500).
 * Returns true if the id was already seen.
 */
export function markSeen(_staticData: IDataObject, _webhookId: string, _max?: number): boolean {
	throw new Error('not implemented');
}
