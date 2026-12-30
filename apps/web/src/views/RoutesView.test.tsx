// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The routes screen (#73).
 *
 * Four of the eight acceptance criteria are about what a *rider* is told or
 * asked, so they are asserted here rather than only in `routes/save.ts`:
 *
 * - a newly imported route is saved **private** and the screen says so
 *   (criterion 4);
 * - deleting asks first and names the route (criterion 3);
 * - the public warning is on the page in its own words (criterion 5);
 * - the list still renders when the local store throws (criterion 7).
 *
 * The claim running through them: **the screen reports what was written, never
 * what was asked for.** A screen that showed "private" over a public record is
 * a published address, and the same code path produces both.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  LOOP_CLOSURE_METRES,
  metres,
  routeProfile,
  unixSeconds,
  type RoutePoint,
} from '@onyourleft/domain';
import {
  athleteId as toAthleteId,
  privacyZoneId,
  type PrivacyZoneRecord,
  type RouteRecord,
} from '@onyourleft/store';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FILE_FIELD, LOOP_FIELD, loopChosen, routeFromImportForm } from '../routes/import-form';
import { LOOP_CHECKBOX_LABEL } from '../routes/save';
import { loopGpx, routeStub, stubRouteId, type RouteStub } from '../routes/testing';
import { scriptedAppFiles } from '../testing/app-files';
import type { DownloadableFile } from '../transfer/store-port';
import { PUBLIC_ROUTE_WARNING, PUBLIC_ROUTE_ZONE_NOTE } from '../routes/share';
import { ROUTES_IMPORT_MEANS } from '../routes/two-importers';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  settledWhen,
  submitForm,
  typeInto,
  type Mounted,
} from '../testing/mount';
import { liveRegionsSaying, timesSaid } from '../testing/said-once';
import type { PreferenceStorage } from '../game/hud/announce-preference';
import { basemapStyle, OSM_ATTRIBUTION, type BasemapConfig } from '../map/basemap';
import { MAP_OFFLINE_TEXT } from '../map/MapPanel';
import type { MapPort } from '../map/port';
import { coordinatesNowOn, stubMapPort, type RecordedMap, type StubMapPort } from '../map/testing';
import { MAP_TILES_STORAGE_KEY } from '../map/tiles-preference';
import { IOS_FILE_ACCEPT } from '../support/file-accept';
import { ROUTE_MAP_FAILED_TEXT, RoutesView } from './RoutesView';

