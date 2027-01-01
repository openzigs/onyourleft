// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  ACTIVITY_DETAIL_ROUTE,
  ALL_ROUTES,
  coursesRouteFor,
  CREDITS_ROUTE,
  gameDeliveryFromHash,
  gamePlayFromHash,
  gameRouteFromHash,
  hrefFor,
  hrefForGamePlay,
  hrefForGameRoute,
  hrefForActivity,
  hrefForFileJob,
  hrefForInstanceSection,
  hrefForModerationSection,
  hrefForSelection,
  hrefForSettingsGroup,
  navGroupOf,
  matchHash,
  matchHashAmong,
  MAXIMUM_SUMMARY_CHARACTERS,
  MODERATION_SECTIONS,
  moderationSectionFromQuery,
  normaliseHash,
  NOT_FOUND_ROUTE,
  routeById,
  routeForHash,
  ROUTES,
  routesInGroup,
} from './routes';
import { SELECTIONS } from '../testing/populated-shell';
import { SETTINGS_GROUP_IDS } from '../views/settings/group-ids';
import { FILE_JOB_IDS } from '../transfer/file-jobs';
import { INSTANCE_SECTION_IDS } from '../views/instance-sections';
import { sentencesOf } from '../testing/route-sentences';

describe('normaliseHash', () => {
  it.each([
    ['', '/'],
    ['#', '/'],
    ['#/', '/'],
    ['#/activities', '/activities'],
    ['/activities', '/activities'],
    ['#/activities/', '/activities'],
    ['#/activities?from=nav', '/activities'],
    ['#/activities#section', '/activities'],
  ])('%s → %s', (hash, expected) => {
    expect(normaliseHash(hash)).toBe(expected);
  });
});

describe('routeForHash', () => {
  it('resolves an empty hash to the home screen, which is the first thing anyone sees — #428', () => {
    // ⚠️ It was the Ride screen until #428, and a reviewer who remembers this
    // test saying so is reading the old file.
    expect(routeForHash('').id).toBe('home');
    expect(routeForHash('#/ride').id).toBe('ride');
  });

  it.each(ROUTES)('round-trips $id through its own href', (route) => {
    expect(routeForHash(hrefFor(route))).toEqual(route);
  });

  it('is total — an unknown fragment is a real page, not undefined', () => {
    // A router that can return nothing renders a blank document on a typo, and
    // a blank document has no navigation to get out of.
    expect(routeForHash('#/nope')).toEqual(NOT_FOUND_ROUTE);
    expect(routeForHash('#oyl-main')).toEqual(NOT_FOUND_ROUTE);
  });
});

describe('matchHash — the route parameter #50 introduced', () => {
  it('opens a ride from its own link, and hands back the id', () => {
    const match = matchHash(hrefForActivity('ride-7'));
    expect(match.route).toEqual(ACTIVITY_DETAIL_ROUTE);
    expect(match.parameter).toBe('ride-7');
  });

  it('keeps the list route and the detail route apart', () => {
    // Both begin `/activities`. A matcher comparing prefixes rather than
    // segments would send the list to the detail view with no id.
    expect(matchHash('#/activities').route.id).toBe('activities');
    expect(matchHash('#/activities').parameter).toBeUndefined();
    expect(matchHash('#/activities/ride-7').route.id).toBe('activity-detail');
  });

  it('treats a trailing slash as the list rather than as a ride with no id', () => {
    // `#/activities/` normalises to `/activities`, so this lands on the list.
    // The alternative — an empty parameter reaching the detail view — renders a
    // "no such ride" page for a link that is really just untidy.
    expect(matchHash('#/activities/').route.id).toBe('activities');
  });

  it('round-trips an id that needs encoding', () => {
    // A UUID needs none of this, but an id from an imported file might carry a
    // slash, a hash or a space. The encoding and the decoding are one pair and
    // neither is spelled out anywhere else.
    for (const id of ['a/b', 'a#b', 'a b', 'a%b', 'ünïcode']) {
      expect(matchHash(hrefForActivity(id)).parameter).toBe(id);
    }
  });

  it('does not let a slash in an id invent a route', () => {
    // The failure the encoding prevents: an unencoded `a/b` would make
    // `#/activities/a/b`, which is four segments and matches nothing.
    expect(matchHash(hrefForActivity('a/b')).route.id).toBe('activity-detail');
  });

  it('falls through to the not-found page on an undecodable parameter', () => {
    // A lone `%` is reachable by typing in the address bar, and
    // `decodeURIComponent` throws on it. Letting that escape would replace the
    // whole app with an unhandled exception.
    expect(matchHash('#/activities/%').route).toEqual(NOT_FOUND_ROUTE);
    expect(() => matchHash('#/activities/%E0%A4%A')).not.toThrow();
  });

  it('does not match the not-found route by its own path', () => {
    // `/not-found` reaches the not-found page because it matches nothing, not
    // because it matched an entry — so the page is reachable by accident and
    // never by a link.
    expect(matchHash('#/not-found').route).toEqual(NOT_FOUND_ROUTE);
    expect(ROUTES.map((route) => route.id)).not.toContain('activity-detail');
  });
});

