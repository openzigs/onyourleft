// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The Connect screen (#777, #778, #773's device list), over the scripted port
 * in `instance/testing.ts`. `instance/instance-port.test.ts` is where the port
 * itself meets a real instance; this is what the screen does with its answers.
 * The route is audited, over both walk fixtures, by `a11y/routes.a11y.test.tsx`.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, type JSX } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AFTER_REVOKE_TEXT,
  formatDay,
  noticeText,
  REVOKE_MARK_TEXT,
  revokeKeyName,
} from '../instance/account-change-notices';
import {
  ACCOUNT_CHANGES_UNAVAILABLE_TEXT,
  RENAME_REFUSAL_TEXT,
  type InstancePort,
} from '../instance/instance-port';
import { codeWithCard, INSTANCE_KEY_TEXT } from '../instance/instance-pin';
import {
  SCRIPTED_ACCOUNT_CHANGES,
  SCRIPTED_FINGERPRINT,
  scriptedInstance,
  scriptedModeration,
  scriptedOperate,
} from '../instance/testing';
import type { ModerationPort } from '../instance/moderation-port';
import { createOperatePort } from '../instance/operate-port';
import { closeOperateWorlds, operatedWorld } from '../testing/operate-instance-testing';
import { answer, fieldLabelled, pasteCode, saidUnder } from '../testing/connect-flow';
import {
  activateWithKeyboard,
  mount,
  settle,
  submitForm,
  typeInto,
  typeIntoTextArea,
  type Mounted,
} from '../testing/mount';
import { CHANGE_NAME_TEXT } from './InstanceName';
import {
  DISCONNECT_KEEPS_RIDES,
  INSTANCE_BELONGS_TO_ITS_OPERATOR,
  INSTANCE_CONNECTED_KEPT_VISIBLE,
  INSTANCE_KEPT_VISIBLE,
  INSTANCE_RECEIVES_KEPT_VISIBLE,
  INSTANCE_RECEIVES_SUMMARY,
  ONE_RIDER_PER_INSTALL,
  INSTANCE_NO_PORT,
  INSTANCE_RECEIVES,
  INSTANCE_RECEIVES_LEAD,
  InstanceView,
  MODERATE_LINK_TEXT,
  OPERATE_LINK_TEXT,
  RECOVERY_CODES_LEAD,
  TERMS_CHANGED_TEXT,
} from './InstanceView';
import { ACCOUNT_NOTICES_TEXT } from './InstanceDevices';
import { ERASE_ACCOUNT_TEXT } from './EraseAccount';
import { CONNECT_FLOW_TEXT } from './ConnectFlow';
import { CARD_MEANS, INSTANCE_KEY_HEADING } from './InstanceKeys';
import { OWNER_CLAIM_TEXT } from './OwnerClaim';
import { ERASE_REFUSAL_TEXT, type StatementsPort } from '../instance/statements-port';
import type { BlocksPort, HeldBlock } from '../instance/blocks-port';
import { BLOCKS_TEXT } from './BlocksPanel';
import { RECOVERY_CODES_TEXT } from './RecoveryCodes';
import type { SyncPort } from '../instance/sync-port';
import { SYNC_HEADING } from './SyncPanel';
import { HOSTED_PANEL_HEADING } from '../ride-analysis/hosted-consent';
import { scriptedHostedSettings } from '../ride-analysis/hosted-settings-testing';
import { SELECTED_HEADING_ID } from '../shell/ListDetail';
import { answerTwoPanes } from '../testing/panes';
import {
  ALL_INSTANCE_SECTIONS_TEXT,
  INSTANCE_SECTIONS,
  INSTANCE_SECTIONS_LABEL,
  NO_INSTANCE_SECTION_HEADING,
  NO_INSTANCE_SECTION_TEXT,
  UNREAD_ACCOUNT_CHANGES_LINE,
  type InstanceSectionId,
} from './instance-sections';
import { instanceLine } from './MoreView';

const CODE = 'k7mq-x3ra-p9tz-wc4e';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function text(): string {
  return (mounted?.container.textContent ?? '').replace(/\s+/g, ' ');
}

function button(name: string): HTMLButtonElement {
  const found = [...(mounted?.container.querySelectorAll('button') ?? [])].find(
    (each) => each.textContent === name,
  );
  if (found === undefined) throw new Error(`no ${name} button`);
  return found;
}

/** Connect by an address alone: the expert's form, in its disclosure since #2828. */
async function connectAs(address: string, name: string): Promise<void> {
  await typeInto(fieldLabelled<HTMLInputElement>(CONNECT_FLOW_TEXT.addressLabel), address);
  await typeInto(fieldLabelled<HTMLInputElement>(CONNECT_FLOW_TEXT.nameLabel), name);
  const form = mounted?.container.querySelector<HTMLFormElement>(
    `form[aria-label="${CONNECT_FLOW_TEXT.expert}"]`,
  );
  if (form === null || form === undefined) throw new Error('no form');
  await submitForm(form);
  await settle();
}

/**
 * What the instance receives, before sign-in — #2828, then #4015. Its one-line
 * summary is on the screen, kept visible and under no disclosure; the whole
 * list is in the document, in a disclosure whose summary is the lead and which
 * is drawn CLOSED (#4015: the screen opened on a wall of text).
 */
