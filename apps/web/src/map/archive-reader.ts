// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How the ride map reads its archive when the map host refuses — #5060, ADR
 * 0124 D-4.
 *
 * MapLibre asks `pmtiles`' own `Protocol` for each tile, and `Protocol` makes
 * its own reader and its own requests. Two things about that went wrong when
 * the host refused, and both are mended here:
 *
 * - **It asked again for every tile of every view.** {@link archiveProtocol}
 *   hands `Protocol` a reader whose requests go through the host's one gate
 *   (`map-host.ts`), shared with the ride's scenery and heights.
 * - **It never recovered.** `pmtiles` keeps the promise of a header or a
 *   directory it asked for, and keeps it when it was refused: one refusal and
 *   the map was dead until the app was started again. {@link ForgetfulCache}
 *   drops a read that failed. `world-data/corridor-source.ts` reads through
 *   it too, for an open-world ride that holds one reader for hours.
 *
 * ⚠️ **The requests are still `pmtiles`' `FetchSource`'s**, as they were: this
 * module adds no `fetch` of its own.
 */

import {
  FetchSource,
  PMTiles,
  Protocol,
  SharedPromiseCache,
  type Entry,
  type Header,
  type Source,
} from 'pmtiles';

import { NO_ANSWER_MS, type MapHosts } from './map-host';

/** `pmtiles`' cache, which shares a read under way, less its memory of one that failed. */
export class ForgetfulCache extends SharedPromiseCache {
  override async getHeader(source: Source): Promise<Header> {
    try {
      return await super.getHeader(source);
    } catch (error) {
      this.cache.delete(source.getKey());
      throw error;
    }
  }

  override async getDirectory(
    source: Source,
    offset: number,
    length: number,
    header: Header,
    signal?: AbortSignal,
  ): Promise<Entry[]> {
    try {
      return await super.getDirectory(source, offset, length, header, signal);
    } catch (error) {
      // The key `pmtiles` 4.5.0 keeps a directory under; `archive-reader.test.ts`
      // goes red if a later version changes it.
      this.cache.delete(
        `${source.getKey()}|${header.etag ?? ''}|${String(offset)}|${String(length)}`,
      );
      throw error;
    }
  }
}

/** The status in what `FetchSource` threw: it puts it in its message and nowhere else. */
export function statusThrown(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  const status = /^Bad response code: (\d{3})$/.exec(error.message)?.[1];
  if (status !== undefined) return Number(status);
  // `fetch` throws a `TypeError` for no answer, and an abort by its own name.
  // Everything else `FetchSource` throws is a complaint about an answer.
  return error instanceof TypeError || error.name === 'AbortError' ? undefined : 200;
}

/**
 * The slowest a read may arrive, in bytes a millisecond, before the host counts
 * as silent. `FetchSource` says nothing until the last byte is in, so a read is
 * given this on top of the time an answer may take to begin: a tile that comes
 * slowly over a poor connection is not a host that does not answer.
 */
export const SLOWEST_READ = 8;

function gatedSource(url: string, hosts: MapHosts): Source {
  const source = new FetchSource(url);
  return {
    getKey: () => source.getKey(),
    getBytes: (offset, length, signal, etag) =>
      hosts
        .gate(url)
        .ask(
          (stop) => source.getBytes(offset, length, stop, etag),
          signal,
          statusThrown,
          NO_ANSWER_MS + length / SLOWEST_READ,
        ),
  };
}

/** What MapLibre's `addProtocol` is handed for the `pmtiles://` scheme. */
export function archiveProtocol(hosts: MapHosts): Protocol['tile'] {
  const protocol = new Protocol();
  return (request, abort) => {
    const url = /^pmtiles:\/\/(.+?)(?:\/\d+\/\d+\/\d+)?$/.exec(request.url)?.[1];
    if (url !== undefined && protocol.get(url) === undefined) {
      protocol.add(new PMTiles(gatedSource(url, hosts), new ForgetfulCache()));
    }
    return protocol.tile(request, abort);
  };
}
