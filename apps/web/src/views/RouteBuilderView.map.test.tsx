// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The route planner on its map — #2006.
 *
 * The map is the recording port (`map/testing.ts`): a gesture is fired the way
 * the real adapter reports it, through the handlers the planner gave `listen`,
 * and every assertion is read back through the planner's own state — the
 * draft it keeps across a reload (its `DraftStorage`) and the list it renders —
 * never through the object the test handed in. `map.browser.spec.ts` §"the
 * route planner's map" is the other half: that the real engine reports those
 * gestures at all.
 */

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  type GeographicPosition,
} from '@onyourleft/domain';
import { athleteId } from '@onyourleft/store';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { OSM_ATTRIBUTION, readBasemapConfig, type BasemapConfig } from '../map/basemap';
import type { MapPointerHandlers } from '../map/port';
import { STUB_MAP_CENTRE, stubMapPort, type RecordedMap, type StubMapPort } from '../map/testing';
import { MAP_TILES_STORAGE_KEY } from '../map/tiles-preference';
import { addWaypoint, emptyDraft, type RouteDraft } from '../routing/draft';
import type { DraftStorage } from '../routing/draft-storage';
import { EMPTY_PLANNER_VIEW, viewAround } from '../routing/map-edit';
import { scriptedProvider } from '../routing/testing';
import { routeStub, type RouteStub } from '../routes/testing';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  submitForm,
  typeInto,
  type Mounted,
} from '../testing/mount';
import {
  FIND_PLACE_LABEL,
  GO_WHERE_YOU_RIDE_LABEL,
  NO_PLACES_FOUND_TEXT,
  NO_PLACES_WITHOUT_MAP_TEXT,
  NO_RIDING_PLACE_TEXT,
  PLANNER_MAP_FAILED_TEXT,
  PLANNER_MAP_TEXT,
  placesFoundText,
  RIDING_PLACE_OUTSIDE_TEXT,
  RouteBuilderView,
  SHOWING_RIDING_PLACE_TEXT,
} from './RouteBuilderView';

const BASEMAP = {
  archiveUrl: 'https://tiles.example.org/basemap.pmtiles',
  attribution: OSM_ATTRIBUTION,
};
const ATHLETE = athleteId('athlete-a');

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** A draft store in a closure, read back as the planner's own state. @see RouteBuilderView.test.tsx */
function isolatedStorage(): DraftStorage & { held(): RouteDraft | undefined } {
  let held: RouteDraft | undefined;
  return {
    read: () => held,
    write: (draft) => {
      held = draft;
    },
    forget: () => {
      held = undefined;
    },
    held: () => held,
  };
}

function at(latitude: number, longitude: number): GeographicPosition {
  return geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude));
}

interface Planner {
  readonly view: Mounted;
  readonly engine: StubMapPort;
  readonly storage: ReturnType<typeof isolatedStorage>;
  readonly routes: RouteStub;
  map(): RecordedMap;
}

async function open(
  options: {
    provider?: boolean;
    map?: 'stub' | 'failing';
    now?: () => number;
    ridingPlace?: () => Promise<GeographicPosition | undefined>;
    draft?: RouteDraft;
    /** The basemap: a test archive unless given — the published one has a known coverage (#4014). */
    basemap?: BasemapConfig;
    /** Map tiles off, as the Settings switch turns them (#4014). */
    tilesOff?: boolean;
  } = {},
): Promise<Planner> {
  const engine = stubMapPort();
  const storage = isolatedStorage();
  if (options.draft !== undefined) storage.write(options.draft);
  const routes = routeStub(ATHLETE);
  mounted = await mount(
    <main>
      <h1>Draw a route</h1>
      <RouteBuilderView
        provider={options.provider === true ? scriptedProvider() : undefined}
        storage={storage}
        map={
          options.map === 'failing'
            ? () => Promise.reject(new Error('no chunk'))
            : () => Promise.resolve(engine)
        }
        basemap={options.basemap ?? BASEMAP}
        preferences={
          options.tilesOff === true
            ? {
                getItem: (key) => (key === MAP_TILES_STORAGE_KEY ? 'off' : null),
                setItem: () => undefined,
              }
            : undefined
        }
        routes={routes}
        now={options.now}
        ridingPlace={options.ridingPlace}
      />
    </main>,
  );
  await settle();
  await settle();
  const view = mounted;
  return {
    view,
    engine,
    storage,
    routes,
    map: () => {
      const created = engine.created.at(-1);
      if (created === undefined) throw new Error('the planner created no map');
      return created;
    },
  };
}

