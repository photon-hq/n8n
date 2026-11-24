import type { INode, NodeApiError } from 'n8n-workflow';
import type { Platform } from './types';

export interface FriendlyError {
	message: string;
	/** Extra text shown under the message in n8n, usually the action to take. */
	description?: string;
}

/** problem `code` → what the user sees. Filled in from the plan's error table. */
export const PROBLEM_MESSAGES: Record<string, FriendlyError> = {};

/** Turns an HTTP error (problem+json or otherwise) into a NodeApiError with a friendly message. */
export function toNodeApiError(
	_node: INode,
	_error: unknown,
	_context?: { platform?: Platform; itemIndex?: number },
): NodeApiError {
	throw new Error('not implemented');
}
