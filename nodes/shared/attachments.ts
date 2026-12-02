import { randomBytes } from 'node:crypto';
import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { photonRequest } from './transport';

export interface UploadedAttachment {
	attachmentId: string;
	contentType: string;
	sizeBytes: number;
	filename?: string;
}

/**
 * The Base API's default `ATTACHMENT_MAX_BYTES` (100 MiB, base-bffs apps/api/src/env.ts). Larger
 * uploads are refused before any bytes are sent. Platforms have lower per-message limits (Telegram
 * photos are 10 MB, for example); those are enforced when the message is sent.
 */
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;

/** Same media-type shape the API validates `contentType` against. */
const CONTENT_TYPE_PATTERN = /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/;
const BOUNDARY_PATTERN = /^[\x21-\x7e]{1,70}$/;
/** Boundary characters that would need quoting inside the Content-Type header. */
const BOUNDARY_TSPECIALS = /[()<>@,;:\\"/[\]?=]/;
const MAX_FILENAME_BYTES = 1024;

const OCTET_STREAM = 'application/octet-stream';

/**
 * Generic types that say nothing about the content, such as S3's default `binary/octet-stream` for
 * objects stored without a Content-Type. The file name's extension is used instead.
 */
const GENERIC_TYPES = new Set([
	OCTET_STREAM,
	'binary/octet-stream',
	'application/binary',
	'application/x-binary',
	'application/unknown',
	'application/download',
	'application/x-download',
	'application/force-download',
]);

/**
 * Non-standard names for common media types, as n8n's MIME lookup (`text/x-vcard` for .vcf,
 * `audio/wave` for .wav) and HTTP servers report them. Channels check the standard name, and the
 * SMS platform refuses the others.
 */
const MIME_ALIASES: Record<string, string> = {
	'image/jpg': 'image/jpeg',
	'image/pjpeg': 'image/jpeg',
	'image/x-ms-bmp': 'image/bmp',
	'audio/wave': 'audio/wav',
	'audio/x-wav': 'audio/wav',
	'audio/vnd.wave': 'audio/wav',
	'audio/mp3': 'audio/mpeg',
	'audio/x-mp3': 'audio/mpeg',
	'text/x-vcard': 'text/vcard',
};

/** Media types by file extension, for files that arrive without a usable type (S3, Google Drive). */
const EXTENSION_TYPES: Record<string, string> = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	gif: 'image/gif',
	bmp: 'image/bmp',
	tif: 'image/tiff',
	tiff: 'image/tiff',
	webp: 'image/webp',
	heic: 'image/heic',
	heif: 'image/heif',
	svg: 'image/svg+xml',
	mp4: 'video/mp4',
	m4v: 'video/x-m4v',
	mov: 'video/quicktime',
	'3gp': 'video/3gpp',
	webm: 'video/webm',
	mp3: 'audio/mpeg',
	wav: 'audio/wav',
	amr: 'audio/amr',
	ogg: 'audio/ogg',
	oga: 'audio/ogg',
	opus: 'audio/ogg',
	m4a: 'audio/x-m4a',
	caf: 'audio/x-caf',
	aac: 'audio/aac',
	pdf: 'application/pdf',
	vcf: 'text/vcard',
	vcard: 'text/vcard',
	ics: 'text/calendar',
	txt: 'text/plain',
	csv: 'text/csv',
	json: 'application/json',
	zip: 'application/zip',
	doc: 'application/msword',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xls: 'application/vnd.ms-excel',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	ppt: 'application/vnd.ms-powerpoint',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/**
 * The file part's media type, used both for the channel checks and the upload: lowercased, without
 * parameters, with common aliases replaced by the standard name (`image/jpg` is `image/jpeg`).
 * A missing, unusable or `application/octet-stream` type is looked up from the file name's
 * extension, and stays `application/octet-stream` when that is unknown too.
 */
export function fileContentType(mimeType: string | undefined, fileName?: string): string {
	const essence = (mimeType ?? '').split(';')[0].trim().toLowerCase();
	if (CONTENT_TYPE_PATTERN.test(essence) && !GENERIC_TYPES.has(essence)) {
		return MIME_ALIASES[essence] ?? essence;
	}
	const extension = /\.([A-Za-z0-9]+)$/.exec(fileName ?? '')?.[1].toLowerCase();
	return (extension && EXTENSION_TYPES[extension]) || OCTET_STREAM;
}

/** Mirrors the API's filename rule; a name it would reject is left out instead of failing the upload. */
function isAttachmentFilename(value: string): boolean {
	if (value.trim() === '' || value === '.' || value === '..') return false;
	if (Buffer.byteLength(value, 'utf8') > MAX_FILENAME_BYTES) return false;
	for (const character of value) {
		const codePoint = character.codePointAt(0) ?? 0;
		if (
			character === '/' ||
			character === '\\' ||
			codePoint <= 31 ||
			codePoint === 127 ||
			codePoint === 0x061c ||
			codePoint === 0x200e ||
			codePoint === 0x200f ||
			(codePoint >= 0x202a && codePoint <= 0x202e) ||
			(codePoint >= 0x2066 && codePoint <= 0x206f)
		) {
			return false;
		}
	}
	return true;
}

function formatMegabytes(bytes: number): string {
	const megabytes = bytes / (1024 * 1024);
	return `${megabytes >= 10 ? Math.round(megabytes) : megabytes.toFixed(1)} MB`;
}

/**
 * Builds the multipart/related body the attachment upload parser accepts: exactly two parts, the
 * JSON metadata first, then the file. Each part carries only a Content-Type header; the file part's
 * type has no parameters and must equal `meta.contentType`.
 *
 * ```
 * --B\r\n
 * Content-Type: application/json; charset=utf-8\r\n
 * \r\n
 * {"contentType":"image/png","sizeBytes":3,"filename":"a.png"}\r\n
 * --B\r\n
 * Content-Type: image/png\r\n
 * \r\n
 * <bytes>\r\n
 * --B--\r\n
 * ```
 */
export function buildMultipartRelated(
	meta: Record<string, unknown>,
	bytes: Buffer,
	contentType: string,
	boundary: string,
): { body: Buffer; contentType: string } {
	if (!BOUNDARY_PATTERN.test(boundary) || BOUNDARY_TSPECIALS.test(boundary)) {
		throw new Error(`Invalid multipart boundary: ${boundary}`);
	}
	const head = Buffer.from(
		`--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n` +
			`${JSON.stringify(meta)}\r\n` +
			`--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
		'utf8',
	);
	const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
	return {
		body: Buffer.concat([head, bytes, tail]),
		contentType: `multipart/related; boundary=${boundary}`,
	};
}

/**
 * Uploads an n8n binary property with POST /v1/projects/{id}/attachments.
 * Body is multipart/related: part 1 JSON {contentType, sizeBytes, filename}, part 2 the bytes.
 * Sends Content-Length and Idempotency-Key. No file-path source.
 */
export async function uploadBinary(
	ctx: IExecuteFunctions,
	args: { projectId: string; itemIndex: number; binaryProperty: string; idempotencyKey: string },
): Promise<UploadedAttachment> {
	const { itemIndex, binaryProperty } = args;
	const binary = ctx.helpers.assertBinaryData(itemIndex, binaryProperty);

	const tooLarge = (bytes: number) =>
		new NodeOperationError(
			ctx.getNode(),
			`The file in "${binaryProperty}" is ${formatMegabytes(bytes)}. Photon accepts files up to ${formatMegabytes(MAX_ATTACHMENT_BYTES)}.`,
			{ itemIndex, description: 'Send a smaller file, or compress it first.' },
		);
	// Binary data stored outside memory (it has an id) reports its size; check it before loading
	// the bytes. In-memory data is measured below instead: its `bytes` can be stale.
	if (binary.id && typeof binary.bytes === 'number' && binary.bytes > MAX_ATTACHMENT_BYTES) {
		throw tooLarge(binary.bytes);
	}

	const bytes = await ctx.helpers.getBinaryDataBuffer(itemIndex, binaryProperty);
	if (bytes.length === 0) {
		throw new NodeOperationError(ctx.getNode(), `The file in "${binaryProperty}" is empty.`, {
			itemIndex,
		});
	}
	if (bytes.length > MAX_ATTACHMENT_BYTES) throw tooLarge(bytes.length);

	const contentType = fileContentType(binary.mimeType, binary.fileName);
	const meta: Record<string, unknown> = { contentType, sizeBytes: bytes.length };
	if (binary.fileName && isAttachmentFilename(binary.fileName)) meta.filename = binary.fileName;

	const multipart = buildMultipartRelated(
		meta,
		bytes,
		contentType,
		`photon-n8n-${randomBytes(16).toString('hex')}`,
	);

	const attachment = await photonRequest<IDataObject>(ctx, {
		method: 'POST',
		path: `/v1/projects/${encodeURIComponent(args.projectId)}/attachments`,
		rawBody: multipart.body,
		headers: {
			'Content-Type': multipart.contentType,
			'Content-Length': String(multipart.body.length),
		},
		idempotencyKey: args.idempotencyKey,
	});

	if (!attachment || typeof attachment.id !== 'string') {
		throw new NodeOperationError(
			ctx.getNode(),
			'Photon did not return an attachment ID for the upload.',
			{ itemIndex },
		);
	}
	const result: UploadedAttachment = {
		attachmentId: attachment.id,
		contentType: typeof attachment.contentType === 'string' ? attachment.contentType : contentType,
		sizeBytes: typeof attachment.sizeBytes === 'number' ? attachment.sizeBytes : bytes.length,
	};
	const filename = typeof attachment.filename === 'string' ? attachment.filename : meta.filename;
	if (typeof filename === 'string') result.filename = filename;
	return result;
}