/** Fire a gesture the way the adapter reports one, and let the planner render. */
async function gesture(
  planner: Planner,
  fire: (handlers: MapPointerHandlers) => void,
): Promise<void> {
  const handlers = planner.map().handlers;
  if (handlers === undefined) throw new Error('the planner is not listening to its map');
  await act(async () => {
    fire(handlers);
    await Promise.resolve();
  });
  await settle();
}

function waypoints(planner: Planner): readonly GeographicPosition[] {
  return planner.storage.held()?.waypoints.map((waypoint) => waypoint.position) ?? [];
}

function buttonNamed(view: Mounted, label: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(view.container, 'button').find(
    (button) => button.textContent?.trim() === label,
  );
  if (found === undefined) throw new Error(`no button labelled "${label}"`);
  return found;
}

const A = at(40, -105);
const B = at(40.02, -105);
const C = at(40.02, -104.98);

describe('the map is on the planner — #2006', () => {
  it('draws an editable map with no waypoints, at the empty view, and says how to use it', async () => {
    const planner = await open();
    const map = planner.map();
    expect(map.options.explorable).toBe(true);
    expect(map.options.editable).toBe(true);
    expect(map.tracks).toEqual([undefined]);
    expect(map.bounds).toEqual([EMPTY_PLANNER_VIEW]);
    expect(planner.view.container.textContent).toContain(PLANNER_MAP_TEXT);
    expect(planner.view.container.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
      'Map for drawing a route.',
    );
  });

  it('says how to use the map only when there is one to use', async () => {
    const engine = stubMapPort();
    mounted = await mount(
      <main>
        <h1>Draw a route</h1>
        <RouteBuilderView
          storage={isolatedStorage()}
          map={() => Promise.resolve(engine)}
          basemap={undefined}
        />
      </main>,
    );
    await settle();
    await settle();
    expect(mounted.container.textContent).not.toContain(PLANNER_MAP_TEXT);
    expect(mounted.container.textContent).toContain('This build has no basemap');
    expect(engine.created).toHaveLength(0);
  });

  it('says so when the map engine cannot be loaded, and the list still places waypoints', async () => {
    const planner = await open({ map: 'failing' });
    expect(planner.view.container.textContent).toContain(PLANNER_MAP_FAILED_TEXT);
    await activateWithKeyboard(buttonNamed(planner.view, 'Add a waypoint'));
    await settle();
    expect(waypoints(planner)).toHaveLength(1);
  });
});

