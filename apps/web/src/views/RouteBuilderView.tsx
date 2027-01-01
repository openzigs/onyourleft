// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type JSX,
} from 'react';

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  unixSeconds,
  type GeographicPosition,
  type RidingPreferences,
  type RoutingProvider,
  type SurfaceTolerance,
} from '@onyourleft/domain';
import type { RouteId } from '@onyourleft/store';

import { Button } from '../design/Button';
import { RenderBoundary } from '../design/ChartSlot';
import { SectionHeading } from '../design/SectionHelp';
import { StatusMessage } from '../design/StatusMessage';
import { VisuallyHidden } from '../design/VisuallyHidden';
import { useUnits } from '../units/context';
import {
  distanceUnit,
  formatDistance,
  formatSmallDistance,
  measurementText,
} from '../units/format';
import { deviceStorage, type PreferenceStorage } from '../game/hud/announce-preference';
import { insideCoverage, startCoverage } from '../game/open-world/start';
import type { BasemapConfig } from '../map/basemap';
import { MapPanel } from '../map/MapPanel';
import { useOnline } from '../map/online';
import { findPlaces } from '../map/place-search';
import type { MapPlace, MapPointerHandlers, MapPort, MapView } from '../map/port';
import type { TrackBounds } from '../map/track';
import { readMapTilesChoice } from '../map/tiles-preference';
import {
  addWaypoint,
  adoptAnswers,
  clear,
  deleteWaypoint,
  draftDistance,
  insertWaypoint,
  isEmpty,
  moveWaypoint,
  resolveDraft,
  reverse,
  setLegMode,
  type DraftEdit,
  type LegMode,
  type RouteDraft,
} from '../routing/draft';
import {
  heightIntervalOf,
  releaseRouting,
  ridingChoicesNote,
  ridingChoicesOf,
} from '../routing/tiers';
import { browserDraftStorage, type DraftStorage } from '../routing/draft-storage';
import { planElevation, type PlannedElevation } from '../routing/elevation';
import type { RouteHeights } from '../terrain/heights';
import {
  canRedo,
  canUndo,
  newHistory,
  record,
  redo,
  settle,
  undo,
  type DraftHistory,
} from '../routing/history';
import {
  draftGeometry,
  EMPTY_PLANNER_VIEW,
  legMidpoint,
  mapWaypoints,
  nearestLeg,
  viewAround,
} from '../routing/map-edit';
import {
  canCloseLoop,
  closeLoop,
  DEFAULT_LOOP_TARGET_KM,
  LOOP_TARGETS_KM,
  loopReadout,
  type LoopFit,
  loopTargetText,
  type LoopTargetKm,
} from '../routing/loop';
import { RIDING_DEFAULTS, strandingRisk, SURFACE_LABELS } from '../routing/preferences';
import {
  elevationSentence,
  GRADE_BANDS,
  profileRows,
  routeSummary,
  ROUTING_TEXT,
  surfaceSummary,
  unresolvedSentence,
} from '../routing/present';
import { ProfileChart } from '../routing/ProfileChart';
import { ScrollTable } from '../design/ScrollTable';
import {
  FLAT_DRAWN_ROUTE_TEXT,
  FLAT_WITHOUT_ELEVATION_TEXT,
  routeFromDraft,
  type SaveRefusal,
} from '../routes/save';
import type { RoutePort } from '../routes/store-port';
import { useOffered, type Offered } from '../shell/offered';
import { hrefForSelection, routeById } from '../shell/routes';

