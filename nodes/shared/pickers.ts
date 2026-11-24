import type { ILoadOptionsFunctions, INodePropertyOptions } from 'n8n-workflow';
import type { Platform, PhotonResource } from './types';

/**
 * Project dropdown: GET /v1/organizations/current, then GET /v1/organizations/{id}/projects (paged).
 * Option name is the project name, value is the `pho_prj_` ID.
 */
export async function getProjects(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	throw new Error('not implemented');
}

/** Lists active resources for the selected project that have `ability` (= the platform value). */
export async function listLines(
	_ctx: ILoadOptionsFunctions,
	_projectId: string,
	_platform: Platform,
): Promise<PhotonResource[]> {
	throw new Error('not implemented');
}

/** Human label for a line: its phone number, email or bot username from `detail`, plus "(shared)" for shared lines. */
export function lineLabel(_resource: PhotonResource): string {
	throw new Error('not implemented');
}

/**
 * Builds a loadOptions method for the From dropdown of one channel.
 * When the project has no line for the channel, throws a NodeOperationError whose message says so
 * and whose description links to where to get one (the `emptyStateUrl`).
 */
export function makeGetLines(
	_platform: Platform,
	_emptyState: { message: string; url: string },
): (this: ILoadOptionsFunctions) => Promise<INodePropertyOptions[]> {
	throw new Error('not implemented');
}