describe('a selection in the URL — #670', () => {
  it('matches a selection to the list route, with the id as its parameter', () => {
    expect(matchHash('#/activities/selected/ride-7')).toEqual({
      route: routeById('activities'),
      parameter: 'ride-7',
    });
    expect(matchHash('#/workouts/selected/w-1').route.id).toBe('workouts');
    expect(matchHash('#/routes/selected/r-1').route.id).toBe('routes');
  });

  it('keeps a ride’s own full page where every existing link points', () => {
    expect(matchHash(hrefForActivity('ride-7'))).toEqual({
      route: ACTIVITY_DETAIL_ROUTE,
      parameter: 'ride-7',
    });
  });

  it('round-trips an id that needs encoding', () => {
    const id = 'a/b #c d%';
    const hash = hrefForSelection(routeById('routes'), id);
    expect(hash).toBe('#/routes/selected/a%2Fb%20%23c%20d%25');
    expect(matchHash(hash)).toEqual({ route: routeById('routes'), parameter: id });
  });

  it('still opens the route builder, whose literal path is a sibling', () => {
    expect(matchHash('#/routes/new').route.id).toBe('route-builder');
  });

  it('gives a route with no selection its own list link rather than a broken one', () => {
    expect(hrefForSelection(routeById('about'), 'x')).toBe('#/about');
  });
});

describe('the more literal pattern wins, whatever the order — #670', () => {
  // The notes on the route builder and the segment route promised this and the
  // loop returned the first match. A parameter placed before a literal of the
  // same shape captured the literal.
  const literal = { ...routeById('route-builder') };
  const parameter = {
    ...routeById('route-builder'),
    id: 'routes' as const,
    path: '/routes/:route',
  };

  it.each([
    ['literal first', [literal, parameter]],
    ['parameter first', [parameter, literal]],
  ])('%s', (_order, table) => {
    expect(matchHashAmong(table, '#/routes/new').route).toBe(literal);
    expect(matchHashAmong(table, '#/routes/r-1')).toEqual({ route: parameter, parameter: 'r-1' });
  });
});

describe('hrefFor with a parameter', () => {
  it('substitutes the segment rather than appending to the path', () => {
    expect(hrefForActivity('ride-7')).toBe('#/activities/ride-7');
  });

  it('leaves the placeholder alone when no parameter is given', () => {
    // Which is what the accessibility suite navigates to when it walks
    // `ALL_ROUTES`. It has to be a page rather than a crash.
    expect(hrefFor(ACTIVITY_DETAIL_ROUTE)).toBe('#/activities/:activity');
    expect(matchHash(hrefFor(ACTIVITY_DETAIL_ROUTE)).route).toEqual(ACTIVITY_DETAIL_ROUTE);
  });

  it('ignores a parameter given to a route that has no placeholder', () => {
    expect(hrefFor(routeById('about'), 'ignored')).toBe('#/about');
  });
});