function expectReceivesShown(where: string): void {
  for (const sentence of INSTANCE_KEPT_VISIBLE) expect(text(), where).toContain(sentence);
  const summary = [
    ...(mounted?.container.querySelectorAll('[data-oyl-kept-visible] p') ?? []),
  ].find((each) => each.textContent === INSTANCE_RECEIVES_SUMMARY);
  expect(summary, where).toBeDefined();
  expect(summary?.closest('details'), where).toBeNull();
  const list = mounted?.container.querySelector('details ul');
  expect(list, where).not.toBeNull();
  for (const sentence of INSTANCE_RECEIVES_KEPT_VISIBLE) {
    expect(list?.closest('details')?.textContent?.replace(/\s+/g, ' '), where).toContain(sentence);
  }
  const details = list?.closest('details');
  expect(details?.open, `${where}: the list is folded until the rider opens it`).toBe(false);
  expect(details?.querySelector('summary')?.textContent, where).toBe(INSTANCE_RECEIVES_LEAD);
  // The one line comes before the folded list, so it is read first.
  expect(
    summary !== undefined &&
      details !== null &&
      details !== undefined &&
      (summary.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    where,
  ).toBe(true);
}

describe('the Connect screen — #777, #778', () => {
  it('says it cannot connect where there is no port, and offers no Connect', async () => {
    mounted = await mount(<InstanceView />);
    expect(text()).toContain(INSTANCE_NO_PORT);
    expect(mounted.container.querySelector('button')).toBeNull();
  });

  it('lists what the instance will receive BEFORE sign-in, on the screen at every step, under the controls (#778, #2828)', async () => {
    const line = codeWithCard(`oyl-instance:https://ride.example#${SCRIPTED_FINGERPRINT}`, CODE);
    for (const [where, reach] of [
      ['start', () => Promise.resolve()],
      ['question', () => pasteCode(line)],
      [
        'claim',
        async () => {
          await pasteCode(line);
          await answer('claim');
        },
      ],
      [
        'invite',
        async () => {
          await pasteCode(line);
          await answer('invite');
        },
      ],
      [
        'device',
        async () => {
          await pasteCode(line);
          await answer('device');
        },
      ],
      ['card', () => pasteCode(`oyl-instance:https://ride.example#${SCRIPTED_FINGERPRINT}`)],
    ] as const) {
      const scripted = scriptedInstance();
      mounted = await mount(<InstanceView port={scripted.port} />);
      await settle();
      await reach();
      expectReceivesShown(where);
      // Under every control the step offers (#2828): not between them.
      const receives = mounted.container.querySelector('[data-oyl-kept-visible]')!;
      for (const control of mounted.container.querySelectorAll('button, textarea, input')) {
        expect(
          control.compareDocumentPosition(receives) & Node.DOCUMENT_POSITION_FOLLOWING,
          `${where}: ${control.outerHTML}`,
        ).toBeTruthy();
      }
      // Nothing was asked of the instance but what this device holds.
      expect(scripted.calls, where).toEqual(['current']);
      mounted.unmount();
      mounted = undefined;
    }
  });

  it('draws no claim once a server is connected (#2823)', async () => {
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain('Connected');
    expect(text()).not.toContain(OWNER_CLAIM_TEXT.heading);
    expect(() => button(OWNER_CLAIM_TEXT.claim)).toThrow();
  });

  it('says when the name is sent and kept, and what a rider asks the operator for — #892 review', () => {
    // What `instance-port.test.ts` measures against a real instance: a typed
    // name is sent on every Connect and kept only on the first.
    const said = INSTANCE_RECEIVES.join(' ');
    expect(said).toContain('sent each time you press Connect with a name typed');
    // #2878: and with the owner's sign-in after a claim, never with the claim itself.
    expect(said).toContain('or “Sign in as the owner” after claiming your own server');
    expect(said).toContain('keeps it only if it has not seen this device before');
    expect(said).toContain('earlier names');
    expect(said).toContain('Connecting itself sends no ride, route, position or heart rate');
    expect(said).not.toContain('Nothing else from this version of the app');
    // #906: what the instance holds is deleted from this screen, or by its operator.
    expect(DISCONNECT_KEEPS_RIDES).toContain(
      'delete your account on the instance from this screen',
    );
    expect(DISCONNECT_KEEPS_RIDES).toContain('ask whoever runs the instance');
    expect(DISCONNECT_KEEPS_RIDES).not.toContain('this app cannot remove it');
  });

  it('lists what a private room and a sync send, before Connect (folded since #4015) and kept visible once connected — #778, #1195', async () => {
    // Rooms shipped (#784, #785): a list that ended "nothing else" with no
    // room in it told a rider less than the app sends. Sync's line comes
    // before sync does (#1195 is blocked by #778).
    const room = INSTANCE_RECEIVES.find((line) => line.includes('private room'));
    const sync = INSTANCE_RECEIVES.find((line) => line.includes('Only if you sync'));
    expect(room).toContain('the route of a room you make');
    expect(room).toContain('your power and cadence while you ride in it');
    expect(room).toContain('the weight you declare once as you join');
    expect(sync).toContain('which needs the server’s card');
    expect(sync).toContain('with their positions and heart rate');
    expect(sync).toContain('sealed on this device for the server alone');
    expect(sync).toContain('Nothing is synced until you press Sync now');
    expect(sync).not.toContain('does not offer Sync yet');
    // #1104 (F-3): what a sync also sends since #1100 and #1237.
    expect(sync).toContain('your saved workouts and your workout goals');
    // #1104 (F-3): what the instance receives without a sync.
    const ask = INSTANCE_RECEIVES.find((line) => line.includes('Only if you ask it for one'));
    expect(ask).toContain('a ride’s numbers for a write-up, sealed');
    expect(ask).toContain(
      'your list of words to mask, and your privacy zones: their names, where they are and how large',
    );
    expect(ask).not.toContain('to mask with your privacy zones');
    // #1104 (review): the two other things that go to the instance without a sync.
    expect(ask).toContain('a summary of each block you have ridden, for a re-plan during the ride');
    expect(ask).toContain('the side camera’s pictures');
    // #4015: folded before sign-in, kept visible once connected.
    expect(INSTANCE_CONNECTED_KEPT_VISIBLE).toContain(ask);
    expect(INSTANCE_CONNECTED_KEPT_VISIBLE).toContain(room);
    expect(INSTANCE_CONNECTED_KEPT_VISIBLE).toContain(sync);
    const scripted = scriptedInstance();
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    const list = mounted.container.querySelector('details ul');
    expect(list?.textContent).toContain(room ?? 'no room line');
    expect(list?.textContent).toContain(sync ?? 'no sync line');
    expectReceivesShown('not connected');
  });

  it('says one install holds one rider’s account and there is no account switching, before sign-in and after it (#3744)', async () => {
    expect(ONE_RIDER_PER_INSTALL).toContain('one install, one rider');
    expect(ONE_RIDER_PER_INSTALL).toContain('There is no account switching');
    expect(INSTANCE_CONNECTED_KEPT_VISIBLE).toContain(ONE_RIDER_PER_INSTALL);
    const scripted = scriptedInstance();
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain(ONE_RIDER_PER_INSTALL);
    mounted.unmount();
    scripted.held.connected = true;
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain('Your devices on this instance');
    expect(text()).toContain(ONE_RIDER_PER_INSTALL);
  });

  it('says in one line what connecting sends, and lists it whole once connected — #4015', async () => {
    // Pinned as literals, as `AboutView.test.tsx` pins its claims: a test
    // that rendered the constant could not tell a true line from a false one.
    expect(INSTANCE_RECEIVES_SUMMARY).toContain('Connecting sends this device’s public key');
    // A server that asks you to sign up also gets what the sign-up form takes,
    // so "only" would be false there (ConnectFlow connectWith -> signUpToSend).
    expect(INSTANCE_RECEIVES_SUMMARY).not.toMatch(/\bonly this device/);
    expect(INSTANCE_RECEIVES_SUMMARY).toContain(
      'if the server asks you to sign up, the username, email address, 18-or-over confirmation and health-data consent you give',
    );
    expect(INSTANCE_RECEIVES_SUMMARY).toContain('a name if you type one');
    expect(INSTANCE_RECEIVES_SUMMARY).toContain('your internet address and device type');
    expect(INSTANCE_RECEIVES_SUMMARY).toContain(
      'your rides and anything else go only when you choose to send them',
    );
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    // Connected: a section of its own, open, the line and then the whole list.
    const section = [...mounted.container.querySelectorAll('[data-oyl-kept-visible]')].find(
      (each) => each.querySelector('h2')?.textContent === INSTANCE_RECEIVES_LEAD,
    );
    expect(section).toBeDefined();
    expect(section?.closest('details')).toBeNull();
    const said = (section?.textContent ?? '').replace(/\s+/g, ' ');
    expect(said).toContain(INSTANCE_RECEIVES_SUMMARY);
    for (const sentence of INSTANCE_RECEIVES_KEPT_VISIBLE) expect(said).toContain(sentence);
  });

  it('names the project’s hosted server truthfully beside running your own — #4015', () => {
    // It said only that the project's instance ran on its maintainer's
    // computer at home, behind Cloudflare: false of the hosted beta (#3504).
    // What the privacy policy's "Who you are sending it to" says (#3515).
    const said = INSTANCE_BELONGS_TO_ITS_OPERATOR;
    expect(said).toContain('You can run your own, on a computer of yours.');
    expect(said).toContain('The project runs one too, on a rented server in the United States');
    expect(said).toContain('by invitation only, for adults in the United States');
    expect(said).toContain('the project can read what you sync to it');
    expect(said).toContain('The project’s other server runs on its maintainer’s computer at home');
    expect(said).not.toContain('The project’s own instance runs on its maintainer’s computer');
  });

  it('explains “card” where the word first appears, before sign-in and after — #4015', async () => {
    expect(CARD_MEANS).toContain('A server’s card is a line of text');
    expect(CARD_MEANS).toContain('tells this device which server it is');
    const firstCard = (): number => text().search(/\bcards?\b/i);
    const explained = (): number => text().indexOf(CARD_MEANS);
    const scripted = scriptedInstance();
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(explained()).toBeGreaterThanOrEqual(0);
    expect(firstCard(), 'before sign-in').toBe(explained() + 'A server’s '.length);
    mounted.unmount();
    scripted.held.connected = true;
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain('Your devices on this instance');
    expect(explained()).toBeGreaterThanOrEqual(0);
    expect(firstCard(), 'signed in').toBe(explained() + 'A server’s '.length);
  });

  it('shows the names the instance holds after connecting, not the ones typed', async () => {
    const scripted = scriptedInstance();
    // The instance keeps its own idea of the name: whatever it says is what shows.
    const port: InstancePort = {
      ...scripted.port,
      connect: async (address, name) => {
        const outcome = await scripted.port.connect(address, name);
        scripted.held.displayName = 'Name from the instance';
        return outcome;
      },
    };
    mounted = await mount(<InstanceView port={port} />);
    await settle();
    await connectAs('https://ride.example', 'Anna');
    expect(scripted.calls).toContain('connect https://ride.example');
    expect(text()).toContain('Name from the instance');
    expect(text()).not.toContain('Anna');
    expect(text()).toContain('Lanes by the old quarry');
    // #773: this athlete's devices, this one named.
    expect(text()).toContain('This device');
    expect(text()).toContain('Another device');
    expect(text()).toContain(DISCONNECT_KEEPS_RIDES);
    const source = mounted.container.querySelector('a[target="_blank"]');
    expect(source?.getAttribute('href')).toMatch(/^https:\/\/github\.com\//);
    expect(source?.getAttribute('rel')).toContain('noreferrer');
  });

  it('shows the recovery codes once, and lets the rider put them away', async () => {
    const scripted = scriptedInstance({
      connectAnswer: { kind: 'connected', recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'] },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await connectAs('https://ride.example', '');
    expect(text()).toContain(RECOVERY_CODES_LEAD);
    expect(text()).toContain('cccc-dddd');
    // #3742: put away only once one of them is typed back.
    const done = button('I have written them down');
    await submitForm(done.closest('form')!);
    expect(text()).toContain('cccc-dddd');
    expect(text()).toContain(RECOVERY_CODES_TEXT.typeBackWrong);
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVERY_CODES_TEXT.typeBackLabel), 'CCCC dddd');
    await submitForm(done.closest('form')!);
    await settle();
    expect(text()).not.toContain('cccc-dddd');
  });

  /** The screen's `<h2>` whose text is `name`. */
  function heading(name: string): HTMLHeadingElement {
    const found = [...(mounted?.container.querySelectorAll('h2') ?? [])].find(
      (each) => each.textContent === name,
    );
    if (found === undefined) throw new Error(`no ${name} heading`);
    return found;
  }

  it('hands focus to the list’s heading at one pane once the codes are put away, not to the page (#4209)', async () => {
    const scripted = scriptedInstance({
      connectAnswer: { kind: 'connected', recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'] },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await connectAs('https://ride.example', '');
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVERY_CODES_TEXT.typeBackLabel), 'cccc-dddd');
    // The press a keyboard rider makes: the button focused, then activated.
    await activateWithKeyboard(button(RECOVERY_CODES_TEXT.done));
    await settle();
    expect(text()).not.toContain('cccc-dddd');
    // One pane and nothing chosen: the list is the pane shown, so its heading
    // (#3650, maintainer decision 2026-12-10), never Connected's in a hidden box.
    expect(document.activeElement).toBe(heading(INSTANCE_SECTIONS_LABEL));
    expect(heading(INSTANCE_SECTIONS_LABEL).closest('[hidden]')).toBeNull();
  });

  it('hands focus to the Connect heading when the codes are put away before a sign-in (#4209)', async () => {
    // A recovery whose full reset answered new codes, then whose sign-in failed:
    // the codes are shown on the Connect screen (#3742).
    const scripted = scriptedInstance();
    scripted.port.holdRecoveryCodes(['aaaa-bbbb', 'cccc-dddd']);
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain('cccc-dddd');
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVERY_CODES_TEXT.typeBackLabel), 'aaaa-bbbb');
    await activateWithKeyboard(button(RECOVERY_CODES_TEXT.done));
    await settle();
    expect(text()).not.toContain('cccc-dddd');
    expect(document.activeElement).toBe(heading('Connect'));
  });

  it('hands focus to the Not signed in heading when the codes are put away there (#4209)', async () => {
    const scripted = scriptedInstance({
      connected: true,
      state: { kind: 'signed-out', origin: 'https://ride.example' },
    });
    scripted.port.holdRecoveryCodes(['aaaa-bbbb', 'cccc-dddd']);
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVERY_CODES_TEXT.typeBackLabel), 'aaaa-bbbb');
    await activateWithKeyboard(button(RECOVERY_CODES_TEXT.done));
    await settle();
    expect(text()).not.toContain('cccc-dddd');
    expect(document.activeElement).toBe(heading('Not signed in'));
  });

  it('moves no focus while a code typed back is wrong (#4209)', async () => {
    const scripted = scriptedInstance({
      connectAnswer: { kind: 'connected', recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'] },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await connectAs('https://ride.example', '');
    const done = button(RECOVERY_CODES_TEXT.done);
    await activateWithKeyboard(done);
    await settle();
    expect(text()).toContain(RECOVERY_CODES_TEXT.typeBackWrong);
    expect(document.activeElement).toBe(done);
  });

  it('says why an address was refused, and stays on the form', async () => {
    const scripted = scriptedInstance({
      connectAnswer: { kind: 'refused', text: 'That address starts with http://.' },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await connectAs('http://ride.example', '');
    // #2828: directly under the button that was pressed.
    expect(saidUnder('Connect')).toContain('That address starts with http://.');
    expect(button('Connect')).toBeDefined();
  });

  it('disconnects, and goes back to the form', async () => {
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} selection="connection" />);
    await settle();
    expect(text()).toContain('Connected');
    await activateWithKeyboard(button('Disconnect'));
    await settle();
    expect(scripted.calls).toContain('disconnect');
    expect(button('Connect')).toBeDefined();
  });

  it('says why a sign-in cannot be read, offers the card box, and reads it again once pinned (#1210)', async () => {
    const scripted = scriptedInstance({
      connected: true,
      state: {
        kind: 'unreadable',
        origin: 'https://ride.example',
        text: INSTANCE_KEY_TEXT['needs-card'],
      },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain(INSTANCE_KEY_TEXT['needs-card']);
    expect(text()).not.toContain('did not answer');
    expect(button('Disconnect')).toBeDefined();
    expect(scripted.calls).not.toContain('devices');
    // The card, given here, opens it: the screen reads the sign-in again.
    const box = mounted.container.querySelector('textarea');
    if (box === null) throw new Error('no card box');
    await typeIntoTextArea(box, `oyl-instance:https://ride.example#${SCRIPTED_FINGERPRINT}`);
    await activateWithKeyboard(button('Use this card'));
    await settle();
    expect(scripted.calls.filter((call) => call === 'current')).toHaveLength(2);
    expect(text()).toContain('Connected');
    expect(scripted.calls).toContain('devices');
  });

  it('says so when the instance no longer accepts this device, and still offers Disconnect', async () => {
    const scripted = scriptedInstance({
      connected: true,
      state: { kind: 'signed-out', origin: 'https://ride.example' },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain('no longer accepts this device’s sign-in');
    expect(button('Disconnect')).toBeDefined();
    // No device list is asked for a session the instance refused.
    expect(scripted.calls).not.toContain('devices');
  });
});

describe('the link to Moderation, for the instance’s moderator only — #955', () => {
  function moderateLink(): HTMLAnchorElement | undefined {
    return [...(mounted?.container.querySelectorAll('a') ?? [])].find(
      (each) => each.textContent === MODERATE_LINK_TEXT,
    );
  }

  it('is drawn for the moderator, and goes to the Moderation route', async () => {
    const scripted = scriptedInstance({ connected: true });
    const moderation = scriptedModeration({ standing: 'moderator' });
    mounted = await mount(<InstanceView port={scripted.port} moderation={moderation.port} />);
    await settle();
    expect(moderateLink()?.getAttribute('href')).toBe('#/settings/instance/moderation');
    expect(moderation.calls).toEqual(['standing']);
  });

  it.each(['not-moderator', 'signed-out', 'unreachable'] as const)(
    'is not drawn for an account that is not the moderator (%s)',
    async (standing) => {
      const scripted = scriptedInstance({ connected: true });
      const moderation = scriptedModeration({ standing });
      mounted = await mount(<InstanceView port={scripted.port} moderation={moderation.port} />);
      await settle();
      expect(moderateLink()).toBeUndefined();
    },
  );

  it('is not asked for, or drawn, before this device connects', async () => {
    const scripted = scriptedInstance({ connected: false });
    const moderation = scriptedModeration({ standing: 'moderator' });
    mounted = await mount(<InstanceView port={scripted.port} moderation={moderation.port} />);
    await settle();
    expect(moderateLink()).toBeUndefined();
    expect(moderation.calls).toEqual([]);
  });
});

describe('the link to Operate, for the instance’s owner only — #2603', () => {
  afterEach(async () => {
    await closeOperateWorlds();
  });

  function operateLink(): HTMLAnchorElement | undefined {
    return [...(mounted?.container.querySelectorAll('a') ?? [])].find(
      (each) => each.textContent === OPERATE_LINK_TEXT,
    );
  }

  // The session's `moderatorRole`, as the REAL instance gives it to each
  // device: 'owner', 'deputy' and null.
  it.each([
    ['owner', 'owner', true],
    ['deputy', 'deputy', false],
    ['rider', null, false],
  ] as const)('for the %s, whose moderatorRole is %s, is drawn: %s', async (who, _role, drawn) => {
    const operated = await operatedWorld();
    if (who === 'rider') await operated.approveRider();
    const real = createOperatePort(operated[who].dependencies);
    let answered = false;
    const operate = {
      ...real,
      standing: async () => {
        const standing = await real.standing();
        answered = true;
        return standing;
      },
    };
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} operate={operate} />);
    for (let turn = 0; turn < 200 && !answered; turn += 1) await settle();
    await settle();
    expect(answered).toBe(true);
    expect(operateLink() !== undefined).toBe(drawn);
    if (drawn) {
      expect(operateLink()?.getAttribute('href')).toBe('#/settings/instance/operate');
    }
  });

  it('is drawn for the owner over the scripted port, as a button-sized link', async () => {
    const scripted = scriptedInstance({ connected: true });
    const operate = scriptedOperate({ standing: 'owner' });
    mounted = await mount(<InstanceView port={scripted.port} operate={operate.port} />);
    await settle();
    expect(operateLink()?.getAttribute('href')).toBe('#/settings/instance/operate');
    expect(operateLink()?.className).toBe('oyl-button oyl-button--secondary');
    expect(operate.calls).toEqual(['standing']);
  });

  it('is not drawn for a moderator who is not the owner, who still gets the Moderation link', async () => {
    const scripted = scriptedInstance({ connected: true });
    const moderation = scriptedModeration({ standing: 'moderator' });
    const operate = scriptedOperate({ standing: 'not-owner' });
    mounted = await mount(
      <InstanceView port={scripted.port} moderation={moderation.port} operate={operate.port} />,
    );
    await settle();
    expect(operateLink()).toBeUndefined();
    expect(text()).toContain(MODERATE_LINK_TEXT);
  });

  it.each(['signed-out', 'unreachable', 'no-keys'] as const)(
    'is not drawn when the standing is %s',
    async (standing) => {
      const scripted = scriptedInstance({ connected: true });
      const operate = scriptedOperate({ standing });
      mounted = await mount(<InstanceView port={scripted.port} operate={operate.port} />);
      await settle();
      expect(operateLink()).toBeUndefined();
    },
  );

  it('is asked at the same time as the Moderation standing, not after it', async () => {
    const scripted = scriptedInstance({ connected: true });
    const moderation = scriptedModeration({ standing: 'moderator' });
    let answerModeration: (standing: 'moderator') => void = () => undefined;
    const held = {
      ...moderation.port,
      standing: () =>
        new Promise<'moderator'>((resolve) => {
          answerModeration = resolve;
        }),
    };
    const operate = scriptedOperate({ standing: 'owner' });
    mounted = await mount(
      <InstanceView port={scripted.port} moderation={held} operate={operate.port} />,
    );
    await settle();
    // Moderation has not answered, and Operate has already been asked.
    expect(operate.calls).toEqual(['standing']);
    expect(operateLink()).toBeUndefined();
    answerModeration('moderator');
    await settle();
    expect(operateLink()?.getAttribute('href')).toBe('#/settings/instance/operate');
    expect(text()).toContain(MODERATE_LINK_TEXT);
    expect(operate.calls).toEqual(['standing']);
  });

  it('is not asked for, or drawn, before this device connects', async () => {
    const scripted = scriptedInstance({ connected: false });
    const operate = scriptedOperate({ standing: 'owner' });
    mounted = await mount(<InstanceView port={scripted.port} operate={operate.port} />);
    await settle();
    expect(operateLink()).toBeUndefined();
    expect(operate.calls).toEqual([]);
  });
});

describe('the riders this rider blocked — #1529', () => {
  function blocksPort(
    blocks: readonly HeldBlock[] = [
      { handle: 'a'.repeat(32), name: 'Ann', blockedAt: 1_790_000_000 },
    ],
  ) {
    const calls: string[] = [];
    const port: BlocksPort = {
      read: () => {
        calls.push('read');
        return Promise.resolve({ kind: 'blocks', blocks });
      },
      unblock: () => Promise.resolve({ kind: 'unblocked' }),
    };
    return { port, calls };
  }

  it('lists them once this device is signed in', async () => {
    const blocks = blocksPort();
    mounted = await mount(
      <InstanceView port={scriptedInstance({ connected: true }).port} blocks={blocks.port} />,
    );
    await settle();
    expect(text()).toContain(BLOCKS_TEXT.heading);
    expect(text()).toContain('Ann, blocked 2026-09-21');
  });

  it('tells a signed-in rider who has blocked nobody so — #4208', async () => {
    mounted = await mount(
      <InstanceView
        port={scriptedInstance({ connected: true }).port}
        blocks={blocksPort([]).port}
      />,
    );
    await settle();
    expect(text()).toContain(BLOCKS_TEXT.heading);
    expect(text()).toContain(BLOCKS_TEXT.none);
  });

  it('is not asked for, or drawn, before this device connects', async () => {
    const blocks = blocksPort();
    mounted = await mount(
      <InstanceView port={scriptedInstance({ connected: false }).port} blocks={blocks.port} />,
    );
    await settle();
    expect(text()).not.toContain(BLOCKS_TEXT.heading);
    expect(blocks.calls).toEqual([]);
  });
});

describe('terms of service the rider has not read — #909', () => {
  it('says so, links the instance’s terms, and stops saying so once they are marked read', async () => {
    const scripted = scriptedInstance({ connected: true });
    scripted.held.termsVersion = '2026-11-01';
    mounted = await mount(<InstanceView port={scripted.port} selection="connection" />);
    await settle();
    expect(text()).toContain(TERMS_CHANGED_TEXT.lead('2026-11-01'));
    const link = [...(mounted.container.querySelectorAll('a') ?? [])].find(
      (each) => each.textContent === TERMS_CHANGED_TEXT.read,
    );
    expect(link?.getAttribute('href')).toBe('https://ride.example/terms');
    expect(link?.getAttribute('target')).toBe('_blank');
    await activateWithKeyboard(button(TERMS_CHANGED_TEXT.done));
    await settle();
    expect(scripted.calls).toContain('markTermsRead 2026-11-01');
    expect(text()).not.toContain(TERMS_CHANGED_TEXT.lead('2026-11-01'));
  });

  it('says nothing for an instance that publishes no terms, or terms already read', async () => {
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).not.toContain('terms of service took effect');
    mounted.unmount();
    scripted.held.termsVersion = '2026-11-01';
    scripted.held.termsRead = '2026-11-01';
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).not.toContain('terms of service took effect');
  });
});

describe('the account-change notices and a revoke, on the device list — #1208', () => {
  const key = (pair: string): string => pair.repeat(32);
  const THIS = key('a1');
  const REVOKED = key('b2');
  const SINCE = key('c3');
  const LINKED = key('d4');
  const OLDER = key('e5');
  const ORDER = [OLDER, THIS, REVOKED, SINCE, LINKED];

  /** This device, the key to revoke, one added after it, one it linked, and one older. */
  function fiveKeys(): ReturnType<typeof scriptedInstance> {
    const scripted = scriptedInstance({ connected: true });
    const device = (publicKey: string, addedAt: number, thisDevice = false) => ({
      publicKey,
      addedAt,
      lastUsedAt: null,
      revokedAt: null,
      thisDevice,
    });
    scripted.held.devices = [
      device(OLDER, 1_780_000_000),
      // Added after the key it revokes, so `revokeMarks` alone would mark it.
      device(THIS, 1_790_120_000, true),
      device(REVOKED, 1_790_100_000),
      device(SINCE, 1_790_150_000),
      device(LINKED, 1_789_000_000),
    ];
    scripted.held.changes = [
      ...SCRIPTED_ACCOUNT_CHANGES,
      {
        id: 5,
        at: 1_790_400_000,
        kind: 'key_added',
        actorKey: REVOKED,
        subjectKey: LINKED,
        subjectAddedAt: 1_789_000_000,
        via: 'link_code',
        address: null,
      },
    ];
    return scripted;
  }

  const day = formatDay;
  // Named against the five keys, so it carries a time only where the zone the
  // test runs in puts another of them on the same day.
  const REVOKED_NAME = revokeKeyName(
    { publicKey: REVOKED, addedAt: 1_790_100_000 },
    fiveKeys().held.devices,
  );

  /** The device list's line for a key, in {@link ORDER}. */
  function item(publicKey: string): string {
    const found = [...(mounted?.container.querySelectorAll('.oyl-instance__devices li') ?? [])][
      ORDER.indexOf(publicKey)
    ];
    return (found?.textContent ?? '').replace(/\s+/g, ' ');
  }

  it('shows every notice in its sentence, and keeps it until the rider acknowledges', async () => {
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} selection="devices" />);
    await settle();
    const keys = scripted.held.devices;
    // Another key's changes, and the key this device's own link code added (#3744).
    const notices = SCRIPTED_ACCOUNT_CHANGES.filter((entry) =>
      entry.kind === 'key_added' ? entry.subjectKey !== THIS : entry.actorKey !== THIS,
    );
    expect(notices).toHaveLength(3);
    for (const notice of notices) expect(text()).toContain(noticeText(notice, keys, THIS));
    // Not this device's own changes, and nothing tucked in a disclosure.
    expect(text()).not.toContain('this device made a link code');
    const list = mounted.container.querySelector('.oyl-instance__notices');
    expect(list?.closest('details')).toBeNull();
    scripted.calls.length = 0;
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.acknowledge));
    await settle();
    // Through the newest notice, and the log read again through the port.
    expect(scripted.calls).toEqual(['acknowledgeAccountChanges 4', 'accountChanges']);
    expect(scripted.held.acknowledgedThrough).toBe(4);
    expect(mounted.container.querySelector('.oyl-instance__notices')).toBeNull();
    for (const notice of notices) expect(text()).not.toContain(noticeText(notice, keys, THIS));
  });

  it('keeps the notices, and says why, when the mark could not be moved', async () => {
    const scripted = scriptedInstance({ connected: true });
    const port: InstancePort = {
      ...scripted.port,
      acknowledgeAccountChanges: () =>
        Promise.resolve({
          kind: 'unavailable',
          text: ACCOUNT_CHANGES_UNAVAILABLE_TEXT['not-acknowledged'],
        }),
    };
    mounted = await mount(<InstanceView port={port} selection="devices" />);
    await settle();
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.acknowledge));
    await settle();
    expect(text()).toContain(ACCOUNT_CHANGES_UNAVAILABLE_TEXT['not-acknowledged']);
    expect(mounted.container.querySelector('.oyl-instance__notices')).not.toBeNull();
  });

  it('says the log cannot be shown, and still lists the devices', async () => {
    const scripted = scriptedInstance({ connected: true });
    const port: InstancePort = {
      ...scripted.port,
      accountChanges: () =>
        Promise.resolve({
          kind: 'unavailable',
          text: ACCOUNT_CHANGES_UNAVAILABLE_TEXT['no-answer'],
        }),
    };
    mounted = await mount(<InstanceView port={port} selection="devices" />);
    await settle();
    expect(text()).toContain(ACCOUNT_CHANGES_UNAVAILABLE_TEXT['no-answer']);
    expect(text()).toContain('Another device');
  });

  it('revokes a key only once asked twice, then marks the list and says what a revoke did', async () => {
    const scripted = fiveKeys();
    mounted = await mount(<InstanceView port={scripted.port} selection="devices" />);
    await settle();
    expect(text()).not.toContain(AFTER_REVOKE_TEXT);
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.revoke(REVOKED_NAME)));
    await settle();
    expect(scripted.calls.some((call) => call.startsWith('revokeDevice'))).toBe(false);
    expect(text()).toContain(ACCOUNT_NOTICES_TEXT.confirm(REVOKED_NAME));
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.confirmRevoke));
    await settle();
    expect(scripted.calls).toContain(`revokeDevice ${REVOKED}`);
    // Read back: the list again, from the port, with the revoke in it.
    expect(scripted.calls.filter((call) => call === 'devices')).toHaveLength(2);
    expect(item(REVOKED)).toContain('removed');
    const above = [...mounted.container.querySelectorAll('p')].find(
      (each) => each.textContent === AFTER_REVOKE_TEXT,
    );
    const list = mounted.container.querySelector('.oyl-instance__devices');
    expect(above).toBeDefined();
    expect(
      (above as Element).compareDocumentPosition(list as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(item(SINCE)).toContain(REVOKE_MARK_TEXT['added-since']);
    expect(item(LINKED)).toContain(REVOKE_MARK_TEXT['linked-by-revoked']);
    // Neither mark on this device, the revoked key itself, or a key older than it.
    for (const unmarked of [THIS, REVOKED, OLDER]) {
      expect(item(unmarked)).not.toContain(REVOKE_MARK_TEXT['added-since']);
      expect(item(unmarked)).not.toContain(REVOKE_MARK_TEXT['linked-by-revoked']);
    }
  });

  it('keeps a key the rider thought better of, and sends nothing', async () => {
    const scripted = fiveKeys();
    mounted = await mount(<InstanceView port={scripted.port} selection="devices" />);
    await settle();
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.revoke(REVOKED_NAME)));
    await settle();
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.keep));
    await settle();
    expect(scripted.calls.some((call) => call.startsWith('revokeDevice'))).toBe(false);
    expect(text()).not.toContain(ACCOUNT_NOTICES_TEXT.confirm(REVOKED_NAME));
  });

  it('revokes a key a link code added from its notice, in one tap, and reads the list back (#3744)', async () => {
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} selection="devices" />);
    await settle();
    const keys = scripted.held.devices;
    const added = SCRIPTED_ACCOUNT_CHANGES.find((entry) => entry.kind === 'key_added');
    const other = keys.find((device) => !device.thisDevice);
    if (added === undefined || other === undefined) throw new Error('no key added in the script');
    // The notice says a key was added with this device's own code, and offers its revoke beside it.
    const notice = [...mounted.container.querySelectorAll('.oyl-instance__notices li')].find(
      (each) => each.textContent?.startsWith(noticeText(added, keys, THIS)),
    );
    expect(notice?.textContent).toContain('by a link code from this device');
    const offered = ACCOUNT_NOTICES_TEXT.revokeAdded(revokeKeyName(other, keys));
    expect(notice?.querySelector('button')?.textContent).toBe(offered);
    scripted.calls.length = 0;
    await activateWithKeyboard(button(offered));
    await settle();
    // One tap: revoked with no confirmation asked, and the list read again.
    expect(scripted.calls[0]).toBe(`revokeDevice ${other.publicKey}`);
    expect(text()).not.toContain(ACCOUNT_NOTICES_TEXT.confirm(revokeKeyName(other, keys)));
    expect(scripted.calls).toContain('devices');
    expect(text()).toContain(AFTER_REVOKE_TEXT);
    // The key is revoked now, so its notice offers nothing more.
    expect(
      [...mounted.container.querySelectorAll('button')].some((each) =>
        (each.textContent ?? '').startsWith('Not mine'),
      ),
    ).toBe(false);
  });

  it('offers no one-tap revoke for a key recovery added, for this device, or for a key already revoked (#3744)', async () => {
    const scripted = fiveKeys();
    scripted.held.changes = [
      {
        id: 6,
        at: 1_790_500_000,
        kind: 'key_added',
        actorKey: SINCE,
        subjectKey: SINCE,
        subjectAddedAt: 1_790_150_000,
        via: 'recovery_code',
        address: null,
      },
      {
        id: 7,
        at: 1_790_500_000,
        kind: 'key_added',
        actorKey: OLDER,
        subjectKey: THIS,
        subjectAddedAt: 1_790_120_000,
        via: 'link_code',
        address: null,
      },
      {
        id: 8,
        at: 1_790_500_000,
        kind: 'key_added',
        actorKey: OLDER,
        subjectKey: REVOKED,
        subjectAddedAt: 1_790_100_000,
        via: 'link_code',
        address: null,
      },
    ];
    scripted.held.devices = scripted.held.devices.map((device) =>
      device.publicKey === REVOKED ? { ...device, revokedAt: 1_790_600_000 } : device,
    );
    mounted = await mount(<InstanceView port={scripted.port} selection="devices" />);
    await settle();
    // The recovery and the revoked key's notices are shown; this device's own addition is not.
    expect(mounted.container.querySelectorAll('.oyl-instance__notices li')).toHaveLength(2);
    expect(
      [...mounted.container.querySelectorAll('button')].some((each) =>
        (each.textContent ?? '').startsWith('Not mine'),
      ),
    ).toBe(false);
  });

  it('offers the one tap only for a key linked after this device, never for an older one (#3799)', async () => {
    const scripted = fiveKeys();
    // A device's mark starts at 0, so a newly linked device is told of every
    // earlier link. LINKED and OLDER were added before THIS; SINCE after it.
    scripted.held.changes = [
      {
        id: 6,
        at: 1_790_500_000,
        kind: 'key_added',
        actorKey: OLDER,
        subjectKey: LINKED,
        subjectAddedAt: 1_789_000_000,
        via: 'link_code',
        address: null,
      },
      {
        id: 7,
        at: 1_790_500_000,
        kind: 'key_added',
        actorKey: THIS,
        subjectKey: SINCE,
        subjectAddedAt: 1_790_150_000,
        via: 'link_code',
        address: null,
      },
    ];
    mounted = await mount(<InstanceView port={scripted.port} selection="devices" />);
    await settle();
    expect(mounted.container.querySelectorAll('.oyl-instance__notices li')).toHaveLength(2);
    const offered = [...mounted.container.querySelectorAll('.oyl-instance__notices button')]
      .map((each) => each.textContent ?? '')
      .filter((name) => name.startsWith('Not mine'));
    const keys = scripted.held.devices;
    const since = keys.find((device) => device.publicKey === SINCE);
    if (since === undefined) throw new Error('no SINCE key');
    expect(offered).toEqual([ACCOUNT_NOTICES_TEXT.revokeAdded(revokeKeyName(since, keys))]);
  });

  it('offers no revoke of this device, of a key already revoked, or of the last key', async () => {
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} selection="devices" />);
    await settle();
    const revokes = (): (string | null)[] =>
      [...(mounted?.container.querySelectorAll('button') ?? [])]
        .map((each) => each.textContent)
        .filter((name) => (name ?? '').startsWith('Revoke the key'));
    // Two live keys: only the other one is offered.
    const other = `the key added on ${day(scripted.held.devices[1]?.addedAt ?? 0)}`;
    expect(revokes()).toEqual([ACCOUNT_NOTICES_TEXT.revoke(other)]);
    mounted.unmount();
    // The other one revoked: this device is the last live key, and nothing is offered.
    await scripted.port.revokeDevice(REVOKED);
    mounted = await mount(<InstanceView port={scripted.port} selection="devices" />);
    await settle();
    expect(revokes()).toEqual([]);
  });

  it('tells two keys added the same day apart by their time, on the button and when asked', async () => {
    const scripted = fiveKeys();
    // Local times, so the two share a day in whatever zone the test runs in.
    const at = (hour: number, minute: number): number =>
      new Date(2026, 8, 22, hour, minute).getTime() / 1000;
    scripted.held.devices = scripted.held.devices.map((device) =>
      device.publicKey === REVOKED
        ? { ...device, addedAt: at(9, 30) }
        : device.publicKey === SINCE
          ? { ...device, addedAt: at(14, 5) }
          : device,
    );
    mounted = await mount(<InstanceView port={scripted.port} selection="devices" />);
    await settle();
    const later = 'the key added on 22 September at 14:05';
    const earlier = 'the key added on 22 September at 09:30';
    // Each is found by its accessible name, and no two revoke buttons share one.
    const names = [...mounted.container.querySelectorAll('button')]
      .map((each) => each.textContent ?? '')
      .filter((name) => name.startsWith('Revoke the key'));
    expect(names).toContain(ACCOUNT_NOTICES_TEXT.revoke(later));
    expect(names).toContain(ACCOUNT_NOTICES_TEXT.revoke(earlier));
    expect(new Set(names).size).toBe(names.length);
    // A key alone on its day keeps the day alone.
    expect(
      button(ACCOUNT_NOTICES_TEXT.revoke(`the key added on ${day(1_780_000_000)}`)),
    ).toBeDefined();
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.revoke(later)));
    await settle();
    expect(text()).toContain(ACCOUNT_NOTICES_TEXT.confirm(later));
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.confirmRevoke));
    await settle();
    expect(scripted.calls).toContain(`revokeDevice ${SINCE}`);
  });

  it('says why a key was not revoked, and marks nothing', async () => {
    const scripted = fiveKeys();
    const port: InstancePort = {
      ...scripted.port,
      revokeDevice: () =>
        Promise.resolve({
          kind: 'unavailable',
          text: ACCOUNT_CHANGES_UNAVAILABLE_TEXT['not-revoked'],
        }),
    };
    mounted = await mount(<InstanceView port={port} selection="devices" />);
    await settle();
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.revoke(REVOKED_NAME)));
    await settle();
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.confirmRevoke));
    await settle();
    expect(text()).toContain(ACCOUNT_CHANGES_UNAVAILABLE_TEXT['not-revoked']);
    expect(text()).not.toContain(AFTER_REVOKE_TEXT);
    expect(text()).not.toContain(REVOKE_MARK_TEXT['added-since']);
  });
});

