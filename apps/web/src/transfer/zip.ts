// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A `.zip` written a file at a time — #5068.
 *
 * *Export everything* saves one file in the apps, and iOS and Android both open
 * a `.zip` with nothing installed. None of this client's own dependencies writes
 * one (`fflate` is here only inside `pmtiles`), and the part of the format this
 * needs is three fixed records, so it is written here (PKWARE's APPNOTE.TXT
 * 6.3, §4.3.7, §4.3.12 and §4.3.16).
 *
 * **Nothing is held but the list of what went in**: each file's bytes go to
 * `append` before the next is asked for, and the directory at the end is some
 * fifty bytes a file.
 *
 * ⚠️ **Not ZIP64**, so an archive holds at most {@link ZIP_LIMIT_BYTES} and
 * {@link ZIP_LIMIT_FILES}. {@link ZipWriter.add} refuses the file that would
 * pass either, before writing any of it; `export-archive.ts` stops well short.
 *
 * Deflate is the platform's own `CompressionStream`, used where there is one
 * and where it makes the file smaller. A TCX shrinks to about a twentieth; a
 * JPEG does not shrink.
 */

/** The largest offset and size the format's 32-bit fields hold. */
export const ZIP_LIMIT_BYTES = 0xffff_ffff;
/** The most files its 16-bit count holds. */
export const ZIP_LIMIT_FILES = 0xffff;

const LOCAL_HEADER = 0x0403_4b50;
const DIRECTORY_HEADER = 0x0201_4b50;
const DIRECTORY_END = 0x0605_4b50;
/** The names are UTF-8 (APPNOTE §4.4.4, bit 11). */
const UTF8_NAMES = 0x0800;
const STORED = 0;
const DEFLATED = 8;
/** Version 2.0: the first that deflates. */
const VERSION = 20;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb8_8320 ^ (value >>> 1) : value >>> 1;
  }
  return value;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffff_ffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffff_ffff) >>> 0;
}

/** `bytes` deflated, or `undefined` where this platform has no deflate. */
async function deflated(bytes: Uint8Array): Promise<Uint8Array | undefined> {
  if (typeof CompressionStream === 'undefined') return undefined;
  const { readable, writable } = new CompressionStream('deflate-raw');
  const writer = writable.getWriter();
  // Not awaited: it settles as the other end is read, and a fault is read there.
  void writer
    .write(bytes.slice())
    .then(async () => writer.close())
    .catch(() => undefined);
  // Read by hand: a `Response` would do it, and only a transport names one here.
  const reader = readable.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    chunks.push(next.value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

/** Little-endian fields, each `[value, bytes]`, then `tail`. */
function record(
  fields: readonly (readonly [number, 2 | 4])[],
  tail: Uint8Array = new Uint8Array(),
): Uint8Array {
  const length = fields.reduce((sum, [, size]) => sum + size, 0);
  const out = new Uint8Array(length + tail.length);
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [value, size] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  out.set(tail, at);
  return out;
}

export interface ZipWriter {
  /** Add one file. Rejects, having written nothing, when the archive is full. */
  add(name: string, bytes: Uint8Array): Promise<void>;
  /** Write the directory. Without it the archive opens nowhere. */
  end(): Promise<void>;
  /** What the archive comes to so far, directory included. */
  readonly size: number;
  readonly files: number;
}

export function zipWriter(append: (bytes: Uint8Array) => Promise<void>, made: Date): ZipWriter {
  const directory: Uint8Array[] = [];
  let written = 0;
  let directorySize = 0;
  // MS-DOS's own fields: local time, two-second steps, from 1980.
  const time = (made.getHours() << 11) | (made.getMinutes() << 5) | (made.getSeconds() >> 1);
  const day =
    (Math.max(0, made.getFullYear() - 1980) << 9) | ((made.getMonth() + 1) << 5) | made.getDate();
  const size = (): number => written + directorySize + 22;
  const put = async (bytes: Uint8Array): Promise<void> => {
    await append(bytes);
    written += bytes.length;
  };
  return {
    get size() {
      return size();
    },
    get files() {
      return directory.length;
    },
    add: async (name, bytes) => {
      const encoded = new TextEncoder().encode(name);
      const small = await deflated(bytes);
      const body = small !== undefined && small.length < bytes.length ? small : bytes;
      // A header of 30 bytes here and one of 46 in the directory, a name in each.
      const more = body.length + 2 * encoded.length + 76;
      if (size() + more > ZIP_LIMIT_BYTES || directory.length >= ZIP_LIMIT_FILES) {
        throw new Error('the archive is full');
      }
      const shared = [
        [VERSION, 2],
        [UTF8_NAMES, 2],
        [body === bytes ? STORED : DEFLATED, 2],
        [time, 2],
        [day, 2],
        [crc32(bytes), 4],
        [body.length, 4],
        [bytes.length, 4],
        [encoded.length, 2],
        // No extra field.
        [0, 2],
      ] as const;
      const entry = record(
        [
          [DIRECTORY_HEADER, 4],
          [VERSION, 2],
          ...shared,
          // No comment, the first disk, and no attributes of a system's own.
          [0, 2],
          [0, 2],
          [0, 2],
          [0, 4],
          [written, 4],
        ],
        encoded,
      );
      await put(record([[LOCAL_HEADER, 4], ...shared], encoded));
      await put(body);
      directory.push(entry);
      directorySize += entry.length;
    },
    end: async () => {
      const start = written;
      for (const entry of directory) await put(entry);
      await put(
        record([
          [DIRECTORY_END, 4],
          [0, 2],
          [0, 2],
          [directory.length, 2],
          [directory.length, 2],
          [directorySize, 4],
          [start, 4],
          [0, 2],
        ]),
      );
    },
  };
}
