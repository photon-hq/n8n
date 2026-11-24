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

/**
 * Every channel, in the order the Messaging (Photon) node lists them.
 * Channel issues add their definition here.
 */
export const ALL_CHANNELS: ChannelDefinition[] = [IMESSAGE];

export function channelFor(platform: string): ChannelDefinition | undefined {
	return ALL_CHANNELS.find((channel) => channel.platform === platform);
}