describe('deleting the account on the instance from the Instance screen — #906', () => {
  /**
   * A statements port with no statements, whose deletion does what the real
   * one does to this device (`statements-port.test.ts` holds that against a
   * real instance): on `erased`, the sign-in is forgotten — here, the scripted
   * instance stops being connected — and nothing else.
   */
  function erasing(
    scripted: ReturnType<typeof scriptedInstance>,
    outcome: Awaited<ReturnType<StatementsPort['eraseAccount']>>,
  ): { readonly port: StatementsPort; readonly asked: () => number } {
    let asked = 0;
    return {
      asked: () => asked,
      port: {
        read: () => Promise.resolve({ kind: 'statements', statements: [] }),
        appeal: () => Promise.reject(new Error('no appeal in this test')),
        exportAccount: () => Promise.reject(new Error('no export in this test')),
        eraseAccount: () => {
          asked += 1;
          if (outcome.kind === 'erased') scripted.held.connected = false;
          return Promise.resolve(outcome);
        },
      },
    };
  }

  it('asks first, says nothing on this device is deleted, and sends nothing until confirmed', async () => {
    const scripted = scriptedInstance({ connected: true });
    const statements = erasing(scripted, { kind: 'erased' });
    mounted = await mount(
      <InstanceView port={scripted.port} statements={statements.port} selection="account" />,
    );
    await settle();
    expect(text()).toContain(ERASE_ACCOUNT_TEXT.heading);
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.erase));
    await settle();
    expect(text()).toContain(ERASE_ACCOUNT_TEXT.confirm);
    expect(ERASE_ACCOUNT_TEXT.confirm).toContain('Nothing on this device is deleted');
    expect(ERASE_ACCOUNT_TEXT.confirm).toContain('everything this instance holds about you');
    expect(statements.asked()).toBe(0);
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.keep));
    await settle();
    expect(text()).not.toContain(ERASE_ACCOUNT_TEXT.confirm);
    expect(statements.asked()).toBe(0);
    expect(text()).toContain('Lanes by the old quarry');
  });

  it('hands focus back to the control that opened the confirmation after “Keep my account” (#4209)', async () => {
    const scripted = scriptedInstance({ connected: true });
    const statements = erasing(scripted, { kind: 'erased' });
    mounted = await mount(
      <InstanceView port={scripted.port} statements={statements.port} selection="account" />,
    );
    await settle();
    // Drawn without moving focus: nothing was pressed yet.
    expect(document.activeElement).toBe(document.body);
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.erase));
    await settle();
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.keep));
    await settle();
    expect(document.activeElement).toBe(button(ERASE_ACCOUNT_TEXT.erase));
    // And again: a second Keep hands it back as the first did.
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.erase));
    await settle();
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.keep));
    await settle();
    expect(document.activeElement).toBe(button(ERASE_ACCOUNT_TEXT.erase));
  });

  it('deletes it on confirmation, and the screen READ BACK shows this device disconnected', async () => {
    const scripted = scriptedInstance({ connected: true });
    const statements = erasing(scripted, { kind: 'erased' });
    mounted = await mount(
      <InstanceView port={scripted.port} statements={statements.port} selection="account" />,
    );
    await settle();
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.erase));
    await settle();
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.confirmErase));
    await settle();
    expect(statements.asked()).toBe(1);
    // What shows is what the port reads now, not what the press assumed.
    expect(scripted.calls.filter((call) => call === 'current').length).toBeGreaterThan(1);
    expect(text()).toContain(ERASE_ACCOUNT_TEXT.erased);
    expect(text()).not.toContain('Lanes by the old quarry');
    expect(text()).not.toContain(ERASE_ACCOUNT_TEXT.heading);
    expect(button('Connect')).toBeDefined();
  });

  it('says why when the instance does not delete it, and stays signed in', async () => {
    const scripted = scriptedInstance({ connected: true });
    const statements = erasing(scripted, { kind: 'refused', text: ERASE_REFUSAL_TEXT });
    mounted = await mount(
      <InstanceView port={scripted.port} statements={statements.port} selection="account" />,
    );
    await settle();
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.erase));
    await settle();
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.confirmErase));
    await settle();
    expect(statements.asked()).toBe(1);
    expect(text()).toContain(ERASE_REFUSAL_TEXT);
    expect(text()).not.toContain(ERASE_ACCOUNT_TEXT.erased);
    expect(text()).toContain('Lanes by the old quarry');
  });

  it('cannot be kept once the deletion is sent: the confirmation stays until the answer', async () => {
    const scripted = scriptedInstance({ connected: true });
    let answer: (outcome: Awaited<ReturnType<StatementsPort['eraseAccount']>>) => void = () => {};
    const port: StatementsPort = {
      ...erasing(scripted, { kind: 'erased' }).port,
      eraseAccount: () =>
        new Promise((resolve) => {
          answer = (outcome) => {
            scripted.held.connected = false;
            resolve(outcome);
          };
        }),
    };
    mounted = await mount(
      <InstanceView port={scripted.port} statements={port} selection="account" />,
    );
    await settle();
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.erase));
    await settle();
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.confirmErase));
    await settle();
    expect(button(ERASE_ACCOUNT_TEXT.keep).getAttribute('aria-disabled')).toBe('true');
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.keep));
    await settle();
    expect(text()).toContain(ERASE_ACCOUNT_TEXT.confirm);
    answer({ kind: 'erased' });
    await settle();
    expect(text()).toContain(ERASE_ACCOUNT_TEXT.erased);
  });

  it('is not offered to a device that is not signed in', async () => {
    const signedOut = scriptedInstance({
      connected: true,
      state: { kind: 'signed-out', origin: 'https://ride.example' },
    });
    mounted = await mount(
      <InstanceView
        port={signedOut.port}
        statements={erasing(signedOut, { kind: 'erased' }).port}
      />,
    );
    await settle();
    expect(text()).toContain('Not signed in');
    expect(text()).not.toContain(ERASE_ACCOUNT_TEXT.heading);
    mounted.unmount();
    const notConnected = scriptedInstance({ connected: false });
    mounted = await mount(
      <InstanceView
        port={notConnected.port}
        statements={erasing(notConnected, { kind: 'erased' }).port}
      />,
    );
    await settle();
    expect(text()).not.toContain(ERASE_ACCOUNT_TEXT.heading);
  });

  it('hands focus to “Keep my account” when the confirmation replaces the press, not to the page (#4214)', async () => {
    const scripted = scriptedInstance({ connected: true });
    const statements = erasing(scripted, { kind: 'erased' });
    mounted = await mount(
      <InstanceView port={scripted.port} statements={statements.port} selection="account" />,
    );
    await settle();
    // Drawn without moving focus: nothing was pressed yet.
    expect(document.activeElement).toBe(document.body);
    await activateWithKeyboard(button(ERASE_ACCOUNT_TEXT.erase));
    await settle();
    // The press is gone; the safe answer has focus, so Enter pressed twice keeps the account.
    expect(document.activeElement).toBe(button(ERASE_ACCOUNT_TEXT.keep));
    expect(statements.asked()).toBe(0);
  });
});

