// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState, type JSX } from 'react';

import { Button } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import type { GamepadPort } from '../game/gamepad-port';
import type { RideController } from '../ride/controller';
import { ControllerPairing } from '../ride/ControllerPairing';
import { GamepadControllers } from '../ride/GamepadControllers';
import { ONE_GESTURE_PER_DEVICE, PairingPanel } from '../ride/SensorPairing';
import type { SteeringController } from '../ride/steering-controller';
import type { SignalStrengthPort } from '../ride/signal-port';
import {
  BLUETOOTH_ABSENT_STILL_WORKS,
  BLUETOOTH_ABSENT_WHERE,
  BluetoothSupportNotice,
} from '../support/BluetoothSupportNotice';
import { ShellSupportNotice } from '../support/ShellSupportNotice';
import { beforeTheAskLabel, bluetoothWhy, LOOK_FOR_DEVICES } from '../support/bluetooth-ask';
import type { BluetoothAskPort } from '../support/bluetooth-ask-port';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { platformCapacitor, shellKind, type ShellKind } from '../support/capacitor';
import type { ShellSupportPort } from '../support/shell-support-port';
import type { SystemSettingsPort } from '../support/system-settings-port';
import { useBluetoothSupport } from '../support/useBluetoothSupport';
import { useShellSupport } from '../support/useShellSupport';

export interface DevicesViewProps {
  /** Stable for the life of the app — see `useBluetoothSupport`. */
  readonly capabilities: CapabilityProbe;
  /**
   * The Android shell's own answer, or `undefined` in a browser (#284).
   *
   * ⚠️ **Present is the question this screen must ask.** Inside the shell the
   * BLE stack is `apps/mobile`'s Capacitor plugin, so `capabilities` — which is
   * `navigator.bluetooth` and `isSecureContext`, read from the WebView —
   * describes a stack the app does not use. It was the *only* question this
   * screen asked until #284, so a rider on Android was told "Sensors cannot be
   * paired in this browser" while the ride screen paired a trainer and drove
   * it. `main.tsx` supplies this only when `isNativeShell` is true, which is
   * the same choice it already makes for the transport.
   */
  readonly shell?: ShellSupportPort | undefined;
  /**
   * The ride controller, mounted above the router — #659. Pairing on this
   * screen is its `pair` and its `unpair`, so a device paired here is the
   * device the Ride screen shows.
   *
   * ⚠️ **Optional, and absent is a real state as well as the accessibility
   * suite's**: `main.tsx` builds no controller where this browser cannot pair,
   * and the screen then explains. Absent where the platform CAN pair is
   * today's dead end — the browser gate's control renders exactly that.
   */
  readonly controller?: RideController | undefined;
  /**
   * Each connected device's signal strength, where the platform gives one —
   * #1435. Only the Android shell does (`ride/signal-port.ts`), so only the
   * shell's branch reads it.
   */
  readonly signal?: SignalStrengthPort | undefined;
  /**
   * #3604: whether each kind of device also offers the platform's own list,
   * beside Apple's accessory sheet, where that is on: nowhere since #5031 (ADR
   * 0120). Only the shell's branch reads it.
   */
  readonly listChooser?: boolean | undefined;
  /**
   * Inside the shell: whether the rider has been told why Android asks for
   * Bluetooth — #1436. Absent, the screen reads on open, as before.
   * @see ../support/bluetooth-ask-port.ts
   */
  readonly bluetoothAsk?: BluetoothAskPort | undefined;
  /**
   * Inside the shell: the way to the Android settings page a notice names —
   * #1436. Absent, a notice keeps its written instruction and no button.
   * @see ../support/system-settings-port.ts
   */
  readonly settings?: SystemSettingsPort | undefined;
  /**
   * The steering controller — #1826. Paired beneath the trainer and sensors,
   * through its own client, where this platform can pair at all. Absent, the
   * screen offers no controller block.
   */
  readonly steering?: SteeringController | undefined;
  /**
   * The gamepads — #2358, through #1821's port. Absent is the platform's, as
   * the HUD's: a gamepad pairs with the operating system, so the Controllers
   * section is on the screen in every state, beneath everything else.
   */
  readonly gamepads?: GamepadPort | undefined;
}

