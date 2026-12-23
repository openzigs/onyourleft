// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The room panel's two ways to Settings go to the group that holds what they
 * name — #3642: "Connect this device to one in Settings" to Server and
 * storage, where the Instance line is, and "Set your weight in Settings" to
 * You, where the weight box is. Each is pressed where the panel draws it, and
 * the address it leaves is opened in the shell.
 */

import { afterEach, describe, expect, it } from 'vitest';

import type { RoomsPort } from '../net/rooms-port';
import { mount, type Mounted } from '../testing/mount';
import { pressSettingsLink } from '../testing/settings-link';
import { RoomPanel, type RoomPanelProps } from './RoomPanel';
import { northProfile } from './rooms-testing';

import '../shell/lazy/more';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

const ROOMS: RoomsPort = {
  create: () => Promise.resolve({ kind: 'unreachable' }),
  join: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
  listPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-public-rooms' }),
  joinPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
  start: () => Promise.resolve({ kind: 'started' }),
  results: () => Promise.resolve({ kind: 'result', rows: [] }),
  blockRider: () => Promise.resolve({ kind: 'unreachable' as const }),
  noticePage: () => undefined,
};

function panel(overrides: Partial<RoomPanelProps>): RoomPanelProps {
  return {
    rooms: ROOMS,
    routes: [{ id: 'r', name: 'Up the hill', profile: northProfile(1_000) }],
    weightDeclared: true,
    position: 'hoods',
    entered: undefined,
    onEnter: () => undefined,
    onRide: () => undefined,
    draftStrength: 100,
    onDraftStrength: () => undefined,
    ...overrides,
  };
}

function link(text: string): HTMLAnchorElement | undefined {
  return [...document.querySelectorAll<HTMLAnchorElement>('a')].find(
    (each) => each.textContent === text,
  );
}

describe('the room panel’s ways to Settings — #3642', () => {
  it('sends a device with no instance to Server and storage', async () => {
    mounted = await mount(<RoomPanel {...panel({ rooms: undefined })} />);
    const connect = link('Connect this device to one in Settings');
    expect(connect?.getAttribute('href')).toBe('#/settings/selected/server-and-storage');
    expect(await pressSettingsLink(connect)).toBe('Server and storage');
  });

  it('sends a rider with no weight to You', async () => {
    mounted = await mount(<RoomPanel {...panel({ weightDeclared: false })} />);
    const weight = link('Set your weight in Settings');
    expect(weight?.getAttribute('href')).toBe('#/settings/selected/you');
    expect(await pressSettingsLink(weight)).toBe('You');
  });
});