describe('changing the name other riders see, from the Instance screen — #906 item 2', () => {
  /** The rename section's field, found by its label. */
  function renameField(): HTMLInputElement {
    const label = [...(mounted?.container.querySelectorAll('label') ?? [])].find(
      (each) => each.textContent === CHANGE_NAME_TEXT.label,
    );
    const field = mounted?.container.querySelector(`[id="${label?.htmlFor ?? ''}"]`);
    if (!(field instanceof HTMLInputElement)) throw new Error('no rename field');
    return field;
  }

  async function renameTo(name: string): Promise<void> {
    const field = renameField();
    await typeInto(field, name);
    const form = field.closest('form');
    if (form === null) throw new Error('no rename form');
    await submitForm(form);
    await settle();
  }

  /** The name the Connected panel shows, beside "Your name there". */
  function shownName(): string | null | undefined {
    const term = [...(mounted?.container.querySelectorAll('dt') ?? [])].find(
      (each) => each.textContent === 'Your name there',
    );
    return term?.nextElementSibling?.textContent;
  }

  it('says the earlier names are kept before the press, and sends nothing until it', async () => {
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} selection="name" />);
    await settle();
    expect(text()).toContain(CHANGE_NAME_TEXT.heading);
    expect(INSTANCE_CONNECTED_KEPT_VISIBLE).toContain(CHANGE_NAME_TEXT.earlierNames);
    const note = [...mounted.container.querySelectorAll('p')].find(
      (each) => each.textContent === CHANGE_NAME_TEXT.earlierNames,
    );
    expect(note).toBeDefined();
    expect(
      (note as Element).compareDocumentPosition(button(CHANGE_NAME_TEXT.change)) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(scripted.calls.some((call) => call.startsWith('rename'))).toBe(false);
  });

  it('changes it, and shows the name READ BACK from the instance, not the one typed', async () => {
    const scripted = scriptedInstance({ connected: true });
    // The instance keeps its own idea of the name: whatever it says is what shows.
    const port: InstancePort = {
      ...scripted.port,
      rename: async (name) => {
        const outcome = await scripted.port.rename(name);
        scripted.held.displayName = 'Name from the instance';
        return outcome;
      },
    };
    mounted = await mount(<InstanceView port={port} selection="name" />);
    await settle();
    expect(shownName()).toBe('Rider');
    const reads = scripted.calls.filter((call) => call === 'current').length;
    await renameTo('Anna B');
    expect(scripted.calls).toContain('rename Anna B');
    expect(scripted.calls.filter((call) => call === 'current').length).toBeGreaterThan(reads);
    expect(shownName()).toBe('Name from the instance');
    expect(text()).toContain(CHANGE_NAME_TEXT.changed);
    expect(renameField().value).toBe('');
  });

  it('says why a name was not changed, and keeps the name shown and the one typed', async () => {
    const scripted = scriptedInstance({
      connected: true,
      renameAnswer: { kind: 'refused', text: RENAME_REFUSAL_TEXT.rate_limited },
    });
    mounted = await mount(<InstanceView port={scripted.port} selection="name" />);
    await settle();
    await renameTo('Anna B');
    expect(text()).toContain(RENAME_REFUSAL_TEXT.rate_limited);
    expect(text()).not.toContain(CHANGE_NAME_TEXT.changed);
    expect(shownName()).toBe('Rider');
    expect(renameField().value).toBe('Anna B');
  });

  it('is not offered to a device that is not signed in', async () => {
    const signedOut = scriptedInstance({
      connected: true,
      state: { kind: 'signed-out', origin: 'https://ride.example' },
    });
    mounted = await mount(<InstanceView port={signedOut.port} />);
    await settle();
    expect(text()).toContain('Not signed in');
    expect(text()).not.toContain(CHANGE_NAME_TEXT.heading);
    mounted.unmount();
    mounted = await mount(<InstanceView port={scriptedInstance({ connected: false }).port} />);
    await settle();
    expect(text()).not.toContain(CHANGE_NAME_TEXT.heading);
  });
});

