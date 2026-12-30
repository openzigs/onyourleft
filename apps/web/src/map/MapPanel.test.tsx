// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #63's first, second and fourth acceptance criteria, at the component.
 *
 * - **Criterion 1** — a ride with no GPS renders no map and no broken tile grid.
 * - **Criterion 2** — the mount-three-times half: the registration count is one
 *   across three mounts, and `removeProtocol` runs on application teardown.
 * - **Criterion 4** — the OpenStreetMap attribution is in the DOM, legible,
 *   beside the map, and visible without interaction.
 */

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { US_BASEMAP_COVERAGE } from '../game/open-world/start';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';

import {
  basemapStyle,
  MAP_COLOURS,
  OSM_ATTRIBUTION,
  readBasemapConfig,
  styleOrigins,
  type BasemapConfig,
  type BasemapStyle,
} from './basemap';
import { createMapHosts } from './map-host';
import { MAP_NOT_LOADED_TEXT, MAP_OFFLINE_TEXT, MapPanel, type MapEditing } from './MapPanel';
import type { MapView, MapWaypoint } from './port';
import { countingMutationObservers, stubMapPort, type StubMapPort } from './testing';
import { trackGeometry, type TrackGeometry } from './track';
import type { TrackSegment } from '../detail/privacy';

import { degreesLatitude, degreesLongitude, geographicPosition } from '@onyourleft/domain';

const BASEMAP: BasemapConfig = {
  archiveUrl: 'https://tiles.example.org/basemap.pmtiles',
  attribution: OSM_ATTRIBUTION,
};

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function segment(...points: readonly (readonly [number, number])[]): TrackSegment {
  return {
    points: points.map(([latitude, longitude], index) => ({
      index,
      position: geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude)),
    })),
  };
}

function aTrack(): TrackGeometry {
  return trackGeometry([segment([51.5, -0.1], [51.51, -0.1])]) as TrackGeometry;
}

describe('criterion 1 — no GPS means no map, not an empty one', () => {
  it('renders nothing at all when there is no track', async () => {
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={undefined} />);
    await settle();
    expect(mounted.container.innerHTML).toBe('');
    // And no map was created, so nothing would have fetched a tile either.
    expect(port.created).toHaveLength(0);
  });

  it('does not even register the protocol for a ride with no track', async () => {
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={undefined} />);
    await settle();
    expect(port.protocol.registrations).toBe(0);
  });
});

describe('the states where there is a track but no map', () => {
  it('says so when the browser has no renderer, rather than leaving a hole', async () => {
    mounted = await mount(<MapPanel port={undefined} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    expect(document.body.textContent).toContain('cannot draw a map');
    expect(queryAll(document, '.oyl-map')).toHaveLength(0);
  });

  it('says so when a build has no basemap — one told `none`, since #534 defaulted it', async () => {
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={undefined} track={aTrack()} />);
    await settle();
    expect(document.body.textContent).toContain('No basemap is configured');
    expect(port.created).toHaveLength(0);
  });

  it('tells the rider their track is stored either way, so the message is not alarming', async () => {
    mounted = await mount(<MapPanel port={stubMapPort()} basemap={undefined} track={aTrack()} />);
    await settle();
    expect(document.body.textContent).toContain('stored on this device');
  });
});

