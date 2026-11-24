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
	/** Placeholder for the To field. */
	toPlaceholder: string;
	/** Text and link shown when the project has no line for this channel. */
	emptyState: { message: string; url: string };
	/**
	 * Shared-line assignments API segment (`/platforms/<segment>/assignments`) when the channel
	 * has shared lines and offers Add contact / Remove contact.
	 */
	assignmentsSegment?: 'imessage' | 'whatsapp';
	/** Notice shown at the top of the trigger. */
	triggerNotice?: string;
	/** Notice shown on Send message. */
	sendNotice?: string;
	/** Whether Send message takes "Reply to Message ID" (`parentMessageId`). Defaults to true. */
	replyTo?: boolean;
}

const DASHBOARD = 'https://app.photon.codes';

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
	],
	contentKinds: ['text', 'file', 'voice'],
	groups: true,
	maxRecipients: 999,
	captions: false,
	toPlaceholder: '+14155550123 or name@example.com',
	emptyState: {
		message: 'This project has no iMessage line yet.',
		url: DASHBOARD,
	},
	assignmentsSegment: 'imessage',
	triggerNotice:
		'On a shared line, add your phone number with the iMessage node\'s "Add Contact" action, then text the line from your phone to test this trigger.',
	sendNotice:
		'Shared lines can only reply to people who texted them first, and only in direct chats. To start conversations or send to groups, get a dedicated line.',
};

export const SMS: ChannelDefinition = {
	platform: 'sms',
	displayName: 'SMS',
	noun: 'SMS',
	// The API answers OPERATION_UNAVAILABLE to mark read on SMS.
	operations: ['message.send', 'message.get', 'message.getAll'],
	contentKinds: ['text', 'file', 'voice'],
	groups: true,
	maxRecipients: 8,
	// Attachment captions are Telegram only.
	captions: false,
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
	operations: ['message.send', 'message.get', 'message.getAll'],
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
		"WhatsApp only allows messages within 24 hours of the contact's last message. Outside that window the send still succeeds here, then fails: the trigger's \"Failed\" event explains why.",
};

/**
 * Every channel, in the order the Messaging (Photon) node lists them.
 * Channel issues add their definition here.
 */
export const ALL_CHANNELS: ChannelDefinition[] = [IMESSAGE, WHATSAPP, SMS];

export function channelFor(platform: string): ChannelDefinition | undefined {
	return ALL_CHANNELS.find((channel) => channel.platform === platform);
}
