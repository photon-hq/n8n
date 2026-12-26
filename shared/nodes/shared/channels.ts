import type { Platform } from './types';

/** Operations a node can offer, as `<resource>.<operation>`. */
export type ChannelOperation =
	| 'message.send'
	| 'message.get'
	| 'message.getAll'
	| 'message.markRead'
	| 'message.edit'
	| 'message.delete'
	| 'contact.add'
	| 'contact.remove'
	| 'contact.find'
	| 'conversation.find'
	| 'conversation.typing';

/** What Send message can carry on a channel. */
export type ContentKind = 'text' | 'file' | 'voice' | 'album';

/**
 * Everything a channel node needs. A channel node and its trigger are built from one of these
 * by the factories, so adding a channel means adding a definition, not code.
 */
export interface ChannelDefinition {
	platform: Platform;
	/** Shown in the editor and used in messages: "iMessage". */
	displayName: string;
	/** Short node subtitle noun: "iMessage", "SMS". */
	noun: string;
	operations: ChannelOperation[];
	contentKinds: ContentKind[];
	/** Whether Send to → Group is offered. */
	groups: boolean;
	/** Most recipients in one conversation, not counting the sending line. */
	maxRecipients: number;
	/** Whether files and photos take a caption. */
	captions: boolean;
	/**
	 * On a channel without captions, whether the caption goes as a text part before the file in the
	 * same message (SMS: one MMS) instead of as a separate text message right after the file.
	 */
	captionAsTextPart?: boolean;
	/** Placeholder for the To field. */
	toPlaceholder: string;
	/** Text and link shown when the project has no line for this channel. */
	emptyState: { message: string; url: string };
	/**
	 * Shared-line assignments API segment (`/platforms/<segment>/assignments`) when the channel
	 * has shared lines and offers Contact > Add and Contact > Remove.
	 */
	assignmentsSegment?: 'imessage' | 'whatsapp';
	/** Notice shown at the top of the trigger. */
	triggerNotice?: string;
	/**
	 * Notice shown on the Messaging (Photon) trigger while this channel is the chosen Channel.
	 */
	messagingTriggerNotice?: string;
	/** Notice shown on Send message. */
	sendNotice?: string;
	/** Whether Send message takes "Reply to Message ID" (`parentMessageId`). Defaults to true. */
	replyTo?: boolean;
	/** Whether a voice note can be sent as a reply (`parentMessageId`). Defaults to `replyTo`. */
	voiceReplyTo?: boolean;
	/**
	 * Whether the channel can start a conversation (Send To > Contact or Group). Default true.
	 * When false, a single-channel node offers only This Conversation, and a contact or group send
	 * fails with `replyOnlyMessage`.
	 */
	startsConversations?: boolean;
	/** Error for a contact or group send on a channel that can't start conversations. */
	replyOnlyMessage?: string;
	/** Limits checked before any file is uploaded (see shared/limits.ts). */
	limits?: ChannelLimits;
	/**
	 * Whether messages on the channel can be edited or unsent, so the trigger offers Edited and
	 * Deleted (`message.updated`, `message.deleted`).
	 */
	changeEvents?: boolean;
}

/** Client-side send limits. Sizes are bytes; lengths are UTF-16 code units (JS string length). */
export interface ChannelLimits {
	/** Largest file (any kind) the channel accepts. */
	maxFileBytes?: number;
	/** Largest photo sent as a photo. Larger photos need "Send as File". */
	maxPhotoBytes?: number;
	/** Media types sent as a photo unless "Send as File" is on. */
	photoMimeTypes?: string[];
	/** Longest caption, also where the caption goes as text (see `captions`). */
	maxCaptionLength?: number;
	/** Longest caption in user-perceived characters (graphemes), as the platform counts them. */
	maxCaptionGraphemes?: number;
	/** Fewest and most files in one album. */
	albumSize?: { min: number; max: number };
	/** Most bytes of media in one message, all files together. */
	maxMessageBytes?: number;
	/** Media types a file or voice note can have. Anything else is refused before upload. */
	fileMimeTypes?: string[];
	/** Media types a voice note can have. */
	voiceMimeTypes?: string[];
	/** How `voiceMimeTypes` reads in an error: "M4A or CAF audio". */
	voiceFormats?: string;
}

const DASHBOARD = 'https://app.beta.photon.codes';

export const IMESSAGE: ChannelDefinition = {
	platform: 'imessage',
	displayName: 'iMessage',
	noun: 'iMessage',
	operations: [
		'message.send',
		'message.get',
		'message.getAll',
		'message.markRead',
		'contact.add',
		'contact.remove',
		'contact.find',
		'conversation.find',
	],
	contentKinds: ['text', 'file', 'voice'],
	groups: true,
	maxRecipients: 999,
	changeEvents: true,
	captions: false,
	toPlaceholder: '+14155550123 or name@example.com',
	emptyState: {
		message: 'This project has no iMessage line yet.',
		url: DASHBOARD,
	},
	assignmentsSegment: 'imessage',
	// imessage-service platform plugin: a voice note goes out as a native audio message, which has
	// no reply target, and only M4A and CAF recordings are accepted (VOICE_TYPES).
	voiceReplyTo: false,
	limits: {
		voiceMimeTypes: ['audio/m4a', 'audio/mp4', 'audio/x-m4a', 'audio/x-caf'],
		voiceFormats: 'M4A or CAF audio',
		// The caption goes as a separate text message, at most MAX_TEXT_CHARACTERS (10,000 graphemes).
		maxCaptionGraphemes: 10_000,
	},
	triggerNotice:
		'On a shared line, add your phone number with the iMessage node\'s Contact > Add operation, then text the line from your phone to test this trigger.',
	sendNotice:
		'Shared lines can only reply to people who texted them first, and only in direct chats. To start conversations or send to groups, get a dedicated line.',
};