describe('a rider who leaves the screen while it is being read — #2851', () => {
  const STEPS = ['current', 'devices', 'accountChanges', 'standing'] as const;

  /**
   * A connected screen whose read is stopped at `step`: that question is
   * asked, and its answer kept back until {@link finish}.
   */
  function readStoppedAt(step: (typeof STEPS)[number]) {
    const scripted = scriptedInstance({ connected: true });
    const moderation = scriptedModeration({ standing: 'moderator' });
    const operate = scriptedOperate({ standing: 'owner' });
    let answerNow: () => void = () => undefined;
    const kept = new Promise<void>((resolve) => {
      answerNow = resolve;
    });
    let stopped = 0;
    /** `ask`, asked when the screen asks it, and answered only once `kept` is. */
    function at<T>(here: (typeof STEPS)[number], ask: () => Promise<T>): () => Promise<T> {
      if (here !== step) return ask;
      return () => {
        stopped += 1;
        const answered = ask();
        return kept.then(() => answered);
      };
    }
    const port: InstancePort = {
      ...scripted.port,
      current: at('current', () => scripted.port.current()),
      devices: at('devices', () => scripted.port.devices()),
      accountChanges: at('accountChanges', () => scripted.port.accountChanges()),
    };
    const moderating: ModerationPort = {
      ...moderation.port,
      standing: at('standing', () => moderation.port.standing()),
    };
    return {
      view: <InstanceView port={port} moderation={moderating} operate={operate.port} />,
      /** How many times the read has reached `step`. */
      stopped: () => stopped,
      /** Every question any port has been asked so far, in each port's order. */
      asked: () => [...scripted.calls, '|', ...moderation.calls, '|', ...operate.calls],
      /**
       * Give the answer, and let everything it leads to run. One turn of the
       * event loop is all of it: every scripted answer is an already-settled
       * promise, so what follows is microtasks, and they are done before a task.
       */
      async finish(): Promise<void> {
        answerNow();
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      },
    };
  }

  /**
   * How many times the global `window` is read while `during` runs.
   *
   * ⚠️ **That is how a state update is seen here, on a view that has gone.**
   * React says nothing about one — no warning, no render — but react-dom asks
   * `window.event` for the priority of every `setState`, drawn or not. It is
   * the read that failed the job with `window is not defined`, the whole suite
   * having passed, when jsdom was torn down under a read still in flight. So
   * "nothing was set" is "the window was not read", and the first case below
   * holds this to counting at all: were React to stop asking, that case would
   * go red rather than these pass for nothing.
   */
  async function windowReadsDuring(during: () => Promise<void>): Promise<number> {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'window');
    if (real === undefined) throw new Error('this environment has no window to watch');
    const held = window;
    let reads = 0;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      get: () => {
        reads += 1;
        return held;
      },
    });
    try {
      await during();
    } finally {
      Object.defineProperty(globalThis, 'window', real);
    }
    return reads;
  }

  it('sets what an answer says while the screen is still drawn, which reads the window', async () => {
    const read = readStoppedAt('standing');
    mounted = await mount(read.view);
    await settle();
    expect(read.stopped()).toBe(1);
    expect(text()).not.toContain(MODERATE_LINK_TEXT);
    const reads = await windowReadsDuring(() => act(() => read.finish()));
    expect(text()).toContain(MODERATE_LINK_TEXT);
    expect(reads).toBeGreaterThan(0);
  });

  it.each(STEPS)(
    'sets nothing, and asks the instance nothing more, when the answer to %s arrives after the screen has gone',
    async (step) => {
      const read = readStoppedAt(step);
      mounted = await mount(read.view);
      await settle();
      // The read is waiting exactly here, and everything else has been drawn.
      expect(read.stopped()).toBe(1);
      const askedWhileDrawn = read.asked();

      mounted.unmount();
      mounted = undefined;
      const reads = await windowReadsDuring(() => read.finish());

      expect(reads).toBe(0);
      expect(read.asked()).toEqual(askedWhileDrawn);
    },
  );
});

