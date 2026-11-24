import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import type { ChannelDefinition, ChannelOperation, ContentKind } from '../channels';

/**
 * Builds the parameters of an action node for one channel, or for several (Messaging (Photon)).
 * Words follow the plan: conversation (not space), contact (not user), channel (not platform),
 * From (not resource).
 */
export function buildActionProperties(
	channels: ChannelDefinition[],
	options: { multiChannel: boolean },
): INodeProperties[] {
	const ops = new Set<ChannelOperation>(channels.flatMap((channel) => channel.operations));
	const kinds = new Set<ContentKind>(channels.flatMap((channel) => channel.contentKinds));
	const startsConversations = channels.some((channel) => channel.startsConversations !== false);
	const groups = startsConversations && channels.some((channel) => channel.groups);
	const captions = channels.some((channel) => channel.captions);
	const replyTo = channels.some((channel) => channel.replyTo !== false);
	const telegram = channels.some((channel) => channel.platform === 'telegram');
	const single = channels.length === 1 ? channels[0] : undefined;

	const has = (op: ChannelOperation) => ops.has(op);
	const messageOps = (['send', 'get', 'getAll', 'markRead', 'edit', 'delete'] as const).filter(
		(op) => has(`message.${op}`),
	);
	const contactOps = (['add', 'remove'] as const).filter((op) => has(`contact.${op}`));
	const conversationOps = (['typing'] as const).filter((op) => has(`conversation.${op}`));

	const resources: INodePropertyOptions[] = [{ name: 'Message', value: 'message' }];
	if (contactOps.length) resources.push({ name: 'Contact', value: 'contact' });
	if (conversationOps.length) resources.push({ name: 'Conversation', value: 'conversation' });

	const noun = single?.noun ?? 'message';
	const on = (resource: string, operation: string[]) => ({
		show: { resource: [resource], operation },
	});

	const properties: INodeProperties[] = [];

	if (options.multiChannel) {
		properties.push({
			displayName: 'Channel',
			name: 'channel',
			type: 'options',
			noDataExpression: false,
			options: channels.map((channel) => ({
				name: channel.displayName,
				value: channel.platform,
			})),
			default: 'imessage',
			description:
				'Channel to send on. When replying in a conversation, the channel of that conversation is used instead.',
		});
	}

	properties.push(
		{
			displayName: 'Project Name or ID',
			name: 'project',
			type: 'options',
			typeOptions: { loadOptionsMethod: 'getProjects' },
			required: true,
			default: '',
			description:
				'Photon project to use. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		},
		{
			displayName: 'Resource',
			name: 'resource',
			type: 'options',
			noDataExpression: true,
			options: resources,
			default: 'message',
		},
		{
			displayName: 'Operation',
			name: 'operation',
			type: 'options',
			noDataExpression: true,
			displayOptions: { show: { resource: ['message'] } },
			options: messageOps.map((op) => MESSAGE_OPERATIONS[op](noun)),
			default: 'send',
		},
	);

	if (contactOps.length) {
		properties.push({
			displayName: 'Operation',
			name: 'operation',
			type: 'options',
			noDataExpression: true,
			displayOptions: { show: { resource: ['contact'] } },
			options: contactOps.map((op) => CONTACT_OPERATIONS[op]),
			default: 'add',
		});
	}
	if (conversationOps.length) {
		properties.push({
			displayName: 'Operation',
			name: 'operation',
			type: 'options',
			noDataExpression: true,
			displayOptions: { show: { resource: ['conversation'] } },
			options: [
				{
					name: 'Show Typing',
					value: 'typing',
					action: 'Show typing in a conversation',
					description: 'Show or hide the typing indicator',
				},
			],
			default: 'typing',
		});
	}

	if (single?.sendNotice) {
		properties.push({
			displayName: single.sendNotice,
			name: 'sendNotice',
			type: 'notice',
			default: '',
			displayOptions: on('message', ['send']),
		});
	}

	// ── Send message ────────────────────────────────────────────────────────────
	const sendToOptions: INodePropertyOptions[] = [];
	if (startsConversations) {
		sendToOptions.push({
			name: 'Contact',
			value: 'contact',
			description: 'Send to one phone number, email or username',
		});
	}
	if (groups) {
		sendToOptions.push({
			name: 'Group',
			value: 'group',
			description: 'Start or continue a group conversation with several people',
		});
	}
	sendToOptions.push({
		name: 'This Conversation',
		value: 'conversation',
		description: 'Reply in an existing conversation, for example the one a trigger received',
	});

	properties.push(
		{
			displayName: 'Send To',
			name: 'sendTo',
			type: 'options',
			options: sendToOptions,
			default: 'conversation',
			displayOptions: on('message', ['send']),
		},
		{
			displayName: 'From Name or ID',
			name: 'from',
			type: 'options',
			typeOptions: {
				loadOptionsMethod: 'getLines',
				loadOptionsDependsOn: options.multiChannel ? ['project', 'channel'] : ['project'],
			},
			default: '',
			description:
				'Line or number to send from. Leave empty when replying in a conversation to use its line. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			displayOptions: { show: { resource: ['message'], operation: ['send'] } },
		},
	);
	if (startsConversations) {
		properties.push({
			displayName: 'To',
			name: 'to',
			type: 'string',
			default: '',
			required: true,
			placeholder: single?.toPlaceholder ?? '+14155550123',
			description: 'Phone number in any common format, or email address where the channel supports it',
			displayOptions: { show: { resource: ['message'], operation: ['send'], sendTo: ['contact'] } },
		});
	}
	if (groups) {
		properties.push({
			displayName: 'Recipients',
			name: 'recipients',
			type: 'string',
			default: '',
			required: true,
			placeholder: '+14155550123, +14155550124',
			description: 'Phone numbers or emails, separated by commas or new lines',
			displayOptions: { show: { resource: ['message'], operation: ['send'], sendTo: ['group'] } },
		});
	}
	properties.push(
		{
			displayName: 'Conversation ID',
			name: 'conversationId',
			type: 'string',
			default: '={{ $json.conversationId }}',
			required: true,
			description: 'ID of the conversation to reply in. Triggers output it as conversationId.',
			displayOptions: {
				show: { resource: ['message'], operation: ['send'], sendTo: ['conversation'] },
			},
		},
		{
			displayName: 'Content',
			name: 'contentKind',
			type: 'options',
			options: CONTENT_OPTIONS.filter((option) => kinds.has(option.value as ContentKind)),
			default: 'text',
			displayOptions: on('message', ['send']),
		},
		{
			displayName: 'Message',
			name: 'text',
			type: 'string',
			typeOptions: { rows: 4 },
			default: '',
			required: true,
			displayOptions: { show: { resource: ['message'], operation: ['send'], contentKind: ['text'] } },
		},
		{
			displayName: 'Input Binary Field',
			name: 'binaryProperty',
			type: 'string',
			default: 'data',
			required: true,
			hint: 'The name of the input binary field containing the file',
			displayOptions: {
				show: { resource: ['message'], operation: ['send'], contentKind: ['file', 'voice'] },
			},
		},
	);
	if (kinds.has('album')) {
		properties.push({
			displayName: 'Input Binary Fields',
			name: 'albumBinaryProperties',
			type: 'string',
			default: 'data',
			required: true,
			placeholder: 'photo1, photo2, video',
			hint: 'Names of the input binary fields to send together, separated by commas (2 to 10)',
			displayOptions: { show: { resource: ['message'], operation: ['send'], contentKind: ['album'] } },
		});
	}
	if (captions) {
		properties.push({
			displayName: 'Caption',
			name: 'caption',
			type: 'string',
			default: '',
			description: 'Text shown under the file or album',
			displayOptions: {
				show: { resource: ['message'], operation: ['send'], contentKind: ['file', 'album'] },
			},
		});
	}

	const sendOptions: INodeProperties[] = [
		{
			displayName: 'Idempotency Key',
			name: 'idempotencyKey',
			type: 'string',
			default: '',
			description:
				'Sends with the same key are only delivered once. By default the node builds one from the execution, node and item, so "Retry on Fail" never sends twice. Re-running a whole execution can send again; to prevent that, set this to an expression based on an ID in the input, such as an order ID.',
		},
	];
	if (replyTo) {
		sendOptions.push({
			displayName: 'Reply to Message ID',
			name: 'replyToMessageId',
			type: 'string',
			default: '',
			description: 'Show this message as a reply to an earlier message',
		});
	}
	if (kinds.has('text')) {
		sendOptions.push({
			displayName: 'Text Format',
			name: 'textFormat',
			type: 'options',
			options: [
				{ name: 'Plain Text', value: 'plain' },
				{ name: 'Markdown', value: 'markdown' },
			],
			default: 'plain',
		});
	}
	if (telegram) {
		sendOptions.push({
			displayName: 'Send as File (Telegram)',
			name: 'telegramSendAsFile',
			type: 'boolean',
			default: false,
			description:
				'Whether to send photos and videos as files, without compression. Needed for photos over 10 MB.',
		});
	}
	properties.push({
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: on('message', ['send']),
		options: sendOptions.sort((a, b) => a.displayName.localeCompare(b.displayName)),
	});

	// ── Message by ID: get, mark read, edit, delete ────────────────────────────
	const byId = messageOps.filter((op) => ['get', 'markRead', 'edit', 'delete'].includes(op));
	if (byId.length) {
		properties.push({
			displayName: 'Message ID',
			name: 'messageId',
			type: 'string',
			default: '={{ $json.messageId }}',
			required: true,
			displayOptions: on('message', [...byId]),
		});
	}
	if (has('message.edit')) {
		properties.push({
			displayName: 'New Text',
			name: 'text',
			type: 'string',
			typeOptions: { rows: 4 },
			default: '',
			required: true,
			displayOptions: on('message', ['edit']),
		});
	}

	// ── Get many ───────────────────────────────────────────────────────────────
	properties.push(
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			default: false,
			description: 'Whether to return all results or only up to a given limit',
			displayOptions: on('message', ['getAll']),
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			typeOptions: { minValue: 1 },
			default: 50,
			description: 'Max number of results to return',
			displayOptions: { show: { resource: ['message'], operation: ['getAll'], returnAll: [false] } },
		},
		{
			displayName: 'Filters',
			name: 'filters',
			type: 'collection',
			placeholder: 'Add Filter',
			default: {},
			displayOptions: on('message', ['getAll']),
			options: [
				{
					displayName: 'Conversation ID',
					name: 'conversationId',
					type: 'string',
					default: '',
				},
				{
					displayName: 'Direction',
					name: 'direction',
					type: 'options',
					options: [
						{ name: 'Received', value: 'received' },
						{ name: 'Sent', value: 'sent' },
					],
					default: 'received',
				},
				{
					displayName: 'Created After',
					name: 'createdSince',
					type: 'dateTime',
					default: '',
				},
			],
		},
	);

	// ── Contacts (shared-line assignments) ─────────────────────────────────────
	if (contactOps.length) {
		properties.push(
			{
				displayName: 'Phone Number or Email',
				name: 'handle',
				type: 'string',
				default: '',
				required: true,
				placeholder: '+14155550123',
				description: 'The contact to add to, or remove from, your shared line',
				displayOptions: on('contact', [...contactOps]),
			},
			{
				displayName: 'Additional Fields',
				name: 'contactFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: on('contact', ['add']),
				options: [
					{
						displayName: 'Email Invite To',
						name: 'email',
						type: 'string',
						placeholder: 'name@email.com',
						default: '',
						description: 'Email the contact an invite with the line number to text',
					},
					{ displayName: 'First Name', name: 'firstName', type: 'string', default: '' },
					{ displayName: 'Last Name', name: 'lastName', type: 'string', default: '' },
				],
			},
		);
	}

	// ── Conversation typing ────────────────────────────────────────────────────
	if (conversationOps.length) {
		properties.push(
			{
				displayName: 'Conversation ID',
				name: 'conversationId',
				type: 'string',
				default: '={{ $json.conversationId }}',
				required: true,
				displayOptions: on('conversation', ['typing']),
			},
			{
				displayName: 'Typing',
				name: 'typing',
				type: 'boolean',
				default: true,
				description: 'Whether to show the typing indicator (true) or hide it (false)',
				displayOptions: on('conversation', ['typing']),
			},
		);
	}

	return properties;
}

