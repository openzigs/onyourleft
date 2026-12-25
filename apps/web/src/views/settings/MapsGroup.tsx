// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → Maps — #3642: whether this device fetches map tiles, and what that
 * sends. The section is moved here from `views/SettingsView.tsx` unchanged.
 */

import { useState, type JSX } from 'react';

import { KeptVisible } from '../../design/KeptVisible';
import { StatusMessage } from '../../design/StatusMessage';
import { deviceStorage, type PreferenceStorage } from '../../game/hud/announce-preference';
import { PUBLISHED_BASEMAP_URL, type BasemapConfig } from '../../map/basemap';
import type { RoutingGraphConfig } from '../../routing/browser-graph';
import type { TerrainConfig } from '../../terrain/config';
import { readMapTilesChoice, writeMapTilesChoice } from '../../map/tiles-preference';
import { ANNOUNCEMENTS_NOT_KEPT, ANNOUNCEMENTS_SAVED, type PanelMessage } from './shared';
import type { SettingsViewProps } from '../SettingsView';

/**
 * What Cloudflare's record does say about where: a routing graph is one file
 * per square, so a file's name says which square a drawn route reached (#2734,
 * #4843). The owner's words of 2026-12-24, and the privacy policy's too:
 * `privacy/no-network.test.ts` holds the policy to this text.
 */
export const ROUTING_SQUARES_KEPT =
  'One exception: when you draw a route that follows roads and no instance of yours works it out, the record also shows which large squares of the map the route crosses, each about 28 by 22 km in the United States.';

/** The first sentence under the switch, which the switch names as its description. */
const MAP_TILES_LEAD_ID = 'oyl-map-tiles-lead';

/**
 * Whether a ride's map draws tiles under the line — the owner's decision of
 * 2026-09-25 on #534's review: **on by default, with a switch to turn it off**.
 *
 * ⚠️ **One of two Settings switches here that start ON** (the draft reading
 * is the other, which contacts nothing), and the only one that
 * decides whether this app contacts a host. So the text under it says
 * exactly what turning it on sends and to whom — the map area around a ride
 * and the device's IP address, to the host named in the build's own basemap
 * URL rather than a host typed beside it — and what turning it off keeps: the
 * line, and the OpenStreetMap credit, which is a licence obligation of the map
 * panel rather than of the tiles. `map/tiles-preference.ts` is the storage
 * rule; `map.browser.spec.ts` §"with map tiles turned off" intercepts the
 * network to show that "off" is no request at all.
 *
 * A build configured with no basemap contacts no tile host whatever this
 * says, so it gets a sentence instead of a switch — absent rather than
 * disabled, for `design/Button.tsx`'s reason.
 */
