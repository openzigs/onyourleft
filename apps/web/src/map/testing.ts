// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A `MapPort` that records instead of rendering.
 *
 * Not a mock of MapLibre — it implements the seam in `port.ts`, so a test using
 * it exercises this client's own decisions: how many times the protocol is
 * registered, which style is built, and **what coordinate array the map is
 * handed**. That last one is #63's sixth criterion, which asks for the
 * assertion to be on the array rather than on what is drawn, so a recording
 * port is not a compromise here — it is the only place the criterion can be
 * checked at all.
 */

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  type GeographicPosition,
} from '@onyourleft/domain';

import type {
  MapCreateOptions,
  MapPlace,
  MapPointerHandlers,
  MapPort,
  MapRenderer,
  MapView,
  MapViewOptions,
  MapWaypoint,
  ProtocolRegistrar,
  ProtocolRegistry,
} from './port';
import { createProtocolRegistry } from './protocol';
import type { TrackBounds, TrackFeature } from './track';

/** One map that was created, and everything that happened to it. */
export interface RecordedMap {
  readonly container: HTMLElement;
  readonly options: MapCreateOptions;
  /** Every `setTrack`, in order. A map is created empty, so this is the whole history. */
  readonly tracks: (TrackFeature | undefined)[];
  readonly bounds: (TrackBounds | undefined)[];
  /** Whether each `setTrack` moved the view to its bounds (#2006). */
  readonly fits: boolean[];
  /** Every `setStyle`, in order (#672): the palettes it was repainted in. */
  readonly styles: MapViewOptions[];
  /**
   * Every `zoom`, `pan`, `fitTrack` and `show`, in order (#2003, #2889), e.g.
   * `'zoom in'`, `'pan north'`, `'fit'`, `'show'`.
   */
  readonly moves: string[];
  /** Every `setWaypoints`, in order (#2006). */
  readonly waypoints: (readonly MapWaypoint[])[];
  /** What `centre()` answers (#2006). A test moves the view by setting it. */
  centre: GeographicPosition;
  /** Every place `show` flew to (#2889), in order. */
  readonly shown: GeographicPosition[];
  /**
   * What `bounds()` answers (#4014): the box last fitted, until a test moves
   * the view by setting it and calling {@link moved}.
   */
  view: TrackBounds;
  /** The listener the map's owner gave `onMoved` (#4014), which a test fires as a move's end would. */
  moved: (() => void) | undefined;
  /** The listener given to `onBasemapFailed` (#5059), which a test calls as a refused tile would. */
  basemapFailed: ((failed: boolean) => void) | undefined;
  /** What `places()` answers (#4014): the places a test says the map has loaded. */
  loadedPlaces: MapPlace[];
  /** The handlers the map's owner gave `listen`, which a test fires as the pointer would (#2006). */
  handlers: MapPointerHandlers | undefined;
  destroyed: boolean;
}

/** Where a recorded map's view starts: an arbitrary place, chosen to be no default the screen has. */
export const STUB_MAP_CENTRE = geographicPosition(
  degreesLatitude(39.74),
  degreesLongitude(-104.99),
);

/** What a recorded map's view shows before anything fits it: a small box round {@link STUB_MAP_CENTRE}. */
export const STUB_MAP_VIEW: TrackBounds = {
  west: -105.0,
  south: 39.73,
  east: -104.98,
  north: 39.75,
};

export interface StubMapPort extends MapPort {
  readonly created: RecordedMap[];
  /** Every `addProtocol` scheme, in order. Raw, beneath the registry's deduplication. */
  readonly added: string[];
  readonly removed: string[];
}

/**
 * A recording port.
 *
 * The registry inside is the **real** {@link createProtocolRegistry} over a
 * counting registrar, not a second implementation of it: a stub that
 * reimplemented the deduplication would pass #63's second criterion while the
 * shipping guard was missing.
 */
