import type { IExecuteFunctions } from 'n8n-workflow';
import type { Platform } from './types';

/**
 * Normalizes a phone number to E.164 (default country US when no `+`) or lowercases an email.
 * Telegram handles pass through unchanged. Throws a friendly error on invalid input.
 */
export function normalizeHandle(_platform: Platform, _raw: string): string {
	throw new Error('not implemented');
}

/**
 * Resolves the agent user that sends from a line (resource), for `senderId`.
 * Confirm how a resource maps to its agent user in base-bffs/platforms (likely
 * POST /users {platform, handle: <line handle>} returning kind "agent"). Cached per execution.
 */
export async function resolveSender(
	_ctx: IExecuteFunctions,
	_projectId: string,
	_platform: Platform,
	_resourceId: string,
): Promise<{ senderId: string; handle: string }> {
	throw new Error('not implemented');
}

/**
 * Handles → users (POST /users) → space (POST /spaces with the sender plus the users), idempotent.
 * Validates participant limits for the platform. Cached per execution.
 */
export async function resolveSpace(
	_ctx: IExecuteFunctions,
	_args: {
		projectId: string;
		platform: Platform;
		senderId: string;
		handles: string[];
		itemIndex: number;
		operation: string;
	},
): Promise<{ spaceId: string; participantIds: string[] }> {
	throw new Error('not implemented');
}
