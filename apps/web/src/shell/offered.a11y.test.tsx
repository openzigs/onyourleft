// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #1780: the iOS app's screens without its hidden features, audited.
 *
 * `a11y/routes.a11y.test.tsx` renders every route as a browser does, where
 * nothing is hidden, so the page that says *not in the iOS app yet* is in no
 * audit there, and nor is any screen as iOS narrows it. This renders them
 * through the real shell under a fake `Capacitor` global, read by the same
 * `support/capacitor.ts` functions `main.tsx` reads it with, and runs the same
 * rules. The filename carries `.a11y.test.`, which is what `test:a11y` selects
 * on, so a violation fails the build.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { auditAccessibility, formatViolations, type AccessibilityViolation } from '../a11y/audit';
import { isNativeShell, platformCapacitor, shellKind } from '../support/capacitor';
import { openRoute } from '../testing/hierarchy-walk';
import type { Mounted } from '../testing/mount';

import { NOT_ON_IOS_YET_TEXT } from './offered';
import { routeById, type RouteId } from './routes';

import './lazy/ride';
import './lazy/games';
import './lazy/history';
import './lazy/routes';
import './lazy/more';

let mounted: Mounted | undefined;

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  globalThis.location.hash = '';
});

const HIDDEN: readonly RouteId[] = [
  'camera',
  'side-camera',
  'instance',
  'moderation',
  'operate',
  // #5132: a planned group ride is on an instance.
  'upcoming',
  'upcoming-event',
];

/** The screens iOS draws with a section or a link left out. */
const NARROWED: readonly RouteId[] = [
  'more',
  'settings',
  'about',
  'activity-detail',
  'game',
  'route-builder',
  'not-found',
];

/** Open a route over the populated fixture as one shell. */
async function openAs(id: RouteId, platform: 'ios' | 'android'): Promise<void> {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => platform });
  const capacitor = platformCapacitor();
  mounted = await openRoute(routeById(id), true, undefined, {
    nativeShell: isNativeShell(capacitor),
    shellKind: shellKind(capacitor),
  });
}

/** Open, audit, and close again. */
async function audited(
  id: RouteId,
  platform: 'ios' | 'android',
): Promise<AccessibilityViolation[]> {
  await openAs(id, platform);
  const violations = auditAccessibility(document);
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  return violations;
}

/** A violation by its rule and its element's opening tag: React's generated ids differ between renders. */
const key = (violation: AccessibilityViolation): string =>
  `${violation.rule} ${violation.html.slice(0, violation.html.indexOf('>') + 1)}`;

describe('#1780 — a hidden route on iOS, opened by its address', () => {
  for (const id of HIDDEN) {
    it(`${id} says so, with no violation`, async () => {
      await openAs(id, 'ios');
      expect(document.querySelector('main')?.textContent).toContain(NOT_ON_IOS_YET_TEXT);
      const violations = auditAccessibility(document);
      expect(violations, formatViolations(violations)).toEqual([]);
    });
  }
});

/**
 * A screen iOS draws with less on it adds no violation that the same screen
 * does not have on Android. Compared with Android rather than held to none,
 * because the populated fixture's Settings has two unnamed forms on every
 * platform (#3623), which is not this change's to fix.
 */
describe('#1780 — a screen iOS narrows adds no violation Android does not have', () => {
  for (const id of NARROWED) {
    it(id, async () => {
      const android = new Set((await audited(id, 'android')).map(key));
      const added = (await audited(id, 'ios')).filter((violation) => !android.has(key(violation)));
      expect(added, formatViolations(added)).toEqual([]);
    });
  }
});