describe('the trainer game with a route chosen — #1010', () => {
  it('is still the game route, and reads back the id it was given', () => {
    for (const id of ['hill', 'a/b c#d?e&f=g', '%']) {
      const href = hrefForGameRoute(id);
      expect(routeForHash(href).id).toBe('game');
      expect(gameRouteFromHash(href)).toBe(id);
    }
  });

  it('is no choice with no query, an empty value, or another key', () => {
    expect(gameRouteFromHash('#/game')).toBeUndefined();
    expect(gameRouteFromHash('#/game?route=')).toBeUndefined();
    expect(gameRouteFromHash('#/game?other=x')).toBeUndefined();
    expect(gameRouteFromHash('')).toBeUndefined();
  });

  it('reads a lone % as itself rather than throwing', () => {
    expect(gameRouteFromHash('#/game?route=%')).toBe('%');
  });
});

describe('the trainer game’s developer route for a Delivery round — #1816', () => {
  it('is still the game route, and asks for a round only with delivery=on', () => {
    expect(routeForHash('#/game?delivery=on').id).toBe('game');
    expect(gameDeliveryFromHash('#/game?delivery=on')).toBe(true);
    expect(gameDeliveryFromHash('#/game?route=hill&delivery=on')).toBe(true);
  });

  it('asks for none with no query, another value, or another key', () => {
    expect(gameDeliveryFromHash('#/game')).toBe(false);
    expect(gameDeliveryFromHash('#/game?delivery=')).toBe(false);
    expect(gameDeliveryFromHash('#/game?delivery=yes')).toBe(false);
    expect(gameDeliveryFromHash('#/game?route=on')).toBe(false);
    expect(gameDeliveryFromHash('')).toBe(false);
  });
});

describe('a game switched on from the Games tab — #2292', () => {
  it('is still the game route, and reads back the route and the game it was given', () => {
    for (const mode of ['delivery', 'lap-race'] as const) {
      const href = hrefForGamePlay(mode, 'route/with a slash');
      expect(routeForHash(href).id).toBe('game');
      expect(gameRouteFromHash(href)).toBe('route/with a slash');
      expect(gamePlayFromHash(href)).toBe(mode);
    }
  });

  it('switches nothing on with no query, another value, or another key', () => {
    expect(gamePlayFromHash('#/game')).toBeUndefined();
    expect(gamePlayFromHash('#/game?route=x')).toBeUndefined();
    expect(gamePlayFromHash('#/game?play=')).toBeUndefined();
    expect(gamePlayFromHash('#/game?play=golf')).toBeUndefined();
    expect(gamePlayFromHash('#/game?route=delivery')).toBeUndefined();
    expect(gamePlayFromHash('')).toBeUndefined();
  });

  it('is never the developer route, which is read at the press whatever the switch says', () => {
    expect(gameDeliveryFromHash(hrefForGamePlay('delivery', 'x'))).toBe(false);
  });

  it('puts the setup a course opened under Games, and nothing else that names a game', () => {
    expect(navGroupOf(matchHash(hrefForGamePlay('lap-race', 'x')))).toBe('games');
    expect(navGroupOf(matchHash(hrefForGamePlay('delivery', 'x')))).toBe('games');
    // An ordinary ride's setup, and one asking for no game we have, stay Ride's.
    expect(navGroupOf(matchHash(hrefForGameRoute('x')))).toBe('ride');
    expect(navGroupOf(matchHash('#/game?route=x&play=golf'))).toBe('ride');
    // `play=` is the trainer game's query and no other page's.
    expect(navGroupOf(matchHash('#/routes?play=delivery'))).toBe('routes');
  });

  it('gives Games a tab of one page, and each game a course picker under it', () => {
    expect(routesInGroup('games').map((route) => route.id)).toEqual(['games']);
    expect(routeForHash('#/games/delivery')).toEqual(coursesRouteFor('delivery'));
    expect(routeForHash('#/games/lap-race')).toEqual(coursesRouteFor('lap-race'));
    expect(coursesRouteFor('delivery').group).toBe('games');
    expect(coursesRouteFor('lap-race').group).toBe('games');
    expect(routeForHash('#/games/golf').id).toBe('not-found');
  });
});

describe('routeById', () => {
  it.each(ALL_ROUTES)('finds $id', (route) => {
    expect(routeById(route.id)).toEqual(route);
  });
});

