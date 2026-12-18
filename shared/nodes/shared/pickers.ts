import { NodeOperationError } from 'n8n-workflow';
import type { ILoadOptionsFunctions, INode, INodePropertyOptions } from 'n8n-workflow';
import { channelFor } from './channels';
import type { ChannelDefinition } from './channels';
import { photonPaginate, photonRequest } from './transport';
import type { Platform, PhotonContext, PhotonResource } from './types';

interface CurrentOrganization {
	organizationId: string;
	name: string;
}

interface Project {
	projectId: string;
	name: string;
	slug?: string;
}

/**
 * Project dropdown: GET /v1/organizations/current, then GET /v1/organizations/{id}/projects (paged).
 * Option name is the project name, value is the `pho_prj_` ID.
 */
export async function getProjects(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const organization = await photonRequest<CurrentOrganization>(this, {
		method: 'GET',
		path: '/v1/organizations/current',
	});
	const projects = await photonPaginate<Project>(
		this,
		{
			method: 'GET',
			path: `/v1/organizations/${encodeURIComponent(organization.organizationId)}/projects`,
			qs: { pageSize: 100 },
		},
		'projects',
	);
	return projects
		.map((project) => ({
			name: project.name || project.projectId,
			value: project.projectId,
			...(project.slug ? { description: project.slug } : {}),
		}))
		.sort((a, b) => a.name.localeCompare(b.name));
}

/** Lists active resources for the selected project that have `ability` (= the platform value). */
export async function listLines(
	ctx: PhotonContext,
	projectId: string,
	platform: Platform,
): Promise<PhotonResource[]> {
	const resources = await photonPaginate<PhotonResource>(
		ctx,
		{
			method: 'GET',
			path: `/v1/projects/${encodeURIComponent(projectId)}/platforms/resources`,
			qs: { ability: platform, state: 'active', pageSize: 200 },
		},
		'resources',
	);
	// The server filters already; this guards against a response that ignored a filter.
	return resources.filter(
		(resource) => resource.state === 'active' && isLineOf(resource, platform),
	);
}

/**
 * Whether a resource is a line of the channel: it has the channel's ability (a number may have
 * several), or lists no abilities at all.
 */
export function isLineOf(resource: PhotonResource, platform: Platform): boolean {
	return !Array.isArray(resource.abilities) || resource.abilities.includes(platform);
}

function detailString(resource: PhotonResource, key: string): string | undefined {
	const value = resource.detail?.[key];
	return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * The line's own handle: its phone number (iMessage `cosmos_line`, SMS `voip_line`,
 * WhatsApp Business `whatsapp_sender`), its bot username without `@` (`telegram_bot`)
 * or its domain (`email_domain`). Undefined when the detail has none.
 */
export function resourceHandle(resource: PhotonResource): string | undefined {
	switch (resource.type) {
		case 'telegram_bot':
			return detailString(resource, 'username')?.replace(/^@/, '');
		case 'email_domain':
			return detailString(resource, 'domain');
		default:
			return detailString(resource, 'phoneNumber');
	}
}

/**
 * Human label for a line, from `detail`:
 * - iMessage (`cosmos_line`) and SMS (`voip_line`): the phone number; SMS adds "(activating)"
 *   while the number is still being set up.
 * - WhatsApp Business (`whatsapp_sender`): the display name and phone number.
 * - Telegram (`telegram_bot`): `@username`, plus the bot's display name.
 * - Email (`email_domain`): the domain.
 * Shared iMessage/WhatsApp lines are not project resources (they are per-contact assignments),
 * so every resource listed here is a dedicated line.
 */
export function lineLabel(resource: PhotonResource): string {
	const handle = resourceHandle(resource);
	const fallback = resource.id;
	switch (resource.type) {
		case 'telegram_bot': {
			if (!handle) return detailString(resource, 'displayName') ?? fallback;
			const displayName = detailString(resource, 'displayName');
			return displayName ? `@${handle} (${displayName})` : `@${handle}`;
		}
		case 'whatsapp_sender': {
			const displayName = detailString(resource, 'displayName');
			if (handle && displayName) return `${displayName} (${handle})`;
			return handle ?? displayName ?? fallback;
		}
		case 'voip_line': {
			const label = handle ?? fallback;
			return resource.detail?.activationState === 'activating' ? `${label} (activating)` : label;
		}
		default:
			return handle ?? fallback;
	}
}

function projectIdFrom(value: unknown): string | undefined {
	if (typeof value === 'string') return value.trim() || undefined;
	// Resource locator values arrive as { __rl, mode, value }.
	if (typeof value === 'object' && value !== null && 'value' in value) {
		return projectIdFrom((value as { value: unknown }).value);
	}
	return undefined;
}