export const SMS: ChannelDefinition = {
	platform: 'sms',
	displayName: 'SMS',
	noun: 'SMS',
	// The API answers OPERATION_UNAVAILABLE to mark read on SMS.
	operations: ['message.send', 'message.get', 'message.getAll', 'contact.find', 'conversation.find'],
	contentKinds: ['text', 'file', 'voice'],
	groups: true,
	maxRecipients: 8,
	// Attachment captions are Telegram only. A caption goes as the MMS text, before the file.
	captions: false,
	captionAsTextPart: true,
	toPlaceholder: '+14155550123',
	emptyState: {
		message: 'This project has no SMS number yet. Buy one in the Photon Dashboard.',
		url: `${DASHBOARD}/project/platforms/sms`,
	},
	triggerNotice:
		'Some texts never reach this trigger: WhatsApp verification codes, and texts from short codes or alphanumeric sender IDs (where most automated verification codes come from), are filtered before delivery. To test, text your number from an ordinary phone.',
	sendNotice:
		'SMS goes to US numbers only. Group MMS takes up to 8 US or Canadian numbers. Most sends need an approved SMS campaign on your number.',
	// The API rejects parentMessageId on SMS.
	replyTo: false,
	// telnyx-service platform plugin (smsMediaMimeTypes, prepareSmsMessage): every file, voice notes
	// included, must be one of these types, and all media together at most 600,000 bytes. The MMS
	// text (the caption) is at most 1,600 characters (measureMms).
	limits: {
		maxMessageBytes: 600_000,
		maxCaptionLength: 1600,
		fileMimeTypes: [
			'image/jpeg',
			'image/png',
			'image/gif',
			'image/bmp',
			'image/tiff',
			'image/webp',
			'video/mp4',
			'video/3gpp',
			'video/quicktime',
			'audio/mpeg',
			'audio/wav',
			'audio/amr',
			'audio/ogg',
			'application/pdf',
			'text/vcard',
			'text/calendar',
			'text/plain',
		],
	},
};

/**
 * WhatsApp Business (Meta Cloud API) through Photon. Numbers are connected in the Photon Dashboard,
 * because Meta's sign-up popup can't run inside n8n. The send path takes text and replies only
 * (whatsapp-business-platform-plugin `contentTypes: ["text"]`), so images, Mark as read and typing
 * are not offered. There are no shared lines and no groups.
 */
export const WHATSAPP: ChannelDefinition = {
	platform: 'whatsapp_business',
	displayName: 'WhatsApp Business',
	noun: 'WhatsApp message',
	operations: ['message.send', 'message.get', 'message.getAll', 'contact.find', 'conversation.find'],
	contentKinds: ['text'],
	groups: false,
	maxRecipients: 1,
	captions: false,
	toPlaceholder: '+14155550123',
	emptyState: {
		message:
			"This project has no WhatsApp Business number yet. Connect one in the Photon Dashboard: Meta's sign-up window can't open inside n8n.",
		url: `${DASHBOARD}/project/platforms/whatsapp-business`,
	},
	triggerNotice:
		'To test this trigger, send a WhatsApp message from your phone to your WhatsApp Business number.',
	sendNotice:
		"WhatsApp only allows messages within 24 hours of the contact's last message. Replies in a conversation are checked first. Other sends outside the window succeed here, then fail: the trigger's \"Failed\" event explains why.",
};

const MB = 1024 * 1024;

export const TELEGRAM: ChannelDefinition = {
	platform: 'telegram',
	displayName: 'Telegram',
	noun: 'Telegram message',
	operations: [
		'message.send',
		'message.get',
		'message.getAll',
		'message.edit',
		'message.delete',
		'conversation.typing',
	],
	contentKinds: ['text', 'file', 'voice', 'album'],
	groups: false,
	maxRecipients: 1,
	captions: true,
	changeEvents: true,
	toPlaceholder: 'Reply in a conversation the trigger received',
	emptyState: {
		message:
			'This project has no Telegram bot yet. Connect one in the Photon Dashboard, under Platforms > Telegram.',
		url: `${DASHBOARD}/project/platforms/telegram`,
	},
	triggerNotice:
		'This trigger also runs for messages in groups your bot is in, but the bot can only reply in private chats, so check "isGroup" before replying. With Telegram\'s default privacy mode, a bot in a group only receives some messages, such as commands and replies to its own messages.',
	messagingTriggerNotice:
		'Telegram bots can only reply in private chats, but this trigger also runs for messages in groups a bot is in. Before replying, skip Telegram messages where "isGroup" is true, for example with an If node.',
	sendNotice: 'Telegram bots can only message people who have started a chat with the bot.',
	startsConversations: false,
	replyOnlyMessage: 'Telegram bots can only reply in chats people started with the bot.',
	limits: {
		maxFileBytes: 50 * MB,
		maxPhotoBytes: 10 * MB,
		photoMimeTypes: ['image/jpeg', 'image/png'],
		maxCaptionLength: 1024,
		albumSize: { min: 2, max: 10 },
	},
};

/**
 * Every channel, in the order the Messaging (Photon) node lists them.
 * Channel issues add their definition here.
 */
export const ALL_CHANNELS: ChannelDefinition[] = [IMESSAGE, WHATSAPP, SMS, TELEGRAM];

export function channelFor(platform: string): ChannelDefinition | undefined {
	return ALL_CHANNELS.find((channel) => channel.platform === platform);
}
