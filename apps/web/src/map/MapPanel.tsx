// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ride on a map, and every state in which there is no map to show.
 *
 * ## Three ways there is no map, and none of them is an empty map
 *
 * 1. **The ride has no GPS.** #63's first criterion and #50's, and the common
 *    case rather than the exception — most Phase 1 rides are indoor. Renders
 *    nothing at all: no container, no attribution, no broken tile grid. The
 *    detail view has already said "Indoor — no GPS track" in words.
 * 2. **No basemap is configured.** Since #534 a build with nothing set draws
 *    the archive #53 published, so this is a build somebody told `none`, or
 *    gave a value that is not an `https:` URL. Says so plainly.
 * 3. **No renderer.** The accessibility suite, and any browser without WebGL.
 *    Says so, and the trace and the table above are unaffected.
 *
 * An empty map centred on 0°, 0° is the failure all three exist to avoid, and
 * it is worth naming because it is what a map component does by default when
 * you give it nothing.
 *
 * ## A ride outside the archive's coverage is a line on a plain background
 *
 * The published archive covers the United States (`basemap.ts`
 * §`PUBLISHED_BASEMAP_URL`). A ride anywhere else gets the map container, the
 * style's background colour, the ride's own line fitted to its bounds, and the
 * attribution beneath — and no tiles, because the archive holds none there.
 * No error, no retry, no spinner: there is no loading state on this panel to
 * get stuck in. `map.browser.spec.ts` §"a ride outside the archive's
 * coverage" is the measurement.
 *
 * ⚠️ **And, since #4014, words on the map where it has nothing to show** — a
 * reviewer who remembers this paragraph saying it is "deliberately NOT a
 * fourth message" is reading the old file. That reason was that answering
 * would mean fetching the archive's header; but the published archive's
 * coverage is boxes the client already holds (`game/open-world/start.ts`
 * §`US_BASEMAP_COVERAGE`), so the answer costs no request. A caller that
 * passes `coverage` (the route planner and a saved route's page, the two
 * places the pre-beta walkthrough found an empty square) gets a sentence
 * over the map's corner whenever the view has no box in it
 * (`coverage.ts`), asked again at the end of every move. It is a polite live
 * region, on the page from the start, so a rider who moves the map off the
 * streets with a button hears that they did. With map tiles off there are no
 * streets anywhere to be outside of, and nothing is said.
 *
 * ## The attribution is a licence obligation
 *
 * ODbL §4.3 and the OSMF Attribution Guidelines, and #63's fourth criterion
 * spells out the four properties: *legible, in the vicinity of the map, no less
 * prominent than any of our own credit, and visible without interaction.*
 *
 * So it is **ordinary page text directly under the map**, not a collapsed
 * "ⓘ" control and not something drawn inside the WebGL canvas. A control the
 * reader has to open fails "without interaction"; a label painted into the
 * canvas fails "legible" for a screen reader and disappears with the GL
 * context. `map.a11y.test.tsx` asserts it is in the DOM whenever a map is.
 *
 * ## The map is a picture, deliberately
 *
 * `role="img"` with a description, and the adapter constructs MapLibre with
 * interaction **off**. A pannable map needs keyboard equivalents for every
 * gesture to satisfy #48's third criterion, and that is a piece of work this
 * issue does not ask for. A non-interactive rendering is honestly a picture,
 * `role="img"` is exactly right for one, and nothing inside it is focusable —
 * which is what keeps it out of the tab order rather than sitting in it as an
 * unlabelled stop.
 *
 * That is a ride's map. A saved route's page asks for a map that moves
 * instead, and its section below (#2003) is what qualifies this one.
 *
 * ## In the page's palette, following it (#672)
 *
 * The style is the page's palette's (`basemap.ts` §`MAP_COLOURS`), and a
 * change of palette while the map is open repaints it in place rather than
 * rebuilding it: `themed-map.ts` holds the one watch per map, and ends it
 * when the map is released. The palette is deliberately NOT a dependency of
 * the effect below — a map rebuilt to change colour would refetch every tile.
 *
 * ⚠️ **The description names no place.** ADR 0004 decision D: a message about a
 * coordinate names the field and the constraint and never the value. The label
 * says how many parts the track has, not where any of them is.
 *
 * ## A saved route's map can be moved — #2003
 *
 * `explorable` is a saved route's page, where looking along the route and
 * reading its street names is the point. The map takes a drag and a pinch
 * (`maplibre.ts` §`EXPLORABLE`), and every one of those has an ordinary
 * button below the attribution — *Zoom in*, *Zoom out*, four compass moves and
 * *Whole route* — which is the keyboard's way and a single pointer's way to do
 * the same (WCAG 2.2 SC 2.1.1 and 2.5.7). That is what #48's third criterion
 * asked for before a map could move, and why a ride's page still draws the
 * picture: nothing there asked for a map that moves.
 *
 * The surface itself is still `role="img"` and still out of the tab order: a
 * focusable canvas would be a tab stop with nothing to say, and the buttons are
 * the named controls.
 *
 * ## The route planner draws on one — #2006
 *
 * `editing` is the planner's map: explorable, and editable besides
 * (`port.ts` §`MapCreateOptions.editable`) — a tap places a waypoint, a marker
 * drags, the line pulls. Three things differ from a saved route's map:
 *
 * - **It is drawn with no line.** An empty draft is exactly when a rider needs
 *   somewhere to tap, so the panel shows the map at the planner's empty view
 *   rather than nothing.
 * - **It fits once.** The line changes on every edit and the view does not
 *   follow it (`MapView.setTrack`'s `fitNow`); *Whole route* still fits.
 * - **The handlers are read through a ref**, so a new set every render — the
 *   planner's closures change with its draft — neither recreates the map nor
 *   leaves an old draft in a handler.
 *
 * The markers take no focus, and the map stays `role="img"`: the planner's
 * list is the keyboard's way to every one of these gestures.
 *
 * ## The open-world start picker's map is moved by hand — #2889
 *
 * `editing.direct` is the owner's ruling of 2026-11-20 on the start picker:
 * fully interactive, and no rows of text buttons ("they look cheap"). So that
 * map is the control itself (`port.ts` §`MapCreateOptions.direct`): the
 * canvas takes focus and answers arrow keys and `+`/`-`, the wheel and a pinch
 * zoom it, a drag pans it, and its pin takes focus and answers arrow keys. The
 * buttons left are a small cluster in the map's top right corner — zoom in,
 * zoom out and the caller's own actions — as 48 px icon buttons with names. It
 * has no *Whole route*: there is no route on that map. Its words are not
 * `role="img"`'s, because the canvas inside is focusable: the name and the
 * keyboard help are the canvas's own.
 *
 * ## Offline is a fourth state, on a route's page
 *
 * `offline` (#2003): the streets come from the archive over the network and
 * ADR 0024 D-2 does not precache it, so a map drawn offline is the route's
 * line on a plain box. The page says the map is unavailable instead, and draws
 * it when the device is back online. A rider who turned map tiles off has no
 * streets to fetch, so offline changes nothing for them.
 *
 * ## A basemap that is refused is said, and not asked for again — #5059
 *
 * The tile host may limit a visitor, or not answer. The line is still drawn,
 * on the plain background, and {@link MAP_NOT_LOADED_TEXT} is said under the
 * map (`MapView.onBasemapFailed`), unless the app has said it of the host already
 * ({@link MapPanelProps.hostNotice}). ADR 0123 D-9 has what was measured.
 */

import { LocateFixed, MapPinPlus, Minus, Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState, useSyncExternalStore, type JSX } from 'react';

import { Button } from '../design/Button';
import { VisuallyHidden } from '../design/VisuallyHidden';
import { basemapStyle, MAP_COLOURS, type BasemapConfig } from './basemap';
import { viewHasCoverage } from './coverage';
import { mapHosts, type MapHostNotice } from './map-host';
import type { MapPointerHandlers, MapPort, MapView, MapWaypoint } from './port';
import { createThemedMap } from './themed-map';
import { trackBounds, trackFeature, type TrackBounds, type TrackGeometry } from './track';

/** The route planner's map (#2006). @see MapPanelProps.editing */
export interface MapEditing {
  readonly waypoints: readonly MapWaypoint[];
  readonly pointer: MapPointerHandlers;
  /** Where the map looks before there is a line to fit. */
  readonly emptyView: TrackBounds;
  /** The live map, and `undefined` once it is gone: the planner reads its centre. */
  readonly onView?: ((view: MapView | undefined) => void) | undefined;
  /** Whether the live map's basemap could be loaded, as `MapView.onBasemapFailed` says it (#5079). */
  readonly onBasemapFailed?: ((failed: boolean) => void) | undefined;
  /**
   * A map moved by hand, with a cluster of icon buttons on it instead of rows
   * of text buttons under it (#2889). @see MapDirect
   */
  readonly direct?: MapDirect | undefined;
}

/** One of a direct map's own buttons (#2889): its name, its icon, and what it does. */
export interface MapAction {
  readonly label: string;
  readonly icon: 'pin' | 'recentre';
  readonly act: (view: MapView) => void;
}

/** The open-world start picker's map (#2889). */
export interface MapDirect {
  /** After *Zoom in* and *Zoom out*, in this order. */
  readonly actions: readonly MapAction[];
}

/** The keyboard's help on a direct map (#2889), read as the canvas's description. */
export const DIRECT_MAP_KEYS_TEXT =
  'Arrow keys move the map, and plus and minus zoom it. Tab to the pin and use the arrow keys ' +
  'to move it.';

const ACTION_ICONS = { pin: MapPinPlus, recentre: LocateFixed } as const;

export interface MapPanelProps {
  /** Whether the app itself has told the rider that the map host refuses: the page's, but in a test. */
  readonly hostNotice?: MapHostNotice | undefined;
  /**
   * The renderer and the protocol registry, or `undefined` where there is none.
   *
   * Passed in like every other port in this client, so the accessibility suite
   * can render this panel on a machine with no WebGL.
   */
  readonly port?: MapPort | undefined;
  /** Where the basemap is, or `undefined` for a build configured with none (#534). */
  readonly basemap?: BasemapConfig | undefined;
  /**
   * The ride's line, already segmented and already trimmed if it is going to
   * be.
   *
   * `undefined` means there is nothing to draw. **This component performs no
   * trimming of its own and must never start**: ADR 0004 decision C is that
   * obfuscation is applied in the payload and never by the renderer, and a
   * component that filtered points here would be the exact shape the ADR
   * rejects — the untrimmed array would still be one `props` inspection away.
   */
  readonly track?: TrackGeometry | undefined;
  /**
   * Whether to draw map tiles under the line — the rider's Settings switch
   * (`tiles-preference.ts`), on unless they turned it off.
   *
   * `false` builds a style with no source (`basemap.ts` §`basemapStyle`), so
   * the tile host is contacted by nothing and the line is drawn on the plain
   * background. ⚠️ **The attribution is rendered either way**: it follows
   * the map panel rather than the tiles, and the owner's decision of
   * 2026-09-25 keeps it.
   */
  readonly tiles?: boolean;
  /** What the line is, for the words around the map: a ride's track or a saved route (#2003). */
  readonly subject?: MapSubject;
  /** Whether the rider can move the map, with buttons for every gesture (#2003). Off by default. */
  readonly explorable?: boolean;
  /**
   * The device is offline (#2003): no map is created and the panel says it is
   * unavailable. `undefined` and `false` both draw it.
   */
  readonly offline?: boolean | undefined;
  /**
   * The route planner's map (#2006): drawn with no line as well, its
   * waypoints as markers and the pointer heard. Implies {@link explorable}.
   */
  readonly editing?: MapEditing | undefined;
  /**
   * Where the basemap has streets, as boxes (#4014), or `undefined` where the
   * caller does not know — a self-hoster's own archive — and nothing is said.
   * Given, the panel says so on the map whenever the view shows none of them.
   */
  readonly coverage?: readonly TrackBounds[] | undefined;
}

/** @see MapPanelProps.subject */
export type MapSubject = 'ride' | 'route' | 'draft' | 'edit' | 'start';

/**
 * Everything the panel says, per subject.
 *
 * A ride's words are the ones that page has always had. A route's say the same
 * things about a line with no ride behind it — its facts are above the map and
 * its downloads below, and neither needs the map.
 */
const WORDS: Readonly<
  Record<
    MapSubject,
    {
      readonly label: (parts: number) => string;
      readonly noRenderer: string;
      readonly noBasemap: string;
      /** Said on the map when its view shows no ground the archive has streets for (#4014). */
      readonly outside: string;
    }
  >
> = {
  ride: {
    label: (parts) =>
      parts === 1
        ? 'Map of this ride’s route.'
        : `Map of this ride’s route, drawn in ${String(parts)} separate parts.`,
    noRenderer:
      'This browser cannot draw a map — it needs WebGL, which is unavailable here. Everything ' +
      'about the ride above is unaffected.',
    noBasemap:
      'No basemap is configured for this build, so the route is not drawn. The ride’s track is ' +
      'stored on this device either way, and exporting it gives you the whole thing.',
    outside:
      'There is no map here: it has streets in the United States only, so the ride is drawn on a ' +
      'plain background.',
  },
  route: {
    label: (parts) =>
      parts === 1
        ? 'Map of this route.'
        : `Map of this route, drawn in ${String(parts)} separate parts.`,
    // Each one short line: the route's page holds every section to one
    // (`a11y/section-lines.ts`, #1013).
    noRenderer:
      'This browser cannot draw a map: it needs WebGL. The route’s facts and downloads are ' +
      'unaffected.',
    noBasemap:
      'This build has no basemap, so the route is not drawn on a map. Its facts and downloads ' +
      'are unaffected.',
    outside:
      'There is no map here: it has streets in the United States only, so the route is drawn on ' +
      'a plain background.',
  },
  draft: {
    label: (legs) =>
      legs === 0
        ? 'Map for drawing a route.'
        : `Map of the route being drawn, in ${String(legs)} ${legs === 1 ? 'leg' : 'legs'}.`,
    noRenderer:
      'This browser cannot draw a map: it needs WebGL. The waypoint list places and moves every ' +
      'waypoint.',
    noBasemap:
      'This build has no basemap, so there is no map to draw on. The waypoint list places and ' +
      'moves every waypoint.',
    outside:
      'There is no map here: it has streets in the United States only. Move the map back, or ' +
      'find a place, to draw on roads.',
  },
  // #2007: a saved route being edited, whose controls take distances along it.
  edit: {
    label: () => 'Map of the route being edited.',
    noRenderer:
      'This browser cannot draw a map: it needs WebGL. The controls below make every change by ' +
      'distance along the route.',
    noBasemap:
      'This build has no basemap, so there is no map to tap. The controls below make every ' +
      'change by distance along the route.',
    outside:
      'There is no map here: it has streets in the United States only, so the route is drawn on ' +
      'a plain background.',
  },
  // #2889: the open-world ride's start, a pin dropped and moved on the map.
  start: {
    label: () => 'Map for placing the start of an open-world ride.',
    noRenderer:
      'This browser cannot draw a map: it needs WebGL. Start from a saved route or a past ride.',
    noBasemap:
      'This build has no basemap, so there is no map to place a pin on. Start from a saved ' +
      'route or a past ride.',
    outside:
      'There is no map here: an open-world ride can start only in the United States, where the ' +
      'map has streets.',
  },
};

/** What the panel says offline (#2003), whatever the line is. */
export const MAP_OFFLINE_TEXT =
  'The map is unavailable offline: its streets are not stored on this device. It is drawn once ' +
  'you are online.';

/**
 * What the panel says when some of the basemap could not be loaded (#5059),
 * whatever the line is: a tile the host would not give, while it gives others.
 * A host that is not being asked at all is `MapHostNotice.tsx`' to say (#5060),
 * which says that the app will try again: the two are never both shown.
 *
 * ⚠️ It does not say that the rest of the page works: the planner's place
 * search looks only through places the map has loaded, and an open-world ride
 * does not start without it. Draft wording for the owner.
 */
export const MAP_NOT_LOADED_TEXT =
  'The map could not be loaded, so some or all of it is missing. To try again, close the app and ' +
  'open it again later.';

/** The buttons an explorable map is moved with (#2003), in the order they are read. */
const MOVES: readonly { readonly label: string; readonly move: (view: MapView) => void }[] = [
  { label: 'Zoom in', move: (view) => view.zoom('in') },
  { label: 'Zoom out', move: (view) => view.zoom('out') },
  { label: 'Move north', move: (view) => view.pan('north') },
  { label: 'Move west', move: (view) => view.pan('west') },
  { label: 'Move east', move: (view) => view.pan('east') },
  { label: 'Move south', move: (view) => view.pan('south') },
  { label: 'Whole route', move: (view) => view.fitTrack() },
];

export function MapPanel({
  port,
  basemap,
  track,
  tiles = true,
  subject = 'ride',
  explorable = false,
  offline = false,
  editing,
  coverage,
  hostNotice = mapHosts.notice,
}: MapPanelProps): JSX.Element | null {
  const container = useRef<HTMLDivElement>(null);
  const view = useRef<MapView | undefined>(undefined);
  const words = WORDS[subject];
  const editable = editing !== undefined;
  const direct = editing?.direct;
  const directMap = direct !== undefined;
  const movable = (explorable || editable) && !directMap;
  const keysId = useId();
  // The planner's latest handlers and callback, read at the gesture (#2006).
  const latest = useRef(editing);
  latest.current = editing;
  /** Whether this map has been fitted once, which an editable map does only once. */
  const fittedOnce = useRef(false);
  /**
   * Whether the view shows no ground the archive has streets for (#4014).
   * Asked only with tiles on: with them off there are no streets anywhere.
   */
  const watchesCoverage = coverage !== undefined && tiles;
  const [outside, setOutside] = useState(false);
  /** Whether the basemap was refused or did not answer (#5059). */
  const [notLoaded, setNotLoaded] = useState(false);
  /** The rider hears of a host that refuses once, from the app itself (#5060), and not here too. */
  const told = useSyncExternalStore(hostNotice.subscribe, hostNotice.state) !== 'none';
  const covered = useRef(coverage);
  covered.current = watchesCoverage ? coverage : undefined;
  /** Ask again whether the view has streets in it, if this panel was given where they are. */
  const askCoverage = useRef((shown: MapView): void => {
    const boxes = covered.current;
    setOutside(boxes !== undefined && !viewHasCoverage(shown.bounds(), boxes));
  });

  // Offline matters only to a map that fetches streets: with the tiles switch
  // off the style has no source, needs no network, and draws as it does online.
  const unreachable = offline && tiles;
  const drawable =
    (track !== undefined || editable) &&
    port !== undefined &&
    basemap !== undefined &&
    !unreachable;
  const parts = track?.coordinates.length ?? 0;
  const label = words.label(parts);
  // A direct map's name is the canvas's, given at creation. Only that map's:
  // the planner's label changes with every leg, and must not rebuild its map.
  const directLabel = directMap ? label : undefined;

  /**
   * Create the map — once per basemap, **not** once per track.
   *
   * The dependency list deliberately excludes `track`. A map rebuilt to change
   * its line blanks the basemap and refetches every tile, which on an archive
   * ADR 0010 already warns is high-latency is a visible stall every time the
   * rider opens the shared view. The line arrives through `setTrack` below.
   */
  useEffect(() => {
    if (!drawable || container.current === null) {
      return;
    }
    // Idempotent, and called from the component rather than only from the root
    // so that the deduplication in `protocol.ts` is the thing being relied on.
    // See that file for why `release()` is not called here.
    port.protocol.ensure();

    // In the page's palette, and repainted in the other one when the page
    // changes (#672) — by one watch that `destroy` below ends with the map.
    const created = createThemedMap(
      port.renderer,
      container.current,
      container.current.ownerDocument,
      (theme) => ({
        style: basemapStyle(basemap, { tiles, theme }),
        trackColour: MAP_COLOURS[theme].track,
      }),
      explorable || editable,
      editable,
      directLabel === undefined ? undefined : { label: directLabel, describedBy: keysId },
    );
    view.current = created;
    fittedOnce.current = false;
    created.onMoved(() => {
      askCoverage.current(created);
    });
    const tellNotLoaded = (failed: boolean): void => {
      setNotLoaded(failed);
      latest.current?.onBasemapFailed?.(failed);
    };
    tellNotLoaded(false);
    created.onBasemapFailed(tellNotLoaded);
    if (editable) {
      created.listen({
        tap: (position) => {
          latest.current?.pointer.tap(position);
        },
        moveWaypoint: (id, position) => {
          latest.current?.pointer.moveWaypoint(id, position);
        },
        dragLine: (from, to) => {
          latest.current?.pointer.dragLine(from, to);
        },
        nudgeWaypoint: (id, direction) => {
          latest.current?.pointer.nudgeWaypoint?.(id, direction);
        },
        selectWaypoint: (id) => {
          latest.current?.pointer.selectWaypoint?.(id);
        },
      });
      latest.current?.onView?.(created);
    }
    return () => {
      if (editable) latest.current?.onView?.(undefined);
      created.destroy();
      view.current = undefined;
    };
  }, [drawable, port, basemap, tiles, explorable, editable, directLabel, keysId]);

  /**
   * Put the line on it, and put a different line on it when the rider asks.
   *
   * The one path geometry reaches a map by. Runs after the effect above on
   * first render, and alone on every later change of `track` — which is what
   * makes swapping the owner's track for the shared one cost a `setData` call
   * rather than a map.
   */
  const emptyView = editing?.emptyView;
  useEffect(() => {
    if (view.current === undefined) return;
    // An editable map fits once, to its line or to the empty view (#2006).
    const fitNow = !editable || !fittedOnce.current;
    view.current.setTrack(trackFeature(track), trackBounds(track) ?? emptyView, fitNow);
    fittedOnce.current = true;
    // A fit is a move, which the adapter reports; asked here as well so the
    // answer does not wait on an event a map that has not loaded may not send.
    askCoverage.current(view.current);
    // `drawable` too: a map created when the device comes back online (#2003)
    // is created after this effect last ran, and needs the line handed again.
  }, [track, drawable, editable, emptyView]);

  /** The planner's markers, on every change of its waypoints (#2006). */
  const waypoints = editing?.waypoints;
  useEffect(() => {
    if (waypoints !== undefined) view.current?.setWaypoints(waypoints);
  }, [waypoints, drawable]);

  // Nothing to draw. Not an empty map — see the module note. The planner's
  // map is the exception: an empty draft is where a rider taps first.
  if (track === undefined && !editable) {
    return null;
  }

  if (port === undefined) {
    return <p className="oyl-muted">{words.noRenderer}</p>;
  }

  if (basemap === undefined) {
    return <p className="oyl-muted">{words.noBasemap}</p>;
  }

  if (unreachable) {
    return <p className="oyl-muted">{MAP_OFFLINE_TEXT}</p>;
  }

  // #5059: on the page from the start, so that its words are announced when
  // they arrive. After the credit, which stays the map's next sibling.
  const loadNotice = (
    <div className="oyl-map__load" aria-live="polite">
      {notLoaded && !told ? <p className="oyl-muted">{MAP_NOT_LOADED_TEXT}</p> : null}
    </div>
  );

  if (direct !== undefined) {
    return (
      <>
        {/*
          The frame holds the map and its buttons, so the buttons sit on the
          map without being inside MapLibre's container, where a press would
          also reach the map's own handlers.
        */}
        <div className="oyl-map-frame">
          <div className="oyl-map oyl-map--direct" ref={container} />
          <div className="oyl-map__controls" role="group" aria-label="Map controls">
            <Button
              variant="secondary"
              className="oyl-map__control"
              onClick={() => {
                view.current?.zoom('in');
              }}
            >
              <Plus aria-hidden="true" focusable="false" size={22} />
              <VisuallyHidden>Zoom in</VisuallyHidden>
            </Button>
            <Button
              variant="secondary"
              className="oyl-map__control"
              onClick={() => {
                view.current?.zoom('out');
              }}
            >
              <Minus aria-hidden="true" focusable="false" size={22} />
              <VisuallyHidden>Zoom out</VisuallyHidden>
            </Button>
            {direct.actions.map(({ label: name, icon, act }) => {
              const Icon = ACTION_ICONS[icon];
              return (
                <Button
                  key={name}
                  variant="secondary"
                  className="oyl-map__control"
                  onClick={() => {
                    if (view.current !== undefined) act(view.current);
                  }}
                >
                  <Icon aria-hidden="true" focusable="false" size={22} />
                  <VisuallyHidden>{name}</VisuallyHidden>
                </Button>
              );
            })}
          </div>
          <p id={keysId} className="oyl-visually-hidden">
            {DIRECT_MAP_KEYS_TEXT}
          </p>
        </div>
        {/* Directly under the map, as ordinary text: see the module note and ODbL §4.3. */}
        <p className="oyl-map__attribution">{basemap.attribution}</p>
        {loadNotice}
      </>
    );
  }

  const surface = <div className="oyl-map" ref={container} role="img" aria-label={label} />;
  return (
    <>
      {watchesCoverage ? (
        // #4014: the frame is the sentence's containing block, so it sits on
        // the map's corner without being inside MapLibre's container — or
        // inside `role="img"`, whose children a screen reader never reads.
        <div className="oyl-map-frame">
          {surface}
          <div className="oyl-map__notice-slot" role="status">
            {outside ? <p className="oyl-map__notice">{words.outside}</p> : null}
          </div>
        </div>
      ) : (
        surface
      )}
      {/*
        Directly under the map, as ordinary text. A licence obligation rather
        than a credit — see the module note and ODbL §4.3.
      */}
      <p className="oyl-map__attribution">{basemap.attribution}</p>
      {loadNotice}
      {movable && (
        // After the credit, so the credit stays the map's next sibling.
        <div className="oyl-map__moves" role="group" aria-label="Move the map">
          {MOVES.map(({ label: name, move }) => (
            <Button
              key={name}
              variant="secondary"
              onClick={() => {
                if (view.current !== undefined) move(view.current);
              }}
            >
              {name}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
