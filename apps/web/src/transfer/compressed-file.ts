// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ride inside a compressed file — #5284. A bulk export from another
 * platform holds many of its rides as `.fit.gz`, `.gpx.gz` or `.tcx.gz`.
 *
 * ⚠️ **The file is untrusted, and so is every number in it.** A few hundred
 * kilobytes of gzip can open to gigabytes, so what comes out is counted while
 * it comes and stopped past the largest file either importer reads.
 *
 * Only the Files screen opens one (`TransferView.tsx` §`sourcesOf`). A ride
 * that arrives by sync is the FIT file its record signs, and is read as it is.
 * An archive is named and never opened here.
 */

import { hasFitSignature, MAXIMUM_IMPORT_FILE_BYTES } from './file-format';
import type { ImportSource } from './import-batch';

/** Why a compressed file could not be opened. Each has a sentence in `import-batch.ts`. */
export type CompressedFaultCode =
  /** A `.zip`, whatever it is called, or one inside a `.gz`. */
  | 'archive'
  /** Cut short, damaged, in more than one part, with something after it, or empty. */
  | 'compressed-damaged'
  /** What came out is compressed again. */
  | 'compressed-twice'
  /** More came out than the largest file this app reads. */
  | 'opens-too-large';

/** A compressed file that is not one ride. The message is for the Details toggle. */
export class CompressedFileError extends Error {
  readonly code: CompressedFaultCode;
  constructor(code: CompressedFaultCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CompressedFileError';
    this.code = code;
  }
}

const startsWith = (bytes: Uint8Array, signature: readonly number[]): boolean =>
  signature.every((byte, index) => bytes[index] === byte);

const isGzip = (bytes: Uint8Array): boolean => startsWith(bytes, [0x1f, 0x8b]);

/** `PK` and the mark of a first entry, of an empty archive, or of one in parts. */
const isZip = (bytes: Uint8Array): boolean =>
  !hasFitSignature(bytes) &&
  [
    [3, 4],
    [5, 6],
    [7, 8],
  ].some((mark) => startsWith(bytes, [0x50, 0x4b, ...mark]));

/**
 * How much of the compressed file is handed over at a time.
 *
 * ⚠️ **The limit holds only as well as this is small.** A browser lets out all that one piece opens
 * to before the reader sees any of it, and deflate opens to at most 1,032 times
 * its size. So a piece of 4 KiB is at most some 4 MiB past the limit, and the
 * whole file as one piece would be all of it.
 */
const PIECE_BYTES = 4096;

/** The compressed bytes a piece at a time, each only when the one before is used. */
function pieces(bytes: Uint8Array): ReadableStream<Uint8Array<ArrayBuffer>> {
  let at = 0;
  return new ReadableStream(
    {
      pull(controller) {
        if (at >= bytes.length) {
          controller.close();
          return;
        }
        controller.enqueue(bytes.slice(at, at + PIECE_BYTES));
        at += PIECE_BYTES;
      },
    },
    { highWaterMark: 0 },
  );
}

async function gunzip(bytes: Uint8Array, limit: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    const reader = pieces(bytes).pipeThrough(new DecompressionStream('gzip')).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        // Cancelled, and not only left, so that nothing more is opened.
        await reader.cancel();
        break;
      }
      parts.push(value);
    }
  } catch (cause: unknown) {
    // The platform refuses a file that is cut, whose check or length is wrong, or
    // that has a second part or anything else after the first (Compression Standard).
    throw new CompressedFileError(
      'compressed-damaged',
      'the compressed file is cut short, damaged, or in more than one part',
      { cause },
    );
  }
  if (total > limit) {
    throw new CompressedFileError(
      'opens-too-large',
      `the file opens to more than ${String(limit)} bytes, the most this app reads`,
    );
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

const archive = (): CompressedFileError =>
  new CompressedFileError('archive', 'a .zip archive, which this app does not open');

/**
 * The bytes of the ride file: what is inside `bytes` when they are gzip,
 * whatever the file is called, and `bytes` themselves when they are not.
 *
 * @throws {CompressedFileError} for an archive, and for gzip that is not one file.
 */
export async function openedBytes(
  bytes: Uint8Array,
  limit = MAXIMUM_IMPORT_FILE_BYTES,
): Promise<Uint8Array> {
  if (isZip(bytes)) throw archive();
  if (!isGzip(bytes)) return bytes;
  const inside = await gunzip(bytes, limit);
  if (inside.length === 0) {
    throw new CompressedFileError('compressed-damaged', 'there is nothing in the compressed file');
  }
  if (isGzip(inside)) {
    throw new CompressedFileError('compressed-twice', 'the file inside is compressed too');
  }
  if (isZip(inside)) throw archive();
  return inside;
}

/**
 * A source that answers the ride and not its wrapping. Everything after it — the
 * hash that finds a second copy, the codecs, their limits, and a route made from
 * the same file — then sees the file that a rider would have unpacked.
 */
export function openingCompressed(source: ImportSource): ImportSource {
  return { ...source, bytes: async () => openedBytes(await source.bytes()) };
}

/** `ride.fit` for `ride.fit.gz`: the name of the file inside. */
export function nameInside(fileName: string): string {
  return fileName.replace(/\.gz$/i, '');
}