describe('once connected, a list of sections beside the chosen one — #3650', () => {
  let restorePanes: (() => void) | undefined;
  afterEach(() => {
    restorePanes?.();
    restorePanes = undefined;
  });

  /** Two panes, as `theme.css` declares the breakpoint. */
  function twoPanes(): void {
    restorePanes = answerTwoPanes(
      true,
      readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../design/theme.css'), 'utf8'),
    );
  }

  const rows = (): string[] =>
    [
      ...(mounted?.container.querySelectorAll('[data-oyl-pane="list"] a[data-oyl-select]') ?? []),
    ].map((link) => link.getAttribute('data-oyl-select') ?? '');

  /** The row's one line, for the section `id`. */
  const rowLine = (id: string): string | null | undefined =>
    mounted?.container.querySelector(`#oyl-instance-section-${id}`)?.textContent;

  /** Whether `element` is drawn: in the document and under nothing `hidden`. */
  const drawn = (element: Element | null | undefined): boolean =>
    element !== null && element !== undefined && element.closest('[hidden]') === null;

  /** Every control, in the order a keyboard meets it, named by what it says. */
  function controlOrder(): string[] {
    return [
      ...(mounted?.container.querySelectorAll(
        'a[href], button, input, textarea, select, summary',
      ) ?? []),
    ].map((control) =>
      control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement
        ? `${control.tagName} ${control.labels?.[0]?.textContent ?? control.getAttribute('aria-label') ?? ''}`
        : `${control.tagName} ${(control.textContent ?? '').replace(/\s+/g, ' ').trim()}`,
    );
  }

  const blocks: BlocksPort = {
    read: () => Promise.resolve({ kind: 'blocks', blocks: [] }),
    unblock: () => Promise.resolve({ kind: 'unblocked' }),
  };
  const statements: StatementsPort = {
    read: () => Promise.resolve({ kind: 'statements', statements: [] }),
    appeal: () => Promise.reject(new Error('no appeal in this test')),
    exportAccount: () => Promise.reject(new Error('no export in this test')),
    eraseAccount: () => Promise.reject(new Error('no erase in this test')),
  };
  const sync: SyncPort = {
    availability: () => ({ kind: 'offered' }),
    sync: () => Promise.reject(new Error('no sync in this test')),
    admitKey: () => Promise.resolve({ kind: 'admitted' }),
    healthDataConsent: () => Promise.resolve('given'),
    consentToHealthData: () => Promise.resolve({ kind: 'given' }),
  };

  it('is not used before connecting: no list, and the flow’s controls in the order they were', async () => {
    mounted = await mount(<InstanceView port={scriptedInstance().port} selection="connection" />);
    await settle();
    expect(mounted.container.querySelector('[data-oyl-pane]')).toBeNull();
    expect(mounted.container.querySelector('a[data-oyl-select]')).toBeNull();
    expect(controlOrder()).toEqual(NOT_CONNECTED_CONTROLS);
  });

  it('lists only the sections whose panels are drawn, in the table’s order', async () => {
    mounted = await mount(<InstanceView port={scriptedInstance({ connected: true }).port} />);
    await settle();
    expect(rows()).toEqual(['connection', 'name', 'devices', 'card']);
    mounted.unmount();
    mounted = await mount(
      <InstanceView
        port={scriptedInstance({ connected: true }).port}
        sync={sync}
        hostedSettings={scriptedHostedSettings().port}
        blocks={blocks}
        statements={statements}
      />,
    );
    await settle();
    expect(rows()).toEqual(INSTANCE_SECTIONS.map((section) => section.id));
    for (const section of INSTANCE_SECTIONS) {
      expect(
        mounted.container.querySelector(`a[data-oyl-select="${section.id}"]`)?.textContent,
      ).toBe(section.label);
    }
  });

  it('says in the Connection row where it is connected and as whom, in More’s words (#2756)', async () => {
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(rowLine('connection')).toBe(instanceLine(await scripted.port.current()));
    expect(rowLine('connection')).toMatch(/^Connected to your server at .+ as .+\.$/);
  });

  it('says in the Your devices row that there are account changes to read, and shows that section first at two panes', async () => {
    twoPanes();
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(rowLine('devices')).toBe(UNREAD_ACCOUNT_CHANGES_LINE);
    expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe(
      'Your devices on this instance',
    );
    expect(drawn(mounted.container.querySelector('.oyl-instance__notices'))).toBe(true);
    // Read: the line is the section's own again, and the rider stays where they are.
    await activateWithKeyboard(button(ACCOUNT_NOTICES_TEXT.acknowledge));
    await settle();
    expect(rowLine('devices')).toBe(
      INSTANCE_SECTIONS.find((section) => section.id === 'devices')?.line,
    );
    expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe(
      'Your devices on this instance',
    );
    // Focus is not dropped to the page: the pressed button went with the notices.
    expect(document.activeElement).toBe(document.getElementById(SELECTED_HEADING_ID));
    expect(drawn(document.activeElement)).toBe(true);
  });

  it('shows Connection first at two panes when nothing is unread', async () => {
    twoPanes();
    const scripted = scriptedInstance({ connected: true });
    scripted.held.changes = [];
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(rowLine('devices')).not.toBe(UNREAD_ACCOUNT_CHANGES_LINE);
    expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe('Connected');
  });

  /*
   * Owner ruling 2026-12-10: a section is headed by its panel's own heading,
   * and its list label is not repeated above it. Only a section whose panel
   * draws no heading — no riders blocked — is headed by its label.
   */
  it('heads each section with its panel’s own heading, never its label repeated above it', async () => {
    twoPanes();
    const oneBlocked: BlocksPort = {
      read: () =>
        Promise.resolve({
          kind: 'blocks',
          blocks: [{ handle: 'a'.repeat(32), name: 'Ann', blockedAt: 1_790_000_000 }],
        }),
      unblock: () => Promise.resolve({ kind: 'unblocked' }),
    };
    const cases: readonly [InstanceSectionId, string, BlocksPort][] = [
      ['connection', 'Connected', blocks],
      ['name', CHANGE_NAME_TEXT.heading, blocks],
      ['devices', 'Your devices on this instance', blocks],
      ['card', INSTANCE_KEY_HEADING, blocks],
      ['sync', SYNC_HEADING, blocks],
      ['hosted-model', HOSTED_PANEL_HEADING, blocks],
      ['blocked', BLOCKS_TEXT.heading, oneBlocked],
      // Nothing blocked: the panel still draws its heading, and says so (#4208).
      ['blocked', BLOCKS_TEXT.heading, blocks],
      // No decisions about the account: the erase panel's heading is the first.
      ['account', ERASE_ACCOUNT_TEXT.heading, blocks],
    ];
    for (const [id, heading, blocksPort] of cases) {
      mounted = await mount(
        <InstanceView
          port={scriptedInstance({ connected: true }).port}
          sync={sync}
          hostedSettings={scriptedHostedSettings().port}
          blocks={blocksPort}
          statements={statements}
          selection={id}
        />,
      );
      await settle();
      const label = INSTANCE_SECTIONS.find((section) => section.id === id)?.label;
      const headings = [
        ...mounted.container.querySelectorAll(`[data-oyl-instance-section="${id}"] h2`),
      ].filter((each) => drawn(each));
      expect(headings[0]?.textContent, id).toBe(heading);
      expect(headings[0]?.id, id).toBe(SELECTED_HEADING_ID);
      expect(document.querySelectorAll(`#${SELECTED_HEADING_ID}`), id).toHaveLength(1);
      if (heading !== label) {
        expect(
          headings.map((each) => each.textContent),
          `${id}: its label is repeated`,
        ).not.toContain(label);
      }
      mounted.unmount();
      mounted = undefined;
    }
  });

  it('hands focus to the chosen section’s heading in its own detail once the codes are put away (#4267)', async () => {
    twoPanes();
    // Another element with the selected-heading id, earlier in the page than
    // the screen: a lookup across the whole page finds it first.
    const elsewhere = document.createElement('h2');
    elsewhere.id = SELECTED_HEADING_ID;
    elsewhere.tabIndex = -1;
    elsewhere.textContent = 'Not this screen’s';
    document.body.prepend(elsewhere);
    try {
      const scripted = scriptedInstance({ connected: true });
      scripted.port.holdRecoveryCodes(['aaaa-bbbb', 'cccc-dddd']);
      mounted = await mount(<InstanceView port={scripted.port} selection="name" />);
      await settle();
      await typeInto(
        fieldLabelled<HTMLInputElement>(RECOVERY_CODES_TEXT.typeBackLabel),
        'aaaa-bbbb',
      );
      await activateWithKeyboard(button(RECOVERY_CODES_TEXT.done));
      await settle();
      expect(text()).not.toContain('cccc-dddd');
      expect(document.activeElement).not.toBe(elsewhere);
      expect(document.activeElement?.textContent).toBe(CHANGE_NAME_TEXT.heading);
      expect(document.activeElement?.closest('[data-oyl-instance-section="name"]')).not.toBeNull();
    } finally {
      elsewhere.remove();
    }
  });

  it('keeps focus on the section when its panel’s heading replaces the label that held it (#4267)', async () => {
    twoPanes();
    let answer: ((outcome: Awaited<ReturnType<BlocksPort['read']>>) => void) | undefined;
    const reading: BlocksPort = {
      read: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      unblock: () => Promise.resolve({ kind: 'unblocked' }),
    };
    mounted = await mount(
      <InstanceView
        port={scriptedInstance({ connected: true }).port}
        blocks={reading}
        selection="blocked"
      />,
    );
    await settle();
    // Still reading: the section is headed by its label, and focus is handed there.
    const label = document.getElementById(SELECTED_HEADING_ID);
    expect(label?.textContent).toBe(
      INSTANCE_SECTIONS.find((section) => section.id === 'blocked')?.label,
    );
    act(() => label?.focus());
    expect(document.activeElement).toBe(label);
    await act(async () => {
      answer?.({ kind: 'blocks', blocks: [] });
      await Promise.resolve();
    });
    await settle();
    // The panel's heading now heads the section, and holds focus: not the page.
    expect(label?.isConnected).toBe(false);
    expect(document.activeElement?.textContent).toBe(BLOCKS_TEXT.heading);
    expect(document.activeElement?.id).toBe(SELECTED_HEADING_ID);
  });

  it('shows freshly issued recovery codes above the panes on every section, until they are put away', async () => {
    const scripted = scriptedInstance({ connected: true });
    scripted.port.holdRecoveryCodes(['aaaa-bbbb', 'cccc-dddd']);
    const codes = (): Element | undefined =>
      [...(mounted?.container.querySelectorAll('h2') ?? [])].find(
        (heading) => heading.textContent === RECOVERY_CODES_TEXT.heading,
      );
    const view = (selection: string | undefined): JSX.Element => (
      <InstanceView
        port={scripted.port}
        sync={sync}
        hostedSettings={scriptedHostedSettings().port}
        blocks={blocks}
        statements={statements}
        selection={selection}
      />
    );
    mounted = await mount(view(undefined));
    await settle();
    for (const selection of [undefined, ...INSTANCE_SECTIONS.map((section) => section.id)]) {
      await mounted.rerender(view(selection));
      await settle();
      expect(drawn(codes()), `codes on ${selection ?? 'the list'}`).toBe(true);
      expect(codes()?.closest('[data-oyl-pane]'), 'inside a pane').toBeNull();
    }
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVERY_CODES_TEXT.typeBackLabel), 'aaaa-bbbb');
    await submitForm(button('I have written them down').closest('form')!);
    await settle();
    expect(codes()).toBeUndefined();
  });

  describe('hands focus to the heading of the pane shown once the codes are put away (#4209; maintainer decision 2026-12-10)', () => {
    /** Put the held codes away from the keyboard, on `selection`, and say what has focus. */
    async function putAwayOn(selection: string | undefined): Promise<Element | null> {
      const scripted = scriptedInstance({ connected: true });
      scripted.port.holdRecoveryCodes(['aaaa-bbbb', 'cccc-dddd']);
      mounted = await mount(
        <InstanceView
          port={scripted.port}
          sync={sync}
          hostedSettings={scriptedHostedSettings().port}
          blocks={blocks}
          statements={statements}
          selection={selection}
        />,
      );
      await settle();
      await typeInto(
        fieldLabelled<HTMLInputElement>(RECOVERY_CODES_TEXT.typeBackLabel),
        'aaaa-bbbb',
      );
      await activateWithKeyboard(button(RECOVERY_CODES_TEXT.done));
      await settle();
      expect(text()).not.toContain('aaaa-bbbb');
      return document.activeElement;
    }

    it('at one pane with nothing chosen: the list’s heading', async () => {
      const focused = await putAwayOn(undefined);
      expect(focused?.tagName).toBe('H2');
      expect(focused?.textContent).toBe(INSTANCE_SECTIONS_LABEL);
      expect(drawn(focused)).toBe(true);
    });

    it('at one pane with a section chosen: that section’s heading', async () => {
      const focused = await putAwayOn('name');
      expect(focused?.tagName).toBe('H2');
      expect(focused?.textContent).toBe(CHANGE_NAME_TEXT.heading);
      expect(focused?.id).toBe(SELECTED_HEADING_ID);
      expect(drawn(focused)).toBe(true);
    });

    it('at two panes: the heading of the section shown, not the list’s', async () => {
      twoPanes();
      const focused = await putAwayOn('name');
      expect(focused?.tagName).toBe('H2');
      expect(focused?.textContent).toBe(CHANGE_NAME_TEXT.heading);
      expect(drawn(focused)).toBe(true);
    });

    it('at two panes with nothing chosen: the heading of the section shown first', async () => {
      twoPanes();
      const focused = await putAwayOn(undefined);
      expect(focused?.tagName).toBe('H2');
      // The scripted instance has account changes unread, so Your devices is
      // shown first (#1208), and Connected's heading is in a hidden box.
      expect(focused?.textContent).toBe('Your devices on this instance');
      expect(drawn(focused)).toBe(true);
    });
  });

  it('keeps a hosted service’s address typed while another section is looked at, and asks nothing more', async () => {
    const scripted = scriptedInstance({ connected: true });
    const hosted = scriptedHostedSettings();
    const view = (selection: string): JSX.Element => (
      <InstanceView port={scripted.port} hostedSettings={hosted.port} selection={selection} />
    );
    mounted = await mount(view('hosted-model'));
    await settle();
    await typeInto(
      fieldLabelled<HTMLInputElement>('The service’s address'),
      'https://half.example',
    );
    await mounted.rerender(view('devices'));
    await settle();
    expect(drawn(fieldLabelled<HTMLInputElement>('The service’s address'))).toBe(false);
    await mounted.rerender(view('hosted-model'));
    await settle();
    expect(fieldLabelled<HTMLInputElement>('The service’s address').value).toBe(
      'https://half.example',
    );
    expect(hosted.presses).toEqual(['read']);
  });

  it('says there is no section at an address it does not list, and links back to all of them', async () => {
    twoPanes();
    mounted = await mount(
      <InstanceView port={scriptedInstance({ connected: true }).port} selection="blocked" />,
    );
    await settle();
    expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe(
      NO_INSTANCE_SECTION_HEADING,
    );
    expect(text()).toContain(NO_INSTANCE_SECTION_TEXT);
    const back = [...mounted.container.querySelectorAll('a')].find(
      (link) => link.textContent === ALL_INSTANCE_SECTIONS_TEXT,
    );
    expect(back?.getAttribute('href')).toBe('#/settings/instance');
  });

  it('draws what the server receives once: under the panes at one pane, ending the detail pane at two', async () => {
    for (const wide of [false, true]) {
      if (wide) twoPanes();
      mounted = await mount(
        <InstanceView port={scriptedInstance({ connected: true }).port} selection="name" />,
      );
      await settle();
      const leads = [...mounted.container.querySelectorAll('h2')].filter(
        (heading) => heading.textContent === INSTANCE_RECEIVES_LEAD,
      );
      expect(leads).toHaveLength(1);
      expect(drawn(leads[0])).toBe(true);
      expect(leads[0]?.closest('[data-oyl-pane]')?.getAttribute('data-oyl-pane') ?? null).toBe(
        wide ? 'detail' : null,
      );
      mounted.unmount();
      mounted = undefined;
      restorePanes?.();
      restorePanes = undefined;
    }
  });

  it('moves focus to the Connect heading once Disconnect has taken the list away', async () => {
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} selection="connection" />);
    await settle();
    await activateWithKeyboard(button('Disconnect'));
    await settle();
    expect(mounted.container.querySelector('[data-oyl-pane]')).toBeNull();
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent).toBe('Connect');
  });
});

/**
 * The not-connected screen's controls, in order, as `main` drew them before
 * #3650 — which left that screen as it was.
 */
const NOT_CONNECTED_CONTROLS: readonly string[] = [
  'TEXTAREA The code, or the line under it',
  'BUTTON Continue',
  'SUMMARY Enter the address yourself',
  'INPUT Server address',
  'INPUT The name other riders will see (optional)',
  'BUTTON Connect',
  'SUMMARY Recover my account',
  'SUMMARY What the server receives from this app',
];