/**
 * The page where an athlete pairs, checks and forgets their trainer and each
 * sensor — #659.
 *
 * ## Until #659 there was deliberately no pairing button here
 *
 * #48's first criterion rejects *"a silently non-functional pairing control"*,
 * and pairing was #49's, on the Ride screen — so this page said "Not built
 * yet" and offered nothing, while Home and the More tab both sent a new rider
 * here to pair. The owner ruled (2026-09-27) that pairing lives HERE. The
 * block moved from the Ride screen to `ride/SensorPairing.tsx` §`PairingPanel`
 * and drives the same controller; it is shown only behind the same check that
 * guarded the old message — `support.canPair` — and only with a controller, so
 * #48's rule still holds: no control is rendered that cannot work.
 *
 * ## Controls first
 *
 * #654's ruling 3: where pairing works, the pairing list comes first and what
 * the platform cannot do is beneath it in a `<details>` — the support notice
 * in its can-pair state included, because that state renders no control (see
 * `SensorPairing.tsx`'s header).
 * Every OTHER state keeps its notice visible, first, as before: a radio that
 * is off or a permission not granted is the thing to read, and its *Check
 * again* must not be inside a disclosure.
 *
 * ## Two platforms, two questions, and why they are two components
 *
 * #284: inside the Android shell the honest answer comes from the plugin, not
 * from `navigator.bluetooth`. The branch is on {@link DevicesViewProps.shell}
 * rather than on a platform name, for the reason `support/capacitor.ts` gives —
 * the presence of the port *is* `main.tsx`'s `isNativeShell` decision, already
 * taken once, in the one place that may read a global.
 *
 * It is two components rather than one with a conditional because each holds a
 * hook, and a hook cannot be called behind an `if`.
 *
 * ⚠️ **The notice keeps its place in the tree across every state but the
 * pairing one.** `DevicesView.shell.a11y.test.tsx` asserts the live region's
 * node IDENTITY from "Checking" to "unanswered" (#322), so the notice is the
 * same element at the same index in both, and only the can-pair branch moves
 * it.
 */
export function DevicesView({
  capabilities,
  shell,
  controller,
  signal,
  listChooser,
  bluetoothAsk,
  settings,
  steering,
  gamepads,
}: DevicesViewProps): JSX.Element {
  return (
    <>
      {shell === undefined ? (
        <BrowserDevices capabilities={capabilities} controller={controller} steering={steering} />
      ) : (
        <ShellDevices
          port={shell}
          controller={controller}
          signal={signal}
          listChooser={listChooser === true}
          ask={bluetoothAsk}
          settings={settings}
          steering={steering}
        />
      )}
      <GamepadControllers pads={gamepads} />
    </>
  );
}

/** Said where the platform can pair and this build was given no controller. */
/**
 * What stays visible beside *one user gesture per device* in a browser — ADR
 * 0003 D-7 rule 5 (#659's review): the constraints of the working path are
 * not to be hidden, and a closed `<details>` is one press from hidden.
 */
const BROWSER_LIMITS: readonly string[] = [
  'There is no silent reconnect: after a reload, each device is chosen again.',
  'Recording does not continue in the background: keep this tab open and in front while you ride.',
];

/**
 * The sentences the Devices screen never tucks into its disclosure where a
 * browser can pair — #666, ADR 0003 D-7 rule 5 and docs/agents/web-bluetooth.md §8.
 * `a11y/kept-visible.a11y.test.tsx` holds them.
 */
export const DEVICES_KEPT_VISIBLE: readonly string[] = [ONE_GESTURE_PER_DEVICE, ...BROWSER_LIMITS];

/**
 * What stays on the screen where a browser has no Bluetooth at all — #1023:
 * where pairing does work, and what still works here. Kept-visible boxes
 * toned as information, after the status's one line and its "more".
 */
export const DEVICES_NO_BLUETOOTH_KEPT_VISIBLE: readonly string[] = [
  BLUETOOTH_ABSENT_WHERE,
  BLUETOOTH_ABSENT_STILL_WORKS,
];

/**
 * What the Android shell does that a browser cannot — #2669. Until then this
 * sentence said the shell had no silent reconnect either, which was true: the
 * transport could reach a device again with no chooser, and nothing kept the
 * device's id across a restart to ask it with. `ride/remembered-sensors.ts`
 * keeps it now, and the ride controller reconnects.
 */
export const PHONE_RECONNECTS =
  'This phone remembers the devices you pair and reconnects to them by itself when the app opens or a link drops. Forget one to stop that.';

