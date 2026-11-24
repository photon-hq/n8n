import type { IExecuteFunctions } from 'n8n-workflow';

export interface UploadedAttachment {
	attachmentId: string;
	contentType: string;
	sizeBytes: number;
	filename?: string;
}

/**
 * Uploads an n8n binary property with POST /v1/projects/{id}/attachments.
 * Body is multipart/related: part 1 JSON {contentType, sizeBytes, filename}, part 2 the bytes.
 * Sends Content-Length and Idempotency-Key. No file-path source.
 */
export async function uploadBinary(
	_ctx: IExecuteFunctions,
	_args: { projectId: string; itemIndex: number; binaryProperty: string; idempotencyKey: string },
): Promise<UploadedAttachment> {
	throw new Error('not implemented');
}

/** Builds the multipart/related body. Exported for tests. */
export function buildMultipartRelated(
	_meta: Record<string, unknown>,
	_bytes: Buffer,
	_contentType: string,
	_boundary: string,
): { body: Buffer; contentType: string } {
	throw new Error('not implemented');
}
