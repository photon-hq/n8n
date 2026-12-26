import { NodeOperationError } from 'n8n-workflow';
import type {
	IDataObject,
	IHookFunctions,
	INodeProperties,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import type { ChannelDefinition } from '../channels';
import { asNodeError } from '../errors';
import { isLineOf, resourceHandle } from '../pickers';
import { photonRequest } from '../transport';
import {
	createDestination,
	deleteDestination,
	destinationExists,
	getStoredDestination,
} from '../webhook/destinations';
import { EVENT_TYPES, flattenEvent, hasSeen, isOwnMessage, markSeen } from '../webhook/events';
import { verifyWebhookSignature, WebhookVerificationError } from '../webhook/signature';
import type { PhotonEvent, PhotonResource } from '../types';

const LINE_HANDLES_KEY = 'lineHandles';

/**
 * `multiChannel` is true for a trigger of several channels, which has one required Channel and the
 * required Lines of that channel. It is false for a trigger of one channel, which has an optional
 * "Only These Lines".
 */
export interface TriggerOptions {
	multiChannel: boolean;
}

/** Parameters of a trigger for `channels`. With several channels a Channel and its Lines are added. */
export function buildTriggerProperties(
	channels: ChannelDefinition[],
	options: TriggerOptions,
): INodeProperties[] {
	const single = channels.length === 1 ? channels[0] : undefined;
	const properties: INodeProperties[] = [];

	if (single?.triggerNotice) {
		properties.push({
			displayName: single.triggerNotice,
			name: 'setupNotice',
			type: 'notice',
			default: '',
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
				'Photon project to listen to. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		},
	);

	if (options.multiChannel) {
		// The Messaging (Photon) trigger listens to the lines the user picks on one channel, so it
		// never starts for every line in a project by accident.
		properties.push(
			{
				displayName: 'Channel',
				name: 'channel',
				type: 'options',
				options: channels.map((channel) => ({
					name: channel.displayName,
					value: channel.platform,
				})),
				required: true,
				default: 'imessage',
				description: 'Channel to listen to',
			},
			{
				displayName: 'Lines Names or IDs',
				name: 'lines',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getLines', loadOptionsDependsOn: ['project', 'channel'] },
				required: true,
				default: [],
				description:
					'Lines to listen to: the trigger runs for messages to or from these lines. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
		);
		for (const channel of channels) {
			if (!channel.messagingTriggerNotice) continue;
			properties.push({
				displayName: channel.messagingTriggerNotice,
				name: `${channel.platform}Notice`,
				type: 'notice',
				default: '',
				displayOptions: { show: { channel: [channel.platform] } },
			});
		}
	}

	properties.push(
		{
			displayName: 'Trigger On',
			name: 'events',
			type: 'multiOptions',
			required: true,
			options: [
				{
					name: 'New Message',
					value: EVENT_TYPES.received,
					description: 'Someone sent a message to one of your lines',
				},
				{
					name: 'Delivered',
					value: EVENT_TYPES.delivered,
					description: 'A message you sent was delivered',
				},
				{
					name: 'Failed',
					value: EVENT_TYPES.failed,
					description: 'A message you sent could not be delivered',
				},
				...(channels.some((channel) => channel.changeEvents)
					? [
							{
								name: 'Edited',
								value: EVENT_TYPES.updated,
								description: 'A message was edited (iMessage and Telegram only)',
							},
							{
								name: 'Deleted',
								value: EVENT_TYPES.deleted,
								description:
									'A message was unsent, or a reaction removed (iMessage and Telegram only)',
							},
						]
					: []),
			],
			default: [EVENT_TYPES.received],
		},
		{
			// Shown when New Message is chosen together with Delivered or Failed: shown while
			// "message.received" is selected, hidden while it is the only selection.
			displayName:
				'Delivered and Failed also run for the replies this workflow sends, and "Ignore Messages Sent by This Project" does not skip them. If this workflow replies to messages, trigger on New Message only, or check the "event" field before replying. Otherwise each reply starts the workflow again. Edited and Deleted skip your own lines\' changes while that option is on.',
			name: 'replyLoopNotice',
			type: 'notice',
			default: '',
			displayOptions: {
				show: { events: [EVENT_TYPES.received] },
				hide: { events: [{ _cnd: { eq: EVENT_TYPES.received } }] },
			},
		},
	);

	const triggerOptions: INodeProperties[] = [
		{
			displayName: 'Ignore Messages Sent by This Project',
			name: 'ignoreOwn',
			type: 'boolean',
			default: true,
			description:
				"Whether to skip New Message, Edited and Deleted events for messages sent by this project's dedicated lines. Messages sent from a shared line are not skipped, and Delivered and Failed events always run.",
		},
		{
			displayName: 'Include Raw Event',
			name: 'includeRaw',
			type: 'boolean',
			default: false,
			description: 'Whether to add the full Photon event under "raw"',
		},
	];
	if (single) {
		triggerOptions.push({
			displayName: 'Only These Lines Names or IDs',
			name: 'lines',
			type: 'multiOptions',
			typeOptions: { loadOptionsMethod: 'getLines', loadOptionsDependsOn: ['project'] },
			default: [],
			description:
				'Only trigger for messages to or from these lines. Leave empty for every line. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		});
	}
	properties.push({
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		options: triggerOptions.sort((a, b) => a.displayName.localeCompare(b.displayName)),
	});

	return properties;
}

/** Webhook lifecycle shared by every trigger, for a trigger of `channels`. */
export function makeTriggerWebhookMethods(channels: ChannelDefinition[]) {
	return {
	default: {
		async checkExists(this: IHookFunctions): Promise<boolean> {
			const projectId = this.getNodeParameter('project') as string;
			const events = this.getNodeParameter('events') as string[];
			return await destinationExists(this, { projectId, events });
		},
		async create(this: IHookFunctions): Promise<boolean> {
			const projectId = this.getNodeParameter('project') as string;
			const events = this.getNodeParameter('events') as string[];
			if (!Array.isArray(events) || events.length === 0) {
				throw new NodeOperationError(this.getNode(), 'Choose at least one event in Trigger On.');
			}
			// Resolve "Only These Lines" first, so a line that can't be resolved fails activation
			// before a webhook destination is created.
			await storeLineHandles(this, projectId, channels);
			await createDestination(this, { projectId, events });
			return true;
		},
		async delete(this: IHookFunctions): Promise<boolean> {
			return await deleteDestination(this);
		},
	},
	};
}

/**
 * Content types that are actions, not messages: typing indicators, read receipts and profile
 * shares (`typing` and `profile` since contracts 0.39.0; `space.typing.update` before it).
 */
const NON_MESSAGE_CONTENT = new Set(['typing', 'profile', 'space.typing.update', 'message.read']);

/** Content whose `message.updated` is a poll or vote tally change, not an edit. */
const POLL_CONTENT = new Set(['poll', 'poll.vote']);

/** Events that carry a Message after it changed: an edit or a deletion. */
const CHANGE_EVENTS = new Set<string>([EVENT_TYPES.updated, EVENT_TYPES.deleted]);

/** Handles one delivery: verify, drop duplicates, filter, flatten. */
export async function handleWebhook(
	ctx: IWebhookFunctions,
	channels: ChannelDefinition[],
): Promise<IWebhookResponseData> {
	const res = ctx.getResponseObject();
	const req = ctx.getRequestObject();
	const staticData = ctx.getWorkflowStaticData('node');
	const stored = getStoredDestination(staticData);

	if (!stored?.signingSecret) {
		// Usually a delivery that arrives while n8n is still saving a new destination (static data is
		// saved after every trigger in the workflow is set up). Never 410: Photon disables a
		// destination that answers 410. 503 makes it retry; a real orphan is answered 404 by n8n.
		res.setHeader('Retry-After', '5');
		res.status(503).json({ error: 'This trigger is starting. Try again shortly.' });
		return { noWebhookResponse: true };
	}

	const rawBody: Buffer | undefined =
		(req as unknown as { rawBody?: Buffer }).rawBody ?? (await readRawBody(req));
	if (!rawBody) {
		res.status(400).json({ error: 'Missing body.' });
		return { noWebhookResponse: true };
	}

	let webhookId: string;
	try {
		({ webhookId } = verifyWebhookSignature(
			rawBody,
			ctx.getHeaderData() as Record<string, string | string[] | undefined>,
			stored.signingSecret,
		));
	} catch (error) {
		if (error instanceof WebhookVerificationError) {
			res.status(401).json({ error: error.message });
			return { noWebhookResponse: true };
		}
		throw asNodeError(ctx.getNode(), error);
	}

	let event: PhotonEvent;
	try {
		event = JSON.parse(rawBody.toString('utf8')) as PhotonEvent;
	} catch {
		res.status(400).json({ error: 'Body is not JSON.' });
		return { noWebhookResponse: true };
	}
	// The signed webhook-id must be the event's own id, so a signed body can't be relabelled.
	if (event.id !== webhookId) {
		res.status(401).json({ error: 'webhook-id does not match the event.' });
		return { noWebhookResponse: true };
	}
	if (hasSeen(staticData, webhookId)) {
		res.status(200).json({ received: true, duplicate: true });
		return { noWebhookResponse: true };
	}
	// Recorded only for deliveries answered 200 (skipped or emitted). A rejected one (bad body,
	// mismatched id, an error while reading it) is not, so Photon's retry is processed again.
	const accept = () => {
		markSeen(staticData, webhookId);
	};
	const object = (event.data?.object ?? {}) as IDataObject;
	const platform = object.platform as string | undefined;
	const options = ctx.getNodeParameter('options', {}) as IDataObject;
	const events = ctx.getNodeParameter('events', []) as string[];

	const skip = (reason: string): IWebhookResponseData => {
		accept();
		res.status(200).json({ received: true, skipped: reason });
		return { noWebhookResponse: true };
	};

	if (!events.includes(event.type)) return skip('event');
	// Typing indicators and read receipts travel as messages (and can be delivered or fail, for
	// example a typing indicator that expires), but they are not messages to a workflow.
	const contentType = (object.content as IDataObject | undefined)?.type;
	if (typeof contentType === 'string' && NON_MESSAGE_CONTENT.has(contentType)) {
		return skip('not a message');
	}
	if (!platform || !channels.some((channel) => channel.platform === platform)) return skip('channel');
	if (channels.length > 1) {
		if (ctx.getNodeParameter('channel', '') !== platform) return skip('channel');
	}
	const ownSkippable = event.type === EVENT_TYPES.received || CHANGE_EVENTS.has(event.type);
	if (options.ignoreOwn !== false && ownSkippable && isOwnMessage(event)) {
		return skip('own message');
	}
	// message.updated also reports poll changes and vote tallies, which aren't edits.
	const isPoll = typeof contentType === 'string' && POLL_CONTENT.has(contentType);
	if (event.type === EVENT_TYPES.updated && isPoll) return skip('not an edit');
	const output = flattenEvent(event, { includeRaw: options.includeRaw === true });
	const lines = selectedLines(ctx, channels);
	// Lines are required on the Messaging trigger (the same condition activation uses).
	// An empty selection at delivery (for example an expression that resolved to nothing) must not
	// turn the filter off, so fail closed.
	if (channels.length > 1 && lines.length === 0) {
		return skip('line');
	}
	// Gate on the selection, not on the stored handles: an empty handle list must never turn the
	// filter off.
	if (lines.length) {
		// Only the handles of lines selected now count: a line removed from the selection after
		// activation must stop matching even if its handle is still stored.
		const lineHandles = storedLineHandles(staticData, lines);
		// The line is the recipient of a received message, and the sender of a sent one. An edit or
		// deletion carries the Message itself, so its status tells which.
		const received =
			event.type === EVENT_TYPES.received ||
			(CHANGE_EVENTS.has(event.type) && object.status === 'received');
		const line = received ? output.to : output.from;
		// A Telegram bot's user handle is its numeric ID, not the username the line lists, so the
		// line user's details.resourceId (set for every dedicated line) is matched too.
		const lineUser = (received ? object.receivedBy : object.sentBy) as IDataObject | undefined;
		const resourceId = (lineUser?.details as IDataObject | undefined)?.resourceId;
		const byResource = typeof resourceId === 'string' && lines.includes(resourceId);
		const byHandle = typeof line === 'string' && lineHandles.includes(line);
		if (!byHandle && !byResource) return skip('line');
	}

	accept();
	return { workflowData: [ctx.helpers.returnJsonArray([output])] };
}

/**
 * The selected lines (line resource IDs): Lines on the Messaging (Photon) trigger, where at least
 * one is required, and "Only These Lines" on a channel trigger, where empty means every line. An
 * expression may give a string instead of a list ("pho_res_a, pho_res_b"), which is split on
 * commas, so the filter never turns off silently.
 */
function selectedLines(
	ctx: IHookFunctions | IWebhookFunctions,
	channels: ChannelDefinition[],
): string[] {
	const lines =
		channels.length > 1
			? ctx.getNodeParameter('lines', [])
			: (ctx.getNodeParameter('options', {}) as IDataObject).lines;
	const values = Array.isArray(lines) ? lines : typeof lines === 'string' ? lines.split(',') : [];
	return values
		.filter((line): line is string => typeof line === 'string')
		.map((line) => line.trim())
		.filter((line) => line !== '');
}

/**
 * Handles stored for the currently selected lines. Stored as `{ [resourceId]: handle }`; the old
 * array format (no resource IDs) is treated as no handles, so those lines match by resource ID only.
 */
function storedLineHandles(staticData: IDataObject, lines: string[]): string[] {
	const stored = staticData[LINE_HANDLES_KEY];
	if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return [];
	const byResource = stored as IDataObject;
	const handles: string[] = [];
	for (const resourceId of lines) {
		if (!Object.prototype.hasOwnProperty.call(byResource, resourceId)) continue;
		const handle = byResource[resourceId];
		if (typeof handle === 'string' && handle !== '') handles.push(handle);
	}
	return handles;
}

/**
 * Resolves "Only These Lines" (resource IDs) to handles once, when the trigger activates.
 * A selected line that can't be resolved to a handle fails activation, so the filter never
 * silently matches fewer lines than were chosen.
 */
async function storeLineHandles(
	ctx: IHookFunctions,
	projectId: string,
	channels: ChannelDefinition[],
): Promise<void> {
	const staticData = ctx.getWorkflowStaticData('node');
	const lines = selectedLines(ctx, channels);
	const required = channels.length > 1;
	const field = required ? 'Lines' : 'Only These Lines';
	const channel = required
		? channels.find((each) => each.platform === ctx.getNodeParameter('channel', ''))
		: undefined;
	if (required && !channel) {
		const value = String(ctx.getNodeParameter('channel', ''));
		throw new NodeOperationError(ctx.getNode(), `Unknown Channel "${value}".`, {
			description: `Channel must be one of: ${channels.map((each) => each.platform).join(', ')}.`,
		});
	}
	if (required && lines.length === 0) {
		throw new NodeOperationError(ctx.getNode(), 'Choose at least one line in Lines.', {
			description:
				'The trigger listens to the lines you choose. Pick the channel, then choose its lines from the list.',
		});
	}
	const handles: IDataObject = {};
	for (const resourceId of lines) {
		let resource: PhotonResource | undefined;
		try {
			resource = await photonRequest<PhotonResource>(ctx, {
				method: 'GET',
				path: `/v1/projects/${encodeURIComponent(projectId)}/platforms/resources/${encodeURIComponent(resourceId)}`,
			});
		} catch (error) {
			// Other failures (sign-in, network) already explain themselves.
			if ((error as { httpCode?: unknown }).httpCode !== '404') throw asNodeError(ctx.getNode(), error);
			throw new NodeOperationError(
				ctx.getNode(),
				`The line "${resourceId}" in ${field} was not found in this project.`,
				{
					description:
						`Choose the line again from the list, or remove it from ${field}, then activate the trigger again.`,
				},
			);
		}
		// A line from another channel (the Channel was changed after the lines were chosen, or an
		// expression gave an ID) would never match this channel's messages.
		if (channel && resource && !isLineOf(resource, channel.platform)) {
			throw new NodeOperationError(
				ctx.getNode(),
				`The line "${resourceId}" in Lines is not on ${channel.displayName}.`,
				{
					description:
						`Choose the lines again from the list for ${channel.displayName}, or change Channel to the line's channel, then activate the trigger again.`,
				},
			);
		}
		const handle = resource ? resourceHandle(resource) : undefined;
		if (!handle) {
			throw new NodeOperationError(
				ctx.getNode(),
				`The line "${resourceId}" in ${field} has no phone number or username yet.`,
				{
					description:
						`Check the line in the Photon Dashboard, or remove it from ${field} and activate the trigger again.`,
				},
			);
		}
		handles[resourceId] = handle;
	}
	staticData[LINE_HANDLES_KEY] = handles;
}

async function readRawBody(req: unknown): Promise<Buffer | undefined> {
	const withReader = req as { readRawBody?: () => Promise<void>; rawBody?: Buffer };
	if (typeof withReader.readRawBody === 'function') {
		await withReader.readRawBody();
		return withReader.rawBody;
	}
	return undefined;
}