/**
 * The route drawing canvas — [#71](https://github.com/openzigs/onyourleft/issues/71)
 * — and the profile it produces — [#72](https://github.com/openzigs/onyourleft/issues/72).
 *
 * ## Why the waypoints are a list and not only pins on a map
 *
 * #71's eighth criterion: *"the canvas is operable **without a mouse**:
 * waypoints can be added, selected and moved from the keyboard, per #48's
 * baseline. A map-only interaction excludes users the project has committed to
 * supporting."*
 *
 * A drag on a canvas is not operable from a keyboard and cannot be made so by
 * adding a `tabindex` to it. So the waypoints are a real ordered list of real
 * controls — select, nudge in four directions, delete — and the map, when there
 * is one to draw on, is a second way to do the same things rather than the only
 * way. That ordering is deliberate: the list is what the accessibility suite
 * audits and what a screen-reader user actually operates, and building it first
 * means the keyboard path is the one that cannot rot.
 *
 * ## The map — #2006
 *
 * Above the list, the published basemap (ADR 0062) is the second
 * way: a tap adds a waypoint there, a marker drags, and pulling the line
 * between two waypoints puts a new one where it is let go
 * (`routing/map-edit.ts` decides which leg). The first waypoint the list adds
 * lands at the map's centre, where the rider has been looking, rather than at
 * a fixed default. Each gesture has a list equivalent — *Add a waypoint*, the
 * nudges, and *Add a waypoint halfway along* on a leg's row — so the map is
 * never the only way (WCAG 2.2 SC 2.1.1 and 2.5.7). With no WebGL, no basemap
 * or no network, the panel says so and the list carries on; with map tiles
 * turned off the line is drawn on a plain background, offline too. ⚠️ A
 * reviewer who remembers this paragraph saying there is no tile archive is
 * reading the old file.
 *
 * ## Where a new route opens — #3184
 *
 * A new route's map opens around where the rider rides: the start of the
 * newer of their newest saved route and newest ride with a recorded position,
 * read from this device's store (`routing/riding-place.ts`). With neither, or
 * a store that cannot be read, it opens on today's whole-country view. The
 * map waits for that read — it fits its view once (`MapPanel.tsx`), so a view
 * that arrived after it would be ignored — and a draft kept across a reload
 * opens on its own line as before, with no read at all. The place is never
 * sent, logged or said: it only decides what the map shows first.
 *
 * ## Never on an empty map — #4014
 *
 * The pre-beta walkthrough opened the planner on a device whose rides were
 * all in a country the published basemap does not cover: the map opened on
 * that place, and that place is a dark square with no street and no name. So
 * a place outside the archive's coverage (`game/open-world/start.ts`
 * §`startCoverage`) is not opened on, and the map opens on the whole-country
 * view instead, which is inside it. A self-hoster's archive has no coverage
 * this client knows, and every place is opened on as before.
 *
 * Above the map, two ways to somewhere else. **Find a place** matches a typed
 * name against the place names the map has already loaded
 * (`map/place-search.ts` says why that and not a geocoder: nothing typed
 * leaves the device). **Go to where you ride** reads the same place again and
 * flies the map there. ⚠️ It is not the device's position, and that is a
 * decision: the app asks for no GPS fix (`apps/mobile`'s Android manifest
 * declares the location permission only where Bluetooth scanning needs it,
 * below Android 12, and the Play data-safety answer says the app requests no
 * GPS fix), and a browser's own position service is a third party no privacy
 * page names. Where the view has no streets, the map
 * says so in words on its corner (`map/MapPanel.tsx`, `coverage`).
 *
 * ## The routing engine — #2008
 *
 * The provider arrives as a prop: the rider's instance's Valhalla
 * (`instance/routing-port.ts`) when this device is connected to an instance
 * it can seal to, and nothing otherwise. With none this screen explains
 * itself, and a new leg is freehand — a straight line whose distance is a
 * lower bound — so a route can still be drawn and saved (#2006). ⚠️ A
 * reviewer who remembers this paragraph saying nothing is running is reading
 * the old file.
 *
 * ## Saving it — #2006
 *
 * *Save to your routes* writes the drawn line as an ordinary saved route
 * (`routes/save.ts` §`routeFromDraft`), in the same list as an import, ridden
 * and downloaded the same way. The draft stays on screen afterwards.
 *
 * ## A short loop — #2102
 *
 * A lap race in a room is ridden on a loop its host saved (ADR 0060 D-11.1),
 * so the planner helps draw a short one: a target length, *Close the loop*
 * beside *Reverse*, and a readout of the length against the target with a note
 * when the loop is under or over it (`routing/loop.ts`). A line that ends where
 * it starts is saved as a loop, and the screen says so before and after the
 * save.
 *
 * ## Drawn with a finger — #3183
 *
 * The UI evaluation of PR 3149 drew routes on the tablet. Each marker is now
 * a 48 px target round its 28 px disc (`theme.css` §`.oyl-map__waypoint`); a
 * tap on one selects it, as its list row does, and *Delete waypoint N*
 * appears in the row of buttons; that row is UNDER the map, because its
 * buttons appear as the route grows and above the map they moved it under the
 * finger. Every control here is 48 px and 8 px from the next
 * (`theme.css` §`.oyl-planner`), and the line carries chevrons on the right
 * of the way it runs, so the two legs of an out-and-back are told apart
 * (`map/direction-arrows.ts`).
 *
 * ## What this screen is careful about
 *
 * **Clear asks first.** #71: *"an unconfirmed clear that destroys an hour of
 * planning is the single most expensive UI mistake available here."* The same
 * arm-then-confirm shape the ride screen's Stop uses.
 *
 * **A failed leg fails on its own row**, with the rest of the route still
 * editable, and the row says whether asking again could work.
 *
 * **Nothing on this screen is carried by colour.** Every gradient band has a
 * name and the table prints it — #72's last criterion and `AnalysisView.tsx`'s
 * standing rule.
 *
 * ## The numbers beside the map — #3185
 *
 * A rider drags a waypoint to make a route 40 km or to miss a climb, so the
 * distance and the climbing are in a strip directly above the map, with
 * *Routing…* while a leg is out, rather than two screens down under the legs.
 * Under the map the profile is drawn (`routing/ProfileChart.tsx`), and the
 * gradient table that was the only profile is behind a disclosure under it:
 * the chart's non-visual equivalent, one press away, and on its own, open, if
 * the chart throws (`design/ChartSlot.tsx` §`RenderBoundary`).
 */

export interface RouteBuilderViewProps {
  /**
   * The engine, or `undefined` where there is none.
   *
   * Optional like every other port in this shell, and for the same reason: the
   * accessibility suite renders every route with none of them. With no provider
   * a rider can still place, move and delete waypoints — what they cannot get
   * is geometry between them, and the screen says so rather than looking broken.
   */
  readonly provider?: RoutingProvider | undefined;
  /**
   * Heights along the drawn line from the terrain archive (#2013), or
   * `undefined` for a build configured with none. Asked only where there is no
   * engine: with one, the engine's own heights are the route's.
   */
  readonly heights?: RouteHeights | undefined;
  /**
   * Where a half-drawn route is kept across a reload.
   *
   * Injected so a test can supply one that is not the browser's — `jsdom`'s
   * `localStorage` is real enough, but a test that shares it with every other
   * test in the file is a test that depends on its neighbours.
   */
  readonly storage?: DraftStorage | undefined;
  /**
   * Where a first waypoint lands when there is no map to read a centre from.
   * With a map, it lands at the map's centre (#2006).
   */
  readonly origin?: GeographicPosition | undefined;
  /** How to get a map engine (#2006), or `undefined` where there is none — `RoutesView`'s loader. */
  readonly map?: (() => Promise<MapPort>) | undefined;
  /** Where the basemap is, or `undefined` for a build configured with none (#534). */
  readonly basemap?: BasemapConfig | undefined;
  /** Where the rider's map-tiles choice is kept — this device's unless a test hands in a double. */
  readonly preferences?: PreferenceStorage | undefined;
  /** Where a drawn route is saved (#2006): the saved routes' store, or `undefined` with none. */
  readonly routes?: RoutePort | undefined;
  /** The instant to stamp a save with. Injected so a test can assert what was written. */
  readonly now?: (() => number) | undefined;
  /**
   * Where the rider rides, from this device's store (#3184,
   * `routing/riding-place.ts`): a new route's map opens around it. `undefined`
   * where there is no store, and the map opens on the whole-country view.
   */
  readonly ridingPlace?: (() => Promise<GeographicPosition | undefined>) | undefined;
}

/** The map engine (#2006), loaded as `RoutesView` loads it. */
type MapEngine =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly port: MapPort }
  | { readonly kind: 'failed' };

/** What the planner says with no routing engine and no terrain archive to read (#2006). */
export const NO_ROUTING_NO_HEIGHTS_TEXT =
  'Lines are drawn straight between your points: the distance is at least the one shown, and climbing stays empty. Connect a home instance that runs road routing to follow roads and see surfaces and climbing.';

/** What it says with no routing engine and the terrain archive to read (#2013). */
export const NO_ROUTING_TERRAIN_HEIGHTS_TEXT =
  'Lines are drawn straight between your points: the distance is at least the one shown, and the climbing is that of the ground under the straight line. Connect a home instance that runs road routing to follow roads and see their surfaces and climbing.';

/**
 * The two sentences above without their last, which names an instance — #1780:
 * where no instance is offered (the iOS app), the planner points at none.
 */
