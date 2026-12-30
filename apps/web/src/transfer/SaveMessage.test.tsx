// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A text saved by pressing its name — #5068. The rider's own data from
 * `views/StatementsPanel.tsx` and the moderator's record from
 * `views/ModerationView.tsx`, whose tests read the browser's link.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { appShell, scriptedAppFiles } from '../testing/app-files';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';

import { SaveText } from './SaveMessage';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  Reflect.deleteProperty(globalThis, 'Capacitor');
});

describe('a text saved in an app', () => {
  it.each([
    ['choose', 'The file was saved in the folder you chose.', ['{"a":1}']],
    ['leave', 'The file was not saved.', []],
    ['fail', 'The file was not saved. This device could not write it.', []],
  ] as const)('is called saved only when it was: %s', async (how, said, files) => {
    const app = scriptedAppFiles(() => how);
    mounted = await mount(
      <SaveText text='{"a":1}' fileName="copy.json" label="Save the copy" saver={app.saver} />,
    );
    const button = mounted.container.querySelector('button');
    if (button === null) throw new Error('no button');
    await activateWithKeyboard(button);
    await settle();
    await settle();
    expect(mounted.container.textContent).toContain(said);
    expect(app.saved.map((each) => new TextDecoder().decode(each.bytes))).toStrictEqual(files);
  });

  it('draws no download link there, with the app’s own shell read from the page', async () => {
    Reflect.set(globalThis, 'Capacitor', appShell('ios'));
    mounted = await mount(<SaveText text="{}" fileName="copy.json" label="Save the copy" />);
    expect(mounted.container.querySelector('a')).toBeNull();
    expect(mounted.container.querySelector('button')?.textContent).toBe('Save the copy');
  });
});