describe('the table itself', () => {
  it('gives every route a distinct path and a distinct title', () => {
    expect(new Set(ALL_ROUTES.map((route) => route.path)).size).toBe(ALL_ROUTES.length);
    expect(new Set(ALL_ROUTES.map((route) => route.title)).size).toBe(ALL_ROUTES.length);
  });

  it('gives every route a summary, so no view is a bare heading', () => {
    for (const route of ALL_ROUTES) {
      // #5132: the shortest is a planned ride's, *On your server*, as ADR 0128 D-13 has it.
      expect(route.summary.length, `${route.id} has no summary`).toBeGreaterThanOrEqual(14);
    }
  });

  // #993: the owner's ruling of 2026-10-02 — "one line is the right amount".
  // The browser gate holds the LINE (`controls-first.browser.spec.ts`); this
  // holds the sentence, in the fast suite, with the words in front of you.
  it('gives every route ONE sentence under its title, short enough for one line — #993', () => {
    for (const route of ALL_ROUTES) {
      expect(sentencesOf(route.summary), `${route.id}: ${route.summary}`).toHaveLength(1);
      expect(
        route.summary.length,
        `${route.id}: “${route.summary}” is longer than one line`,
      ).toBeLessThanOrEqual(MAXIMUM_SUMMARY_CHARACTERS);
    }
  });

  it('promises of no route that everything stays on this device — #1244’s review', () => {
    // The Ride screen's note said exactly that, and stopped being true of it
    // when a rider could switch on re-plans a few lines above. A note is a
    // privacy statement kept on the screen: none may say more than holds in
    // every state of its screen.
    const ride = ALL_ROUTES.find((route) => route.id === 'ride');
    expect(ride?.notes).toStrictEqual([
      'Recorded on this device. Nothing is sent unless you switched that on.',
    ]);
    for (const route of ALL_ROUTES) {
      for (const note of route.notes ?? []) {
        expect(note, `${route.id}: “${note}”`).not.toMatch(
          /everything (here )?stays on this device/i,
        );
      }
    }
  });

  it('gives a route’s help and notes something to say, and never the same sentence twice — #993', () => {
    for (const route of ALL_ROUTES) {
      for (const list of [route.help, route.notes]) {
        if (list === undefined) continue;
        expect(list.length, `${route.id} declares an empty list`).toBeGreaterThan(0);
        for (const paragraph of list) {
          expect(paragraph.trim(), `${route.id} has a blank paragraph`).not.toBe('');
        }
      }
      const helpSentences = (route.help ?? []).flatMap(sentencesOf);
      for (const note of route.notes ?? []) {
        for (const sentence of sentencesOf(note)) {
          // A note is kept on the screen; the same words in the help would be
          // a second copy one press away, which says it is optional.
          expect(helpSentences, `${route.id}: “${sentence}” is a note and help`).not.toContain(
            sentence,
          );
          expect(route.summary).not.toContain(sentence);
        }
      }
    }
  });

  it('keeps the parameterised detail route out of the navigation', () => {
    // There is no such thing as "the" activity, so there is nothing for a
    // navigation entry to point at — and an entry reading `#/activities/:activity`
    // in the header would be a link to a page about a ride called ":activity".
    expect(ROUTES).not.toContain(ACTIVITY_DETAIL_ROUTE);
    expect(ALL_ROUTES).toContain(ACTIVITY_DETAIL_ROUTE);
  });

  it('keeps the credits route reachable but out of the navigation', () => {
    // ⚠️ **The reachable half is a licence requirement**, not a preference:
    // ADR 0023 D-3 puts the attribution inside the app because CC BY 4.0
    // §3(a)(2) judges "a reasonable manner" by the medium, and the medium is an
    // APK. It is out of the header because it hangs off the About page, where
    // the licence statement already is — and it is in `ALL_ROUTES` so the
    // accessibility suite audits it with nobody editing a test.
    //
    // The `routeById` half is what stops the About page's own assertion going
    // vacuous: `routeById` falls back to the not-found route, so a test that
    // compares one `hrefFor(routeById('credits'))` against another would pass
    // just as happily after this entry had been deleted.
    expect(ROUTES).not.toContain(CREDITS_ROUTE);
    expect(ALL_ROUTES).toContain(CREDITS_ROUTE);
    expect(routeById('credits')).toEqual(CREDITS_ROUTE);
    expect(matchHash('#/about/credits').route).toEqual(CREDITS_ROUTE);
  });

  it('keeps the not-found route out of the navigation', () => {
    // It has no link to it by design; including it would put a permanent "Not
    // found" entry in the header.
    expect(ROUTES.map((route) => route.id)).not.toContain('not-found');
    expect(ALL_ROUTES).toContain(NOT_FOUND_ROUTE);
  });
});