/**
 * The shell's equivalent. No background sentence: the Android shell keeps a
 * ride alive with its foreground service (#524), so saying it cannot would be
 * false there.
 */
const PHONE_LIMITS: readonly string[] = [PHONE_RECONNECTS];

/**
 * What CoreBluetooth state restoration cannot do — #1763. iOS brings a ride's
 * sensors back after IT ends the app to reclaim memory
 * (`apps/mobile/ios/App/App/RideRestorationCentral.swift`), and never after
 * the rider swipes the app away: Apple's Core Bluetooth Background Processing
 * guide treats that as the rider ending it. Said only in the iOS app, where
 * it is the one limit a rider can act on.
 */
export const IOS_FORCE_QUIT =
  'If you swipe the app away during a ride, iOS does not open it again: nothing more is recorded until you open it yourself.';

/** The phone's limits in the shell this is — the iOS app's adds {@link IOS_FORCE_QUIT}. */
function phoneLimits(kind: ShellKind | undefined): readonly string[] {
  return kind === 'ios' ? [...PHONE_LIMITS, IOS_FORCE_QUIT] : PHONE_LIMITS;
}

/**
 * The sentences the Devices screen never tucks where the Android shell can
 * pair — {@link DEVICES_KEPT_VISIBLE}'s counterpart (#1048), held by
 * `a11y/kept-visible.a11y.test.tsx`.
 */
export const DEVICES_SHELL_KEPT_VISIBLE: readonly string[] = [
  ONE_GESTURE_PER_DEVICE,
  ...PHONE_LIMITS,
];

function NoController(): JSX.Element {
  return (
    <StatusMessage tone="warning" label="Not available">
      Pairing is not available in this build of the app, so there is nothing to list.
    </StatusMessage>
  );
}

/** The Devices screen in a browser — Web Bluetooth's answer. */
function BrowserDevices({
  capabilities,
  controller,
  steering,
}: {
  readonly capabilities: CapabilityProbe;
  readonly controller: RideController | undefined;
  readonly steering: SteeringController | undefined;
}): JSX.Element {
  const { support, recheck } = useBluetoothSupport(capabilities);
  const notice = <BluetoothSupportNotice support={support} onRecheck={recheck} />;

  if (support?.canPair === true && controller !== undefined) {
    return (
      <>
        {/* #942: a shorter gap above the garage than a section's, which pays
            for the cards' own padding — the first Pair button stays as high
            on a phone as it was before the cards (devices.browser.spec.ts). */}
        <h2 className="tw:mt-lg">Your trainer and sensors</h2>
        <PairingPanel
          controller={controller}
          summary="What this browser can and cannot do"
          limits={BROWSER_LIMITS}
        >
          {notice}
        </PairingPanel>
        {steering === undefined ? null : <ControllerPairing controller={steering} />}
      </>
    );
  }

  return (
    <>
      <h2>This browser</h2>
      {notice}
      <h2>Paired sensors</h2>
      {support === undefined ? (
        // Three states, not two. `support` is `undefined` while the probe is in
        // flight, and `support?.canPair === true` collapses that into the same
        // branch as a browser that genuinely cannot pair -- so the page told the
        // athlete "Sensors cannot be paired in this browser" *while the notice
        // above it still said "Checking"*.
        <p className="oyl-muted">Waiting for the browser check to finish.</p>
      ) : support.canPair ? (
        <NoController />
      ) : (
        <p className="oyl-muted">
          Sensors cannot be paired in this browser, so there is nothing to list.
        </p>
      )}
    </>
  );
}

/**
 * The Devices screen inside the Android shell — the plugin's answer (#284).
 *
 * The browser half's three states, and the third one deliberately: `undefined`
 * is "not known yet", which is a different thing from "cannot pair". Reading
 * `support?.canPair === true` here would tell a rider their phone cannot pair
 * sensors while the notice above still said "Checking", and on Android the read
 * is the one that raises the permission dialog, so that window is as long as
 * the rider takes to answer it.
 *
 * ⚠️ **Four since #322**, because `undefined` is no longer permanent: the read
 * is bounded, so "not known yet" now has a successor that is still not a
 * verdict. `unanswered` is that successor and it needs its own sentence for
 * exactly the reason the `undefined` branch needed one.
 *
 * ⚠️ **And since #659 the can-pair state pairs**, with the Capacitor
 * transport `main.tsx` built for the same controller — it used to say
 * "Sensors are paired on the Ride screen".
 */