describe('criterion 4 — the OpenStreetMap attribution is a licence obligation', () => {
  it('renders the credit as ordinary text beside the map', async () => {
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    const credit = document.querySelector('.oyl-map__attribution');
    expect(credit?.textContent).toBe('© OpenStreetMap contributors');
  });

  it('credits ESA WorldCover beside OpenStreetMap for the archive a build is given — #1975', async () => {
    // Through the read the ride screen makes (`main.tsx` hands the panel
    // `browserBasemapConfig()`), not through a fixture written to pass.
    const configured = readBasemapConfig({});
    if (configured === undefined) throw new Error('the published archive is configured');
    mounted = await mount(<MapPanel port={stubMapPort()} basemap={configured} track={aTrack()} />);
    await settle();
    const lines = queryAll(document, '.oyl-map__attribution');
    expect(lines).toHaveLength(1);
    expect(lines[0]?.textContent).toBe(
      '© OpenStreetMap contributors · © ESA WorldCover project 2020 / Contains modified ' +
        'Copernicus Sentinel data (2020) processed by ESA WorldCover consortium',
    );
  });

  it('is visible without interaction — not inside a details, a dialog or a button', async () => {
    mounted = await mount(<MapPanel port={stubMapPort()} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    const credit = document.querySelector('.oyl-map__attribution');
    expect(credit).not.toBeNull();
    for (let node = credit?.parentElement ?? null; node !== null; node = node.parentElement) {
      expect(['DETAILS', 'DIALOG', 'BUTTON', 'SUMMARY']).not.toContain(node.tagName);
      expect(node.getAttribute('aria-hidden')).not.toBe('true');
      expect(node.hasAttribute('hidden')).toBe(false);
    }
  });

  it('sits in the vicinity of the map, immediately after it', async () => {
    mounted = await mount(<MapPanel port={stubMapPort()} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    const map = document.querySelector('.oyl-map');
    expect(map?.nextElementSibling?.className).toBe('oyl-map__attribution');
  });

  it('appears whenever a map does, in the same render', async () => {
    // The failure this guards: a map that renders while the credit is behind a
    // condition that happens to be false. They are one branch or the obligation
    // is conditional.
    mounted = await mount(<MapPanel port={stubMapPort()} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    expect(queryAll(document, '.oyl-map')).toHaveLength(1);
    expect(queryAll(document, '.oyl-map__attribution')).toHaveLength(1);
  });
});

describe('with map tiles turned off — the owner’s decision of 2026-09-25', () => {
  it('hands the renderer a style that names no tile source, and still draws the line', async () => {
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel port={port} basemap={BASEMAP} track={aTrack()} tiles={false} />,
    );
    await settle();
    expect(port.created).toHaveLength(1);
    const style = port.created[0]?.options.style;
    expect(style?.sources).toEqual({});
    expect(styleOrigins(style as BasemapStyle)).toEqual([]);
    // The line is the rider's own and goes on regardless.
    expect(port.created[0]?.tracks.at(-1)).toBeDefined();
  });

  it('keeps the OpenStreetMap credit under the map', async () => {
    mounted = await mount(
      <MapPanel port={stubMapPort()} basemap={BASEMAP} track={aTrack()} tiles={false} />,
    );
    await settle();
    expect(document.querySelector('.oyl-map__attribution')?.textContent).toBe(
      '© OpenStreetMap contributors',
    );
  });

  it('draws tiles from the configured archive when nobody turned them off', async () => {
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    expect(styleOrigins(port.created[0]?.options.style as BasemapStyle)).toEqual([
      'https://tiles.example.org',
    ]);
  });
});

describe('criterion 2 — registered once for the application lifetime', () => {
  it('registers once across three mounts and unmounts of the map view', async () => {
    // The criterion verbatim. The failure prevented is duplicate protocol
    // handlers leaking on every navigation.
    const port: StubMapPort = stubMapPort();
    for (let round = 0; round < 3; round += 1) {
      const view = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
      await settle();
      view.unmount();
    }
    expect(port.protocol.registrations).toBe(1);
    expect(port.added).toEqual(['pmtiles']);
  });

  it('does not remove the handler on a route change, only on teardown', async () => {
    // A component that released on unmount would rebuild the PMTiles client on
    // every navigation back to a ride, discarding the archive header and root
    // directory it had already fetched — a range request per navigation against
    // a store ADR 0010 already warns is high-latency.
    const port = stubMapPort();
    const view = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    view.unmount();
    expect(port.removed).toEqual([]);

    // Application teardown is what releases it.
    port.protocol.release();
    expect(port.removed).toEqual(['pmtiles']);
    expect(port.protocol.removals).toBe(1);
  });

  it('destroys the map it created when the view goes away', async () => {
    const port = stubMapPort();
    const view = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    expect(port.created[0]?.destroyed).toBe(false);
    view.unmount();
    expect(port.created[0]?.destroyed).toBe(true);
  });
});

describe('what the map is handed', () => {
  it('gets the style built from the configured archive, and nothing else', async () => {
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    const source = port.created[0]?.options.style.sources.basemap;
    expect(source?.url).toBe('pmtiles://https://tiles.example.org/basemap.pmtiles');
  });

  it('gets the track as a Feature and a bounding box fitted to it', async () => {
    // Through `setTrack`, not through `create`: a map is created empty and the
    // line is set, so there is one code path geometry reaches a map by.
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    expect(port.created[0]?.tracks.at(-1)?.geometry.coordinates).toHaveLength(1);
    expect(port.created[0]?.bounds.at(-1)).toEqual({
      west: -0.1,
      south: 51.5,
      east: -0.1,
      north: 51.51,
    });
  });

  it('swaps the line without rebuilding the map, which would refetch every tile', async () => {
    // The shared-view toggle changes the geometry. Rebuilding the map to do it
    // would blank the basemap and refetch its tiles from an archive ADR 0010
    // warns is high-latency — a visible stall on a button press.
    const port = stubMapPort();
    const view = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
    mounted = view;
    await settle();
    expect(port.created).toHaveLength(1);

    const other = trackGeometry([segment([52.5, -1.9], [52.51, -1.9])]) as TrackGeometry;
    await view.rerender(<MapPanel port={port} basemap={BASEMAP} track={other} />);
    await settle();

    expect(port.created).toHaveLength(1);
    expect(port.created[0]?.destroyed).toBe(false);
    expect(port.created[0]?.tracks.at(-1)?.geometry.coordinates[0]?.[0]).toEqual([-1.9, 52.5]);
  });

  it('is named for assistive technology without naming a place — ADR 0004 decision D', async () => {
    const port = stubMapPort();
    const twoParts = trackGeometry([
      segment([51.5, -0.1], [51.51, -0.1]),
      segment([51.6, -0.1], [51.61, -0.1]),
    ]) as TrackGeometry;
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={twoParts} />);
    await settle();
    const label = document.querySelector('.oyl-map')?.getAttribute('aria-label') ?? '';
    expect(label).toContain('2 separate parts');
    // No coordinate, and no place name. The label says how the track is shaped,
    // never where it is.
    expect(label).not.toMatch(/\d+\.\d{3}/);
  });
});

describe('in the page’s palette, following it — #672', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
  });

  it('builds the map in the dark style on a dark page, with the dark line', async () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    expect(port.created[0]?.options.style).toEqual(basemapStyle(BASEMAP, { theme: 'dark' }));
    expect(port.created[0]?.options.trackColour).toBe(MAP_COLOURS.dark.track);
  });

  it('repaints the same map when the page changes palette, with tiles still off', async () => {
    document.documentElement.setAttribute('data-theme', 'light');
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel port={port} basemap={BASEMAP} track={aTrack()} tiles={false} />,
    );
    await settle();
    document.documentElement.setAttribute('data-theme', 'dark');
    await settle();
    expect(port.created).toHaveLength(1);
    expect(port.created[0]?.styles.map((options) => options.style)).toEqual([
      basemapStyle(BASEMAP, { tiles: false, theme: 'dark' }),
    ]);
  });

  it('holds one watch for its one map through every re-render, and none once unmounted', async () => {
    const observers = countingMutationObservers();
    try {
      const port = stubMapPort();
      const view = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
      await settle();
      expect(observers.live()).toBe(1);

      // A new line is not a new map, so not a new watch.
      const other = trackGeometry([segment([52.5, -1.9], [52.51, -1.9])]) as TrackGeometry;
      await view.rerender(<MapPanel port={port} basemap={BASEMAP} track={other} />);
      await settle();
      expect(observers.live()).toBe(1);

      // Turning tiles off IS a new map: the old one's watch ends with it.
      await view.rerender(<MapPanel port={port} basemap={BASEMAP} track={other} tiles={false} />);
      await settle();
      expect(port.created).toHaveLength(2);
      expect(observers.live()).toBe(1);

      view.unmount();
      expect(observers.live()).toBe(0);
      document.documentElement.setAttribute('data-theme', 'dark');
      await settle();
      expect(port.created.every((map) => map.styles.length === 0)).toBe(true);
    } finally {
      observers.restore();
    }
  });
});

