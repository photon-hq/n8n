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
	const single = channels.length === 1 ? channels[0] : undefined;

	const has = (op: ChannelOperation) => ops.has(op);
	const messageOps = (['send', 'get', 'getAll', 'markRead', 'edit', 'delete'] as const).filter(
		(op) => has(`message.${op}`),
	);
	const contactOps = (['add', 'remove', 'find'] as const).filter((op) => has(`contact.${op}`));
	const assignmentOps = contactOps.filter((op) => op !== 'find');
	const conversationOps = (['find', 'typing'] as const).filter((op) => has(`conversation.${op}`));
	// The handle a Find looks up: the channel's own placeholder on a single-channel node.
	const findPlaceholder = single?.toPlaceholder ?? '+14155550123';
	const findHandleName = channels.some((channel) => channel.platform === 'imessage')
		? 'Phone Number or Email'
		: 'Phone Number';

	const resources: INodePropertyOptions[] = [{ name: 'Message', value: 'message' }];
	if (contactOps.length) resources.push({ name: 'Contact', value: 'contact' });
	if (conversationOps.length) resources.push({ name: 'Conversation', value: 'conversation' });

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
			options: messageOps.map((op) => MESSAGE_OPERATIONS[op](single)),
			default: 'send',
		},
	);

	// The first operation is the default. n8n's linter wants literal defaults, hence two branches.
	const contactOperation: INodeProperties = {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['contact'] } },
		options: contactOps.map((op) => CONTACT_OPERATIONS[op]),
		default: 'add',
	};
	if (assignmentOps.length) {
		properties.push(contactOperation);
	} else if (contactOps.length) {
		properties.push({ ...contactOperation, default: 'find' });
	}
	const conversationOperation: INodeProperties = {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['conversation'] } },
		options: conversationOps.map((op) => CONVERSATION_OPERATIONS[op]),
		default: 'find',
	};
	if (conversationOps.includes('find')) {
		properties.push(conversationOperation);
	} else if (conversationOps.length) {
		properties.push({ ...conversationOperation, default: 'typing' });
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
	// Properties whose choices depend on the channel. A single-channel node gets one copy;
	// Messaging (Photon) gets one per set of channels with the same choices (see followChannel).
	const perChannel = (
		base: INodeProperties,
		scope: 'channel' | 'newConversation',
		make: (subset: ChannelDefinition[]) => Partial<INodeProperties> | undefined,
	): INodeProperties[] => {
		if (!options.multiChannel) {
			const fields = make(channels);
			return fields ? [{ ...base, ...fields }] : [];
		}
		return followChannel(base, channels, scope, make);
	};

	properties.push(
		...perChannel(
			{
				displayName: 'Send To',
				name: 'sendTo',
				type: 'options',
				options: [],
				default: 'conversation',
				displayOptions: on('message', ['send']),
			},
			'channel',
			(subset) => ({ options: sendToOptions(subset) }),
		),
	);
	// Two copies of From: a reply can use the conversation's own line (the automatic '' choice,
	// from getReplyLines), while a new conversation needs a line, so that copy offers no automatic
	// choice and the editor marks an empty value as unsupported. It is not `required`: with Send To
	// as an expression both copies show, and a required empty From would stop every execution,
	// replies included. A Contact or Group send without a line still fails with a clear error.
	const lineDependsOn = options.multiChannel ? ['project', 'channel'] : ['project'];
	properties.push({
		displayName: 'From Name or ID',
		name: 'from',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getReplyLines', loadOptionsDependsOn: lineDependsOn },
		default: '',
		description:
			'Line or number to reply from. Keep "Line in the Conversation (Automatic)" to use the conversation\'s own line. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: {
			show: { resource: ['message'], operation: ['send'], sendTo: ['conversation'] },
		},
	});
	if (startsConversations) {
		properties.push({
			displayName: 'From Name or ID',
			name: 'from',
			type: 'options',
			typeOptions: { loadOptionsMethod: 'getLines', loadOptionsDependsOn: lineDependsOn },
			default: '',
			description:
				'Line or number to send from. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			displayOptions: {
				show: { resource: ['message'], operation: ['send'], sendTo: ['contact', 'group'] },
			},
		});
	}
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
		...perChannel(
			{
				displayName: 'Content',
				name: 'contentKind',
				type: 'options',
				options: [],
				default: 'text',
				displayOptions: on('message', ['send']),
			},
			'newConversation',
			(subset) => {
				const subsetKinds = new Set(subset.flatMap((channel) => channel.contentKinds));
				return {
					options: CONTENT_OPTIONS.filter((option) => subsetKinds.has(option.value as ContentKind)),
				};
			},
		),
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
	properties.push(
		...perChannel(
			{
				displayName: 'Caption',
				name: 'caption',
				type: 'string',
				default: '',
				description: 'Text sent with the file or album: under it on Telegram, as its own message on iMessage, in the same MMS on SMS',
				displayOptions: {
					show: { resource: ['message'], operation: ['send'], contentKind: ['file', 'album'] },
				},
			},
			'newConversation',
			// iMessage sends the caption as a text right after the file and SMS as the MMS text part, so
			// every channel that sends files takes one, not only those that show it under the file.
			(subset) =>
				subset.some((channel) =>
					channel.contentKinds.some((kind) => kind === 'file' || kind === 'album'),
				)
					? {}
					: undefined,
		),
		...perChannel(
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: on('message', ['send']),
			},
			'newConversation',
			(subset) => ({ options: sendOptions(subset) }),
		),
	);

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
		if (kinds.has('text')) {
			properties.push({
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: on('message', ['edit']),
				options: [{ ...TEXT_FORMAT }],
			});
		}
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

	// ── Contacts: Find ─────────────────────────────────────────────────────────
	if (contactOps.includes('find')) {
		properties.push({
			displayName: findHandleName,
			name: 'handle',
			type: 'string',
			default: '',
			required: true,
			placeholder: findPlaceholder,
			description: 'The contact to look up. Only contacts with a conversation in this project are found.',
			displayOptions: on('contact', ['find']),
		});
	}

	// ── Contacts (shared-line assignments) ─────────────────────────────────────
	if (assignmentOps.length) {
		properties.push(
			{
				displayName: 'Phone Number or Email',
				name: 'handle',
				type: 'string',
				default: '',
				required: true,
				placeholder: '+14155550123',
				description: 'The contact to add to, or remove from, your shared line',
				displayOptions: on('contact', [...assignmentOps]),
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

	// ── Conversations: Find ────────────────────────────────────────────────────
	if (conversationOps.includes('find')) {
		properties.push(
			{
				displayName: findHandleName,
				name: 'handle',
				type: 'string',
				default: '',
				required: true,
				placeholder: findPlaceholder,
				description:
					'Find the conversations this contact is in, direct and group, most recently active first',
				displayOptions: on('conversation', ['find']),
			},
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: on('conversation', ['find']),
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: { show: { resource: ['conversation'], operation: ['find'], returnAll: [false] } },
			},
		);
	}

	// ── Conversation typing ────────────────────────────────────────────────────
	if (conversationOps.includes('typing')) {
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

/** Send To choices for a set of channels. This Conversation is always offered. */
function sendToOptions(channels: ChannelDefinition[]): INodePropertyOptions[] {
	const startsConversations = channels.some((channel) => channel.startsConversations !== false);
	const groups = startsConversations && channels.some((channel) => channel.groups);
	const out: INodePropertyOptions[] = [];
	if (startsConversations) {
		out.push({
			name: 'Contact',
			value: 'contact',
			description: 'Send to one phone number, email or username',
		});
	}
	if (groups) {
		out.push({
			name: 'Group',
			value: 'group',
			description: 'Start or continue a group conversation with several people',
		});
	}
	out.push({
		name: 'This Conversation',
		value: 'conversation',
		description: 'Reply in an existing conversation, for example the one a trigger received',
	});
	return out;
}

/** Send > Options for a set of channels, sorted by name. */
function sendOptions(channels: ChannelDefinition[]): INodeProperties[] {
	const out: INodeProperties[] = [
		{
			displayName: 'Idempotency Key',
			name: 'idempotencyKey',
			type: 'string',
			default: '',
			description:
				'Sends with the same key are only delivered once. By default the node builds one from the execution, node and item, so "Retry on Fail" never sends twice. Re-running a whole execution can send again; to prevent that, set this to an expression based on an ID in the input, such as an order ID.',
		},
	];
	if (channels.some((channel) => channel.replyTo !== false)) {
		out.push({
			displayName: 'Reply to Message ID',
			name: 'replyToMessageId',
			type: 'string',
			default: '',
			description: 'Show this message as a reply to an earlier message',
		});
	}
	if (channels.some((channel) => channel.contentKinds.includes('text'))) {
		out.push({ ...TEXT_FORMAT });
	}
	if (channels.some((channel) => channel.platform === 'telegram')) {
		out.push({
			displayName: 'Send as File (Telegram)',
			name: 'telegramSendAsFile',
			type: 'boolean',
			default: false,
			description:
				'Whether to send photos and videos as files, without compression. Needed for photos over 10 MB.',
		});
	}
	return out.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

const CONTENT_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Text', value: 'text' },
	{ name: 'Image or File', value: 'file' },
	{ name: 'Voice Note', value: 'voice' },
	{ name: 'Album', value: 'album', description: 'Several photos or videos in one message' },
];

/*
 * Operation actions are written for an AI agent as well as for people. When a node is used as a
 * tool, n8n describes it to the model as "<action> in <node name>" (NodeHelpers.makeDescription,
 * Tool Description "Set Automatically"), and names the node after the same string, which becomes
 * the tool name. Tool names are limited to 64 characters by the model APIs, so each action stays
 * short: test/toolDescriptions.test.ts checks the length. With Tool Description "Set Manually"
 * the model gets whatever the user typed, and the field starts from this same action text: n8n
 * fills it with the node type's description (`usableAsTool.replacements.description`), and the
 * editor swaps that default for "<action> in <node name>" as soon as Set Manually is chosen
 * (NodeHelpers.getUpdatedToolDescription). Only a workflow saved with Set Manually and no
 * description, which the editor never writes, gives the model that default. So the
 * channel facts a model needs (Telegram can only reply, the WhatsApp 24-hour window, ...) can't
 * be shipped in the node; README.md suggests manual descriptions to paste instead.
 */
const MESSAGE_OPERATIONS: Record<string, (single?: ChannelDefinition) => INodePropertyOptions> = {
	send: (single) => ({
		name: 'Send',
		value: 'send',
		action: !single
			? 'Send a message or reply in a conversation'
			: single.startsConversations === false
				? `Reply in a ${single.displayName} conversation`
				: `Send or reply with ${article(single.noun)} ${single.noun}`,
		description:
			single?.startsConversations === false
				? 'Reply in a conversation'
				: 'Send a message, or reply in a conversation',
	}),
	get: () => ({
		name: 'Get',
		value: 'get',
		action: 'Get a message by its ID',
		description: 'Get a message by ID',
	}),
	getAll: () => ({
		name: 'Get Many',
		value: 'getAll',
		action: 'Get many messages, newest first',
		description: 'List messages, newest first',
	}),
	markRead: () => ({
		name: 'Mark as Read',
		value: 'markRead',
		action: 'Mark a received message as read',
	}),
	edit: () => ({
		name: 'Edit',
		value: 'edit',
		action: 'Edit the text of a message you sent',
		description: 'Change the text of a sent message',
	}),
	delete: () => ({
		name: 'Delete',
		value: 'delete',
		action: 'Delete a message you sent',
		description: 'Delete a sent message',
	}),
};

const CONVERSATION_OPERATIONS: Record<string, INodePropertyOptions> = {
	find: {
		name: 'Find',
		value: 'find',
		action: 'Find conversations with a contact',
		description: 'Find the conversations a phone number or email is in, newest activity first',
	},
	typing: {
		name: 'Show Typing',
		value: 'typing',
		action: 'Show or hide typing in a conversation',
		description: 'Show or hide the typing indicator',
	},
};

const CONTACT_OPERATIONS: Record<string, INodePropertyOptions> = {
	find: {
		name: 'Find',
		value: 'find',
		action: 'Find a contact by phone number or email',
		description: 'Look up a contact who has a conversation in this project',
	},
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

const TEXT_FORMAT: INodeProperties = {
	displayName: 'Text Format',
	name: 'textFormat',
	type: 'options',
	options: [
		{ name: 'Plain Text', value: 'plain' },
		{ name: 'Markdown', value: 'markdown' },
	],
	default: 'plain',
};

/**
 * Messaging (Photon) only: copies of one Send property, so that it offers what the selected
 * channel supports. n8n allows several properties with one name when their display rules don't
 * overlap, and shows the copy whose rules match.
 *
 * - `scope: 'channel'` (Send To): the choices depend on the Channel field alone.
 * - `scope: 'newConversation'` (Content, Caption, Options): the channel is only known when
 *   Send To is Contact or Group. A reply uses the channel of its conversation, so it offers every
 *   channel's choices, and the node checks them when it runs.
 *
 * A Channel the editor can't resolve (an expression without input data, or an unknown value)
 * gets every channel's choices.
 *
 * When it runs, n8n reads parameters with expressions unresolved, and treats a display rule that
 * meets an expression as matched. Then several copies can match, and for a collection the last
 * one decides which values are kept, so the copy with every choice always comes last.
 *
 * `make` returns the property's fields for a set of channels, or undefined to leave it out.
 */
function followChannel(
	base: INodeProperties,
	channels: ChannelDefinition[],
	scope: 'channel' | 'newConversation',
	make: (subset: ChannelDefinition[]) => Partial<INodeProperties> | undefined,
): INodeProperties[] {
	const show = base.displayOptions?.show ?? {};
	const candidates =
		scope === 'channel'
			? channels
			: channels.filter((channel) => channel.startsConversations !== false);
	const filtered = scope === 'newConversation' ? { ...show, sendTo: ['contact', 'group'] } : show;
	const out: INodeProperties[] = [];
	const add = (
		fields: Partial<INodeProperties> | undefined,
		displayOptions: INodeProperties['displayOptions'],
	) => {
		if (fields) out.push({ ...base, ...fields, displayOptions });
	};

	const groups = new Map<string, ChannelDefinition[]>();
	for (const channel of candidates) {
		const key = JSON.stringify(make([channel]) ?? null);
		groups.set(key, [...(groups.get(key) ?? []), channel]);
	}
	for (const subset of groups.values()) {
		add(make(subset), {
			show: { ...filtered, channel: subset.map((channel) => channel.platform) },
		});
	}
	add(make(candidates), {
		show: filtered,
		hide: { channel: channels.map((channel) => channel.platform) },
	});
	if (scope === 'newConversation') {
		add(make(channels), { show: { ...show, sendTo: ['conversation'] } });
	}
	return out;
}

function article(noun: string): string {
	return /^[aeiou]/i.test(noun) || /^(SMS|iMessage)$/.test(noun) ? 'an' : 'a';
}