export function stubMapPort(): StubMapPort {
  const created: RecordedMap[] = [];
  const added: string[] = [];
  const removed: string[] = [];

  const registrar: ProtocolRegistrar = {
    addProtocol(scheme: string): void {
      added.push(scheme);
    },
    removeProtocol(scheme: string): void {
      removed.push(scheme);
    },
  };

  const protocol: ProtocolRegistry = createProtocolRegistry(registrar, () => ({ stub: true }));

  const renderer: MapRenderer = {
    create(container: HTMLElement, options: MapCreateOptions): MapView {
      const record: RecordedMap = {
        container,
        options,
        tracks: [],
        bounds: [],
        fits: [],
        styles: [],
        moves: [],
        waypoints: [],
        centre: STUB_MAP_CENTRE,
        shown: [],
        view: STUB_MAP_VIEW,
        moved: undefined,
        basemapFailed: undefined,
        loadedPlaces: [],
        handlers: undefined,
        destroyed: false,
      };
      created.push(record);
      return {
        setTrack(
          track: TrackFeature | undefined,
          bounds: TrackBounds | undefined,
          fitNow?: boolean,
        ): void {
          record.tracks.push(track);
          record.bounds.push(bounds);
          record.fits.push(fitNow !== false);
          if (fitNow !== false && bounds !== undefined) record.view = bounds;
        },
        setStyle(next: MapViewOptions): void {
          record.styles.push(next);
        },
        zoom(direction): void {
          record.moves.push(`zoom ${direction}`);
        },
        pan(direction): void {
          record.moves.push(`pan ${direction}`);
        },
        fitTrack(): void {
          record.moves.push('fit');
        },
        setWaypoints(waypoints: readonly MapWaypoint[]): void {
          record.waypoints.push(waypoints);
        },
        centre(): GeographicPosition {
          return record.centre;
        },
        show(position: GeographicPosition): void {
          record.moves.push('show');
          record.shown.push(position);
        },
        bounds(): TrackBounds {
          return record.view;
        },
        onMoved(moved: () => void): void {
          record.moved = moved;
        },
        onBasemapFailed(told: (failed: boolean) => void): void {
          record.basemapFailed = told;
        },
        places(): readonly MapPlace[] {
          return record.loadedPlaces;
        },
        listen(handlers: MapPointerHandlers): void {
          record.handlers = handlers;
        },
        destroy(): void {
          record.destroyed = true;
        },
      };
    },
  };

  return { renderer, protocol, created, added, removed };
}

/**
 * Every coordinate anywhere in a recorded map's history.
 *
 * The *whole* history, which is usually not what a privacy assertion wants: a
 * map that correctly showed the owner their own track and then correctly
 * switched to the trimmed one has both in here, and the untrimmed points are in
 * it legitimately. Use {@link coordinatesNowOn} for "what is on the map now".
 */
export function everyCoordinateHandedTo(map: RecordedMap): readonly (readonly [number, number])[] {
  return map.tracks.flatMap((track) => track?.geometry.coordinates.flat() ?? []);
}

/**
 * The coordinates the map is currently showing — the most recent `setTrack`.
 *
 * This is the array #63's sixth criterion is about when the shared view is
 * open: what a published copy would contain is what the map has *now*, not
 * everything it has ever been given.
 */
export function coordinatesNowOn(map: RecordedMap): readonly (readonly [number, number])[] {
  return map.tracks.at(-1)?.geometry.coordinates.flat() ?? [];
}

/** What {@link countingMutationObservers} reports. */
export interface ObserverCount {
  /** Observers that are observing now: `observe` called and not yet disconnected. */
  live(): number;
  /** Every `observe` call so far. */
  observed(): number;
  /** Put the real `MutationObserver` back. */
  restore(): void;
}

/**
 * Replace `globalThis.MutationObserver` with a subclass that counts, so a test
 * can say how many watches a map holds (#672 — exactly one per map, and none
 * once it is gone). The subclass is the real observer: it still hears every
 * change it would have heard.
 */
export function countingMutationObservers(): ObserverCount {
  const Real = globalThis.MutationObserver;
  const live = new Set<MutationObserver>();
  let observed = 0;
  class Counting extends Real {
    override observe(target: Node, options?: MutationObserverInit): void {
      observed += 1;
      live.add(this);
      super.observe(target, options);
    }
    override disconnect(): void {
      live.delete(this);
      super.disconnect();
    }
  }
  globalThis.MutationObserver = Counting;
  return {
    live: () => live.size,
    observed: () => observed,
    restore: () => {
      globalThis.MutationObserver = Real;
    },
  };
}