/**
 * "This project has no <channel> number yet", linking to where to get one. The From dropdown and
 * a send that runs without a line both use it, so the editor and the run say the same thing.
 */
export function noLineError(
	node: INode,
	emptyState: { message: string; url: string },
	itemIndex?: number,
): NodeOperationError {
	return new NodeOperationError(node, emptyState.message, {
		description: `Get one here: ${emptyState.url}`,
		...(itemIndex !== undefined ? { itemIndex } : {}),
	});
}

/**
 * Throws `noLineError` when the project has no line for the channel. Channels with shared lines
 * (iMessage) always have one, so they aren't checked.
 */
export async function assertChannelHasLines(
	ctx: PhotonContext,
	channel: Pick<ChannelDefinition, 'platform' | 'emptyState' | 'assignmentsSegment'>,
	projectId: string,
	itemIndex?: number,
): Promise<void> {
	if (channel.assignmentsSegment) return;
	const lines = await listLines(ctx, projectId, channel.platform);
	if (lines.length === 0) throw noLineError(ctx.getNode(), channel.emptyState, itemIndex);
}

/** From value meaning "the shared line the contact is assigned to". */
export const SHARED_LINE = 'shared';

/**
 * Builds a loadOptions method for the From dropdown of one channel.
 * When the project has no line for the channel, throws a NodeOperationError whose message says so
 * and whose description links to where to get one (the `emptyState` URL).
 * Option values are resource IDs; read the handle with `resourceHandle` after fetching the resource.
 *
 * - `sharedLine`: offer "Shared Line (Automatic)" first (and only, when there is no dedicated line).
 * - `allowEmpty`: return an empty list instead of throwing, for optional filters such as a
 *   trigger's "Only These Lines" on a project that only uses shared lines.
 * - `conversationLine`: offer "Line in the Conversation (Automatic)" (value `''`) first, for an
 *   action node's From. Replies leave From empty; without this option the editor marks the empty
 *   value as unsupported.
 */

export function makeGetLines(
	platform: Platform,
	emptyState: { message: string; url: string },
	options: { sharedLine?: boolean; allowEmpty?: boolean; conversationLine?: boolean } = {},
): (this: ILoadOptionsFunctions) => Promise<INodePropertyOptions[]> {
	return async function (this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const projectId = projectIdFrom(this.getCurrentNodeParameter('project'));
		if (!projectId) {
			throw new NodeOperationError(this.getNode(), 'Pick a project first.', {
				description: 'Choose a Photon project in the Project field, then open this list again.',
			});
		}
		const lines = await listLines(this, projectId, platform);
		// Shared lines are not project resources: each contact is assigned a line. Offer them as
		// one automatic choice that sends from the line the contact is assigned to.
		const shared: INodePropertyOptions[] = options.sharedLine
			? [
					{
						name: 'Shared Line (Automatic)',
						value: SHARED_LINE,
						description: "Send from the shared line the contact is assigned to",
					},
				]
			: [];
		const automatic: INodePropertyOptions[] = options.conversationLine
			? [
					{
						name: 'Line in the Conversation (Automatic)',
						value: '',
						description: 'For This Conversation: reply from the line the conversation is with',
					},
				]
			: [];
		if (lines.length === 0 && shared.length) return [...automatic, ...shared];
		if (lines.length === 0 && options.allowEmpty) return [];
		if (lines.length === 0) throw noLineError(this.getNode(), emptyState);
		return [
			...automatic,
			...shared,
			...lines
				.map((line) => ({ name: lineLabel(line), value: line.id }))
				.sort((a, b) => a.name.localeCompare(b.name)),
		];
	};
}

/**
 * Lines of the channel chosen in the node's Channel field, for the Messaging (Photon) nodes.
 * `conversationLine` adds the reply's automatic line first; it needs no channel, since a reply
 * uses the conversation's channel. `sharedLine` offers the automatic shared line on channels that
 * have shared lines (the action node); the trigger lists the project's own lines only.
 */
export function makeGetChannelLines(
	options: { conversationLine?: boolean; sharedLine?: boolean } = {},
): (this: ILoadOptionsFunctions) => Promise<INodePropertyOptions[]> {
	return async function (this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const platform = this.getCurrentNodeParameter('channel') as string;
		const channel = channelFor(platform);
		if (!channel) {
			if (options.conversationLine) {
				return [
					{
						name: 'Line in the Conversation (Automatic)',
						value: '',
						description: 'For This Conversation: reply from the line the conversation is with',
					},
				];
			}
			throw new NodeOperationError(this.getNode(), 'Choose a channel first.');
		}
		return await makeGetLines(channel.platform, channel.emptyState, {
			sharedLine: options.sharedLine === true && Boolean(channel.assignmentsSegment),
			conversationLine: options.conversationLine,
		}).call(this);
	};
}
