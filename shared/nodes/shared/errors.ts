import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import type { INode, JsonObject } from 'n8n-workflow';
import type { Platform, PhotonProblem } from './types';

export interface FriendlyError {
	message: string;
	/** Extra text shown under the message in n8n, usually the action to take. */
	description?: string;
}

const EXPIRED: FriendlyError = {
	message: 'Your Photon connection has expired.',
	description: 'Open the Photon credential in n8n and reconnect it.',
};

const NO_PERMISSION: FriendlyError = {
	message: "Your Photon connection doesn't have permission to do this.",
	description:
		'Reconnect the Photon credential and approve all the permissions it asks for, including access to this project.',
};

/** problem `code` → what the user sees. */
export const PROBLEM_MESSAGES: Record<string, FriendlyError> = {
	NOT_AUTHENTICATED: EXPIRED,
	SHARED_LINE_NOT_ASSIGNED: {
		message: "This contact isn't added to your shared line yet.",
		description: 'Add them with Contact > Add first, then send again.',
	},
	SHARED_LINE_INBOUND_REQUIRED: {
		message: 'Shared lines can only reply. This contact needs to text your line first.',
		description: 'To start conversations yourself, get a dedicated line in the Photon Dashboard.',
	},
	SHARED_LINE_GROUP_UNSUPPORTED: {
		message: "Shared lines can't send to groups.",
		description: 'To message groups, get a dedicated line in the Photon Dashboard.',
	},
	SHARED_LINE_CAP_EXCEEDED: {
		message: "Your plan's shared-line seats are full.",
		description:
			'Upgrade your plan in the Photon Dashboard, or remove a contact from your shared line.',
	},
	ASSIGNMENT_EXISTS: {
		message: 'This contact is already on your shared line.',
		description: 'Remove them with Contact > Remove first if you want to add them again.',
	},
	IMESSAGE_MODE_DEDICATED: {
		message: 'This project uses a dedicated iMessage line, so it has no shared line to add contacts to.',
		description:
			'Send from your dedicated line in "From". Dedicated lines need no Contact > Add step.',
	},
	SHARED_LINE_POOL_EXHAUSTED: {
		message: 'Photon has no free shared line for this contact right now.',
		description: 'Try again later. If it keeps happening, contact Photon support.',
	},
	BILLING_NOT_PROVISIONED: {
		message: "Billing for this Photon project isn't set up yet.",
		description:
			'Wait a minute and try again. If it keeps happening, check the project in the Photon Dashboard.',
	},
	BILLING_ENTITLEMENTS_PENDING: {
		message: "Photon is still applying this project's plan.",
		description:
			'This happens right after a project is created or its plan changes. Wait a minute and try again.',
	},
	ATTACHMENT_CONFLICT: {
		message: 'This file conflicts with an earlier upload that used the same idempotency key.',
		description:
			'If you set a custom Idempotency Key, make it unique for every message. Otherwise run the workflow again.',
	},
	BILLING_SUSPENDED: {
		message: 'Sending is paused because of a billing problem on your Photon account.',
		description: 'Update your billing details in the Photon Dashboard to resume sending.',
	},
	SMS_CAMPAIGN_NOT_ELIGIBLE: {
		message: "This number can't send SMS until it has an approved campaign.",
		description:
			'Register an SMS campaign for this number in the Photon Dashboard and wait for it to be approved: https://app.beta.photon.codes/organization/10dlc',
	},
	OPERATION_UNAVAILABLE: {
		message: "This channel doesn't support this action.",
		description: 'Choose a different operation, or use a channel that supports it.',
	},
	MESSAGE_NOT_READABLE: {
		message: "This message can't be marked as read.",
		description: 'Only messages your project received can be marked as read.',
	},
	UNSUPPORTED_CONTENT: {
		message: "This channel can't send this kind of content.",
		description: 'Send a different kind of content, for example plain text.',
	},
	MESSAGE_TOO_LONG: {
		message: 'This message is too long for this channel.',
		description: 'Shorten the text or split it into several messages.',
	},
	SPACE_NOT_SENDABLE: {
		message: "Photon can't send messages to this conversation.",
		description: 'Check that the conversation still exists and that your line is still part of it.',
	},
	INSUFFICIENT_SCOPE: NO_PERMISSION,
	project_not_authorized: NO_PERMISSION,
	PROJECT_NOT_AUTHORIZED: NO_PERMISSION,
	IDEMPOTENCY_KEY_REUSED: {
		message: 'This idempotency key was already used for a different request.',
		description:
			'If you set a custom idempotency key, make it unique for every message. Otherwise run the workflow again.',
	},
	IDEMPOTENCY_KEY_INVALID: {
		message: 'The idempotency key is not valid.',
		description: 'Use 1 to 255 visible ASCII characters, without spaces.',
	},
	IDEMPOTENCY_REQUEST_IN_PROGRESS: {
		message: 'An identical request is still being processed.',
		description: 'Wait a moment, then try again.',
	},
	VALIDATION_FAILED: {
		message: 'Photon rejected some of the values sent.',
		description: 'Check the fields listed below and try again.',
	},
	INVALID_API_VERSION: {
		message: "Photon doesn't accept the API version this node sends.",
		description: 'Update this Photon community node package to its latest version.',
	},
	RETIRED_API_VERSION: {
		message: 'Photon has retired the API version this node sends.',
		description: 'Update this Photon community node package to its latest version.',
	},
	RATE_LIMITED: {
		message: 'Photon is receiving too many requests from this account.',
		description: 'Wait a moment and try again, or slow the workflow down.',
	},
};