describe('#2003 — a map the rider can move, and one that says it is offline', () => {
  it('draws a ride’s map as the still picture it always was', async () => {
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    expect(port.created[0]?.options.explorable).toBe(false);
    expect(document.querySelector('[role="group"]')).toBeNull();
    expect(document.body.textContent).not.toContain('Zoom in');
  });

  it('creates an explorable map, with a named button for every gesture', async () => {
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel port={port} basemap={BASEMAP} track={aTrack()} subject="route" explorable />,
    );
    await settle();
    expect(port.created[0]?.options.explorable).toBe(true);
    const group = document.querySelector('[role="group"]');
    expect(group?.getAttribute('aria-label')).toBe('Move the map');
    expect(queryAll(group as Element, 'button').map((button) => button.textContent)).toEqual([
      'Zoom in',
      'Zoom out',
      'Move north',
      'Move west',
      'Move east',
      'Move south',
      'Whole route',
    ]);
    // The credit stays the map's next sibling; the buttons come after it.
    expect(document.querySelector('.oyl-map')?.nextElementSibling?.className).toBe(
      'oyl-map__attribution',
    );
  });

  it('moves the map it created when each button is pressed from the keyboard', async () => {
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel port={port} basemap={BASEMAP} track={aTrack()} subject="route" explorable />,
    );
    await settle();
    for (const button of queryAll(document, '.oyl-map__moves button')) {
      await activateWithKeyboard(button);
    }
    expect(port.created[0]?.moves).toEqual([
      'zoom in',
      'zoom out',
      'pan north',
      'pan west',
      'pan east',
      'pan south',
      'fit',
    ]);
  });

  it('names a route’s map as a route’s, and still names no place', async () => {
    mounted = await mount(
      <MapPanel port={stubMapPort()} basemap={BASEMAP} track={aTrack()} subject="route" />,
    );
    await settle();
    const label = document.querySelector('.oyl-map')?.getAttribute('aria-label') ?? '';
    expect(label).toBe('Map of this route.');
    expect(label).not.toMatch(/\d+\.\d+/);
  });

  it('speaks of the route, not a ride, when there is no basemap or no renderer', async () => {
    const view = await mount(
      <MapPanel port={stubMapPort()} basemap={undefined} track={aTrack()} subject="route" />,
    );
    mounted = view;
    await settle();
    expect(document.body.textContent).toContain('the route is not drawn on a map');
    expect(document.body.textContent).not.toContain('ride');

    await view.rerender(
      <MapPanel port={undefined} basemap={BASEMAP} track={aTrack()} subject="route" />,
    );
    await settle();
    expect(document.body.textContent).toContain('cannot draw a map');
    expect(document.body.textContent).toContain('The route’s facts and downloads are unaffected');
    expect(document.body.textContent).not.toContain('ride');
  });

  it('still draws the line offline when the rider turned map tiles off', async () => {
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel
        port={port}
        basemap={BASEMAP}
        track={aTrack()}
        tiles={false}
        subject="route"
        explorable
        offline
      />,
    );
    await settle();
    expect(port.created).toHaveLength(1);
    expect(document.body.textContent).not.toContain(MAP_OFFLINE_TEXT);
  });

  it('creates no map offline and says so, then draws it with its line once back online', async () => {
    const port = stubMapPort();
    // The SAME line both times, as a route's page memoises it: a new one would
    // hand itself to the map whether or not the panel noticed the map was new.
    const line = aTrack();
    const view = await mount(
      <MapPanel port={port} basemap={BASEMAP} track={line} subject="route" explorable offline />,
    );
    mounted = view;
    await settle();
    expect(port.created).toHaveLength(0);
    expect(queryAll(document, '.oyl-map')).toHaveLength(0);
    expect(document.body.textContent).toBe(MAP_OFFLINE_TEXT);

    await view.rerender(
      <MapPanel
        port={port}
        basemap={BASEMAP}
        track={line}
        subject="route"
        explorable
        offline={false}
      />,
    );
    await settle();
    expect(port.created).toHaveLength(1);
    // The line is handed to the map created late, not only to one created on mount.
    expect(port.created[0]?.tracks.at(-1)?.geometry.coordinates).toHaveLength(1);
  });
});

