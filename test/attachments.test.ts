import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IBinaryData, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

vi.mock('../shared/nodes/shared/transport', () => ({ photonRequest: vi.fn() }));

import { photonRequest } from '../shared/nodes/shared/transport';
import {
	MAX_ATTACHMENT_BYTES,
	buildMultipartRelated,
	fileContentType,
	uploadBinary,
} from '../shared/nodes/shared/attachments';

const request = vi.mocked(photonRequest);
const PROJECT = 'pho_prj_01kyx9xp00e008000000000001';

/**
 * A minimal reading of the rules in base-bffs attachments/lib/multipart.ts: exactly two parts,
 * each with only a Content-Type header; JSON first (application/json, optional UTF-8 charset), then
 * the file with a parameter-free type equal to metadata.contentType.
 */
function parseMultipart(body: Buffer, contentTypeHeader: string) {
	const match = /^multipart\/related; boundary=([\x21-\x7e]{1,70})$/.exec(contentTypeHeader);
	expect(match).not.toBeNull();
	const boundary = match![1];
	const text = body.toString('latin1');
	expect(text.startsWith(`--${boundary}\r\n`)).toBe(true);
	expect(text.endsWith(`\r\n--${boundary}--\r\n`)).toBe(true);
	const inner = text.slice(`--${boundary}\r\n`.length, -`\r\n--${boundary}--\r\n`.length);
	const parts = inner.split(`\r\n--${boundary}\r\n`);
	expect(parts).toHaveLength(2);
	return parts.map((part) => {
		const split = part.indexOf('\r\n\r\n');
		const headers = part
			.slice(0, split)
			.split('\r\n')
			.map((line) => line.split(/:\s*/, 2));
		return { headers, body: Buffer.from(part.slice(split + 4), 'latin1') };
	});
}