/** Overrides of PROBLEM_MESSAGES for one channel. */
const PLATFORM_PROBLEM_MESSAGES: Partial<Record<Platform, Record<string, FriendlyError>>> = {
	telegram: {
		SPACE_NOT_SENDABLE: {
			message: 'Telegram bots can only send to private chats.',
			description: 'Send to a person who has started a chat with your bot.',
		},
	},
};

/** OAuth error codes (RFC 6749 `error`) that mean the grant is gone and the user must reconnect. */
const OAUTH_EXPIRED_ERRORS = new Set(['invalid_grant', 'invalid_token', 'token_revoked']);

export interface HttpFailure {
	status?: number;
	/** Lower-cased header names. */
	headers: Record<string, string>;
	body?: unknown;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toStatus(value: unknown): number | undefined {
	const n = typeof value === 'string' ? Number(value) : value;
	return typeof n === 'number' && Number.isInteger(n) && n >= 100 && n <= 599 ? n : undefined;
}

function normalizeHeaders(value: unknown): Record<string, string> {
	const out: Record<string, string> = {};
	if (!isObject(value)) return out;
	// AxiosHeaders keeps values as own properties; toJSON flattens them when present.
	const source =
		typeof value.toJSON === 'function' ? (value.toJSON as () => unknown).call(value) : value;
	if (!isObject(source)) return out;
	for (const [key, raw] of Object.entries(source)) {
		if (raw === undefined || raw === null || typeof raw === 'function') continue;
		out[key.toLowerCase()] = Array.isArray(raw) ? raw.join(', ') : String(raw);
	}
	return out;
}

/**
 * Parses a string that holds a JSON object or array; anything else (non-strings, plain text,
 * invalid JSON) is returned as it is. Binary values are left alone, so file downloads survive.
 */
export function parseIfJson(value: unknown): unknown {
	if (typeof value !== 'string') return value;
	const trimmed = value.trim();
	if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return value;
	try {
		return JSON.parse(trimmed) as unknown;
	} catch {
		return value;
	}
}

/** An error body: like parseIfJson, but a binary body is read as UTF-8 text first. */
function parseBody(value: unknown): unknown {
	return parseIfJson(value instanceof Uint8Array ? Buffer.from(value).toString('utf8') : value);
}

/**
 * Reads the status, headers and body of a failed request from whatever n8n threw.
 *
 * `httpRequestWithAuthentication` wraps the transport error in a NodeApiError: the
 * AxiosError is on `error.cause` (with `response.status/headers/data`), the status is
 * also on `error.httpCode` (string) and an object body on `error.context.data`.
 * Older helpers threw the AxiosError itself (`error.response`) or a request-promise
 * error (`statusCode`, `error` = body, `response.headers`). OAuth refresh failures
 * carry the token endpoint's body on `body`. All of these are checked, outermost first.
 */
export function readHttpFailure(error: unknown): HttpFailure {
	const chain: Array<Record<string, unknown>> = [];
	const seen = new Set<unknown>();
	const queue: unknown[] = [error];
	while (queue.length > 0 && chain.length < 8) {
		const current = queue.shift();
		if (!isObject(current) && !(current instanceof Error)) continue;
		if (seen.has(current)) continue;
		seen.add(current);
		const obj = current as unknown as Record<string, unknown>;
		chain.push(obj);
		queue.push(obj.cause, obj.reason, obj.errorResponse);
	}

	let status: number | undefined;
	let headers: Record<string, string> = {};
	let body: unknown;
	for (const obj of chain) {
		const response = isObject(obj.response) ? obj.response : undefined;
		status ??= toStatus(response?.status) ?? toStatus(response?.statusCode);
		status ??= toStatus(obj.httpCode) ?? toStatus(obj.statusCode);
		if (Object.keys(headers).length === 0 && response) {
			headers = normalizeHeaders(response.headers);
		}
		if (body === undefined && response) {
			body = response.data ?? response.body;
		}
		if (body === undefined && isObject(obj.context) && obj.context.data !== undefined) {
			body = obj.context.data;
		}
		if (body === undefined && obj.error !== undefined && !(obj.error instanceof Error)) {
			body = obj.error;
		}
		if (body === undefined && obj.body !== undefined) {
			body = obj.body;
		}
	}
	body = parseBody(body);
	// A problem body knows its own status even when the transport didn't say.
	if (status === undefined && isObject(body) && typeof body.title === 'string') {
		status = toStatus(body.status);
	}
	return { status, headers, body };
}

/** Returns the body as a problem+json document when it is one. */
export function asProblem(body: unknown): PhotonProblem | undefined {
	if (!isObject(body)) return undefined;
	if (typeof body.title !== 'string') return undefined;
	if (typeof body.status !== 'number' && typeof body.type !== 'string') return undefined;
	return body as PhotonProblem;
}

/** Strips anything that looks like a bearer or OAuth token from text shown to the user. */
function redact(text: string): string {
	return text
		.replace(/(bearer\s+)[\w\-.~+/=]+/gi, '$1[redacted]')
		.replace(/((?:access|refresh|id)_token["'=:\s]+)[\w\-.~+/=]+/gi, '$1[redacted]');
}

const ANY_OF_FAILED = 'must match a schema in anyOf';

/** Messages that only say a value took another anyOf branch, not what is wrong with it. */
function isBranchMismatch(message: string): boolean {
	return (
		message === 'must NOT have additional properties' ||
		message === 'must be equal to constant' ||
		message.startsWith('must have required property')
	);
}

function isUnder(path: string, parent: string): boolean {
	return path === parent || path.startsWith(`${parent}/`);
}

/**
 * Drops anyOf noise. When a value matches none of the schemas in an anyOf (message content has
 * one per content type), the API reports every branch's failure: mostly "wrong type", "extra
 * property" and "missing property" lines from branches that were never meant. Those, and the
 * anyOf summary, are dropped when a more specific issue under the same path remains, so
 * `/content/text: must NOT have fewer than 1 characters` isn't lost among 60 lines.
 */
export function pruneValidationIssues(
	issues: Array<{ path: string; message: string }>,
): Array<{ path: string; message: string }> {
	let kept = issues;
	const anyOfPaths = issues.filter((i) => i.message === ANY_OF_FAILED).map((i) => i.path);
	for (const parent of anyOfPaths) {
		const specific = kept.filter(
			(i) => isUnder(i.path, parent) && i.message !== ANY_OF_FAILED && !isBranchMismatch(i.message),
		);
		if (specific.length === 0) continue;
		kept = kept.filter(
			(i) => !isUnder(i.path, parent) || (i.message !== ANY_OF_FAILED && !isBranchMismatch(i.message)),
		);
	}
	const seen = new Set<string>();
	return kept.filter((i) => {
		const key = `${i.path}\u0000${i.message}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/** redact() applied to every string in a JSON value, so a token in any field is removed. */
function redactDeep(value: unknown): unknown {
	if (typeof value === 'string') return redact(value);
	if (Array.isArray(value)) return value.map(redactDeep);
	if (isObject(value)) {
		return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redactDeep(entry)]));
	}
	return value;
}

function validationIssues(problem: PhotonProblem): string | undefined {
	const raw = problem.issues;
	if (!Array.isArray(raw) || raw.length === 0) return undefined;
	const issues = pruneValidationIssues(
		raw.map((issue) =>
			isObject(issue)
				? {
						path: typeof issue.path === 'string' ? issue.path : '',
						message: typeof issue.message === 'string' ? issue.message : 'invalid value',
					}
				: { path: '', message: String(issue) },
		),
	);
	const lines = issues
		.slice(0, 10)
		.map((issue) => (issue.path !== '' ? `${issue.path}: ${issue.message}` : issue.message));
	if (issues.length > 10) lines.push(`...and ${issues.length - 10} more`);
	return lines.join('\n');
}

function friendlyFor(
	code: string | undefined,
	status: number | undefined,
	oauthError: string | undefined,
	platform: Platform | undefined,
): FriendlyError | undefined {
	if (code) {
		const override = platform ? PLATFORM_PROBLEM_MESSAGES[platform]?.[code] : undefined;
		if (override) return override;
		if (PROBLEM_MESSAGES[code]) return PROBLEM_MESSAGES[code];
	}
	if (oauthError) {
		if (PROBLEM_MESSAGES[oauthError]) return PROBLEM_MESSAGES[oauthError];
		if (OAUTH_EXPIRED_ERRORS.has(oauthError)) return EXPIRED;
	}
	if (status === 401) return EXPIRED;
	return undefined;
}

/** Turns an HTTP error (problem+json or otherwise) into a NodeApiError with a friendly message. */
export function toNodeApiError(
	node: INode,
	error: unknown,
	context?: { platform?: Platform; itemIndex?: number },
): NodeApiError {
	const failure = readHttpFailure(error);
	const problem = asProblem(failure.body);
	const body = isObject(failure.body) ? failure.body : undefined;
	const oauthError = typeof body?.error === 'string' ? body.error : undefined;
	const status = failure.status ?? problem?.status;
	const code = problem?.code ?? (typeof body?.code === 'string' ? body.code : undefined);
	const requestId =
		problem?.requestId ?? failure.headers['x-request-id'] ?? failure.headers['request-id'];

	const friendly = friendlyFor(code, status, oauthError, context?.platform);

	if (!friendly && !problem && status === undefined) {
		// Not an HTTP response at all (network failure, timeout, bug). n8n's own wrapping
		// already describes these well; keep it, adding the item index when we know it.
		if (error instanceof NodeApiError) {
			if (context?.itemIndex !== undefined) error.context.itemIndex = context.itemIndex;
			return error;
		}
		const fallback = error instanceof Error ? error : new Error(String(error));
		return new NodeApiError(node, fallback as unknown as JsonObject, {
			message: redact(fallback.message || 'The request to Photon failed.'),
			itemIndex: context?.itemIndex,
		});
	}

	let message: string;
	const parts: string[] = [];
	if (friendly) {
		message = friendly.message;
		if (friendly.description) parts.push(friendly.description);
		if (problem?.detail && problem.detail !== friendly.message) parts.push(problem.detail);
	} else {
		message = problem?.title ?? `Photon returned HTTP ${status ?? 'error'}`;
		if (problem?.detail) parts.push(problem.detail);
		else if (!problem && typeof body?.error_description === 'string') {
			parts.push(body.error_description);
		}
	}
	const supported = problem?.supportedVersions;
	if (Array.isArray(supported) && supported.length > 0) {
		parts.push(`Supported API versions: ${supported.map(String).join(', ')}`);
	}
	if (code === 'VALIDATION_FAILED' && problem) {
		const issues = validationIssues(problem);
		if (issues) parts.push(issues);
	}
	const reference = [
		code ? `(${code})` : undefined,
		requestId ? `Request ID: ${requestId}` : undefined,
	]
		.filter((part): part is string => part !== undefined)
		.join(' ');
	if (reference) parts.push(reference);

	// The problem body (or a minimal stand-in) is the error response: it holds no request
	// headers, so the access token can't reach the error output.
	const errorResponse: JsonObject = problem
		? (redactDeep(problem) as JsonObject)
		: { message: redact(message), ...(status !== undefined ? { status } : {}) };

	return new NodeApiError(node, errorResponse, {
		message: redact(message),
		description: parts.length > 0 ? redact(parts.join('\n\n')) : undefined,
		httpCode: status !== undefined ? String(status) : undefined,
		itemIndex: context?.itemIndex,
	});
}

/**
 * The problem `code` of a failed Photon request, from the raw HTTP error or from the NodeApiError
 * `toNodeApiError` made of it.
 */
export function problemCode(error: unknown): string | undefined {
	// toNodeApiError keeps the problem body as the NodeApiError's errorResponse.
	if (error instanceof NodeApiError) {
		const response = asProblem(error.errorResponse);
		if (response?.code) return response.code;
	}
	const body = readHttpFailure(error).body;
	const problem = asProblem(body);
	if (problem?.code) return problem.code;
	return isObject(body) && typeof body.code === 'string' ? body.code : undefined;
}

/**
 * Returns `error` when it is already an n8n node error, otherwise wraps it in a
 * NodeOperationError, so callers can rethrow without losing an API error's details.
 */
export function asNodeError(
	node: INode,
	error: unknown,
	itemIndex?: number,
): NodeApiError | NodeOperationError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) return error;
	return new NodeOperationError(node, error as Error, { itemIndex });
}