const ATHLETE = toAthleteId('athlete-a');
const METRES_PER_DEGREE_LATITUDE = 111_194.93;
const HOME = geographicPosition(degreesLatitude(51.5074), degreesLongitude(-0.1278));

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function northPoints(lengthMetres: number, fromMetresNorth: number): RoutePoint[] {
  const points: RoutePoint[] = [];
  for (let along = 0; along <= lengthMetres; along += 25) {
    points.push({
      position: geographicPosition(
        degreesLatitude(HOME.latitude + (fromMetresNorth + along) / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(HOME.longitude),
      ),
      elevation: altitudeMetres(30),
    });
  }
  return points;
}

function route(overrides: Partial<RouteRecord> = {}): RouteRecord {
  return {
    id: stubRouteId('route-1'),
    createdBy: ATHLETE,
    name: 'Old mill loop',
    profile: routeProfile(northPoints(3000, 2000)),
    visibility: 'private',
    createdAt: unixSeconds(1_700_000_000),
    updatedAt: unixSeconds(1_700_000_000),
    ...overrides,
  };
}

function zone(): PrivacyZoneRecord {
  return {
    id: privacyZoneId('home'),
    athleteId: ATHLETE,
    centre: HOME,
    radius: metres(500),
    label: 'home',
    createdAt: unixSeconds(1),
  };
}

/**
 * `selected` is the id in `#/routes/selected/<id>` — #670. A route's own
 * facts and controls are drawn once it is chosen, in the detail pane.
 */
async function render(stub: RouteStub, selected?: string): Promise<Mounted> {
  mounted = await mount(<RoutesView port={stub} now={() => 1_700_000_500} selected={selected} />);
  await settle();
  return mounted;
}

/** Renders with a download collector, so #74's export column is reachable. */
async function renderWithSave(
  stub: RouteStub,
  selected = 'route-1',
): Promise<{
  root: Mounted;
  saved: DownloadableFile[];
}> {
  const saved: DownloadableFile[] = [];
  mounted = await mount(
    <RoutesView
      port={stub}
      now={() => 1_700_000_500}
      selected={selected}
      save={(file) => {
        saved.push(file);
        return Promise.resolve('downloads');
      }}
    />,
  );
  await settle();
  return { root: mounted, saved };
}

function buttonSaying(root: ParentNode, text: string): HTMLElement | undefined {
  return queryAll(root, 'button').find((element) => element.textContent?.includes(text));
}

describe('the saved list', () => {
  it('shows a route’s name, shape and who can see it — never in colour alone', () => {
    // #48: nothing on this screen encodes meaning in colour, so the visibility
    // is a word in its own cell.
    return render(routeStub(ATHLETE, [route()]), 'route-1').then((view) => {
      const text = view.container.textContent ?? '';
      expect(text).toContain('Old mill loop');
      expect(text).toContain('private');
      expect(text).toContain('Point to point');
    });
  });

  it('says what its importer makes, and where a ride already done goes — #232', async () => {
    // #232's third criterion: the two importers' distinct purposes are stated
    // where a rider chooses, not only in the code. The wording is the shared
    // constant so this screen and the Files screen cannot drift apart.
    const view = await render(routeStub(ATHLETE));

    expect(view.container.textContent).toContain(ROUTES_IMPORT_MEANS);
    const targets = queryAll<HTMLAnchorElement>(view.container, 'a').map(
      (anchor) => anchor.getAttribute('href') ?? '',
    );
    expect(targets).toContain('#/transfer/selected/import');
  });

  it('says there are none rather than rendering an empty table', async () => {
    const view = await render(routeStub(ATHLETE));
    expect(view.container.textContent).toContain('no saved routes yet');
  });

  it('still renders when the local store throws — #73 criterion 7', async () => {
    // There is no network to be offline from: everything is local, so the shape
    // this failure takes is a store that will not answer. The screen must say
    // that rather than blaming a connection or rendering nothing.
    const stub = routeStub(ATHLETE, [route()]);
    stub.failNextList();
    const view = await render(stub);
    const text = view.container.textContent ?? '';
    expect(text).toContain('not a connection problem');
    expect(text).toContain('Import a route');
  });

  it('explains itself when this browser has no local store at all', async () => {
    mounted = await mount(<RoutesView />);
    await settle();
    expect(mounted.container.textContent).toContain('not available in this browser');
  });
});

describe('deleting — #73 criterion 3', () => {
  it('asks first, and names the route it is about to remove', async () => {
    const stub = routeStub(ATHLETE, [route()]);
    const view = await render(stub, 'route-1');
    const remove = buttonSaying(view.container, 'Delete');
    expect(remove).toBeDefined();
    await activateWithKeyboard(remove as HTMLElement);
    await settle();
    const text = document.body.textContent ?? '';
    expect(text).toContain('Delete this route?');
    expect(text).toContain('Old mill loop');
    expect(text).toContain('cannot be undone');
    // And nothing has gone yet.
    expect(stub.rows()).toHaveLength(1);
  });

  it('puts the safe answer first, filled and focused, and the delete as danger (#1002)', async () => {
    const stub = routeStub(ATHLETE, [route()]);
    const view = await render(stub, 'route-1');
    await activateWithKeyboard(buttonSaying(view.container, 'Delete') as HTMLElement);
    await settle();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    const keep = buttonSaying(document.body, 'Keep it') as HTMLElement;
    const remove = buttonSaying(document.body, 'Delete “Old mill loop”') as HTMLElement;
    expect(document.activeElement).toBe(keep);
    expect(keep.className).toBe('oyl-button');
    expect(remove.className).toContain('oyl-button--danger');
  });

  it('keeps it when the rider backs out', async () => {
    const stub = routeStub(ATHLETE, [route()]);
    const view = await render(stub, 'route-1');
    await activateWithKeyboard(buttonSaying(view.container, 'Delete') as HTMLElement);
    await settle();
    await activateWithKeyboard(buttonSaying(document.body, 'Keep it') as HTMLElement);
    await settle();
    expect(stub.rows()).toHaveLength(1);
  });

  it('removes it once confirmed', async () => {
    const stub = routeStub(ATHLETE, [route()]);
    const view = await render(stub, 'route-1');
    await activateWithKeyboard(buttonSaying(view.container, 'Delete') as HTMLElement);
    await settle();
    await activateWithKeyboard(
      buttonSaying(document.body, 'Delete “Old mill loop”') as HTMLElement,
    );
    await settle();
    expect(stub.rows()).toHaveLength(0);
    expect(view.container.textContent).toContain('Deleted “Old mill loop”');
  });
});

describe('editing', () => {
  it('renames in place, keeping the same route rather than adding one', async () => {
    const stub = routeStub(ATHLETE, [route()]);
    const view = await render(stub, 'route-1');
    const field = view.container.querySelector<HTMLInputElement>('#name-route-1');
    await typeInto(field as HTMLInputElement, 'Fordside');
    await activateWithKeyboard(buttonSaying(view.container, 'Save changes') as HTMLElement);
    await settle();
    expect(stub.rows()).toHaveLength(1);
    expect(stub.rows()[0]?.name).toBe('Fordside');
    expect(stub.rows()[0]?.id).toBe('route-1');
  });

  it('refuses when the route moved under the editor, and writes nothing', async () => {
    // A second tab. The screen is holding the updatedAt it read; the row has
    // moved on.
    const stub = routeStub(ATHLETE, [route()]);
    const view = await render(stub, 'route-1');
    stub.writeBehind({
      ...route(),
      name: 'Renamed elsewhere',
      updatedAt: unixSeconds(1_700_000_400),
    });
    const field = view.container.querySelector<HTMLInputElement>('#name-route-1');
    await typeInto(field as HTMLInputElement, 'Mine');
    await activateWithKeyboard(buttonSaying(view.container, 'Save changes') as HTMLElement);
    await settle();
    expect(view.container.textContent).toContain('changed somewhere else');
    expect(stub.rows()[0]?.name).toBe('Renamed elsewhere');
  });

  it('refuses to publish a route a privacy zone would truncate', async () => {
    // The route starts at home. Trimming would move its start, and a route with
    // a different start is not the route — so nothing is written at all.
    const stub = routeStub(ATHLETE, [route({ profile: routeProfile(northPoints(3000, 0)) })]);
    stub.setZones([zone()]);
    const view = await render(stub, 'route-1');
    const select = view.container.querySelector<HTMLSelectElement>('#visibility-route-1');
    (select as HTMLSelectElement).value = 'public';
    await activateWithKeyboard(buttonSaying(view.container, 'Save changes') as HTMLElement);
    // #4572: the check draws the zone's edge under a trim key made on first
    // use, so the refusal arrives when that does, not after a count of turns.
    await settledWhen(
      () => view.container.textContent.includes('would not be this route'),
      'the refusal to publish',
    );
    expect(view.container.textContent).toContain('would not be this route');
    expect(view.container.textContent).not.toContain('Saved “');
    expect(stub.rows()[0]?.visibility).toBe('private');
  });
});

describe('the warning before publishing — #73 criterion 5', () => {
  it('is beside a chosen route in the words share.ts states, not a generic notice', async () => {
    const view = await render(routeStub(ATHLETE, [route()]), 'route-1');
    const text = view.container.textContent ?? '';
    expect(text).toContain(PUBLIC_ROUTE_WARNING);
    // The half a generic notice would omit.
    expect(text).toContain('Most routes start at home');
    // In view of the control that shares the route.
    expect(view.container.querySelector('#visibility-route-1')).not.toBeNull();
  });

  it('is not shown with no route chosen, where nothing on the screen shares one — #1442', async () => {
    const view = await render(routeStub(ATHLETE, [route()]));
    const text = view.container.textContent ?? '';
    expect(view.container.querySelector('select[name="visibility"]')).toBeNull();
    expect(text).not.toContain('Before you share a route');
    expect(text).not.toContain(PUBLIC_ROUTE_WARNING);
  });

  it('keeps the warning on the screen and puts the privacy-zone note behind the ⓘ — #1030', async () => {
    const view = await render(routeStub(ATHLETE, [route()]), 'route-1');
    const heading = [...view.container.querySelectorAll('h2')].find(
      (element) => element.textContent === 'Before you share a route',
    );
    const help = heading?.parentElement?.querySelector('details.oyl-section-help');
    expect(help?.textContent).toContain(PUBLIC_ROUTE_ZONE_NOTE);
    expect(help?.textContent).not.toContain(PUBLIC_ROUTE_WARNING);
    const warning = [...view.container.querySelectorAll('p')].find(
      (element) => element.textContent === PUBLIC_ROUTE_WARNING,
    );
    expect(warning?.closest('details')).toBeNull();
  });
});

describe('sending a route to a head unit (#74)', () => {
  it('offers both formats, named, for each route', async () => {
    const { root } = await renderWithSave(routeStub(ATHLETE, [route()]));
    // The format is in the label rather than in an icon: #48's audit counts an
    // unnamed control as a violation, and "which file am I getting" is the
    // whole question the control answers.
    expect(buttonSaying(root.container, 'Download GPX — Old mill loop')).toBeDefined();
    expect(buttonSaying(root.container, 'Download TCX — Old mill loop')).toBeDefined();
  });

  it('hands the rider a named file when they press it', async () => {
    const { root, saved } = await renderWithSave(routeStub(ATHLETE, [route()]));
    buttonSaying(root.container, 'Download GPX')?.click();
    await settle();
    expect(saved).toHaveLength(1);
    expect(saved[0]?.fileName).toBe('Old mill loop.gpx');
    expect(saved[0]?.mediaType).toBe('application/gpx+xml');
    expect(new TextDecoder().decode(saved[0]?.bytes)).toContain('<trkpt');
  });

  it('says what the file could not carry, in the same breath as saying it is ready', async () => {
    const { root } = await renderWithSave(routeStub(ATHLETE, [route()]));
    buttonSaying(root.container, 'Download TCX')?.click();
    await settle();
    const text = root.container.textContent ?? '';
    expect(text).toContain('Old mill loop.tcx is ready');
    expect(text).toContain('Gradient is not written');
    expect(text).toContain('course time of zero');
  });

  it('renders no download control at all when the browser cannot save', async () => {
    // Rather than a button that does nothing. `save` is absent exactly when
    // `main.tsx` could not build a transfer port, which is the same condition
    // the transfer screen already refuses under.
    const stub = routeStub(ATHLETE, [route()]);
    mounted = await mount(<RoutesView port={stub} now={() => 1_700_000_500} selected="route-1" />);
    await settle();
    expect(buttonSaying(mounted.container, 'Download GPX')).toBeUndefined();
    expect(mounted.container.textContent).toContain('Downloading is not available');
  });

  it('exports without reading the store again', async () => {
    // The list read already decoded the whole profile — that is what
    // ROUTE_LIST_LIMIT budgets for — so a second read would decode the same
    // megabytes to produce the same bytes. Asserted by making a further read
    // fail: if the export path took one, this would throw rather than download.
    const stub = routeStub(ATHLETE, [route()]);
    const { root, saved } = await renderWithSave(stub);
    stub.failNextList();
    buttonSaying(root.container, 'Download GPX')?.click();
    await settle();
    expect(saved).toHaveLength(1);
  });
});

describe('the file input a rider chooses a GPX with', () => {
  it('carries no accept filter, because Android types a .gpx as octet-stream', async () => {
    // ⚠️ **This asserts an ABSENCE, and the reason is a measurement rather than
    // a preference.** `accept=".gpx,application/gpx+xml"` shipped here and made
    // route import impossible on Android (#233): the system picker filters on
    // MIME type and does not match on the extension half, and Android's
    // MediaStore types a `.gpx` as `application/octet-stream` —
    //
    //   Row: 174 _display_name=Afternoon_Ride.gpx, mime_type=application/octet-stream
    //
    // read from a Pixel Tablet on Android 17. So the one file the rider came
    // for was the one file the picker greyed out.
    //
    // `TransferView` reached the same answer from a different direction and
    // says so at its own input: a filter "quietly drops them before the batch
    // sees them". Two screens, two reasons, one rule — and this test is what
    // stops a third screen learning it a third time.
    //
    // ⚠️ **It cannot stand in for the device check.** jsdom has no file picker,
    // `testing/mount.tsx` deliberately provides no helper for attaching a file,
    // and nothing here opens a chooser. This pins the attribute; only a device
    // establishes that a file can be selected. `docs/validation/0002` Part A
    // carries that step.
    const stub = routeStub(ATHLETE);
    const view = await render(stub);
    const field = view.container.querySelector<HTMLInputElement>('#route-file');
    if (field === null) throw new Error('no route-file field on this screen');

    expect(field.hasAttribute('accept')).toBe(false);
  });

  it('in the iOS app, accepts every file and offers no camera — App Review 2.1(a), 2026-12-08', async () => {
    // With no `accept`, iOS's WebKit offers *Take Photo or Video* beside
    // *Choose Files*, and filming asks for the microphone the app declares no
    // use of: iOS ends the app. `support/file-accept.ts` says why this value.
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios' });
    try {
      const view = await render(routeStub(ATHLETE));
      const field = view.container.querySelector<HTMLInputElement>('#route-file');
      if (field === null) throw new Error('no route-file field on this screen');
      expect(field.getAttribute('accept')).toBe(IOS_FILE_ACCEPT);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the loop box — #296', () => {
  /** The import form, found the way a rider finds it: through its file input. */
  function importForm(view: Mounted): HTMLFormElement {
    const field = view.container.querySelector<HTMLInputElement>('#route-file');
    const form = field?.closest('form');
    if (form == null) throw new Error('no import form on this screen');
    return form;
  }

  it('is a named control beside the file input, not a second screen', async () => {
    const view = await render(routeStub(ATHLETE));
    const box = view.container.querySelector<HTMLInputElement>('#route-loop');

    expect(box?.type).toBe('checkbox');
    expect(importForm(view).contains(box)).toBe(true);
    // #48's audit counts an unnamed control as a violation, and the words are
    // the ones the refusal tells a rider to untick.
    expect(box?.labels?.[0]?.textContent).toContain(LOOP_CHECKBOX_LABEL);
    // The rule the geometry is held to, where the rider is making the claim.
    expect(view.container.textContent).toContain(`${String(LOOP_CLOSURE_METRES)} m apart`);
  });

  it('draws the loop box as a switch that still posts as a checkbox (#994)', async () => {
    const view = await render(routeStub(ATHLETE));
    const box = view.container.querySelector<HTMLInputElement>('#route-loop');
    expect(box?.type).toBe('checkbox');
    expect(box?.getAttribute('role')).toBe('switch');
    expect(box?.name).toBe(LOOP_FIELD);
  });

  it('lists a route imported as a loop as a Loop', async () => {
    // The Shape column has said "Loop" since #73 and no route in the product
    // could ever land in that branch, which is #296 in one table cell. The row
    // is seeded from the **import path's** own record rather than from a
    // hand-built profile, so the cell and the importer agree.
    const outcome = await routeFromImportForm(
      (() => {
        const form = new FormData();
        form.set(FILE_FIELD, new File([loopGpx()], 'circuit.gpx'));
        form.set('loop', 'on');
        return form;
      })(),
      { id: stubRouteId('route-1'), owner: ATHLETE, now: unixSeconds(1_700_000_000) },
    );
    if (outcome.status !== 'saved') throw new Error('the import refused the circuit');

    const view = await render(routeStub(ATHLETE, [outcome.record]), 'route-1');

    expect(view.container.textContent).toContain('Loop');
    expect(view.container.textContent).not.toContain('Point to point');
  });

  it('starts unticked, so an import means what it has always meant', async () => {
    const view = await render(routeStub(ATHLETE));

    expect(loopChosen(new FormData(importForm(view)))).toBe(false);
  });

  it('reaches the importer under the name the importer reads', async () => {
    // ⚠️ **This is the assertion #296 existed for, and it is shaped by what
    // jsdom cannot do.** No file can be put into a file input here
    // (`testing/mount.tsx` says why, from a false pass), so the form can never
    // be submitted through to a decoded route. What CAN be done is to build a
    // `FormData` from the **real rendered form** and put a real file into that
    // — so the field names, the checkbox, the reader and the whole import path
    // are the production ones, and only `new FormData(event.currentTarget)` is
    // taken on trust.
    const view = await render(routeStub(ATHLETE));
    const box = view.container.querySelector<HTMLInputElement>('#route-loop');
    if (box === null) throw new Error('no loop box on this screen');
    box.click();
    await settle();

    const submitted = new FormData(importForm(view));
    expect(loopChosen(submitted)).toBe(true);
    submitted.set(FILE_FIELD, new File([loopGpx()], 'sunday.gpx'));

    const outcome = await routeFromImportForm(submitted, {
      id: stubRouteId('route-2'),
      owner: ATHLETE,
      now: unixSeconds(1_700_000_500),
    });

    expect(outcome.status).toBe('saved');
    if (outcome.status !== 'saved') return;
    expect(outcome.record.profile.loop).toBe(true);
  });
});

describe('pressing Import with no file chosen', () => {
  it('asks for a file rather than reporting bad GPX', async () => {
    // ⚠️ The guard this covers is NOT `instanceof File`, and the reason is the
    // HTML specification: a file input with no selection still appends an
    // entry holding a `File` with an empty name and no body. So the obvious
    // check passes, the empty body reaches `routeFromGpx`, and a rider who
    // pressed the button by mistake is told their file is not valid GPX —
    // which sends them looking at a file they never chose.
    //
    // Found in #202's review of the identical guard on the workouts screen,
    // reported there and fixed here.
    const stub = routeStub(ATHLETE);
    const view = await render(stub);
    const field = view.container.querySelector<HTMLInputElement>('#route-file');
    if (field === null) throw new Error('no route-file field on this screen');
    const form = field.closest('form');
    if (form === null) throw new Error('that field is not in a form');

    await submitForm(form);

    expect(view.container.textContent ?? '').toContain('Choose a GPX, TCX or FIT file to import.');
    expect(stub.rows()).toHaveLength(0);
  });
});

describe('#670 — a selected route', () => {
  it('is read on its own when the list did not hold it, rather than called "not found"', async () => {
    const stub = routeStub(ATHLETE, [route()]);
    const asked: string[] = [];
    const port: RouteStub = {
      ...stub,
      store: {
        ...stub.store,
        listRoutes: () => Promise.resolve([]),
        getRoute: (owner, id) => {
          asked.push(id);
          return stub.store.getRoute(owner, id);
        },
      },
    };
    const view = await render(port, 'route-1');
    await settle();
    expect(asked).toEqual(['route-1']);
    expect(view.container.querySelector('#oyl-selected-heading')?.textContent).toBe(
      'Old mill loop',
    );
  });

  it('says a route this device does not hold is not found, and offers the import from the list', async () => {
    const view = await render(routeStub(ATHLETE, [route()]), 'nobody-knows');
    await settle();
    expect(view.container.querySelector('#oyl-selected-heading')?.textContent).toBe(
      'Route not found',
    );
    // #670's review (N1): with a route chosen the import form is not drawn
    // under it; the list's own *Import a route* is the way back to it.
    expect(buttonSaying(view.container, 'Import route')).toBeUndefined();
    const importLink = queryAll<HTMLAnchorElement>(
      view.container.querySelector('[data-oyl-pane="list"]') as Element,
      'a[data-oyl-create]',
    );
    expect(importLink.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Import a route', '#/routes'],
    ]);
  });

  it('says another athlete’s route is not found, even though this device holds it', async () => {
    // #670's review (N3): an id that exists for nobody proves nothing about
    // scoping. This one is on the device, under somebody else.
    const stub = routeStub(ATHLETE, [route({ createdBy: toAthleteId('athlete-b') })]);
    const view = await render(stub, 'route-1');
    await settle();
    expect(view.container.querySelector('#oyl-selected-heading')?.textContent).toBe(
      'Route not found',
    );
    expect(view.container.textContent).not.toContain('Old mill loop');
  });

  it('puts Import route first in the detail pane (#668), and drawing one at the head of the list', async () => {
    const view = await render(routeStub(ATHLETE, [route()]));
    const detail = view.container.querySelector('[data-oyl-pane="detail"]');
    const headings = queryAll(detail as Element, 'h2').map((heading) => heading.textContent);
    expect(headings[0]).toBe('Import a route');
    const list = view.container.querySelector('[data-oyl-pane="list"]');
    const [importLink, draw] = queryAll(list as Element, 'a.oyl-button');
    // With nothing chosen the form's own submit is the primary, so the list's
    // way to it is secondary.
    expect(importLink?.textContent).toBe('Import a route');
    expect(importLink?.className).toBe('oyl-button oyl-button--secondary');
    expect(draw?.textContent).toBe('Draw a route on this device');
    // Before the saved routes: on one pane, a phone's first control.
    expect(
      (draw as Element).compareDocumentPosition(
        list?.querySelector('[data-oyl-select]') as Element,
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('with a route chosen, draws the route alone in the detail and makes the list’s import the primary', async () => {
    const view = await render(routeStub(ATHLETE, [route()]), 'route-1');
    const detail = view.container.querySelector('[data-oyl-pane="detail"]') as Element;
    expect(queryAll(detail, 'h2').map((heading) => heading.textContent)).toEqual([
      'Old mill loop',
      'Before you share a route',
    ]);
    expect(detail.querySelector('#route-file')).toBeNull();
    const importLink = view.container.querySelector('[data-oyl-pane="list"] a[data-oyl-create]');
    expect(importLink?.className).toBe('oyl-button');
  });
});

/**
 * #670's review (B1): every message was rendered twice, in two live regions,
 * so a screen reader announced it twice. `toContain` cannot see that; these
 * count.
 */
describe('each message is said once, in one live region', () => {
  function saidOnce(root: Element, text: string): void {
    expect(timesSaid(root, text), `“${text}” is on the screen`).toBe(1);
    expect(liveRegionsSaying(root, text), `“${text}” is in live regions`).toBe(1);
  }

  it('after a delete', async () => {
    const stub = routeStub(ATHLETE, [route()]);
    const view = await render(stub, 'route-1');
    await activateWithKeyboard(buttonSaying(view.container, 'Delete') as HTMLElement);
    await settle();
    await activateWithKeyboard(
      buttonSaying(document.body, 'Delete “Old mill loop”') as HTMLElement,
    );
    await settle();
    // What the shell does when the delete moves the hash back to the list.
    await view.rerender(<RoutesView port={stub} now={() => 1_700_000_500} />);
    await settle();
    saidOnce(view.container, 'Deleted “Old mill loop”.');
  });

  it('after a refused import', async () => {
    const view = await render(routeStub(ATHLETE));
    const field = view.container.querySelector<HTMLInputElement>('#route-file');
    await submitForm(field?.closest('form') as HTMLFormElement);
    saidOnce(view.container, 'Choose a GPX, TCX or FIT file to import.');
  });

  it('after a save', async () => {
    const view = await render(routeStub(ATHLETE, [route()]), 'route-1');
    const field = view.container.querySelector<HTMLInputElement>('#name-route-1');
    await typeInto(field as HTMLInputElement, 'Fordside');
    await activateWithKeyboard(buttonSaying(view.container, 'Save changes') as HTMLElement);
    await settle();
    saidOnce(view.container, 'Saved “Fordside”.');
  });

  it('and a list that cannot be read says so once, not live, in the list', async () => {
    const stub = routeStub(ATHLETE);
    stub.failNextList();
    const view = await render(stub);
    const fault = 'Your saved routes could not be read on this device.';
    expect(timesSaid(view.container, fault)).toBe(1);
    expect(liveRegionsSaying(view.container, fault)).toBe(0);
    expect(view.container.querySelector('[data-oyl-pane="list"]')?.textContent).toContain(fault);
  });
});

describe('#2003 — a chosen route on the map', () => {
  const BASEMAP: BasemapConfig = {
    archiveUrl: 'https://tiles.example.org/basemap.pmtiles',
    attribution: OSM_ATTRIBUTION,
  };

  /** A loader that counts its calls, resolving to the stub port. */
  function loaderFor(port: StubMapPort): { load: () => Promise<MapPort>; calls: () => number } {
    let calls = 0;
    return {
      load: () => {
        calls += 1;
        return Promise.resolve(port);
      },
      calls: () => calls,
    };
  }

  async function renderMapped(
    stub: RouteStub,
    selected: string | undefined,
    map: (() => Promise<MapPort>) | undefined,
    extra: { basemap?: BasemapConfig | undefined; preferences?: PreferenceStorage } = {
      basemap: BASEMAP,
    },
  ): Promise<Mounted> {
    mounted = await mount(
      <RoutesView
        port={stub}
        now={() => 1_700_000_500}
        selected={selected}
        map={map}
        basemap={extra.basemap}
        {...(extra.preferences === undefined ? {} : { preferences: extra.preferences })}
      />,
    );
    await settle();
    await settle();
    return mounted;
  }

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'onLine');
  });

  it('draws the route’s own line, whole, on an explorable map fitted to it', async () => {
    const saved = route();
    const engine = stubMapPort();
    await renderMapped(routeStub(ATHLETE, [saved]), 'route-1', loaderFor(engine).load);

    const headings = queryAll(document, 'h3').map((heading) => heading.textContent);
    expect(headings).toContain('Map');
    expect(engine.created).toHaveLength(1);
    const made = engine.created[0] as RecordedMap;
    expect(made.options.explorable).toBe(true);
    // Read back off what the map was handed: every position of the stored
    // profile, longitude first, in order.
    expect(coordinatesNowOn(made)).toEqual(
      saved.profile.positions.map((position) => [position.longitude, position.latitude]),
    );
    expect(made.bounds.at(-1)?.south).toBe(saved.profile.positions[0]?.latitude);
    expect(document.querySelector('.oyl-map')?.getAttribute('aria-label')).toBe(
      'Map of this route.',
    );
    expect(queryAll(document, '.oyl-map__moves button')).toHaveLength(7);
  });

  it('moves that map from the page’s own buttons', async () => {
    const engine = stubMapPort();
    await renderMapped(routeStub(ATHLETE, [route()]), 'route-1', loaderFor(engine).load);
    await activateWithKeyboard(buttonSaying(document, 'Zoom in') as HTMLElement);
    await activateWithKeyboard(buttonSaying(document, 'Move east') as HTMLElement);
    expect(engine.created[0]?.moves).toEqual(['zoom in', 'pan east']);
  });

  it('fetches no map engine for the list, and one only once a route is chosen', async () => {
    const engine = stubMapPort();
    const loader = loaderFor(engine);
    const view = await renderMapped(routeStub(ATHLETE, [route()]), undefined, loader.load);
    expect(loader.calls()).toBe(0);
    await view.rerender(
      <RoutesView
        port={routeStub(ATHLETE, [route()])}
        selected="route-1"
        map={loader.load}
        basemap={BASEMAP}
      />,
    );
    await settle();
    await settle();
    expect(loader.calls()).toBe(1);
    expect(engine.created).toHaveLength(1);
  });

  it('keeps one engine and one map when another route is chosen, and moves the line', async () => {
    const engine = stubMapPort();
    const loader = loaderFor(engine);
    const other = route({
      id: stubRouteId('route-2'),
      name: 'The beacon climb',
      profile: routeProfile(northPoints(1500, 9000)),
    });
    const stub = routeStub(ATHLETE, [route(), other]);
    const view = await renderMapped(stub, 'route-1', loader.load);
    await view.rerender(
      <RoutesView port={stub} selected="route-2" map={loader.load} basemap={BASEMAP} />,
    );
    await settle();
    await settle();
    expect(loader.calls()).toBe(1);
    expect(coordinatesNowOn(engine.created.at(-1) as RecordedMap)[0]).toEqual([
      other.profile.positions[0]?.longitude,
      other.profile.positions[0]?.latitude,
    ]);
  });

  it('follows the rider’s map-tiles switch, as a ride’s page does', async () => {
    const engine = stubMapPort();
    const turnedOff: PreferenceStorage = {
      getItem: (key) => (key === MAP_TILES_STORAGE_KEY ? 'off' : null),
      setItem: () => undefined,
    };
    await renderMapped(routeStub(ATHLETE, [route()]), 'route-1', loaderFor(engine).load, {
      basemap: BASEMAP,
      preferences: turnedOff,
    });
    const made = engine.created[0] as RecordedMap;
    expect(made.options.style).toEqual(basemapStyle(BASEMAP, { tiles: false }));
    expect(made.tracks.at(-1)).toBeDefined();
  });

  it('says there is no map, in a route’s words, for a build with no basemap', async () => {
    const engine = stubMapPort();
    await renderMapped(routeStub(ATHLETE, [route()]), 'route-1', loaderFor(engine).load, {
      basemap: undefined,
    });
    expect(engine.created).toHaveLength(0);
    expect(document.body.textContent).toContain('the route is not drawn on a map');
    // And the route's facts are still there in words.
    expect(document.querySelector('.oyl-selected dl')?.textContent).toContain('Distance');
  });

  it('says it is loading while the engine loads, not that the browser has no WebGL', async () => {
    const never = (): Promise<MapPort> => new Promise(() => undefined);
    await renderMapped(routeStub(ATHLETE, [route()]), 'route-1', never);
    expect(document.body.textContent).toContain('Loading the map…');
    expect(document.body.textContent).not.toContain('WebGL');
  });

  it('says the map could not be loaded when the engine fails to arrive', async () => {
    const failing = (): Promise<MapPort> => Promise.reject(new Error('chunk failed'));
    await renderMapped(routeStub(ATHLETE, [route()]), 'route-1', failing);
    expect(document.body.textContent).toContain(ROUTE_MAP_FAILED_TEXT);
    expect(document.body.textContent).not.toContain('chunk failed');
  });

  it('offline, says the map is unavailable rather than drawing a plain box, then draws it', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    const engine = stubMapPort();
    await renderMapped(routeStub(ATHLETE, [route()]), 'route-1', loaderFor(engine).load);
    expect(engine.created).toHaveLength(0);
    expect(queryAll(document, '.oyl-map')).toHaveLength(0);
    expect(document.body.textContent).toContain(MAP_OFFLINE_TEXT);

    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    await act(async () => {
      globalThis.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });
    await settle();
    expect(engine.created).toHaveLength(1);
    expect(coordinatesNowOn(engine.created[0] as RecordedMap).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain(MAP_OFFLINE_TEXT);
  });

  it('puts no coordinate of the route in any text or attribute on the page — ADR 0004 D', async () => {
    const saved = route();
    await renderMapped(routeStub(ATHLETE, [saved]), 'route-1', loaderFor(stubMapPort()).load);
    const everything = [
      document.body.textContent ?? '',
      ...[...document.querySelectorAll('*')].flatMap((element) =>
        [...element.attributes].map((attribute) => attribute.value),
      ),
    ].join('\n');
    // The route runs north from 51.5074 N, 0.1278 W. No form of either number
    // to three places or more is anywhere on the page.
    expect(everything).not.toMatch(/51\.5\d\d/);
    expect(everything).not.toMatch(/0\.127/);
  });
});

describe('a route’s file, in an app — #5068', () => {
  it.each([
    [
      'choose',
      'The file was saved in the folder you chose. Copy it to your head unit. Gradient is not written',
      1,
    ],
    ['leave', 'The file was not saved.', 0],
    ['fail', 'The file was not saved. This device could not write it.', 0],
  ] as const)('is called saved only when it was: %s', async (how, said, files) => {
    const app = scriptedAppFiles(() => how);
    mounted = await mount(
      <RoutesView
        port={routeStub(ATHLETE, [route()])}
        now={() => 1_700_000_500}
        selected="route-1"
        save={app.saver.save}
      />,
    );
    await settle();
    await activateWithKeyboard(buttonSaying(mounted.container, 'Download TCX') as HTMLElement);
    await settle();
    await settle();
    const text = mounted.container.textContent ?? '';
    expect(text).toContain(said);
    expect(text).not.toContain('is ready');
    expect(app.saved.map((each) => each.name)).toStrictEqual(
      files === 1 ? ['Old mill loop.tcx'] : [],
    );
  });
});