export function withoutInstanceHint(text: string): string {
  return text.slice(0, text.lastIndexOf(' Connect a home instance'));
}

/** What the planner says when the map engine itself could not be loaded (#2006). */
export const PLANNER_MAP_FAILED_TEXT =
  'The map could not be loaded on this device. The waypoint list places and moves every waypoint.';

/** The place search's label (#4014). */
export const FIND_PLACE_LABEL = 'Find a place on the map';

/** The button that flies the map to where the rider rides (#4014). */
export const GO_WHERE_YOU_RIDE_LABEL = 'Go to where you ride';

/**
 * What the place search says when no loaded place answers (#4014): it reads
 * the names the map has drawn so far, so the way to find one is to show the
 * map near it (`map/place-search.ts`).
 */
export const NO_PLACES_FOUND_TEXT =
  'No place by that name is on the map yet. The search reads the places the map has drawn, so move the map nearer to it and search again.';

/**
 * What it says instead when the map could not be loaded (#5079): moving the
 * map finds nothing then, and what the map says of itself is on the page
 * already (`MapPanel.tsx`, `MapHostNotice.tsx`). ⚠️ Draft wording for the owner.
 */
export const NO_PLACES_WITHOUT_MAP_TEXT =
  'No place by that name was found. The map could not be loaded, so some or all of its places are missing.';

/** What *Go to where you ride* says with no saved route or ride with a place on this device (#4014). */
export const NO_RIDING_PLACE_TEXT =
  'No saved route or ride on this device has a place on the map yet, so there is nowhere to go to.';

/** What it says when that place is outside the archive's coverage (#4014). */
export const RIDING_PLACE_OUTSIDE_TEXT =
  'Where you ride is outside the map, which has streets in the United States only.';

/** What it says once the map is on its way there (#4014). Never the place itself. */
export const SHOWING_RIDING_PLACE_TEXT = 'The map shows where you ride.';

/** What the place search says of its results (#4014). */
export function placesFoundText(count: number): string {
  return `${String(count)} ${count === 1 ? 'place' : 'places'} found on the map.`;
}

/** The planner's one line about its map's gestures (#2006). */
export const PLANNER_MAP_TEXT =
  'Tap the map to add a waypoint, drag one to move it, or drag the line to add one there.';

/** What the save says of a route saved as a loop (#2102): where it is offered. */
export const SAVED_LOOP_TEXT =
  'It is a loop: choose it on the game’s route picker to race laps on it, or make a room on it.';

/**
 * {@link SAVED_LOOP_TEXT}, without the room where no instance is offered: the
 * copy that opens in a browser (#5059) and the iOS app (#5096).
 */
export function savedLoopText(offered: Offered): string {
  return offered.instance ? SAVED_LOOP_TEXT : SAVED_LOOP_TEXT.replace(', or make a room on it', '');
}

/** The gradient table's disclosure under the profile chart (#3185). */
export const GRADIENT_TABLE_SUMMARY = 'The gradient along the route, as a table';

/** The name of the summary strip above the map (#3185). */
export const ROUTE_SUMMARY_LABEL = 'This route so far';

/** A profile, and the draft it was worked out for — see `routeFromDraft`'s `elevation`. */
interface ElevationFor {
  readonly draft: RouteDraft;
  readonly planned: PlannedElevation;
}

/** The last save, said under the form. */
type Saved =
  | {
      readonly kind: 'saved';
      readonly id: string;
      readonly name: string;
      readonly flat: boolean;
      /** Saved as a loop (#2102), so a lap race can be ridden on it. */
      readonly loop: boolean;
    }
  | { readonly kind: 'refused'; readonly refusal: SaveRefusal };

/**
 * How far one nudge moves a waypoint: **0.0005°**, about 55 m north–south.
 *
 * A keyboard step has to be a stated distance rather than "a pixel", because
 * there is no pixel without a map. Fifty-odd metres is about the width of a
 * junction — small enough to place a waypoint on the right road, large enough
 * that reaching the next street does not take a hundred presses.
 */
export const NUDGE_DEGREES = 0.0005;

/**
 * Metres in a degree of latitude, near enough for a sentence about a keyboard
 * step.
 *
 * Named rather than left as the bare `111_320` it was before #238, because the
 * sentence it feeds now goes through `units/format.ts` and a reader needs to
 * see that this is a latitude conversion and not a unit one. It is an average:
 * a degree of latitude varies by about 1 % between the equator and the poles,
 * which does not matter for "about 55 m".
 */
const METRES_PER_DEGREE_LATITUDE = 111_320;

/**
 * A loop's fit to its target, as a word with no number: the note's label, and
 * what the loop's live region says when the fit changes (#2102).
 */
function fitLabel(fit: LoopFit): string {
  return fit.kind === 'under'
    ? 'Under the target'
    : fit.kind === 'over'
      ? 'Over the target'
      : 'Near the target';
}

const DEFAULT_ORIGIN = geographicPosition(degreesLatitude(51.5), degreesLongitude(-0.12));

