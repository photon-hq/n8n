import { NodeOperationError } from 'n8n-workflow';
import type { IExecuteFunctions } from 'n8n-workflow';
import { fileContentType } from './attachments';
import type { ChannelDefinition } from './channels';

/**
 * Megabytes (MiB) rounded up to one decimal, so a file just over a limit never reads as equal to
 * it: 10 MB + 1 byte is "10.1 MB".
 */
function megabytes(bytes: number): string {
	const tenths = Math.ceil((bytes / (1024 * 1024)) * 10) / 10;
	return `${Number.isInteger(tenths) ? tenths : tenths.toFixed(1)} MB`;
}

/** Albums hold 2 to 10 files unless a channel says otherwise. */
const DEFAULT_ALBUM_SIZE = { min: 2, max: 10 };

/**
 * Checks a send against the channel's limits (`ChannelDefinition.limits`) before anything is
 * uploaded, so a send that the platform would refuse fails at once with a clear message.
 * File sizes come from the binary metadata (`assertBinaryData`); only when n8n stored none is
 * the file read to measure it.
 */
export async function assertSendLimits(
	ctx: IExecuteFunctions,
	channel: ChannelDefinition,
	args: {
		itemIndex: number;
		kind: string;
		caption: string;
		binaryProperties: string[];
		sendAsFile: boolean;
	},
): Promise<void> {
	const { itemIndex, kind, caption } = args;
	const limits = channel.limits ?? {};
	const fail = (message: string, description: string) =>
		new NodeOperationError(ctx.getNode(), message, { itemIndex, description });

	if (kind === 'voice' && caption) {
		throw fail(
			"Voice notes can't have a caption.",
			'Clear the Caption field, or send the text as a separate message.',
		);
	}
	if (caption && limits.maxCaptionLength !== undefined && caption.length > limits.maxCaptionLength) {
		throw fail(
			`The caption is ${caption.length} characters long. ${channel.displayName} allows up to ${limits.maxCaptionLength}.`,
			'Shorten the caption, or send the rest as a separate text message.',
		);
	}
	if (kind === 'album') {
		const { min, max } = limits.albumSize ?? DEFAULT_ALBUM_SIZE;
		const count = args.binaryProperties.length;
		if (count < min || count > max) {
			throw fail(
				`An album needs ${min} to ${max} files, but ${count} ${count === 1 ? 'was' : 'were'} given.`,
				'List the input binary fields to send, separated by commas.',
			);
		}
	}

	if (limits.maxFileBytes === undefined && limits.maxPhotoBytes === undefined) return;
	for (const binaryProperty of args.binaryProperties) {
		const binary = ctx.helpers.assertBinaryData(itemIndex, binaryProperty);
		const size = await binarySize(ctx, itemIndex, binaryProperty, binary);
		if (limits.maxFileBytes !== undefined && size > limits.maxFileBytes) {
			throw fail(
				`The file in "${binaryProperty}" is ${megabytes(size)}. ${channel.displayName} accepts files up to ${megabytes(limits.maxFileBytes)}.`,
				'Send a smaller file, or compress it first.',
			);
		}
		const isPhoto = (limits.photoMimeTypes ?? []).includes(fileContentType(binary.mimeType));
		if (
			isPhoto &&
			!args.sendAsFile &&
			limits.maxPhotoBytes !== undefined &&
			size > limits.maxPhotoBytes
		) {
			throw fail(
				`The photo in "${binaryProperty}" is ${megabytes(size)}. ${channel.displayName} sends photos up to ${megabytes(limits.maxPhotoBytes)}.`,
				`Turn on "Send as File (${channel.displayName})" in Options to send it as a file, or make the photo smaller.`,
			);
		}
	}
}

async function binarySize(
	ctx: IExecuteFunctions,
	itemIndex: number,
	binaryProperty: string,
	binary: { data: string; id?: string; bytes?: number },
): Promise<number> {
	if (typeof binary.bytes === 'number') return binary.bytes;
	// In-memory binary data is base64 in `data`.
	if (!binary.id && typeof binary.data === 'string') return Buffer.byteLength(binary.data, 'base64');
	const bytes = await ctx.helpers.getBinaryDataBuffer(itemIndex, binaryProperty);
	return bytes.length;
}