const CONTENT_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Text', value: 'text' },
	{ name: 'Image or File', value: 'file' },
	{ name: 'Voice Note', value: 'voice' },
	{ name: 'Album', value: 'album', description: 'Several photos or videos in one message' },
];

const MESSAGE_OPERATIONS: Record<string, (noun: string) => INodePropertyOptions> = {
	send: (noun) => ({
		name: 'Send',
		value: 'send',
		action: `Send ${article(noun)} ${noun}`,
		description: 'Send a message, or reply in a conversation',
	}),
	get: () => ({ name: 'Get', value: 'get', action: 'Get a message', description: 'Get a message by ID' }),
	getAll: () => ({
		name: 'Get Many',
		value: 'getAll',
		action: 'Get many messages',
		description: 'List messages, newest first',
	}),
	markRead: () => ({
		name: 'Mark as Read',
		value: 'markRead',
		action: 'Mark a message as read',
	}),
	edit: () => ({ name: 'Edit', value: 'edit', action: 'Edit a message', description: 'Change the text of a sent message' }),
	delete: () => ({ name: 'Delete', value: 'delete', action: 'Delete a message', description: 'Delete a sent message' }),
};

const CONTACT_OPERATIONS: Record<string, INodePropertyOptions> = {
	add: {
		name: 'Add',
		value: 'add',
		action: 'Add a contact to your shared line',
		description: 'Let a contact text your shared line, so the line can reply to them',
	},
	remove: {
		name: 'Remove',
		value: 'remove',
		action: 'Remove a contact from your shared line',
		description: 'Free the shared-line seat this contact uses',
	},
};

function article(noun: string): string {
	return /^[aeiou]/i.test(noun) || /^(SMS|iMessage)$/.test(noun) ? 'an' : 'a';
}