export function RouteBuilderView({
  provider,
  heights,
  storage,
  origin,
  map,
  basemap,
  preferences: tilePreferences,
  routes,
  now,
  ridingPlace,
}: RouteBuilderViewProps): JSX.Element {
  // #1780: the no-routing line names no instance where none is offered.
  const offered = useOffered();
  const keep = useRef<DraftStorage>(
    storage ?? browserDraftStorage(typeof localStorage === 'undefined' ? undefined : localStorage),
  );
  const [history, setHistory] = useState<DraftHistory>(() => newHistory(keep.current.read()));
  /**
   * The map's view before there is a line (#3184): `undefined` while the
   * rider's place is being read. Read only for a new route — a kept draft
   * opens on its own line — and only where there is a store to read.
   */
  const [startView, setStartView] = useState<TrackBounds | undefined>(() =>
    ridingPlace === undefined || !isEmpty(history.present) ? EMPTY_PLANNER_VIEW : undefined,
  );
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [preferences, setPreferences] = useState<RidingPreferences>(RIDING_DEFAULTS);
  const [elevationFor, setElevation] = useState<ElevationFor | undefined>(undefined);
  const elevation = elevationFor?.planned;
  const [elevationFault, setElevationFault] = useState<string | undefined>(undefined);
  const [clearArmed, setClearArmed] = useState(false);
  const [engine, setEngine] = useState<MapEngine>({ kind: 'loading' });
  const [saved, setSaved] = useState<Saved | undefined>(undefined);
  /** The place search's answers (#4014), until one is chosen or the next search. */
  const [found, setFound] = useState<readonly MapPlace[]>([]);
  /** What the place search or *Go to where you ride* last said (#4014), in a live region. */
  const [findStatus, setFindStatus] = useState('');
  // Read once, as `RoutesView` reads it: the switch is on the Settings screen.
  const [tiles] = useState(() => readMapTilesChoice(tilePreferences ?? deviceStorage()));
  const online = useOnline();
  const nameId = useId();
  const targetId = useId();
  const findId = useId();
  /** Where the basemap has streets (#4014): the published archive's boxes, or `'unknown'`. */
  const coverage = useMemo(() => startCoverage(basemap), [basemap]);
  /** The short loop's target (#2102). This screen's alone: nothing is saved with it. */
  const [loopTarget, setLoopTarget] = useState<LoopTargetKm>(DEFAULT_LOOP_TARGET_KM);
  /**
   * The loop section's heading, where focus goes once *Close the loop* has
   * acted and left (WCAG 2.4.3): the button is absent once the loop is closed,
   * and focus would otherwise fall to the page.
   */
  const loopHeading = useRef<HTMLHeadingElement>(null);
  /** The live map, for its centre (#2006). */
  const mapView = useRef<MapView | undefined>(undefined);
  const units = useUnits();

  const draft = history.present;
  /** Where the selected waypoint is in the list, or -1: an undo can take it away (#3183). */
  const selectedIndex = draft.waypoints.findIndex((waypoint) => waypoint.id === selected);
  /** With no routing service a new leg is a straight line (#2006). */
  const newLegMode: LegMode = provider === undefined ? 'freehand' : 'snapped';

  /**
   * Route the stale legs, then keep the answer without making a history step.
   *
   * ⚠️ `settle`, not `record`. A routing answer is not an edit — see
   * `history.ts` — and recording it would cost the rider two presses of undo
   * for one move, the first of which would appear to do nothing.
   */
  const apply = useCallback(
    (edit: DraftEdit) => {
      setHistory((current) => record(current, edit.draft));
      if (provider === undefined || edit.stale.length === 0) {
        return;
      }
      void resolveDraft(edit.draft, edit.stale, provider, preferences).then((resolved) => {
        setHistory((current) => {
          if (current.present === edit.draft) return settle(current, resolved);
          // #2734: the rider edited again meanwhile; keep the answers the newer draft still waits for.
          const adopted = adoptAnswers(current.present, edit.draft, resolved, edit.stale);
          return adopted === current.present ? current : settle(current, adopted);
        });
      });
    },
    [provider, preferences],
  );

  // A save message describes the draft that was saved, not the next one, so an
  // EDIT clears it: `record`, `undo` and `redo` each make a new `past`. A
  // routing answer is not an edit (#4029): `settle` replaces only `present` and
  // keeps `past`, so the message stays when an answer lands after the save.
  useEffect(() => {
    setSaved(undefined);
  }, [history.past]);

  // Keep the draft across a reload. Waypoints and leg modes only — see
  // `draft-storage.ts` on why the geometry is dropped.
  useEffect(() => {
    if (isEmpty(draft)) keep.current.forget();
    else keep.current.write(draft);
  }, [draft]);

  // #2734: the in-browser engine's worker and memory are let go as the planner
  // closes; the next route drawn starts them again.
  useEffect(
    () => () => {
      releaseRouting(provider);
    },
    [provider],
  );

  // Legs restored from storage arrive unrouted, so ask for them on mount.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || provider === undefined) return;
    restored.current = true;
    const stale = draft.legs.flatMap((leg, index) =>
      leg.state === 'pending' && leg.mode === 'snapped' ? [index] : [],
    );
    if (stale.length === 0) return;
    void resolveDraft(draft, stale, provider, preferences).then((resolved) => {
      // ⚠️ **The same guard `apply` uses, and it was missing here.** A rider
      // who places a waypoint while the restore is still in flight would
      // otherwise have their edit silently replaced by the pre-edit draft —
      // and `history` would keep the edit, so undo and the screen would then
      // disagree about what the route is. Found by review.
      setHistory((current) => (current.present === draft ? settle(current, resolved) : current));
    });
  }, [draft, provider, preferences]);

  // The profile follows the geometry rather than the edit, so it is not
  // recomputed while a leg is still being routed.
  const routedLegs = draft.legs.filter((leg) => leg.state === 'routed').length;
  // #2013: with no engine, the terrain archive answers, at its own spacing.
  const heightSource = provider ?? heights;
  // #2734: with no instance the tiers ask the terrain archive, at its own spacing.
  const heightInterval = provider === undefined ? heights?.interval : heightIntervalOf(provider);
  useEffect(() => {
    if (heightSource === undefined || routedLegs === 0) {
      setElevation(undefined);
      setElevationFault(undefined);
      return;
    }
    let live = true;
    setElevationFault(undefined);
    void planElevation(draft, heightSource, heightInterval)
      .then((planned) => {
        if (live) setElevation(planned === undefined ? undefined : { draft, planned });
      })
      .catch((error: unknown) => {
        if (!live) return;
        setElevation(undefined);
        // ⚠️ One place for one failure. A height lookup is about the whole
        // route rather than about one leg, which is why `planElevation` — unlike
        // `resolveDraft` — is allowed to reject.
        setElevationFault(
          error instanceof Error ? error.message : 'The elevation service could not be reached.',
        );
      });
    return () => {
      live = false;
    };
  }, [draft, heightSource, heightInterval, routedLegs]);

  // Where the rider rides, read once for a new route (#3184). Any failure is
  // today's view: the place is a convenience and its absence costs a pan.
  useEffect(() => {
    if (startView !== undefined || ridingPlace === undefined) return undefined;
    let live = true;
    ridingPlace().then(
      (place) => {
        // #4014: never a place the map has no streets for.
        if (live) {
          setStartView(
            place === undefined || !insideCoverage(place, coverage)
              ? EMPTY_PLANNER_VIEW
              : viewAround(place),
          );
        }
      },
      () => {
        if (live) setStartView(EMPTY_PLANNER_VIEW);
      },
    );
    return () => {
      live = false;
    };
  }, [startView, ridingPlace, coverage]);

  // The map engine, fetched once (#2006): the loader is the module's `import()`.
  useEffect(() => {
    if (map === undefined || engine.kind !== 'loading') return undefined;
    let live = true;
    map().then(
      (loaded) => {
        if (live) setEngine({ kind: 'ready', port: loaded });
      },
      () => {
        if (live) setEngine({ kind: 'failed' });
      },
    );
    return () => {
      live = false;
    };
  }, [map, engine.kind]);

  const place = (): void => {
    const last =
      draft.waypoints.at(-1)?.position ?? mapView.current?.centre() ?? origin ?? DEFAULT_ORIGIN;
    const next =
      draft.waypoints.length === 0
        ? last
        : geographicPosition(
            degreesLatitude(last.latitude + NUDGE_DEGREES * 4),
            degreesLongitude(last.longitude),
          );
    apply(addWaypoint(draft, next, newLegMode));
  };

  /** What the map's gestures do to the draft (#2006). Read at the gesture, through a ref. */
  const pointer: MapPointerHandlers = {
    tap: (position) => {
      apply(addWaypoint(draft, position, newLegMode));
    },
    moveWaypoint: (id, position) => {
      apply(moveWaypoint(draft, id, position));
    },
    dragLine: (from, to) => {
      const leg = nearestLeg(draft, from);
      if (leg !== undefined) apply(insertWaypoint(draft, leg, to));
    },
    // #3183: a tap on a marker selects it, as its list row does, so its moves
    // and its Delete are offered.
    selectWaypoint: (id) => {
      setSelected(id);
    },
  };
  const geometry = useMemo(() => draftGeometry(draft), [draft]);
  const markers = useMemo(
    () =>
      mapWaypoints(draft).map((waypoint) =>
        waypoint.id === selected ? { ...waypoint, selected: true } : waypoint,
      ),
    [draft, selected],
  );
  const onView = useCallback((view: MapView | undefined) => {
    mapView.current = view;
  }, []);
  const mapNotLoaded = useRef(false);
  const onBasemapFailed = useCallback((failed: boolean) => {
    mapNotLoaded.current = failed;
  }, []);

  /** The place search (#4014): the typed name against the places the map has loaded. */
  const onFind = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const shown = mapView.current;
    if (shown === undefined) return;
    const query = new FormData(event.currentTarget).get('place');
    const answers = findPlaces(
      shown.places(),
      typeof query === 'string' ? query : '',
      shown.centre(),
    );
    setFound(answers);
    const none = mapNotLoaded.current ? NO_PLACES_WITHOUT_MAP_TEXT : NO_PLACES_FOUND_TEXT;
    setFindStatus(answers.length === 0 ? none : placesFoundText(answers.length));
  };

  /** One of the search's answers, chosen (#4014): the map flies there and the list goes. */
  const goTo = (place: MapPlace): void => {
    mapView.current?.show(place.position);
    setFound([]);
    setFindStatus(`The map shows ${place.name}.`);
  };

  /**
   * *Go to where you ride* (#4014): the same place a new route opens on, read
   * again now, so a kept draft — which never read it — has it too.
   */
  const goWhereYouRide = (): void => {
    if (ridingPlace === undefined) return;
    ridingPlace().then(
      (place) => {
        if (place === undefined) {
          setFindStatus(NO_RIDING_PLACE_TEXT);
        } else if (!insideCoverage(place, coverage)) {
          setFindStatus(RIDING_PLACE_OUTSIDE_TEXT);
        } else {
          mapView.current?.show(place);
          setFindStatus(SHOWING_RIDING_PLACE_TEXT);
        }
      },
      () => {
        setFindStatus(NO_RIDING_PLACE_TEXT);
      },
    );
  };

  const onSave = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (routes === undefined) return;
    const name = new FormData(event.currentTarget).get('name');
    const instant = now === undefined ? Date.now() / 1000 : now();
    const planned = elevationFor?.draft === draft ? elevationFor.planned : undefined;
    const outcome = routeFromDraft(draft, {
      id: `route-${String(Math.round(instant * 1000))}` as RouteId,
      owner: routes.athleteId,
      name: typeof name === 'string' ? name : '',
      now: unixSeconds(Math.floor(instant)),
      elevation: planned,
    });
    if (outcome.status === 'refused') {
      setSaved({ kind: 'refused', refusal: outcome.refusal });
      return;
    }
    try {
      await routes.store.putRoute(outcome.record);
    } catch {
      setSaved({
        kind: 'refused',
        refusal: {
          code: 'could-not-store',
          message: 'The route could not be saved on this device. Nothing was lost from the plan.',
        },
      });
      return;
    }
    setSaved({
      kind: 'saved',
      id: outcome.record.id,
      name: outcome.record.name,
      flat: outcome.record.elevation === undefined,
      loop: outcome.record.profile.loop,
    });
  };

  const nudge = (id: string, north: number, east: number): void => {
    const waypoint = draft.waypoints.find((candidate) => candidate.id === id);
    if (waypoint === undefined) return;
    apply(
      moveWaypoint(
        draft,
        id,
        geographicPosition(
          degreesLatitude(waypoint.position.latitude + north * NUDGE_DEGREES),
          degreesLongitude(waypoint.position.longitude + east * NUDGE_DEGREES),
        ),
      ),
    );
  };

  const surfaces = surfaceSummary(draft);
  const unresolved = unresolvedSentence(draft.legs);
  // #2734: the in-browser engine is told the bicycle only, so with it routing
  // every leg the surface choice cannot refuse a route, and the screen says
  // the choice is not applied rather than show it as if it were.
  const choicesNote = ridingChoicesNote(provider);
  const risk =
    provider !== undefined && ridingChoicesOf(provider) === 'not-applied'
      ? undefined
      : strandingRisk(preferences.surface);
  const loop = loopReadout(draft, loopTarget, units);
  const summary = routeSummary(draft, elevation, units);

  /**
   * The profile's non-visual equivalent, as a table — under the chart behind a
   * disclosure, or on its own if the chart throws (#3185).
   */
  const gradientTable =
    elevation === undefined ? null : (
      <ScrollTable
        caption={
          <>
            The gradient along the route. Each row names its band, so nothing here is carried by
            colour alone. Bands: {GRADE_BANDS.map((band) => band.name).join(', ')}.
          </>
        }
      >
        {/*
          ⚠️ **The unit is in the column heading, not beside every number,
          and that is a decision rather than a side effect of the #238
          refactor.** #238's third criterion reads *"the unit is always
          shown beside the number, never implied"*, and a review asked
          whether this is a step away from it. It is not, for a reason
          specific to a table: `scope="col"` is the association HTML
          provides, so a screen reader announces "From (km), 0.0" for the
          cell — the unit is *carried* rather than implied, which a caption
          or a paragraph above the table would not do. Repeating it on
          every row of a twenty-row gradient table would also be read out
          twenty times. The library table and the laps table already work
          this way; a number outside a table — the elevation sentence,
          every reading on the ride screen — still carries its own unit,
          which is where the criterion bites.
        */}
        <thead>
          <tr>
            <th scope="col">From ({distanceUnit(units)})</th>
            <th scope="col">To ({distanceUnit(units)})</th>
            <th scope="col">Gradient</th>
            <th scope="col">Steepest</th>
            <th scope="col">Measured</th>
          </tr>
        </thead>
        <tbody>
          {profileRows(elevation, units).map((row) => (
            <tr key={`${row.from}-${row.to}`}>
              <th scope="row">{row.from}</th>
              <td>{row.to}</td>
              <td>{row.band}</td>
              <td>{`${String(row.steepest)}%`}</td>
              <td>{row.measured ? 'Yes' : 'No — the dataset has no height here'}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
    );

  const noRouting =
    heights === undefined ? NO_ROUTING_NO_HEIGHTS_TEXT : NO_ROUTING_TERRAIN_HEIGHTS_TEXT;
  /** Whether there is a map on the screen to draw on: the gestures' line and the finding need one. */
  const mapDrawn =
    map !== undefined && engine.kind === 'ready' && basemap !== undefined && (online || !tiles);
  return (
    <>
      {provider === undefined ? (
        <StatusMessage tone="warning" label="No routing service">
          {offered.instance ? noRouting : withoutInstanceHint(noRouting)}
        </StatusMessage>
      ) : null}

      {/*
        #2067: two columns on a tablet — the waypoints and their map, then
        the legs, the routing, the figures and the save — in the order they
        are read. One column below the breakpoint.
      */}
      <div className="oyl-sections oyl-sections--pair oyl-planner">
        <div>
          {/* #1013: how waypoints work and the keyboard are the section's help, so
        an empty route keeps its one line, "No waypoints yet". */}
          <SectionHeading
            level={2}
            help={
              <p>
                Place waypoints in order, on the map or from this list. Every control here works
                from the keyboard. Select a waypoint to move it north, south, east or west, about{' '}
                {measurementText(
                  formatSmallDistance(NUDGE_DEGREES * METRES_PER_DEGREE_LATITUDE, units),
                )}{' '}
                at a time.
              </p>
            }
          >
            Waypoints
          </SectionHeading>

          {/* Only over a map there is to tap: with no basemap, or offline with
              tiles on, the panel says why there is none instead. */}
          {mapDrawn ? <p>{PLANNER_MAP_TEXT}</p> : null}

          {/*
            #4014: somewhere else to look. The search reads the map's own
            place names, so it is absent with map tiles off, where there are
            none; *Go to where you ride* only needs a map to move. Both are
            absent with no map (`Button.tsx`'s rule for a control that
            cannot act).
          */}
          {mapDrawn && startView !== undefined && (tiles || ridingPlace !== undefined) ? (
            <div className="oyl-planner__find">
              {tiles ? (
                <form role="search" aria-label="Find a place" onSubmit={onFind}>
                  <label htmlFor={findId}>{FIND_PLACE_LABEL}</label>{' '}
                  <input
                    id={findId}
                    name="place"
                    type="search"
                    autoComplete="off"
                    className="oyl-input oyl-planner__place"
                  />{' '}
                  <Button type="submit" variant="secondary">
                    Search
                  </Button>
                </form>
              ) : null}
              {ridingPlace === undefined ? null : (
                <Button variant="secondary" onClick={goWhereYouRide}>
                  {GO_WHERE_YOU_RIDE_LABEL}
                </Button>
              )}
            </div>
          ) : null}
          <div role="status" className="oyl-planner__found">
            {findStatus === '' ? null : <p>{findStatus}</p>}
          </div>
          {found.length === 0 ? null : (
            <ul className="oyl-planner__places" aria-label="Places found">
              {found.map((place, index) => (
                <li key={`${String(index)}-${place.name}`}>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      goTo(place);
                    }}
                  >
                    {place.name}
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {/*
            #3185: the two numbers a rider plans by, directly above the map,
            so a drag and its result are on the screen together. Not a live
            region: they change on every tap, drag and nudge, and the legs'
            own warning says when a leg has no route.

            ⚠️ On the page from the start, and *Routing…* in a slot that is
            always there: the strip is above the map, so a strip that appeared
            with the first leg, or grew a line while a leg was out, would move
            the map under the rider's finger mid-edit. The browser gate's #3134
            drag caught the first: a waypoint dragged from where it had been.
          */}
          <div className="oyl-planner__summary" role="group" aria-label={ROUTE_SUMMARY_LABEL}>
            <dl>
              <div>
                <dt>Distance</dt>
                <dd>{summary.distance}</dd>
              </div>
              <div>
                <dt>Climbing</dt>
                <dd>{summary.climbing}</dd>
              </div>
            </dl>
            <p className="oyl-planner__routing">{summary.routing ? ROUTING_TEXT : ''}</p>
          </div>

          {map === undefined ? null : engine.kind === 'failed' ? (
            <p className="oyl-muted">{PLANNER_MAP_FAILED_TEXT}</p>
          ) : engine.kind === 'loading' || startView === undefined ? (
            <p className="oyl-muted">Loading the map…</p>
          ) : (
            <>
              <MapPanel
                port={engine.port}
                basemap={basemap}
                tiles={tiles}
                track={geometry}
                subject="draft"
                offline={!online}
                editing={{
                  waypoints: markers,
                  pointer,
                  emptyView: startView,
                  onView,
                  onBasemapFailed,
                }}
                coverage={coverage === 'unknown' ? undefined : coverage}
              />
            </>
          )}

          {/*
        #3183: under the map, not above it. These appear as the route grows —
        Undo with the first waypoint, Reverse with the second, Close the loop
        with the third — and above the map the row wrapped and the map dropped
        45 px between one tap and the next, so a second tap landed 45 px from
        where it was aimed. Nothing above the map changes height while a route
        is drawn: the strip keeps its slot (#3185), and these are below it.

        ⚠️ **A control that cannot act is absent, not disabled.**
        `design/Button.tsx` states the rule and #48's first criterion is behind
        it: a disabled button leaves the tab order, so a keyboard user never
        reaches it and never hears why. There is nothing to explain here either
        — "Undo" with nothing to undo is not a thing a rider is owed a sentence
        about — so these simply appear when they mean something.
      */}
          <div className="oyl-planner__actions">
            <Button onClick={place}>Add a waypoint</Button>
            {/* #3183: a tap on a marker selects it, and its Delete is here, beside the map. */}
            {selectedIndex === -1 ? null : (
              <Button
                variant="secondary"
                onClick={() => {
                  apply(deleteWaypoint(draft, draft.waypoints[selectedIndex]!.id));
                  setSelected(undefined);
                }}
              >
                {`Delete waypoint ${String(selectedIndex + 1)}`}
              </Button>
            )}
            {canUndo(history) ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setHistory(undo(history));
                }}
              >
                Undo
              </Button>
            ) : null}
            {canRedo(history) ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setHistory(redo(history));
                }}
              >
                Redo
              </Button>
            ) : null}
            {draft.waypoints.length >= 2 ? (
              <Button
                variant="secondary"
                onClick={() => {
                  apply(reverse(draft));
                }}
              >
                Reverse
              </Button>
            ) : null}
            {/* #2102: a new last waypoint where the first is, so the line ends where it starts. */}
            {canCloseLoop(draft) ? (
              <Button
                variant="secondary"
                onClick={() => {
                  apply(closeLoop(draft, newLegMode));
                  loopHeading.current?.focus();
                }}
              >
                Close the loop
              </Button>
            ) : null}
            {clearArmed ? (
              <>
                <Button
                  variant="secondary"
                  onClick={() => {
                    apply(clear(draft));
                    setSelected(undefined);
                    setClearArmed(false);
                  }}
                >
                  Yes, clear the route
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setClearArmed(false);
                  }}
                >
                  Keep the route
                </Button>
              </>
            ) : isEmpty(draft) ? null : (
              <Button
                variant="secondary"
                onClick={() => {
                  setClearArmed(true);
                }}
              >
                Clear
              </Button>
            )}
          </div>

          {clearArmed ? (
            <StatusMessage tone="warning" label="Clear the whole route?">
              This removes all {String(draft.waypoints.length)} waypoints. Undo brings them back.
            </StatusMessage>
          ) : null}

          {/* #3185: the profile under the map, and its table one press away. */}
          {elevation === undefined ? null : (
            <RenderBoundary fallback={gradientTable}>
              <ProfileChart planned={elevation} units={units} />
              <details className="oyl-details oyl-chart-table">
                <summary>{GRADIENT_TABLE_SUMMARY}</summary>
                {gradientTable}
              </details>
            </RenderBoundary>
          )}

          {isEmpty(draft) ? (
            <p>No waypoints yet. Add one to start a route.</p>
          ) : (
            <ol className="oyl-planner__waypoints">
              {draft.waypoints.map((waypoint, index) => (
                <li key={waypoint.id}>
                  {/*
                #668: selecting a waypoint changes what the nudges act on, not
                the route, so it is a toggle. Its name stays "Waypoint N" and
                `aria-pressed` says whether it is the selected one — a name
                that changed with the state would be announced as a different
                control on every press.

                #2006's owner review: the four nudges are the SELECTED
                waypoint's alone, so a row is two buttons rather than six. The
                keyboard path is whole — Tab to "Waypoint N", press it, and
                the next four stops are its moves — and the section's help
                says so.
              */}
                  <Button
                    variant="toggle"
                    pressed={waypoint.id === selected}
                    onClick={() => {
                      setSelected(waypoint.id === selected ? undefined : waypoint.id);
                    }}
                  >
                    {`Waypoint ${String(index + 1)}`}
                  </Button>
                  {waypoint.id === selected
                    ? (
                        [
                          ['North', 1, 0],
                          ['South', -1, 0],
                          ['East', 0, 1],
                          ['West', 0, -1],
                        ] as const
                      ).map(([label, north, east]) => (
                        <Button
                          variant="secondary"
                          key={label}
                          onClick={() => {
                            nudge(waypoint.id, north, east);
                          }}
                        >
                          {`Move waypoint ${String(index + 1)} ${label.toLowerCase()}`}
                        </Button>
                      ))
                    : null}
                  <Button
                    variant="secondary"
                    onClick={() => {
                      apply(deleteWaypoint(draft, waypoint.id));
                      if (selected === waypoint.id) setSelected(undefined);
                    }}
                  >
                    {`Delete waypoint ${String(index + 1)}`}
                  </Button>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div>
          <h2>Legs</h2>
          {draft.legs.length === 0 ? (
            <p>A route needs two waypoints before it has a leg.</p>
          ) : (
            <ScrollTable
              caption={
                <>
                  Each leg runs from one waypoint to the next. A freehand leg is a straight line you
                  drew yourself, so its distance is a lower bound and nothing knows its surface.
                </>
              }
            >
              <thead>
                <tr>
                  <th scope="col">Leg</th>
                  <th scope="col">Drawn</th>
                  <th scope="col">Surface</th>
                  <th scope="col">State</th>
                  <th scope="col">
                    <VisuallyHidden>Change or split this leg</VisuallyHidden>
                  </th>
                </tr>
              </thead>
              <tbody>
                {draft.legs.map((leg, index) => (
                  <tr key={`leg-${String(index)}`}>
                    {/* #2006's owner review: "3 to 4" and "0.7 km" broke over two
                    lines at tablet width. A failure's sentence still wraps. */}
                    <th
                      scope="row"
                      className="tw:whitespace-nowrap"
                    >{`${String(index + 1)} to ${String(index + 2)}`}</th>
                    <td>{leg.mode === 'snapped' ? 'Following roads' : 'Freehand'}</td>
                    <td>{surfaceWord(leg.surface)}</td>
                    <td
                      className={
                        leg.state === 'routed' && leg.failure === undefined
                          ? 'tw:whitespace-nowrap'
                          : undefined
                      }
                    >
                      {leg.state === 'routed'
                        ? measurementText(formatDistance(leg.distance, units))
                        : (leg.failure?.message ?? 'Being routed')}
                      {/* #2734: a leg the engine drew straight says why beside its length. */}
                      {leg.state === 'routed' && leg.failure !== undefined
                        ? ` ${leg.failure.message}`
                        : ''}
                      {leg.failure?.retryable === true ? ' This one is worth trying again.' : ''}
                    </td>
                    <td>
                      <div className="oyl-planner__leg-actions">
                        {/* #2006's owner review: with no routing service a leg cannot
                        follow roads, so the offer is absent (`Button.tsx`'s rule
                        for a control that cannot act). A snapped leg restored with
                        none can still be drawn freehand. */}
                        {provider !== undefined || leg.mode === 'snapped' ? (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              apply(
                                setLegMode(
                                  draft,
                                  index,
                                  leg.mode === 'snapped' ? 'freehand' : 'snapped',
                                ),
                              );
                            }}
                          >
                            {leg.mode === 'snapped'
                              ? `Draw leg ${String(index + 1)} freehand`
                              : `Follow roads on leg ${String(index + 1)}`}
                          </Button>
                        ) : null}
                        {/* #2006: the list's way to do what pulling the line does. */}
                        <Button
                          variant="secondary"
                          onClick={() => {
                            const middle = legMidpoint(draft, index);
                            if (middle !== undefined) apply(insertWaypoint(draft, index, middle));
                          }}
                        >
                          {`Add a waypoint halfway along leg ${String(index + 1)}`}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </ScrollTable>
          )}
          {unresolved === undefined ? null : (
            <StatusMessage tone="warning" label="Some legs have no route">
              {unresolved}
            </StatusMessage>
          )}

          <h2>How it should be routed</h2>
          <p>
            <label htmlFor="surface-tolerance">What you will ride on</label>
          </p>
          <select
            id="surface-tolerance"
            aria-describedby={choicesNote === undefined ? undefined : 'riding-choices-note'}
            value={preferences.surface}
            onChange={(event) => {
              setPreferences({ ...preferences, surface: event.target.value as SurfaceTolerance });
            }}
          >
            {Object.entries(SURFACE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {choicesNote === undefined ? null : (
            <p id="riding-choices-note" data-riding-choices="">
              {choicesNote}
            </p>
          )}
          {risk === undefined ? null : (
            <StatusMessage tone="warning" label="This setting can refuse a route">
              {risk}
            </StatusMessage>
          )}

          <h2>Distance, climbing and surface</h2>
          <p>
            {/* #2006: a freehand leg's length is a lower bound, so a total with one is a minimum. */}
            {`${surfaces.freehandLegs > 0 ? 'At least ' : ''}${measurementText(formatDistance(draftDistance(draft), units))} over ${String(draft.legs.length)} ${draft.legs.length === 1 ? 'leg' : 'legs'}.`}
          </p>
          <p>
            {`Paved ${measurementText(formatDistance(metres(surfaces.pavedMetres), units))}, unpaved ${measurementText(formatDistance(metres(surfaces.unpavedMetres), units))}, unknown ${measurementText(formatDistance(metres(surfaces.unknownMetres), units))}.`}
            {surfaces.freehandLegs > 0
              ? ` ${String(surfaces.freehandLegs)} freehand ${surfaces.freehandLegs === 1 ? 'leg is' : 'legs are'} counted as unknown, because nothing was asked about them.`
              : ''}
          </p>

          {elevationFault === undefined ? null : (
            <StatusMessage
              tone={provider === undefined ? 'warning' : 'danger'}
              label="No elevation"
            >
              {elevationFault}
            </StatusMessage>
          )}
          {elevation === undefined ? (
            <p>No elevation profile yet.</p>
          ) : (
            <p>{elevationSentence(elevation, units)}</p>
          )}

          {/* #2102: a short loop for a lap race, its length against a target. */}
          <h2 ref={loopHeading} tabIndex={-1}>
            A short loop for a lap race
          </h2>
          {/* The same bare native select, label above, as "What you will ride on". */}
          <p>
            <label htmlFor={targetId}>Target length</label>
          </p>
          <select
            id={targetId}
            value={String(loopTarget)}
            onChange={(event) => {
              setLoopTarget(Number(event.target.value) as LoopTargetKm);
            }}
          >
            {LOOP_TARGETS_KM.map((target) => (
              <option key={target} value={String(target)}>
                {loopTargetText(target, units)}
              </option>
            ))}
          </select>
          {/*
        A polite live region, on the page from the start so a change inside it
        is announced. It holds the loop's state only: the state sentence and
        whether a loop is near, under or over its target (PR #2111 review). The
        running length and the note, whose numbers change on every tap, drag
        and nudge, sit outside it, so a rider drawing a long ride does not hear
        the loop advice again after every waypoint.
      */}
          <div role="status">
            <p>{loop.state}</p>
            {loop.fit === undefined ? null : (
              <VisuallyHidden>{`${fitLabel(loop.fit)}.`}</VisuallyHidden>
            )}
          </div>
          {loop.length === undefined ? null : <p>{loop.length}</p>}
          {loop.note === undefined || loop.fit === undefined ? null : (
            <StatusMessage
              tone={loop.fit.kind === 'near' ? 'success' : 'warning'}
              label={fitLabel(loop.fit)}
            >
              {loop.note}
            </StatusMessage>
          )}

          {/* #2006: the drawn route, into the same library as an imported one. */}
          {routes === undefined ? null : (
            <>
              <h2>Save this route</h2>
              {draft.waypoints.length < 2 ? (
                <p>A route needs two waypoints before it can be saved.</p>
              ) : (
                <form aria-label="Save this route" onSubmit={(event) => void onSave(event)}>
                  <p>
                    <label htmlFor={nameId}>Name</label>{' '}
                    <input
                      id={nameId}
                      name="name"
                      type="text"
                      autoComplete="off"
                      className="oyl-input oyl-planner__name"
                    />
                  </p>
                  <Button type="submit" variant="secondary">
                    Save to your routes
                  </Button>
                </form>
              )}
              {saved?.kind === 'refused' ? (
                <StatusMessage tone="warning" live>
                  {saved.refusal.message}
                </StatusMessage>
              ) : null}
              {saved?.kind === 'saved' ? (
                <StatusMessage tone="success" live>
                  {`Saved “${saved.name}” to your routes. It is private.`}
                  {saved.flat
                    ? ` ${heightSource === undefined ? FLAT_DRAWN_ROUTE_TEXT : FLAT_WITHOUT_ELEVATION_TEXT}`
                    : ''}
                  {saved.loop ? ` ${savedLoopText(offered)}` : ''}{' '}
                  <a href={hrefForSelection(routeById('routes'), saved.id)}>Open it in Routes</a>
                </StatusMessage>
              ) : null}
            </>
          )}
        </div>
      </div>
    </>
  );
}

function surfaceWord(surface: 'paved' | 'unpaved' | 'unknown'): string {
  if (surface === 'paved') return 'Paved';
  if (surface === 'unpaved') return 'Unpaved';
  // ⚠️ Never "Paved" by default. #72: assuming paved is how a road bike ends up
  // on a gravel track.
  return 'Unknown';
}