function makeCtx(binary: Partial<IBinaryData>, bytes: Buffer) {
	const getBinaryDataBuffer = vi.fn(async () => bytes);
	const ctx = {
		getNode: () => ({
			id: 'node-1',
			name: 'Photon',
			type: 'n8n-nodes-photon.photon',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		helpers: {
			assertBinaryData: vi.fn(() => ({
				data: '',
				mimeType: 'application/octet-stream',
				...binary,
			})),
			getBinaryDataBuffer,
		},
	} as unknown as IExecuteFunctions;
	return { ctx, getBinaryDataBuffer };
}

beforeEach(() => request.mockReset());

describe('buildMultipartRelated', () => {
	it('produces the exact wire format', () => {
		const { body, contentType } = buildMultipartRelated(
			{ contentType: 'image/png', sizeBytes: 3, filename: 'a.png' },
			Buffer.from([1, 2, 3]),
			'image/png',
			'B0UNDARY',
		);
		expect(contentType).toBe('multipart/related; boundary=B0UNDARY');
		expect(body).toEqual(
			Buffer.concat([
				Buffer.from(
					'--B0UNDARY\r\nContent-Type: application/json; charset=utf-8\r\n\r\n' +
						'{"contentType":"image/png","sizeBytes":3,"filename":"a.png"}\r\n' +
						'--B0UNDARY\r\nContent-Type: image/png\r\n\r\n',
				),
				Buffer.from([1, 2, 3]),
				Buffer.from('\r\n--B0UNDARY--\r\n'),
			]),
		);
	});

	it('round-trips binary bytes, including CRLF and boundary-like content', () => {
		const bytes = Buffer.concat([Buffer.from('\r\n--x\r\n'), Buffer.from([0, 255, 13, 10])]);
		const built = buildMultipartRelated(
			{ contentType: 'application/pdf', sizeBytes: bytes.length },
			bytes,
			'application/pdf',
			'photon-n8n-abc',
		);
		const [meta, file] = parseMultipart(built.body, built.contentType);
		expect(meta.headers).toEqual([['Content-Type', 'application/json; charset=utf-8']]);
		expect(JSON.parse(meta.body.toString('utf8'))).toEqual({
			contentType: 'application/pdf',
			sizeBytes: bytes.length,
		});
		expect(file.headers).toEqual([['Content-Type', 'application/pdf']]);
		expect(file.body).toEqual(bytes);
	});

	it('rejects a boundary the server would not accept', () => {
		expect(() => buildMultipartRelated({}, Buffer.from('x'), 'text/plain', 'has space')).toThrow();
		expect(() =>
			buildMultipartRelated({}, Buffer.from('x'), 'text/plain', 'x'.repeat(71)),
		).toThrow();
	});
});

describe('fileContentType', () => {
	it('drops parameters, lowercases, and falls back to octet-stream', () => {
		expect(fileContentType('Text/Plain; charset=utf-8')).toBe('text/plain');
		expect(fileContentType('')).toBe('application/octet-stream');
		expect(fileContentType('nonsense')).toBe('application/octet-stream');
	});

	it('replaces common aliases with the standard name', () => {
		expect(fileContentType('image/jpg')).toBe('image/jpeg');
		expect(fileContentType('image/pjpeg')).toBe('image/jpeg');
		expect(fileContentType('image/x-ms-bmp')).toBe('image/bmp');
		expect(fileContentType('audio/wave')).toBe('audio/wav');
		expect(fileContentType('audio/x-wav')).toBe('audio/wav');
		expect(fileContentType('audio/vnd.wave')).toBe('audio/wav');
		expect(fileContentType('Audio/MP3')).toBe('audio/mpeg');
		expect(fileContentType('audio/x-mp3')).toBe('audio/mpeg');
		expect(fileContentType('text/x-vcard; charset=utf-8')).toBe('text/vcard');
		// iMessage voice notes accept it as is.
		expect(fileContentType('audio/x-m4a')).toBe('audio/x-m4a');
	});

	it('looks up a missing or generic type from the file name', () => {
		expect(fileContentType('application/octet-stream', 'photo.JPG')).toBe('image/jpeg');
		expect(fileContentType(undefined, 'card.vcf')).toBe('text/vcard');
		expect(fileContentType('', 'take.wav')).toBe('audio/wav');
		expect(fileContentType('binary/octet-stream', 'photo.jpg')).toBe('image/jpeg');
		expect(fileContentType('application/force-download', 'card.vcf')).toBe('text/vcard');
		expect(fileContentType('application/octet-stream', 'archive.unknown')).toBe('application/octet-stream');
		expect(fileContentType('application/octet-stream', 'README')).toBe('application/octet-stream');
		// A specific type wins over the extension.
		expect(fileContentType('image/png', 'photo.jpg')).toBe('image/png');
	});
});

describe('uploadBinary', () => {
	const args = {
		projectId: PROJECT,
		itemIndex: 0,
		binaryProperty: 'data',
		idempotencyKey: 'n8n_upload',
	};

	it('sends the multipart body with Content-Type, Content-Length and the idempotency key', async () => {
		const bytes = Buffer.from('hello world');
		const { ctx } = makeCtx(
			{ mimeType: 'text/plain; charset=utf-8', fileName: 'hello.txt' },
			bytes,
		);
		request.mockResolvedValue({
			id: 'pho_att_01kyx9xp00e008000000000001',
			contentType: 'text/plain',
			sizeBytes: bytes.length,
			filename: 'hello.txt',
			projectId: PROJECT,
		});

		const result = await uploadBinary(ctx, args);
		expect(result).toEqual({
			attachmentId: 'pho_att_01kyx9xp00e008000000000001',
			contentType: 'text/plain',
			sizeBytes: bytes.length,
			filename: 'hello.txt',
		});

		const [, options] = request.mock.calls[0];
		expect(options.method).toBe('POST');
		expect(options.path).toBe(`/v1/projects/${PROJECT}/attachments`);
		expect(options.idempotencyKey).toBe('n8n_upload');
		expect(options.body).toBeUndefined();
		const raw = options.rawBody!;
		expect(options.headers!['Content-Length']).toBe(String(raw.length));
		const [meta, file] = parseMultipart(raw, options.headers!['Content-Type']);
		expect(JSON.parse(meta.body.toString('utf8'))).toEqual({
			contentType: 'text/plain',
			sizeBytes: bytes.length,
			filename: 'hello.txt',
		});
		expect(file.headers).toEqual([['Content-Type', 'text/plain']]);
		expect(file.body).toEqual(bytes);
	});

	it('uploads under the normalized type', async () => {
		const { ctx } = makeCtx({ mimeType: 'application/octet-stream', fileName: 'photo.jpg' }, Buffer.from([1]));
		request.mockResolvedValue({ id: 'pho_att_x', sizeBytes: 1 });
		const result = await uploadBinary(ctx, args);
		const [, options] = request.mock.calls[0];
		const [meta, file] = parseMultipart(options.rawBody!, options.headers!['Content-Type']);
		expect(JSON.parse(meta.body.toString('utf8'))).toMatchObject({ contentType: 'image/jpeg' });
		expect(file.headers).toEqual([['Content-Type', 'image/jpeg']]);
		expect(result.contentType).toBe('image/jpeg');
	});

	it('leaves out a filename the API would reject', async () => {
		const { ctx } = makeCtx({ mimeType: 'image/png', fileName: 'a/b.png' }, Buffer.from([1]));
		request.mockResolvedValue({ id: 'pho_att_x', contentType: 'image/png', sizeBytes: 1 });
		await uploadBinary(ctx, args);
		const [, options] = request.mock.calls[0];
		const [meta] = parseMultipart(options.rawBody!, options.headers!['Content-Type']);
		expect(JSON.parse(meta.body.toString('utf8'))).not.toHaveProperty('filename');
	});

	it('refuses a file over the limit before loading or uploading it', async () => {
		const { ctx, getBinaryDataBuffer } = makeCtx(
			{ mimeType: 'video/mp4', bytes: MAX_ATTACHMENT_BYTES + 1, id: 'filesystem-v2:big.mp4' },
			Buffer.alloc(0),
		);
		const error = await uploadBinary(ctx, args).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as Error).message).toMatch(/Photon accepts files up to 100 MB/);
		expect(getBinaryDataBuffer).not.toHaveBeenCalled();
		expect(request).not.toHaveBeenCalled();
	});

	it('refuses a file over the limit when only the buffer reveals its size', async () => {
		const { ctx } = makeCtx({ mimeType: 'video/mp4' }, Buffer.alloc(MAX_ATTACHMENT_BYTES + 1));
		await expect(uploadBinary(ctx, args)).rejects.toThrow(/Photon accepts files up to 100 MB/);
		expect(request).not.toHaveBeenCalled();
	});

	it('refuses an empty file', async () => {
		const { ctx } = makeCtx({ mimeType: 'text/plain' }, Buffer.alloc(0));
		await expect(uploadBinary(ctx, args)).rejects.toThrow(/is empty/);
		expect(request).not.toHaveBeenCalled();
	});
});