describe('the route planner’s map — #2006', () => {
  const EMPTY_VIEW = { west: -125, south: 24, east: -66, north: 50 };
  const HERE = geographicPosition(degreesLatitude(40), degreesLongitude(-105));

  function editing(
    heard: string[],
    views: (MapView | undefined)[] = [],
    waypoints: readonly MapWaypoint[] = [],
  ): MapEditing {
    return {
      waypoints,
      emptyView: EMPTY_VIEW,
      pointer: {
        tap: () => heard.push('tap'),
        moveWaypoint: (id) => heard.push(`move ${id}`),
        dragLine: () => heard.push('line'),
      },
      onView: (view) => views.push(view),
    };
  }

  it('draws a map with no line, at the empty view, editable and movable', async () => {
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel port={port} basemap={BASEMAP} subject="draft" editing={editing([])} />,
    );
    await settle();
    expect(port.created).toHaveLength(1);
    expect(port.created[0]?.options).toMatchObject({ explorable: true, editable: true });
    expect(port.created[0]?.tracks).toEqual([undefined]);
    expect(port.created[0]?.bounds).toEqual([EMPTY_VIEW]);
    expect(document.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
      'Map for drawing a route.',
    );
    expect(document.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
      'Move the map',
    );
  });

  it('hands every gesture to the LATEST handlers, without making another map', async () => {
    const port = stubMapPort();
    const first: string[] = [];
    const second: string[] = [];
    mounted = await mount(
      <MapPanel port={port} basemap={BASEMAP} subject="draft" editing={editing(first)} />,
    );
    await settle();
    await mounted.rerender(
      <MapPanel port={port} basemap={BASEMAP} subject="draft" editing={editing(second)} />,
    );
    await settle();
    const handlers = port.created[0]?.handlers;
    handlers?.tap(HERE);
    handlers?.moveWaypoint('w3', HERE);
    handlers?.dragLine(HERE, HERE);
    expect([first, second]).toEqual([[], ['tap', 'move w3', 'line']]);
    expect(port.created).toHaveLength(1);
  });

  it('puts the waypoints on the map, and again when they change', async () => {
    const port = stubMapPort();
    const one = [{ id: 'w1', position: HERE, label: '1' }];
    mounted = await mount(
      <MapPanel port={port} basemap={BASEMAP} subject="draft" editing={editing([], [], one)} />,
    );
    await settle();
    const two = [...one, { id: 'w2', position: HERE, label: '2' }];
    await mounted.rerender(
      <MapPanel port={port} basemap={BASEMAP} subject="draft" editing={editing([], [], two)} />,
    );
    await settle();
    expect(port.created[0]?.waypoints).toEqual([one, two]);
  });

  it('gives the planner the live map, and takes it back when the map goes', async () => {
    const port = stubMapPort();
    const views: (MapView | undefined)[] = [];
    mounted = await mount(
      <MapPanel port={port} basemap={BASEMAP} subject="draft" editing={editing([], views)} />,
    );
    await settle();
    expect(views).toHaveLength(1);
    expect(views[0]?.centre()).toBe(port.created[0]?.centre);
    mounted.unmount();
    mounted = undefined;
    expect(views).toHaveLength(2);
    expect(views[1]).toBeUndefined();
  });

  it('fits once, and keeps the line’s box for Whole route', async () => {
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel
        port={port}
        basemap={BASEMAP}
        subject="draft"
        track={aTrack()}
        editing={editing([])}
      />,
    );
    await settle();
    const longer: TrackGeometry = {
      type: 'MultiLineString',
      coordinates: [
        ...aTrack().coordinates,
        [
          [-105, 40],
          [-105.1, 40.1],
        ],
      ],
    };
    await mounted.rerender(
      <MapPanel
        port={port}
        basemap={BASEMAP}
        subject="draft"
        track={longer}
        editing={editing([])}
      />,
    );
    await settle();
    expect(port.created[0]?.fits).toEqual([true, false]);
    expect(port.created[0]?.bounds.at(-1)).toBeDefined();
    expect(port.created[0]?.bounds.at(-1)).not.toEqual(EMPTY_VIEW);
    expect(document.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
      'Map of the route being drawn, in 2 legs.',
    );
  });

  it('a ride’s map still fits at every new line — the control', async () => {
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} />);
    await settle();
    expect(port.created[0]?.options.editable).toBeUndefined();
    expect(port.created[0]?.fits).toEqual([true]);
  });
});

