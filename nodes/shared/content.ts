import type { IDataObject } from 'n8n-workflow';

export type TextFormat = 'plain' | 'markdown' | 'html';

/** Builders for the `content` field of POST /messages (schema SendContent in the OpenAPI spec). */
export const content = {
	text: (_text: string, _format?: TextFormat): IDataObject => {
		throw new Error('not implemented');
	},
	attachment: (_attachmentId: string, _caption?: string): IDataObject => {
		throw new Error('not implemented');
	},
	voice: (_attachmentId: string): IDataObject => {
		throw new Error('not implemented');
	},
	/** Several parts in one message (Telegram album). */
	group: (_parts: IDataObject[]): IDataObject => {
		throw new Error('not implemented');
	},
	/** Edit: send with parentMessageId = the message to edit. */
	textUpdate: (_text: string, _format?: TextFormat): IDataObject => {
		throw new Error('not implemented');
	},
	/** Delete: send with parentMessageId = the message to delete. */
	messageDelete: (_reason?: string): IDataObject => {
		throw new Error('not implemented');
	},
};