describe('which routes are read and which are operated (#422)', () => {
  it('drops the reading measure for the Ride screen and for nothing else', () => {
    // ⚠️ Both directions. `--oyl-measure` hid `WorkoutPanel` below the fold on
    // a landscape tablet, which is why the Ride screen escapes it — and it is
    // correct for every other route here, which is why nothing else does. A
    // second `instruments` route is a decision, and this is where it is seen.
    const operated = ALL_ROUTES.filter((route) => route.layout === 'instruments');

    expect(operated.map((route) => route.id)).toEqual(['ride']);
    expect(ALL_ROUTES.length - operated.length).toBeGreaterThan(10);
  });

  it('gives every route one of the five, so the shell never writes a class naming no rule', () => {
    for (const route of ALL_ROUTES) {
      expect(['prose', 'instruments', 'dashboard', 'list-detail', 'sections'], route.id).toContain(
        route.layout,
      );
    }
  });

  it('lays out the screens of sections in columns, and nothing else — #1014, #2067', () => {
    // Epic #935 Phase 2: the screens #1014 names. Home, the game picker and
    // Ride have their own layouts and issues; the list–detail screens' detail
    // panes are columned by their pane's own container query instead. #2067
    // added the single-column screens whose content makes sections; the
    // side camera, moderation, a segment and not-found keep the measure, and
    // `sections.browser.spec.ts` §"#2067" says why for each.
    expect(
      ALL_ROUTES.filter((route) => route.layout === 'sections')
        .map((route) => route.id)
        .sort(),
    ).toEqual([
      'about',
      'activity-detail',
      'analysis',
      'camera',
      'credits',
      'delivery-courses',
      'devices',
      'games',
      'lap-race-courses',
      'more',
      'route-builder',
      'segments',
    ]);
  });

  it('lays out Activities, Workouts, Routes, Files, Settings and Instance as a list beside its detail, and nothing else — #670, #3642, #3648, #3650', () => {
    expect(
      ALL_ROUTES.filter((route) => route.layout === 'list-detail').map((route) => route.id),
    ).toEqual(['workouts', 'activities', 'routes', 'transfer', 'settings', 'instance']);
  });

  it('gives a list–detail route a selection path, and no other route one — #670', () => {
    for (const route of ALL_ROUTES) {
      if (route.layout === 'list-detail') {
        expect(route.selection, route.id).toMatch(new RegExp(`^${route.path}/selected/:[a-z]+$`));
        expect(
          SELECTIONS[route.id],
          `${route.id}: populated-shell names no item to select`,
        ).toBeDefined();
      } else {
        expect(route.selection, route.id).toBeUndefined();
      }
    }
  });

  it('lays out the home screen and the planned rides as cards, and nothing else — #428, #5132', () => {
    expect(ALL_ROUTES.filter((route) => route.layout === 'dashboard').map((r) => r.id)).toEqual([
      'home',
      'upcoming',
      'upcoming-event',
    ]);
  });
});

describe("Settings' note does not claim nothing is sent — #1333", () => {
  it('says each sending setting says so', () => {
    expect(routeById('settings').notes ?? []).toEqual([
      'Each setting that sends something says so beside it, and nothing here changes what a ride recorded.',
    ]);
  });

  // Its own test (PR #1334's review): a later rewording of the sentence pinned
  // above must not take the guard on the old claim with it.
  it('never says that nothing here is sent anywhere, however it is reworded', () => {
    const said = [routeById('settings').summary, ...(routeById('settings').notes ?? [])].join(' ');
    expect(said).not.toMatch(/nothing( here)? is sent/i);
  });
});