describe('#5059 — a basemap that could not be loaded is said', () => {
  it('does not promise the rest of the page, which the planner’s search and the start picker break', () => {
    expect(MAP_NOT_LOADED_TEXT).toBe(
      'The map could not be loaded, so some or all of it is missing. To try again, close the app ' +
        'and open it again later.',
    );
  });

  const said = (): string | undefined =>
    document.querySelector('.oyl-map__load')?.textContent ?? undefined;
  const direct: MapEditing = {
    waypoints: [],
    pointer: { tap: () => undefined, moveWaypoint: () => undefined, dragLine: () => undefined },
    emptyView: { west: -105, south: 39.7, east: -104.9, north: 39.8 },
    direct: { actions: [] },
  };

  it.each([
    ['a ride’s', {}],
    ['a saved route’s', { subject: 'route', explorable: true, coverage: US_BASEMAP_COVERAGE }],
    ['the start picker’s', { subject: 'start', editing: direct }],
  ] as const)('says so under %s map, politely, and stops when tiles arrive', async (_, props) => {
    const port = stubMapPort();
    mounted = await mount(<MapPanel port={port} basemap={BASEMAP} track={aTrack()} {...props} />);
    await settle();
    const made = port.created[0];
    if (made?.basemapFailed === undefined) throw new Error('the panel is not listening');
    // There before it has anything to say, so that the words are announced.
    expect(document.querySelector('.oyl-map__load')?.getAttribute('aria-live')).toBe('polite');
    expect(said()).toBe('');
    // The credit is still the first thing after the map.
    expect(document.querySelector('.oyl-map__load')?.previousElementSibling?.className).toBe(
      'oyl-map__attribution',
    );
    await act(async () => {
      made.basemapFailed?.(true);
      await Promise.resolve();
    });
    expect(said()).toBe(MAP_NOT_LOADED_TEXT);
    await act(async () => {
      made.basemapFailed?.(false);
      await Promise.resolve();
    });
    expect(said()).toBe('');
    // A sentence is not a rebuild, which would ask the host again.
    expect(port.created).toHaveLength(1);
  });

  it('says nothing once the app has said that the host refuses, before it or after — #5060', async () => {
    const hosts = createMapHosts({ online: () => true });
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel port={port} basemap={BASEMAP} track={aTrack()} hostNotice={hosts.notice} />,
    );
    await settle();
    await act(async () => {
      port.created[0]?.basemapFailed?.(true);
      await Promise.resolve();
    });
    // One tile of a host that still answers: the app says nothing, so the map does.
    expect(hosts.notice.state()).toBe('none');
    expect(said()).toBe(MAP_NOT_LOADED_TEXT);
    await act(async () => {
      await hosts
        .gate('https://tiles.example.org/basemap.pmtiles')
        .ask(() => Promise.resolve(new Response(null, { status: 429 })));
    });
    expect(hosts.notice.state()).toBe('due');
    expect(said()).toBe('');
    // Nor once the rider has read it, which said that the app will try again.
    await act(async () => {
      hosts.notice.dismiss();
      await Promise.resolve();
    });
    expect(said()).toBe('');
  });
});