function ShellDevices({
  port,
  controller,
  signal,
  listChooser,
  ask,
  settings,
  steering,
}: {
  readonly port: ShellSupportPort;
  readonly controller: RideController | undefined;
  readonly signal: SignalStrengthPort | undefined;
  readonly listChooser: boolean;
  readonly ask: BluetoothAskPort | undefined;
  readonly settings: SystemSettingsPort | undefined;
  readonly steering: SteeringController | undefined;
}): JSX.Element {
  // #1436: the first read is the one that raises Android's dialog, so a rider
  // who has not been told why yet is told first, and the read waits for
  // their press. Its own component below, because the read is a hook.
  const [explaining, setExplaining] = useState(() => ask !== undefined && !ask.askedBefore());
  if (explaining) {
    return (
      <BeforeAndroidAsks
        onLook={() => {
          ask?.noteAsked();
          setExplaining(false);
        }}
      />
    );
  }
  return (
    <ShellDevicesAsked
      port={port}
      controller={controller}
      signal={signal}
      listChooser={listChooser}
      settings={settings}
      steering={steering}
    />
  );
}

/**
 * Said before Android's permission dialog — #1436. Same headings as every
 * other state, so the screen does not change shape under the rider; the one
 * control is the press that lets Android ask.
 */
function BeforeAndroidAsks({ onLook }: { readonly onLook: () => void }): JSX.Element {
  // #3239: the iOS app's own sentence, where its system is the one asking.
  const kind = shellKind(platformCapacitor());
  return (
    <>
      <h2>This phone</h2>
      <StatusMessage tone="info" label={beforeTheAskLabel(kind)}>
        {bluetoothWhy(kind)}
      </StatusMessage>
      <Button onClick={onLook}>{LOOK_FOR_DEVICES}</Button>
      <h2>Paired sensors</h2>
      <p className="oyl-muted">Nothing has been looked for yet, so there is nothing to list.</p>
    </>
  );
}

/** The shell's Devices screen once Android may ask — the screen before #1436. */
function ShellDevicesAsked({
  port,
  controller,
  signal,
  listChooser,
  settings,
  steering,
}: {
  readonly port: ShellSupportPort;
  readonly controller: RideController | undefined;
  readonly signal: SignalStrengthPort | undefined;
  readonly listChooser: boolean;
  readonly settings: SystemSettingsPort | undefined;
  readonly steering: SteeringController | undefined;
}): JSX.Element {
  const { support, recheck } = useShellSupport(port);
  const notice = (
    <ShellSupportNotice
      support={support}
      onRecheck={recheck}
      onOpenSettings={
        settings === undefined
          ? undefined
          : (page) => {
              void settings.openSystemSettings(page);
            }
      }
    />
  );

  if (support?.canPair === true && controller !== undefined) {
    return (
      <>
        {/* #942: a shorter gap above the garage than a section's, which pays
            for the cards' own padding — the first Pair button stays as high
            on a phone as it was before the cards (devices.browser.spec.ts). */}
        <h2 className="tw:mt-lg">Your trainer and sensors</h2>
        <PairingPanel
          controller={controller}
          summary="What this phone can and cannot do"
          limits={phoneLimits(shellKind(platformCapacitor()))}
          signal={signal}
          listChooser={listChooser}
        >
          {notice}
        </PairingPanel>
        {steering === undefined ? null : <ControllerPairing controller={steering} />}
      </>
    );
  }

  return (
    <>
      <h2>This phone</h2>
      {notice}
      <h2>Paired sensors</h2>
      {support === undefined ? (
        <p className="oyl-muted">Waiting for the check to finish.</p>
      ) : support.kind === 'unanswered' ? (
        // ⚠️ A fourth branch, and it is here because the third one would be an
        // overclaim (#322). `canPair` is false for an unanswered check, so
        // without this the screen would say "Sensors cannot be paired on this
        // phone" — a verdict — on the strength of a question that got no reply.
        <p className="oyl-muted">
          The check did not finish, so there is nothing to list. This says nothing about the sensors
          themselves.
        </p>
      ) : support.canPair ? (
        <NoController />
      ) : (
        <p className="oyl-muted">
          Sensors cannot be paired on this phone right now, so there is nothing to list.
        </p>
      )}
    </>
  );
}
