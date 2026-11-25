import type { IDataObject } from 'n8n-workflow';

export type TextFormat = 'plain' | 'markdown' | 'html';

/**
 * Builders for the `content` field of POST /v1/projects/{id}/messages (schema `SendContent` in the
 * OpenAPI spec). Every builder returns exactly the fields its `Send*Content` schema allows
 * (`additionalProperties: false` server side), so an optional field is left out rather than sent
 * empty.
 */
export const content = {
	/** `SendTextContent`: `{ type: "text", format, text }`. `format` is required by the API. */
	text: (text: string, format: TextFormat = 'plain'): IDataObject => ({
		type: 'text',
		format,
		text,
	}),
	/**
	 * `SendAttachmentContent`: `{ type: "attachment", attachmentId, metadata?: { caption } }`.
	 * The caption (`SendAttachmentCaption`, `{ format, text }`) is accepted on Telegram only.
	 */
	attachment: (
		attachmentId: string,
		caption?: string,
		captionFormat: TextFormat = 'plain',
	): IDataObject => {
		const body: IDataObject = { type: 'attachment', attachmentId };
		if (caption !== undefined && caption !== '') {
			body.metadata = { caption: { format: captionFormat, text: caption } };
		}
		return body;
	},
	/** `SendVoiceContent`: `{ type: "voice", attachmentId }`. */
	voice: (attachmentId: string): IDataObject => ({ type: 'voice', attachmentId }),
	/** `SendGroupContent`: several parts in one message (Telegram album). Parts may not be groups. */
	group: (parts: IDataObject[]): IDataObject => ({ type: 'group', parts }),
	/**
	 * Edit: `SendMessageUpdateContent`, `{ type: "message.update", content: <content after the edit> }`.
	 * Send with parentMessageId = the message to edit. (There is no `text.update` send type.) The
	 * inner content must match the target's: only a text message's text or a file's caption may
	 * change, otherwise the API answers 422 UNSUPPORTED_CONTENT.
	 */
	textUpdate: (text: string, format: TextFormat = 'plain'): IDataObject => ({
		type: 'message.update',
		content: content.text(text, format),
	}),
	/**
	 * Edit of a file's caption: the target's attachment with the new caption. An empty caption
	 * leaves out `metadata.caption`, which removes the caption.
	 */
	captionUpdate: (attachmentId: string, caption: string, format: TextFormat = 'plain'): IDataObject => ({
		type: 'message.update',
		content: content.attachment(attachmentId, caption, format),
	}),
	/**
	 * Delete: `SendMessageDeleteContent`, `{ type: "message.delete", reason?, scope? }`.
	 * Send with parentMessageId = the message to delete. Both fields are free-form strings.
	 */
	messageDelete: (reason?: string, scope?: string): IDataObject => {
		const body: IDataObject = { type: 'message.delete' };
		if (reason) body.reason = reason;
		if (scope) body.scope = scope;
		return body;
	},
};

/** `SendTelegramOptions`. */
export interface TelegramSendOptions {
	/** Send standalone text as a Telegram rich message (the API default is true). Text only. */
	richMessage?: boolean;
	/** `"file"` sends attachments as file cards. Attachment or group content only. */
	sendAs?: 'file';
}

const TELEGRAM_SEND_AS_TYPES = new Set(['attachment', 'group']);

/**
 * Builds a `SendMessageRequest`. `telegram` is included only when it carries an option that applies
 * to this content: `richMessage` only with text, `sendAs` only with attachment or group content
 * (the API rejects either elsewhere with 400 INVALID_REQUEST).
 */
export function buildSendBody(args: {
	spaceId: string;
	senderId: string;
	content: IDataObject;
	parentMessageId?: string;
	telegram?: TelegramSendOptions;
}): IDataObject {
	const body: IDataObject = {
		spaceId: args.spaceId,
		senderId: args.senderId,
		content: args.content,
	};
	if (args.parentMessageId) body.parentMessageId = args.parentMessageId;

	if (args.telegram) {
		const type = args.content.type;
		const telegram: IDataObject = {};
		if (args.telegram.richMessage !== undefined && type === 'text') {
			telegram.richMessage = args.telegram.richMessage;
		}
		if (args.telegram.sendAs !== undefined && TELEGRAM_SEND_AS_TYPES.has(String(type))) {
			telegram.sendAs = args.telegram.sendAs;
		}
		if (Object.keys(telegram).length > 0) body.telegram = telegram;
	}
	return body;
}