describe('#4014 — words on the map where it has no streets', () => {
  /** The published archive's boxes, as `game/open-world/start.ts` states them. */
  const COVERAGE = US_BASEMAP_COVERAGE;
  const LONDON_VIEW = { west: -0.2, south: 51.45, east: 0, north: 51.55 };
  const DENVER_VIEW = { west: -105.1, south: 39.7, east: -104.9, north: 39.8 };
  const OUTSIDE = 'There is no map here: it has streets in the United States only';

  function notice(): Element | null {
    return document.querySelector('.oyl-map__notice-slot');
  }

  it('says so over the map when the line it is fitted to has no streets under it', async () => {
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel
        port={port}
        basemap={BASEMAP}
        track={aTrack()}
        subject="route"
        explorable
        coverage={COVERAGE}
      />,
    );
    await settle();
    // In the map's frame, beside the picture rather than inside `role="img"`.
    const slot = notice();
    expect(slot?.getAttribute('role')).toBe('status');
    expect(slot?.parentElement?.className).toBe('oyl-map-frame');
    expect(slot?.closest('[role="img"]')).toBeNull();
    expect(slot?.textContent).toContain(OUTSIDE);
    expect(slot?.textContent).toContain('the route is drawn on a plain background');
    // The credit is still the next thing after the map's frame.
    expect(slot?.parentElement?.nextElementSibling?.className).toBe('oyl-map__attribution');
  });

  it('says it again, or stops, at the end of every move of the view', async () => {
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel
        port={port}
        basemap={BASEMAP}
        track={aTrack()}
        subject="route"
        explorable
        coverage={COVERAGE}
      />,
    );
    await settle();
    const made = port.created[0];
    if (made?.moved === undefined) throw new Error('the panel is not listening for moves');
    expect(notice()?.textContent).toContain(OUTSIDE);

    made.view = DENVER_VIEW;
    await act(async () => {
      made.moved?.();
      await Promise.resolve();
    });
    expect(notice()?.textContent).toBe('');

    made.view = LONDON_VIEW;
    await act(async () => {
      made.moved?.();
      await Promise.resolve();
    });
    expect(notice()?.textContent).toContain(OUTSIDE);
    // The same map throughout: a sentence is not a rebuild.
    expect(port.created).toHaveLength(1);
  });

  it('says nothing over a line the map has streets under', async () => {
    const port = stubMapPort();
    const denver = trackGeometry([segment([39.74, -104.99], [39.75, -104.99])]) as TrackGeometry;
    mounted = await mount(
      <MapPanel
        port={port}
        basemap={BASEMAP}
        track={denver}
        subject="route"
        explorable
        coverage={COVERAGE}
      />,
    );
    await settle();
    expect(notice()).not.toBeNull();
    expect(notice()?.textContent).toBe('');
  });

  it('says nothing, and draws no frame, where the caller does not know the coverage', async () => {
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel port={port} basemap={BASEMAP} track={aTrack()} subject="route" explorable />,
    );
    await settle();
    expect(notice()).toBeNull();
    expect(document.querySelector('.oyl-map')?.nextElementSibling?.className).toBe(
      'oyl-map__attribution',
    );
  });

  it('says nothing with map tiles off, where there are no streets anywhere to be outside of', async () => {
    const port = stubMapPort();
    mounted = await mount(
      <MapPanel
        port={port}
        basemap={BASEMAP}
        track={aTrack()}
        tiles={false}
        subject="route"
        explorable
        coverage={COVERAGE}
      />,
    );
    await settle();
    expect(notice()).toBeNull();
    expect(document.body.textContent).not.toContain(OUTSIDE);
  });

  it('tells the planner to move back or find a place, on its empty map too', async () => {
    const port = stubMapPort();
    const editing: MapEditing = {
      waypoints: [],
      pointer: { tap: () => undefined, moveWaypoint: () => undefined, dragLine: () => undefined },
      emptyView: LONDON_VIEW,
    };
    mounted = await mount(
      <MapPanel
        port={port}
        basemap={BASEMAP}
        track={undefined}
        subject="draft"
        editing={editing}
        coverage={COVERAGE}
      />,
    );
    await settle();
    expect(notice()?.textContent).toBe(
      'There is no map here: it has streets in the United States only. Move the map back, or find a place, to draw on roads.',
    );
  });
});
