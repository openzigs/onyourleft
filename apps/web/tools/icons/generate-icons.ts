// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The PNG writer and reader the realistic pipeline's drawn maps go through
 * (#405, #623, #624).
 *
 * ⚠️ **This file used to draw the web app manifest's icons, and since #965 it
 * does not.** A reviewer who remembers `icons:generate` writing
 * `public/icon-*.png` is reading the old file. The owner supplied the
 * project's own logo and icon (CC-BY-4.0, `ASSETS.toml`), and every app icon is
 * now cut from those sheets by `tools/brand/derive_brand.py`. ADR 0024 carries
 * a dated amendment saying so.
 *
 * ⚠️ **And since #968 it draws no mark either.** Until then it drew two
 * chevrons pointing left, which the realistic rider's jersey wore (#623). The
 * owner ruled on 2026-12-10 that the jersey moves to the new mark, the shield
 * with the rider and the arrow, which `tools/brand/jersey-mark.ts` cuts from
 * the committed brand art; with nothing left to read it, the drawing went.
 * What is left is the RGB PNG encoder `tools/realistic/process-assets.ts`
 * writes the bicycle's drawn maps with, and its decoder.
 */

import { deflateSync, inflateSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i += 1) {
    body[i] = type.charCodeAt(i);
  }
  body.set(data, 4);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body));
  return out;
}

/** The eight bytes every PNG opens with. */
const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

/**
 * Wrap raw RGB in a PNG.
 *
 * Colour type 2 (truecolour), bit depth 8, no interlacing, and filter type 0 on
 * every scanline — the simplest encoding the format has, because these images
 * are a few flat colours and a filter would buy almost nothing.
 */
export function encodePng(size: number, pixels: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, size);
  headerView.setUint32(4, size);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: truecolour
  header[10] = 0; // compression: deflate
  header[11] = 0; // filter: adaptive
  header[12] = 0; // interlace: none

  const stride = size * 3;
  const raw = new Uint8Array(size * (stride + 1));
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0;
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const idat = new Uint8Array(deflateSync(raw, { level: 9 }));
  const chunks = [
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', idat),
    chunk('IEND', new Uint8Array(0)),
  ];
  const total = chunks.reduce((sum, part) => sum + part.length, 0);
  const png = new Uint8Array(total);
  let at = 0;
  for (const part of chunks) {
    png.set(part, at);
    at += part.length;
  }
  return png;
}

/**
 * Pull the raw scanlines back out of a PNG this module wrote.
 *
 * Only what the reproduction test needs, and it refuses anything else: a file
 * with a different bit depth, colour type or interlace is a file this module
 * did not produce, and reading it as though it had is how a comparison passes
 * over the wrong thing.
 */
export function decodePng(png: Uint8Array): { size: number; pixels: Uint8Array } {
  for (const [index, byte] of PNG_SIGNATURE.entries()) {
    if (png[index] !== byte) {
      throw new Error('not a PNG: the eight-byte signature does not match');
    }
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let at = PNG_SIGNATURE.length;
  let size = 0;
  const idat: Uint8Array[] = [];
  while (at + 8 <= png.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      const width = view.getUint32(at + 8);
      const height = view.getUint32(at + 12);
      if (width !== height) {
        throw new Error(`expected a square icon, and this is ${width}x${height}`);
      }
      if (data[8] !== 8 || data[9] !== 2 || data[12] !== 0) {
        throw new Error('expected 8-bit truecolour with no interlacing');
      }
      size = width;
    }
    if (type === 'IDAT') {
      idat.push(Uint8Array.from(data));
    }
    at += 12 + length;
  }
  if (size === 0) {
    throw new Error('the PNG carries no IHDR');
  }
  const joined = new Uint8Array(idat.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of idat) {
    joined.set(part, offset);
    offset += part.length;
  }
  const raw = new Uint8Array(inflateSync(joined));
  const stride = size * 3;
  const pixels = new Uint8Array(size * stride);
  for (let y = 0; y < size; y += 1) {
    if (raw[y * (stride + 1)] !== 0) {
      throw new Error(`scanline ${String(y)} uses a filter this decoder does not implement`);
    }
    pixels.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride);
  }
  return { size, pixels };
}
