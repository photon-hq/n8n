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

/** Sizes under 1 MB in kilobytes (1000 bytes, as the 600 KB MMS limit is), larger in megabytes. */
function size(bytes: number): string {
	return bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} KB` : megabytes(bytes);
}

interface GraphemeSegmenter {
	segment(text: string): Iterable<unknown>;
}
type SegmenterConstructor = new (
	locale: string,
	options: { granularity: 'grapheme' },
) => GraphemeSegmenter;

/**
 * User-perceived characters, counted as imessage-service counts them (Intl.Segmenter graphemes).
 * Intl.Segmenter is in every supported Node.js version but not in this project's TypeScript lib, so
 * it is reached through a narrow type. Without it, code points are counted, which is never fewer.
 */
function graphemeCount(text: string): number {
	const Segmenter = (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter;
	if (!Segmenter) return Array.from(text).length;
	return Array.from(new Segmenter('en', { granularity: 'grapheme' }).segment(text)).length;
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
			`The caption is ${caption.length} characters long, counting emoji and some symbols as 2. ${channel.displayName} allows up to ${limits.maxCaptionLength}.`,
			'Shorten the caption, or send the rest as a separate text message.',
		);
	}
	if (caption && limits.maxCaptionGraphemes !== undefined) {
		const length = graphemeCount(caption);
		if (length > limits.maxCaptionGraphemes) {
			throw fail(
				`The caption is ${length} characters long. ${channel.displayName} allows up to ${limits.maxCaptionGraphemes}.`,
				'Shorten the caption, or send the rest as a separate text message.',
			);
		}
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

	const checksFiles =
		limits.maxFileBytes !== undefined ||
		limits.maxPhotoBytes !== undefined ||
		limits.maxMessageBytes !== undefined ||
		limits.fileMimeTypes !== undefined ||
		(kind === 'voice' && limits.voiceMimeTypes !== undefined);
	if (!checksFiles) return;
	let total = 0;
	for (const binaryProperty of args.binaryProperties) {
		const binary = ctx.helpers.assertBinaryData(itemIndex, binaryProperty);
		const mimeType = fileContentType(binary.mimeType, binary.fileName);
		if (kind === 'voice' && limits.voiceMimeTypes && !limits.voiceMimeTypes.includes(mimeType)) {
			throw fail(
				`The voice note in "${binaryProperty}" is ${mimeType}. ${channel.displayName} voice notes must be ${limits.voiceFormats ?? limits.voiceMimeTypes.join(', ')} (${limits.voiceMimeTypes.join(', ')}).`,
				'Convert the recording first, or send it as Image or File instead of Voice Note.',
			);
		}
		if (limits.fileMimeTypes && !limits.fileMimeTypes.includes(mimeType)) {
			throw fail(
				`${channel.displayName} can't send ${mimeType} files (the file in "${binaryProperty}").`,
				`Supported types: ${limits.fileMimeTypes.join(', ')}.`,
			);
		}
		const bytes = await binarySize(ctx, itemIndex, binaryProperty, binary);
		if (limits.maxFileBytes !== undefined && bytes > limits.maxFileBytes) {
			throw fail(
				`The file in "${binaryProperty}" is ${megabytes(bytes)}. ${channel.displayName} accepts files up to ${megabytes(limits.maxFileBytes)}.`,
				'Send a smaller file, or compress it first.',
			);
		}
		const isPhoto = (limits.photoMimeTypes ?? []).includes(mimeType);
		if (
			isPhoto &&
			!args.sendAsFile &&
			limits.maxPhotoBytes !== undefined &&
			bytes > limits.maxPhotoBytes
		) {
			throw fail(
				`The photo in "${binaryProperty}" is ${megabytes(bytes)}. ${channel.displayName} sends photos up to ${megabytes(limits.maxPhotoBytes)}.`,
				`Turn on "Send as File (${channel.displayName})" in Options to send it as a file, or make the photo smaller.`,
			);
		}
		total += bytes;
	}
	if (limits.maxMessageBytes !== undefined && total > limits.maxMessageBytes) {
		const what =
			args.binaryProperties.length === 1
				? `The file in "${args.binaryProperties[0]}" is`
				: 'The files are';
		throw fail(
			`${what} ${size(total)}. ${channel.displayName} sends up to ${size(limits.maxMessageBytes)} of media per message.`,
			'Send a smaller file, or compress it first.',
		);
	}
}

async function binarySize(
	ctx: IExecuteFunctions,
	itemIndex: number,
	binaryProperty: string,
	binary: { data: string; id?: string; bytes?: number },
): Promise<number> {
	// In-memory binary data is base64 in `data`. Measure it rather than trust `bytes`, which a
	// workflow step can leave stale after replacing `data`.
	if (!binary.id && typeof binary.data === 'string') return Buffer.byteLength(binary.data, 'base64');
	if (typeof binary.bytes === 'number') return binary.bytes;
	const bytes = await ctx.helpers.getBinaryDataBuffer(itemIndex, binaryProperty);
	return bytes.length;
}