describe('Settings’ groups are selections of the Settings route — #3642', () => {
  it('links each group to its own address on the same route, which reads the group back', () => {
    for (const group of SETTINGS_GROUP_IDS) {
      const href = hrefForSettingsGroup(group);
      expect(href).toBe(`#/settings/selected/${group}`);
      const match = matchHash(href);
      expect(match.route.id, group).toBe('settings');
      expect(match.parameter, group).toBe(group);
    }
  });

  it('leaves the Instance screens their own routes, matched before a group', () => {
    expect(matchHash('#/settings/instance').route.id).toBe('instance');
    expect(matchHash('#/settings/instance/moderation').route.id).toBe('moderation');
    expect(matchHash('#/settings/instance/operate').route.id).toBe('operate');
    // A group named "instance" is a selection of Settings, which says there is none.
    const selected = matchHash('#/settings/selected/instance');
    expect(selected.route.id).toBe('settings');
    expect(selected.parameter).toBe('instance');
  });
});

describe('the connected Instance screen’s sections are selections of the Instance route — #3650', () => {
  it('links each section to its own address on the same route, which reads the section back', () => {
    for (const section of INSTANCE_SECTION_IDS) {
      const href = hrefForInstanceSection(section);
      expect(href).toBe(`#/settings/instance/selected/${section}`);
      const match = matchHash(href);
      expect(match.route.id, section).toBe('instance');
      expect(match.parameter, section).toBe(section);
    }
  });

  it('leaves the list at its own address, with no section chosen', () => {
    const match = matchHash('#/settings/instance');
    expect(match.route.id).toBe('instance');
    expect(match.parameter).toBeUndefined();
  });

  it('leaves Moderation and Operate their own routes beside the sections', () => {
    for (const [hash, id] of [
      ['#/settings/instance/moderation', 'moderation'],
      ['#/settings/instance/operate', 'operate'],
    ] as const) {
      const match = matchHash(hash);
      expect(match.route.id, hash).toBe(id);
      expect(match.parameter, hash).toBeUndefined();
    }
  });

  it('reads a section named "moderation" as a section of Instance, which says there is none', () => {
    expect(matchHash('#/settings/instance/selected/moderation')).toMatchObject({
      route: { id: 'instance' },
      parameter: 'moderation',
    });
  });
});

describe('Files’ jobs are selections of the Files route — #3648', () => {
  it('links each job to its own address on the same route, which reads the job back', () => {
    for (const job of FILE_JOB_IDS) {
      const href = hrefForFileJob(job);
      expect(href).toBe(`#/transfer/selected/${job}`);
      const match = matchHash(href);
      expect(match.route.id, job).toBe('transfer');
      expect(match.parameter, job).toBe(job);
    }
    expect(matchHash('#/transfer/selected/erase')).toMatchObject({
      route: { id: 'transfer' },
      parameter: 'erase',
    });
  });

  it('leaves the list at its own address, with no job chosen', () => {
    const match = matchHash('#/transfer');
    expect(match.route.id).toBe('transfer');
    expect(match.parameter).toBeUndefined();
  });
});

describe('the Moderation screen opened at a section — #2605', () => {
  it('is still the Moderation route, and reads back the section it was given', () => {
    for (const section of MODERATION_SECTIONS) {
      const href = hrefForModerationSection(section);
      expect(href).toBe(`#/settings/instance/moderation?section=${section}`);
      const match = matchHash(href);
      expect(match.route.id).toBe('moderation');
      expect(moderationSectionFromQuery(match.query)).toBe(section);
    }
  });

  it('is no section with no query, an unknown one, or another key', () => {
    expect(moderationSectionFromQuery(matchHash('#/settings/instance/moderation').query)).toBe(
      undefined,
    );
    for (const hash of [
      '#/settings/instance/moderation?section=log',
      '#/settings/instance/moderation?section=',
      '#/settings/instance/moderation?other=approvals',
      '#/settings/instance/moderation?section=%',
    ]) {
      expect(moderationSectionFromQuery(matchHash(hash).query)).toBeUndefined();
    }
  });

  it('carries the query on Moderation and not on Operate beside it', () => {
    expect(matchHash('#/settings/instance/operate?section=approvals').query).toBeUndefined();
  });
});