describe('a new route opens where the rider rides — #3184', () => {
  const DENVER = at(39.74, -104.99);

  it('opens around the place the device holds, fitted there once', async () => {
    const planner = await open({ ridingPlace: () => Promise.resolve(DENVER) });
    expect(planner.map().bounds).toEqual([viewAround(DENVER)]);
    expect(planner.map().fits).toEqual([true]);
  });

  it('waits for the place before it draws the map, which fits its view only once', async () => {
    let answer: ((place: GeographicPosition | undefined) => void) | undefined;
    const planner = await open({
      ridingPlace: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    expect(planner.engine.created).toHaveLength(0);
    expect(planner.view.container.textContent).toContain('Loading the map…');
    await act(async () => {
      answer?.(DENVER);
      await Promise.resolve();
    });
    await settle();
    expect(planner.map().bounds).toEqual([viewAround(DENVER)]);
  });

  it('keeps the whole-country view when the device holds no place', async () => {
    const planner = await open({ ridingPlace: () => Promise.resolve(undefined) });
    expect(planner.map().bounds).toEqual([EMPTY_PLANNER_VIEW]);
  });

  it('keeps the whole-country view when the store cannot be read', async () => {
    const planner = await open({ ridingPlace: () => Promise.reject(new Error('no store')) });
    expect(planner.map().bounds).toEqual([EMPTY_PLANNER_VIEW]);
  });

  it('does not ask for a kept draft, which opens on its own line', async () => {
    let asked = 0;
    const kept = [at(51.5, -0.12), at(51.51, -0.12)].reduce(
      (draft, point) => addWaypoint(draft, point, 'freehand').draft,
      emptyDraft(),
    );
    const planner = await open({
      draft: kept,
      ridingPlace: () => {
        asked += 1;
        return Promise.resolve(DENVER);
      },
    });
    expect(asked).toBe(0);
    expect(planner.map().bounds[0]).not.toEqual(viewAround(DENVER));
    expect(planner.map().bounds[0]).not.toEqual(EMPTY_PLANNER_VIEW);
  });
});

describe('never on an empty map, and somewhere else to look — #4014', () => {
  /** The published archive, whose coverage this client knows: the US boxes. */
  const PUBLISHED = readBasemapConfig({}) as BasemapConfig;
  const DENVER = at(39.74, -104.99);
  const LONDON = at(51.5, -0.12);

  function searchBox(view: Mounted): HTMLInputElement | undefined {
    const label = queryAll<HTMLLabelElement>(view.container, 'label').find(
      (each) => each.textContent === FIND_PLACE_LABEL,
    );
    const input = label === undefined ? null : document.getElementById(label.htmlFor);
    return input instanceof HTMLInputElement ? input : undefined;
  }

  async function search(view: Mounted, query: string): Promise<void> {
    const input = searchBox(view);
    if (input === undefined) throw new Error('the planner has no place search');
    await typeInto(input, query);
    const form = input.closest('form');
    if (form === null) throw new Error('the search box is in no form');
    await submitForm(form);
  }

  function said(view: Mounted): string {
    return view.container.querySelector('.oyl-planner__found')?.textContent ?? '';
  }

  it('opens on the whole-country view rather than on a place the map has no streets for', async () => {
    const planner = await open({ basemap: PUBLISHED, ridingPlace: () => Promise.resolve(LONDON) });
    expect(planner.map().bounds).toEqual([EMPTY_PLANNER_VIEW]);
    // …which is inside the coverage, so the map says nothing over it.
    expect(planner.view.container.querySelector('.oyl-map__notice')).toBeNull();
  });

  it('still opens around a place the map has streets for', async () => {
    const planner = await open({ basemap: PUBLISHED, ridingPlace: () => Promise.resolve(DENVER) });
    expect(planner.map().bounds).toEqual([viewAround(DENVER)]);
  });

  it('opens on any place with a self-hoster’s archive, whose coverage it does not know', async () => {
    const planner = await open({ ridingPlace: () => Promise.resolve(LONDON) });
    expect(planner.map().bounds).toEqual([viewAround(LONDON)]);
  });

  it('says so on the map once the rider moves it where there are no streets', async () => {
    const planner = await open({ basemap: PUBLISHED });
    const made = planner.map();
    expect(planner.view.container.querySelector('.oyl-map__notice')).toBeNull();
    made.view = viewAround(LONDON);
    await act(async () => {
      made.moved?.();
      await Promise.resolve();
    });
    expect(planner.view.container.querySelector('.oyl-map__notice')?.textContent).toContain(
      'There is no map here',
    );
  });

  it('finds a place the map has loaded by name, and flies the map there when it is chosen', async () => {
    const planner = await open({ basemap: PUBLISHED });
    const lakeside = { name: 'Lakeside', position: at(39.78, -105.06) };
    const lakewood = { name: 'Lakewood', position: at(39.7, -105.08) };
    planner.map().loadedPlaces = [
      lakeside,
      { name: 'Golden', position: at(39.75, -105.22) },
      lakewood,
    ];

    await search(planner.view, 'lake');
    expect(said(planner.view)).toBe(placesFoundText(2));
    const answers = queryAll(planner.view.container, '.oyl-planner__places button').map(
      (button) => button.textContent,
    );
    expect(answers).toEqual(['Lakeside', 'Lakewood']);
    expect(planner.map().shown).toEqual([]);

    await activateWithKeyboard(buttonNamed(planner.view, 'Lakewood'));
    await settle();
    // Read back off the map: it was asked to show that place, and only that.
    expect(planner.map().shown).toEqual([lakewood.position]);
    expect(queryAll(planner.view.container, '.oyl-planner__places button')).toHaveLength(0);
    expect(said(planner.view)).toBe('The map shows Lakewood.');
    // A search is not an edit: no waypoint was placed.
    expect(waypoints(planner)).toEqual([]);
  });

  it('says how to find a place the map has not loaded, and moves nothing', async () => {
    const planner = await open({ basemap: PUBLISHED });
    planner.map().loadedPlaces = [{ name: 'Golden', position: at(39.75, -105.22) }];
    await search(planner.view, 'Boulder');
    expect(said(planner.view)).toBe(NO_PLACES_FOUND_TEXT);
    expect(queryAll(planner.view.container, '.oyl-planner__places button')).toHaveLength(0);
    expect(planner.map().shown).toEqual([]);
  });

  it('does not say to move a map that could not be loaded, and says it again once it is — #5079', async () => {
    const planner = await open({ basemap: PUBLISHED });
    const say = async (failed: boolean): Promise<void> => {
      await act(async () => {
        planner.map().basemapFailed?.(failed);
        await Promise.resolve();
      });
      await search(planner.view, 'Boulder');
    };
    // As a host that answers 429, or none that answers, reaches the planner.
    await say(true);
    expect(said(planner.view)).toBe(NO_PLACES_WITHOUT_MAP_TEXT);
    expect(NO_PLACES_WITHOUT_MAP_TEXT).toContain('The map could not be loaded');
    expect(NO_PLACES_WITHOUT_MAP_TEXT).not.toMatch(/move/i);
    // A place it did load before is still found.
    planner.map().loadedPlaces = [{ name: 'Boulder', position: at(40.01, -105.27) }];
    await search(planner.view, 'Boulder');
    expect(said(planner.view)).toBe(placesFoundText(1));
    planner.map().loadedPlaces = [];
    await say(false);
    expect(said(planner.view)).toBe(NO_PLACES_FOUND_TEXT);
  });

  it('has no place search with map tiles off, where the map has no place names', async () => {
    const planner = await open({
      basemap: PUBLISHED,
      tilesOff: true,
      ridingPlace: () => Promise.resolve(DENVER),
    });
    expect(planner.engine.created).toHaveLength(1);
    expect(searchBox(planner.view)).toBeUndefined();
    // Going to where the rider rides needs only a map to move.
    expect(buttonNamed(planner.view, GO_WHERE_YOU_RIDE_LABEL)).toBeDefined();
  });

  it('has neither with no map to move', async () => {
    const planner = await open({ map: 'failing', ridingPlace: () => Promise.resolve(DENVER) });
    expect(searchBox(planner.view)).toBeUndefined();
    expect(planner.view.container.textContent).not.toContain(GO_WHERE_YOU_RIDE_LABEL);
  });

  it('goes to where the rider rides, read when it is pressed, even on a kept draft', async () => {
    let asked = 0;
    const kept = [at(39.6, -105.2), at(39.61, -105.2)].reduce(
      (draft, point) => addWaypoint(draft, point, 'freehand').draft,
      emptyDraft(),
    );
    const planner = await open({
      basemap: PUBLISHED,
      draft: kept,
      ridingPlace: () => {
        asked += 1;
        return Promise.resolve(DENVER);
      },
    });
    expect(asked).toBe(0);
    await activateWithKeyboard(buttonNamed(planner.view, GO_WHERE_YOU_RIDE_LABEL));
    await settle();
    expect(asked).toBe(1);
    expect(planner.map().shown).toEqual([DENVER]);
    expect(said(planner.view)).toBe(SHOWING_RIDING_PLACE_TEXT);
  });

  it('does not fly to where the rider rides when the map has no streets there', async () => {
    const planner = await open({ basemap: PUBLISHED, ridingPlace: () => Promise.resolve(LONDON) });
    await activateWithKeyboard(buttonNamed(planner.view, GO_WHERE_YOU_RIDE_LABEL));
    await settle();
    expect(planner.map().shown).toEqual([]);
    expect(said(planner.view)).toBe(RIDING_PLACE_OUTSIDE_TEXT);
  });

  it('says there is nowhere to go when the device holds no place', async () => {
    const planner = await open({
      basemap: PUBLISHED,
      ridingPlace: () => Promise.resolve(undefined),
    });
    await activateWithKeyboard(buttonNamed(planner.view, GO_WHERE_YOU_RIDE_LABEL));
    await settle();
    expect(planner.map().shown).toEqual([]);
    expect(said(planner.view)).toBe(NO_RIDING_PLACE_TEXT);
  });

  it('offers no way to where the rider rides with no store to read it from', async () => {
    const planner = await open({ basemap: PUBLISHED });
    expect(searchBox(planner.view)).toBeDefined();
    expect(planner.view.container.textContent).not.toContain(GO_WHERE_YOU_RIDE_LABEL);
  });
});

describe('the distance and climbing sit on the map — #3185', () => {
  it('puts the summary strip directly above the map, with nothing between them', async () => {
    const planner = await open({ provider: true });
    await gesture(planner, (handlers) => {
      handlers.tap(at(51.5, -0.12));
    });
    await gesture(planner, (handlers) => {
      handlers.tap(at(51.51, -0.12));
    });
    const strip = planner.view.container.querySelector('.oyl-planner__summary');
    expect(strip).not.toBeNull();
    expect(strip?.nextElementSibling?.classList.contains('oyl-map')).toBe(true);
  });
});

describe('tap to add — #2006', () => {
  it('adds a waypoint where the map was tapped, in order', async () => {
    const planner = await open();
    await gesture(planner, (map) => {
      map.tap(A);
    });
    await gesture(planner, (map) => {
      map.tap(B);
    });
    expect(waypoints(planner)).toEqual([A, B]);
    expect(planner.view.container.textContent).toContain('Waypoint 2');
    // And the map is handed both, as markers, with the planner's ids and the
    // list's numbers (the owner's review of #2006).
    expect(planner.map().waypoints.at(-1)).toEqual([
      { id: 'w1', position: A, label: '1' },
      { id: 'w2', position: B, label: '2' },
    ]);
  });

  it('draws a straight leg with no routing service, and calls its distance a minimum', async () => {
    const planner = await open();
    await gesture(planner, (map) => {
      map.tap(A);
    });
    await gesture(planner, (map) => {
      map.tap(B);
    });
    expect(planner.storage.held()?.legs.map((leg) => [leg.mode, leg.state])).toEqual([
      ['freehand', 'routed'],
    ]);
    expect(planner.map().tracks.at(-1)?.geometry.coordinates).toEqual([
      [
        [-105, 40],
        [-105, 40.02],
      ],
    ]);
    expect(planner.view.container.textContent).toMatch(/At least 2\.2\d* km over 1 leg\./);
  });

  it('asks the routing service for the leg when there is one', async () => {
    const planner = await open({ provider: true });
    await gesture(planner, (map) => {
      map.tap(A);
    });
    await gesture(planner, (map) => {
      map.tap(B);
    });
    expect(planner.storage.held()?.legs[0]?.mode).toBe('snapped');
  });

  it('fits the view once, not at every tap', async () => {
    const planner = await open();
    await gesture(planner, (map) => {
      map.tap(A);
    });
    await gesture(planner, (map) => {
      map.tap(B);
    });
    await gesture(planner, (map) => {
      map.tap(C);
    });
    expect(planner.map().fits).toEqual([true, false, false]);
  });
});

describe('the first waypoint starts at the map’s centre — #2006', () => {
  it('lands where the rider has been looking, not at the fixed default', async () => {
    const planner = await open();
    const looking = at(39.5, -106.1);
    planner.map().centre = looking;
    await activateWithKeyboard(buttonNamed(planner.view, 'Add a waypoint'));
    await settle();
    expect(waypoints(planner)).toEqual([looking]);
    expect(STUB_MAP_CENTRE).not.toEqual(looking);
  });
});

describe('drag to move — #2006', () => {
  it('moves the waypoint that was dragged, and only it', async () => {
    const planner = await open();
    for (const point of [A, B, C]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    const dropped = at(40.025, -105.01);
    await gesture(planner, (map) => {
      map.moveWaypoint('w2', dropped);
    });
    expect(waypoints(planner)).toEqual([A, dropped, C]);
  });

  it('is one step of undo', async () => {
    const planner = await open();
    for (const point of [A, B]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    await gesture(planner, (map) => {
      map.moveWaypoint('w1', C);
    });
    await activateWithKeyboard(buttonNamed(planner.view, 'Undo'));
    await settle();
    expect(waypoints(planner)).toEqual([A, B]);
  });
});

describe('drag the line to insert — #2006', () => {
  it('puts a new waypoint where the line was let go, on the leg that was grabbed', async () => {
    const planner = await open();
    for (const point of [A, B, C]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    // Grabbed on the second leg (B to C, running east), let go to its north.
    const dropped = at(40.03, -104.99);
    await gesture(planner, (map) => {
      map.dragLine(at(40.0201, -104.99), dropped);
    });
    expect(waypoints(planner)).toEqual([A, B, dropped, C]);
    // The markers are renumbered with the list: C is now the fourth.
    expect(
      planner
        .map()
        .waypoints.at(-1)
        ?.map(({ id, label }) => [id, label]),
    ).toEqual([
      ['w1', '1'],
      ['w2', '2'],
      ['w4', '3'],
      ['w3', '4'],
    ]);
  });

  it('on the first leg, when that is the one grabbed', async () => {
    const planner = await open();
    for (const point of [A, B, C]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    const dropped = at(40.01, -105.01);
    await gesture(planner, (map) => {
      map.dragLine(at(40.01, -104.9999), dropped);
    });
    expect(waypoints(planner)).toEqual([A, dropped, B, C]);
  });

  it('has a keyboard equivalent on the leg’s row', async () => {
    const planner = await open();
    for (const point of [A, B]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    await activateWithKeyboard(buttonNamed(planner.view, 'Add a waypoint halfway along leg 1'));
    await settle();
    const [first, middle, last] = waypoints(planner);
    expect([first, last]).toEqual([A, B]);
    expect(middle?.latitude).toBeCloseTo(40.01, 9);
    expect(middle?.longitude).toBeCloseTo(-105, 9);
  });
});

describe('save to your routes — #2006', () => {
  async function drawnAndNamed(name: string, now?: () => number): Promise<Planner> {
    const planner = await open(now === undefined ? {} : { now });
    for (const point of [A, B, C]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    const input = planner.view.container.querySelector<HTMLInputElement>('input[name="name"]');
    if (input === null) throw new Error('no name field');
    await typeInto(input, name);
    const form = planner.view.container.querySelector<HTMLFormElement>(
      'form[aria-label="Save this route"]',
    );
    if (form === null) throw new Error('no save form');
    await submitForm(form);
    await settle();
    return planner;
  }

  it('writes the drawn line to the routes store, private, and links to it', async () => {
    const planner = await drawnAndNamed('Foothills', () => 1_700_000_000.25);
    const listed = await planner.routes.store.listRoutes(ATHLETE);
    expect(listed.map((route) => [route.name, route.visibility])).toEqual([
      ['Foothills', 'private'],
    ]);
    const saved = listed[0]!;
    expect(saved.id).toBe('route-1700000000250');
    expect(saved.profile.positions[0]).toEqual(A);
    expect(saved.profile.positions.at(-1)).toEqual(C);
    const text = planner.view.container.textContent ?? '';
    expect(text).toContain('Saved “Foothills” to your routes. It is private.');
    expect(text).toContain('saved flat');
    const link = [...planner.view.container.querySelectorAll('a')].find(
      (anchor) => anchor.textContent === 'Open it in Routes',
    );
    expect(link?.getAttribute('href')).toContain('route-1700000000250');
  });

  it('saves the draft on the screen, not the profile of the one before it, while a new profile is awaited', async () => {
    const scripted = scriptedProvider({ heights: [10, 20, 30] });
    let hold = false;
    const provider = {
      ...scripted,
      heights: (request: Parameters<typeof scripted.heights>[0]) =>
        hold ? new Promise<never>(() => undefined) : scripted.heights(request),
    };
    const engine = stubMapPort();
    const routes = routeStub(ATHLETE);
    mounted = await mount(
      <main>
        <RouteBuilderView
          provider={provider}
          storage={isolatedStorage()}
          map={() => Promise.resolve(engine)}
          basemap={BASEMAP}
          preferences={undefined}
          routes={routes}
        />
      </main>,
    );
    await settle();
    await settle();
    const planner: Planner = {
      view: mounted,
      engine,
      storage: isolatedStorage(),
      routes,
      map: () => engine.created.at(-1)!,
    };
    for (const point of [A, B]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    await settle();
    // The profile for A to B is now held; the next one will never arrive.
    hold = true;
    await gesture(planner, (map) => {
      map.tap(C);
    });
    await settle();
    const input = planner.view.container.querySelector<HTMLInputElement>('input[name="name"]');
    await typeInto(input!, 'Edited');
    await submitForm(
      planner.view.container.querySelector<HTMLFormElement>('form[aria-label="Save this route"]')!,
    );
    await settle();
    const [route] = await routes.store.listRoutes(ATHLETE);
    expect(route?.profile.positions.at(-1)).toEqual(C);
    expect(planner.view.container.textContent).toContain('saved flat');
  });

  it('stops saying it saved once the route is edited', async () => {
    const planner = await drawnAndNamed('Foothills');
    expect(planner.view.container.textContent).toContain('Saved “Foothills”');
    await gesture(planner, (map) => {
      map.tap(at(40.04, -104.98));
    });
    expect(planner.view.container.textContent).not.toContain('Saved “Foothills”');
  });

  it('keeps the save’s message when a leg’s routing answer lands after the save — #4029', async () => {
    // The scripted provider, with each answer held until the test lets it land.
    const scripted = scriptedProvider();
    const held: (() => void)[] = [];
    const provider = {
      ...scripted,
      route: (request: Parameters<typeof scripted.route>[0]) =>
        new Promise<Awaited<ReturnType<typeof scripted.route>>>((resolve, reject) => {
          held.push(() => {
            scripted.route(request).then(resolve, reject);
          });
        }),
    };
    const engine = stubMapPort();
    const storage = isolatedStorage();
    const routes = routeStub(ATHLETE);
    mounted = await mount(
      <main>
        <RouteBuilderView
          provider={provider}
          storage={storage}
          map={() => Promise.resolve(engine)}
          basemap={BASEMAP}
          preferences={undefined}
          routes={routes}
        />
      </main>,
    );
    await settle();
    await settle();
    const planner: Planner = {
      view: mounted,
      engine,
      storage,
      routes,
      map: () => engine.created.at(-1)!,
    };
    for (const point of [A, B]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    // The leg is still being routed when the rider presses Save, so the save
    // is refused and says why (`routes/save.ts` §`routeFromDraft`). That is the
    // only save message a routing answer can land after: a draft that saves has
    // every leg routed, and `adoptAnswers` adopts an answer only into a leg that
    // is still waiting.
    expect(storage.held()?.legs.map((leg) => leg.state)).toEqual(['pending']);
    await typeInto(
      planner.view.container.querySelector<HTMLInputElement>('input[name="name"]')!,
      'Foothills',
    );
    await submitForm(
      planner.view.container.querySelector<HTMLFormElement>('form[aria-label="Save this route"]')!,
    );
    await settle();
    const refusal = 'Leg 1 has no line yet, so the route was not saved.';
    expect(planner.view.container.textContent).toContain(refusal);
    expect(await routes.store.listRoutes(ATHLETE)).toEqual([]);

    // The answer lands, through the scripted provider, after the save.
    expect(held).toHaveLength(1);
    await act(async () => {
      for (const land of held.splice(0)) land();
      await Promise.resolve();
    });
    await settle();
    expect(storage.held()?.legs.map((leg) => leg.state)).toEqual(['routed']);
    // The message still says what the save did: the route was not saved.
    expect(planner.view.container.textContent).toContain(refusal);

    // Saved again, now that the leg is routed; then an edit clears the message.
    await submitForm(
      planner.view.container.querySelector<HTMLFormElement>('form[aria-label="Save this route"]')!,
    );
    await settle();
    expect(planner.view.container.textContent).toContain('Saved “Foothills” to your routes.');
    expect(planner.view.container.textContent).not.toContain(refusal);
    await gesture(planner, (map) => {
      map.tap(C);
    });
    expect(planner.view.container.textContent).not.toContain('Saved “Foothills”');
  });

  it('stops saying it saved once the rider undoes an edit — #4029', async () => {
    const planner = await drawnAndNamed('Foothills');
    expect(planner.view.container.textContent).toContain('Saved “Foothills”');
    await activateWithKeyboard(buttonNamed(planner.view, 'Undo'));
    await settle();
    expect(planner.view.container.textContent).not.toContain('Saved “Foothills”');
  });

  it('says the device could not store it, when the store refuses the write', async () => {
    const planner = await open();
    for (const point of [A, B]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    planner.routes.store.putRoute = () => Promise.reject(new Error('quota'));
    await typeInto(
      planner.view.container.querySelector<HTMLInputElement>('input[name="name"]')!,
      'X',
    );
    await submitForm(
      planner.view.container.querySelector<HTMLFormElement>('form[aria-label="Save this route"]')!,
    );
    await settle();
    expect(planner.view.container.textContent).toContain('could not be saved on this device');
    expect(planner.view.container.textContent).not.toContain('Saved “X”');
  });

  it('writes nothing, and says why, when the route has no name', async () => {
    const planner = await drawnAndNamed('  ');
    expect(await planner.routes.store.listRoutes(ATHLETE)).toEqual([]);
    expect(planner.view.container.textContent).toContain(
      'Give this route a name before saving it.',
    );
  });
});

describe('a closed loop’s start and finish on the map — #2102', () => {
  it('shows one "1" where the loop starts and finishes, and numbers the last again once it moves', async () => {
    const planner = await open();
    for (const point of [A, B, C]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    await activateWithKeyboard(buttonNamed(planner.view, 'Close the loop'));
    await settle();
    // The last waypoint sits on the first and is drawn over it: it shows "1"
    // too, so the marker on top says the start, and the finish is the same place.
    expect(
      planner
        .map()
        .waypoints.at(-1)
        ?.map(({ position, label }) => [position, label]),
    ).toEqual([
      [A, '1'],
      [B, '2'],
      [C, '3'],
      [A, '1'],
    ]);
    // Dragged away, it is the fourth waypoint again: the loop is open.
    const away = at(40.01, -104.99);
    await gesture(planner, (map) => {
      map.moveWaypoint('w4', away);
    });
    expect(
      planner
        .map()
        .waypoints.at(-1)
        ?.map(({ label }) => label),
    ).toEqual(['1', '2', '3', '4']);
  });
});

describe('a tap on a marker selects it, and Delete is beside the map — #3183', () => {
  it('rings the tapped waypoint on the map and presses its row in the list', async () => {
    const planner = await open();
    for (const point of [A, B, C]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    await gesture(planner, (map) => {
      map.selectWaypoint?.('w2');
    });
    expect(
      planner
        .map()
        .waypoints.at(-1)
        ?.map(({ label, selected }) => [label, selected === true]),
    ).toEqual([
      ['1', false],
      ['2', true],
      ['3', false],
    ]);
    expect(buttonNamed(planner.view, 'Waypoint 2').getAttribute('aria-pressed')).toBe('true');
    // Selecting is not an edit: the route is as it was.
    expect(waypoints(planner)).toEqual([A, B, C]);
  });

  it('offers Delete for the selected waypoint under the map, and deletes that one', async () => {
    const planner = await open();
    for (const point of [A, B, C]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    const actions = (): Element | null =>
      planner.view.container.querySelector('.oyl-planner__actions');
    expect(actions()?.textContent).not.toContain('Delete waypoint');
    await gesture(planner, (map) => {
      map.selectWaypoint?.('w2');
    });
    const offered = queryAll<HTMLButtonElement>(actions()!, 'button').find(
      (button) => button.textContent === 'Delete waypoint 2',
    );
    expect(offered).toBeDefined();
    await activateWithKeyboard(offered!);
    await settle();
    expect(waypoints(planner)).toEqual([A, C]);
    // Nothing is selected once it has gone, so no Delete is left on the row.
    expect(actions()?.textContent).not.toContain('Delete waypoint');
  });

  it('puts the buttons that appear as a route grows under the map, so the map does not move', async () => {
    const planner = await open();
    for (const point of [A, B, C]) {
      await gesture(planner, (map) => {
        map.tap(point);
      });
    }
    const map = planner.view.container.querySelector('.oyl-map');
    const row = buttonNamed(planner.view, 'Close the loop').parentElement;
    expect(map).not.toBeNull();
    expect(row?.classList.contains('oyl-planner__actions')).toBe(true);
    for (const label of ['Add a waypoint', 'Undo', 'Reverse', 'Close the loop', 'Clear']) {
      const button = buttonNamed(planner.view, label);
      expect(
        map!.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
        `${label} comes after the map`,
      ).toBeTruthy();
    }
    await activateWithKeyboard(buttonNamed(planner.view, 'Clear'));
    await settle();
    const warning = [...planner.view.container.querySelectorAll('.oyl-status__label')].find(
      (element) => element.textContent?.includes('Clear the whole route?'),
    );
    expect(warning).toBeDefined();
    expect(map!.compareDocumentPosition(warning!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
