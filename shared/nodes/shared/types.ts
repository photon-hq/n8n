import type {
	IExecuteFunctions,
	IHookFunctions,
	ILoadOptionsFunctions,
	IWebhookFunctions,
	IHttpRequestMethods,
	IDataObject,
} from 'n8n-workflow';

/** Any n8n context that can make authenticated requests with the Photon credential. */
export type PhotonContext =
	| IExecuteFunctions
	| ILoadOptionsFunctions
	| IHookFunctions
	| IWebhookFunctions;

/** Photon platform values (the API's word; the UI says "channel"). */
export type Platform = 'imessage' | 'whatsapp_business' | 'sms' | 'telegram';

export interface PhotonRequestOptions {
	method: IHttpRequestMethods;
	/** Path starting with `/v1/...`. The base URL comes from the credential (see `apiBaseUrl`). */
	path: string;
	qs?: IDataObject;
	/** JSON body. Mutually exclusive with `rawBody`. */
	body?: IDataObject;
	/** Raw request body (used for multipart attachment uploads). */
	rawBody?: Buffer;
	headers?: Record<string, string>;
	/** Sent as the `Idempotency-Key` header. Required by Photon on every write. */
	idempotencyKey?: string;
	/** Return `{ statusCode, headers, body }` instead of the parsed body. */
	returnFullResponse?: boolean;
	/** Channel of the request, so errors can use that channel's wording. */
	platform?: Platform;
}

/** RFC 9457 problem+json body returned by the Photon API. */
export interface PhotonProblem {
	type: string;
	title: string;
	status: number;
	code?: string;
	detail?: string;
	instance?: string;
	requestId?: string;
	remediation?: unknown;
	[extension: string]: unknown;
}

export type MessageStatus = 'received' | 'dispatched' | 'accepted' | 'delivered' | 'failed';

/** Photon Message, as returned by GET /messages/{id} and inside message.* events. */
export interface PhotonMessage {
	id: string;
	projectId: string;
	platform: Platform | string;
	status: MessageStatus;
	content: IDataObject & { type: string };
	sentBy: IDataObject & { id?: string; handle?: string; kind?: 'human' | 'agent' };
	space: IDataObject & { id: string; kind?: string; participantIds?: string[] };
	parentMessageId?: string;
	addressedTo?: IDataObject;
	receivedBy?: IDataObject;
	metadata?: IDataObject;
	timestamps?: IDataObject;
	failure?: { code: string; message?: string };
	createdAt: string;
	updatedAt: string;
	/** Set once a deletion is confirmed; the Message is kept with its content. */
	deletedAt?: string | null;
}

/** Standard Webhooks event envelope delivered to triggers (apiVersion 2026-07-01). */
export interface PhotonEvent {
	id: string;
	type: string;
	apiVersion: string;
	source?: string;
	timestamp: string;
	data: IDataObject & { projectId: string; object: IDataObject };
}

/** A line or number a project can send from (a platforms Resource). Its ID is `id` (`pho_res_…`). */
export interface PhotonResource {
	id: string;
	projectId: string;
	type: string;
	state: 'unallocated' | 'active' | 'retired';
	abilities: string[];
	detail: IDataObject;
	createdAt: string;
	updatedAt: string;
	retiredAt?: string;
}

/** Destination stored in the trigger's workflow static data. */
export interface StoredDestination {
	id: string;
	signingSecret: string;
	url: string;
	projectId: string;
	events: string[];
}