function MapTilesPanel({
  storage,
  basemap,
  terrain,
  routingGraph,
}: {
  readonly storage: PreferenceStorage | undefined;
  readonly basemap: BasemapConfig | undefined;
  readonly terrain: TerrainConfig | undefined;
  readonly routingGraph: RoutingGraphConfig | undefined;
}): JSX.Element {
  const [drawn, setDrawn] = useState(() => readMapTilesChoice(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  const host = basemap === undefined ? undefined : new URL(basemap.archiveUrl).host;
  // What the host keeps is ours to state only about the host this project
  // runs: Cloudflare keeps a record of each request (IP address, time, device
  // type — not the tile) that our account can see for up to 7 days (#558,
  // `apps/mobile/RELEASE.md` §8 re-checks it). A self-hoster's build names
  // somebody else's server, and this app can say nothing either way about its
  // logs — so for that host there is no retention sentence at all.
  const ours = host !== undefined && host === new URL(PUBLISHED_BASEMAP_URL).host;
  // The squares are in that record only when the routing graph is on that host
  // too: a build with none asks for none, and one with its own graph asks
  // somebody else for them.
  const squaresKept =
    ours && routingGraph !== undefined && new URL(routingGraph.manifestUrl).host === host;
  return (
    <section
      className="oyl-panel oyl-announce oyl-map-tiles"
      aria-labelledby="oyl-map-tiles-heading"
    >
      <h3 id="oyl-map-tiles-heading">Ride map</h3>
      {host === undefined ? (
        <KeptVisible>
          <p className="oyl-muted">
            This build has no map configured, so it never asks a tile server for anything. A ride’s
            route is drawn on a plain background.
          </p>
        </KeptVisible>
      ) : (
        <>
          {/*
            #4848: the switch first, and what became of a press straight under
            it, then the sentences: it is how a rider says no to the requests
            they describe, and below them it started under a phone's fold. A
            screen reader hears the first of them with the switch, and the rest
            next.
          */}
          <p>
            <label className="oyl-announce__switch">
              <input
                type="checkbox"
                role="switch"
                aria-describedby={MAP_TILES_LEAD_ID}
                checked={drawn}
                onChange={(event) => {
                  const next = event.currentTarget.checked;
                  setDrawn(next);
                  setMessage(
                    writeMapTilesChoice(storage, next)
                      ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
                      : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
                  );
                }}
              />{' '}
              Use map tiles for ride maps and the realistic world’s towns
            </label>
          </p>
          {message === undefined ? null : (
            <StatusMessage tone={message.tone} live>
              {message.text}
            </StatusMessage>
          )}
          {/*
            #666: kept on the screen, whole. What leaves the device and to whom
            is the privacy sentence #534's review and #558 put beside this
            switch, and a closed disclosure is one press from hidden.
          */}
          {/*
            #3646: the same sentences, in the same order and the same words,
            laid out as a lead, a list and a closing line instead of one
            168-word paragraph: split only at sentence ends, and the
            conditional ones on the same values as before. The list is
            spaced tightly and indented by one step, not the browser's 40 px.
            However long it grows, the switch is above it and clears a phone's
            fold (`browser/controls-first.browser.spec.ts`).
          */}
          <KeptVisible>
            <p className="oyl-muted tw:mb-xs" id={MAP_TILES_LEAD_ID}>
              When this is on, opening a ride that has GPS asks {host} for the map around where you
              rode.
            </p>
            <ul className="oyl-muted tw:my-xs tw:ps-md">
              <li>That sends the map area and your device’s IP address to {host}.</li>
              <li>It sends no ride data.</li>
              <li>
                With the realistic world chosen, choosing or saving a route also asks {host}, once
                for that route, for the map along it, so the game can place towns where the map has
                them — but never for the map near your privacy zones.
              </li>
              {terrain === undefined ? null : (
                <li>
                  {`Drawing or redrawing a route also asks ${new URL(terrain.archiveUrl).host} for the heights of the ground along it, in squares several kilometres across.`}
                </li>
              )}
              {ours ? (
                <li>
                  {`Cloudflare, which runs ${host} for us, keeps a record of each map request — your IP address, the time, and your device or browser type, not which part of the map — that our Cloudflare account can see for up to 7 days.${squaresKept ? ` ${ROUTING_SQUARES_KEPT}` : ''} We don’t use it or share it.`}
                </li>
              ) : null}
            </ul>
            <p className="oyl-muted tw:mt-xs">
              When it is off, the app asks {host} for nothing and draws your route on a plain
              background.
            </p>
          </KeptVisible>
        </>
      )}
    </section>
  );
}

/** What the Maps group is handed. */
export type MapsGroupProps = Pick<
  SettingsViewProps,
  'announcements' | 'basemap' | 'terrain' | 'routingGraph'
>;

/** Settings → Maps: the map-tile switch, and what it sends. */
export function MapsGroup({
  announcements,
  basemap,
  terrain,
  routingGraph,
}: MapsGroupProps): JSX.Element {
  return (
    <MapTilesPanel
      storage={announcements === undefined ? deviceStorage() : announcements}
      basemap={basemap}
      terrain={terrain}
      routingGraph={routingGraph}
    />
  );
}
