// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3090: a junction choice made while a pressed U-turn's half-turn or merge
 * is drawn keeps them, on the new view.
 *
 * `u-turn-press.test.tsx` rides the real game screen through such a choice
 * early in a ride, where the choice leaves the view's origin and frame where
 * they were. Past the first kilometre a choice also trims the road behind
 * (`RollingRoute.choose` settles the route, which trims to
 * `ROLLING_BEHIND_METRES` behind the rider), so the new view counts its
 * distances from another sample and, with no ride frame, draws about another
 * first point. Here the road is ridden as `GameView`'s frames ride it
 * (follow, then the drawn path), far enough for that, and the drawn path is
 * read where the drawn rider stands on the frames either side of the choice.
 */

import { RollingRoute, type RollingEdge } from '@onyourleft/domain';
import { gridGraph, roughGround } from '@onyourleft/domain/rolling-testing';
import { describe, expect, it } from 'vitest';

import { drawnLineAt, type DrawnLine } from '../drawn-line';
import { corridorOrigin } from '../terrain';
import { reframing } from './line-ease';
import { OpenWorldRoad } from './road';

/** `u-turn-press.test.tsx`'s grid, ridden east along row 3, the major road. */
const COLUMNS = [0, 180, 410, 600, 870, 1_050, 1_330, 1_520, 1_790, 2_000, 2_260, 2_450];
const ROWS = [0, 230, 400, 650, 820, 1_090, 1_280, 1_510];

/** Where the U-turn is pressed: 50 m past the junction at 1 050 m. */
const PRESS_AT_METRES = 1_100;

/** The frame step, metres: a 30 fps frame at about 7 m/s. */
const STEP_METRES = 0.25;

function gridRoad(): OpenWorldRoad {
  const { graph, edges } = gridGraph(COLUMNS, ROWS, roughGround, 3);
  return new OpenWorldRoad(
    new RollingRoute(graph, edges.find((edge) => edge.id === 'h0,3') as RollingEdge),
  );
}

/** One frame: the road followed, then the path drawn, as `GameView`'s loop does. */
function frame(road: OpenWorldRoad, rider: number): DrawnLine {
  road.follow(rider);
  return road.drawnPath(rider);
}

describe('a junction choice on a pressed U-turn’s half-turn — #3090', () => {
  it.each([12, 20])(
    'made %i m past the press: the half-turn stays, and the drawn rider where it was',
    (afterMetres) => {
      const road = gridRoad();
      for (let at = 0; at < PRESS_AT_METRES; at += 5) frame(road, at);
      frame(road, PRESS_AT_METRES);
      road.route.uTurn(PRESS_AT_METRES);
      const chooseAt = PRESS_AT_METRES + afterMetres;
      let at = PRESS_AT_METRES;
      let last = frame(road, at);
      while (at + STEP_METRES <= chooseAt) {
        at += STEP_METRES;
        last = frame(road, at);
      }
      // Control: the half-turn is drawn on the frame before the choice.
      expect(last.pressed).toBeDefined();
      const before = road.view;
      // The first junction on the road back that is past the lock and in the
      // prompt's reach: the one at 870 m, about 230 m back.
      const junction = road.route
        .junctionsAfter(at)
        .find((each) => each.distance - at > 100 && each.distance - at <= 250);
      if (junction === undefined) throw new Error('no junction to choose');
      const other = junction.ways.find((way) => way.edge.id !== junction.taken);
      if (other === undefined) throw new Error('no other way');
      expect(road.route.choose(junction.distance, other.edge.id, at)).toBe('swapped');
      const next = frame(road, at);
      // Control: the choice made a new view, counted from another sample and
      // drawn about another first point.
      expect(road.view.profile).not.toBe(before.profile);
      expect(road.view.origin).not.toBe(before.origin);
      expect(corridorOrigin(road.view.profile)).not.toStrictEqual(corridorOrigin(before.profile));
      expect(next.pressed).toBeDefined();
      // Where the drawn rider stood before the choice, in the new view's frame,
      // is where they stand after it.
      const { shift, scaleX } = reframing(
        corridorOrigin(before.profile),
        corridorOrigin(road.view.profile),
      );
      const was = drawnLineAt(last, at - before.origin);
      const is = drawnLineAt(next, at - road.view.origin);
      expect(Math.hypot(is.x - (was.x * scaleX + shift.x), is.z - (was.z + shift.z))).toBeLessThan(
        0.01,
      );
    },
  );
});
