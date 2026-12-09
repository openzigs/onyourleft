// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The tablet's half of the side camera: pair a phone, start and stop it,
 * and say where it is** — #529,
 * [ADR 0033](../../../../docs/adr/0033-side-camera-link.md).
 *
 * A section of the Camera screen. In the order a rider meets it:
 *
 * 1. **Pair a phone** shows the offer code (D-1).
 * 2. **Read the phone's code** turns THIS tablet's FRONT camera on — only
 *    with the consent already given above it, because scanning is camera use
 *    (D-4) — shows what it sees while it looks (#557), reads the phone's
 *    answer, and gives the camera back as it found it.
 * 3. Once paired: the phone's state in words (#529's *"pairing, framing,
 *    filming, stopped, or link lost"*), **Start filming**, **Stop filming**,
 *    what became of the last command, and **End pairing**.
 *
 * ⚠️ **Since #1061 the phone's picture IS on this screen**, and a reviewer who
 * remembers *"no picture of the phone's is ever on this screen"* (the owner's
 * #527 ruling, *"the tablet shows state only"*) is reading the old file: the
 * owner reversed it on 2026-10-03, and
 * [ADR 0044](../../../../docs/adr/0044-side-camera-live-view-and-snapshot.md)
 * D-1 superseded ADR 0033 D-6 on this path. While the phone is framing or
 * filming, `camera/SideLiveView.tsx` shows the latest picture with the outline
 * of where the model found the rider in it, below the phone's state and the
 * framing check, which stays the primary signal in words. It is absent — not
 * hidden — once the link is lost or the pairing ends. The other picture this
 * screen shows is its OWN front camera's, while it reads the phone's code
 * (#557, `camera/ScanViewfinder.tsx`). Both hold Android's secure window flag
 * while they are on screen (ADR 0044 D-12). What the analysis text reads is
 * still `camera/side-analysis-port.ts` §`SideAnalysisState` — counts, and
 * whether the camera is where it was last time — and nothing says anything
 * about a body (ADR 0030).
 *
 * ⚠️ **The pairing is not this component's.** It is held by the port
 * (`side-pairing-port.ts` §`currentSideCamera`) so that leaving this screen to
 * ride does not end it; this component only shows and drives it.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react';

import { Button } from '../design/Button';
import { SectionHeading } from '../design/SectionHelp';
import { StatusMessage } from '../design/StatusMessage';
import { ACCOUNT_UNCONFIRMED_TEXT } from '../instance/account-unconfirmed';
import { PairingCode } from '../camera/PairingCode';
import type { CameraFacing } from '../camera/camera-port';
import type { CameraController } from '../camera/session';
import { ScanViewfinder } from '../camera/ScanViewfinder';
import { SideLiveView } from '../camera/SideLiveView';
import { SideSnapshotControl, SnapshotsNotKept } from '../camera/SideSnapshotControl';
import type { SideSnapshotPort } from '../camera/side-snapshot-port';
import { PAIRING_REFUSAL_TEXT, type PairingRefusal } from '../camera/side-link-code';
import {
  SIDE_PAIRING_END_TEXT,
  SIDE_PHONE_STATE_TEXT,
  SIDE_STOP_REASON_TEXT,
  sideCommandText,
} from '../camera/side-link';
import type {
  SideCameraControlPort,
  SideControlState,
  SidePairingPort,
  TabletSidePairing,
} from '../camera/side-pairing-port';
import type {
  SideAnalysisPort,
  SideAnalysisState,
  SideFramingState,
  SideUnavailableReason,
} from '../camera/side-analysis-port';
import { FRAMING_VERDICT_TEXT } from '../camera/framing';
import { PAIRING_READER_UNLOADED, usePairingScan } from '../camera/usePairingScan';

/**
 * The tablet's own next step while its offer is up — #557. Shown beside the
 * button that does it, and read out with it (`aria-describedby`).
 */
export const TABLET_NEXT_STEP =
  'once the phone shows its own code, press “Read the phone’s code” and turn this tablet’s ' +
  'screen towards the phone’s.';

const NEXT_STEP_ID = 'oyl-side-control-next';

/** What the tablet is told when reading the phone's code needs a camera it has not agreed to. */
export const TABLET_SCAN_NEEDS_CONSENT =
  'Reading the phone’s code uses this tablet’s camera. Agree to the camera above first, then ' +
  'press “Read the phone’s code” again.';

const TITLE_ID = 'oyl-side-control-title';

/**
 * How many {@link Offer} sections are showing each offer right now — the count
 * the void on leaving reads, so a same-tick remount of a section showing the
 * same offer does not void it (#550's second review). Keyed weakly by the
 * pairing's control, so an offer nobody holds takes its count with it.
 */
const OFFERS_ON_SCREEN = new WeakMap<SideCameraControlPort, number>();

export interface SideCameraControlProps {
  readonly controller: CameraController;
  readonly pairing: SidePairingPort;
  /**
   * Where *Save snapshot* holds a picture for its ride (#1063,
   * `camera/snapshot-keeper.ts`), or `undefined` where there is no ride to
   * keep one with — and then the control is not offered.
   */
  readonly snapshots?: SideSnapshotPort | undefined;
}

export function SideCameraControl({
  controller,
  pairing,
  snapshots,
}: SideCameraControlProps): JSX.Element {
  const [current, setCurrent] = useState<TabletSidePairing | undefined>(() => {
    // An offer this screen voided on its way out (D-4, {@link Offer}) is not
    // news on the way back in: the rider left, and "You ended the session"
    // would be a sentence about something they did not do. They meet "Pair a
    // phone" instead. A pairing that ended any other way is still told.
    const held = pairing.currentSideCamera();
    const state = held?.control.sideControlState();
    return state !== undefined && state.ended === 'ended-here' && !state.answered
      ? undefined
      : held;
  });
  const [refusal, setRefusal] = useState<PairingRefusal | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const pair = useCallback(() => {
    setBusy(true);
    setRefusal(undefined);
    void pairing.offerSideCamera().then((made) => {
      setBusy(false);
      if (typeof made === 'object') {
        setCurrent(made);
      } else {
        setCurrent(undefined);
        setRefusal(made);
      }
    });
  }, [pairing]);

  return (
    <section aria-labelledby={TITLE_ID}>
      {/* #1013: what the pairing needs is the section's one line; what it is
        and what is not remembered are behind its ⓘ. */}
      <SectionHeading
        level={3}
        id={TITLE_ID}
        help={
          <>
            <p>
              Pair a spare phone on a tripod beside the bike, and start and stop its camera from
              this tablet.
            </p>
            <p>Nothing about the pairing is remembered: you scan again every session.</p>
          </>
        }
      >
        A side camera on a tripod
      </SectionHeading>
      <p>Both devices must be on the same Wi-Fi.</p>
      {/*
        #1063's review: snapshots a saved ride could not write, counted, and
        said whether or not a phone is paired now.
      */}
      {snapshots === undefined ? null : <SnapshotsNotKept snapshots={snapshots} />}
      {current === undefined ? (
        <>
          <Button variant="secondary" onClick={pair} disabled={busy}>
            Pair a phone
          </Button>
          {refusal === undefined ? null : (
            <StatusMessage tone="warning" live>
              {PAIRING_REFUSAL_TEXT[refusal]}
            </StatusMessage>
          )}
        </>
      ) : (
        <Paired
          controller={controller}
          pairing={current}
          snapshots={snapshots}
          again={pair}
          busy={busy}
        />
      )}
    </section>
  );
}

function Paired({
  controller,
  pairing,
  snapshots,
  again,
  busy,
}: {
  readonly controller: CameraController;
  readonly pairing: TabletSidePairing;
  readonly snapshots: SideSnapshotPort | undefined;
  readonly again: () => void;
  readonly busy: boolean;
}): JSX.Element {
  const state = useControlState(pairing.control);

  if (state.ended !== undefined) {
    return (
      <>
        <StatusMessage tone={state.ended === 'ended-here' ? 'info' : 'warning'} live>
          {SIDE_PAIRING_END_TEXT[state.ended]}
        </StatusMessage>
        <PhoneState state={state} />
        {pairing.analysis === undefined ? null : <Analysis analysis={pairing.analysis} />}
        <Button variant="secondary" onClick={again} disabled={busy}>
          Pair a phone
        </Button>
      </>
    );
  }
  if (!state.answered) {
    return <Offer controller={controller} pairing={pairing} />;
  }
  return (
    <>
      <Controls control={pairing.control} state={state} />
      {pairing.analysis === undefined ? null : <Analysis analysis={pairing.analysis} />}
      {/*
        #1061: the picture, below the controls and the words, and only while
        the phone is framing or filming — so a lost link or a stop REMOVES it.
        Watching it is what asks the model for its picture back
        (`side-live-view-port.ts` §`onSideLiveView`).
      */}
      {pairing.liveView !== undefined &&
      (state.phone === 'framing' || state.phone === 'filming') ? (
        <SideLiveView view={pairing.liveView} controller={controller} />
      ) : null}
      {/*
        #1063: one press, one picture — only beside the live view, and only
        while it has a picture on screen (ADR 0044 D-3).
      */}
      {pairing.liveView !== undefined &&
      pairing.snapshots !== undefined &&
      snapshots !== undefined &&
      (state.phone === 'framing' || state.phone === 'filming') ? (
        <SideSnapshotControl
          view={pairing.liveView}
          source={pairing.snapshots}
          snapshots={snapshots}
        />
      ) : null}
    </>
  );
}

/**
 * What the tablet says about the pictures, by where the model is — #530.
 *
 * ⚠️ **About the tablet and the camera, never the body** (ADR 0030): how many
 * pictures were looked at and how many were skipped, and nothing a model
 * found in them.
 */
export function sidePicturesText(state: SideAnalysisState): string {
  const looked = state.posed + state.noRider + state.unreadable;
  if (state.place === 'computer') {
    return computerPicturesText(state, looked);
  }
  if (state.place === 'instance') {
    return instancePicturesText(state, looked);
  }
  switch (state.model) {
    case 'waiting':
      return 'The phone’s pictures are looked at on this tablet as they arrive, shown here until the next one replaces them, and then thrown away. None has arrived yet.';
    case 'loading':
      return 'Loading the pose model on this tablet. Pictures arriving meanwhile wait, one at a time.';
    case 'unavailable':
      return 'This tablet could not load its pose model, so the phone’s pictures are not being looked at. They are still thrown away as they arrive.';
    case 'ready':
      return (
        `Pictures looked at on this tablet and thrown away: ${String(looked)}, ` +
        `with you in ${String(state.posed)} of them. ` +
        `Skipped because the tablet was busy: ${String(state.skipped)}.`
      );
  }
}

/**
 * The same, when the rider switched the side camera over to their own
 * computer (#553, ADR 0033 D-11). ⚠️ **Every sentence says the pictures go to
 * the computer**, because that is the promise the switch changed; none says
 * what the computer found.
 */
function computerPicturesText(state: SideAnalysisState, looked: number): string {
  switch (state.model) {
    case 'waiting':
      return 'The phone’s pictures are sent on to your computer as they arrive, and not kept on this tablet. None has arrived yet.';
    case 'loading':
      return 'Sending the first picture to your computer. Pictures arriving meanwhile wait, one at a time.';
    case 'unavailable':
      return 'Your computer could not be reached or did not answer, so no more pictures are being sent to it. They are still thrown away here as they arrive.';
    case 'ready':
      return (
        `Pictures sent to your computer and not kept here: ${String(looked)}, ` +
        `with you in ${String(state.posed)} of them. ` +
        `Skipped because your computer was busy: ${String(state.skipped)}.` +
        computerNobodyText(state)
      );
  }
}

/**
 * Why the rider's instance stopped looking at pictures, in words — #1106. The
 * owner's ruling: a model that takes no picture *"is refused cleanly, with a
 * message that says why"*, and so is every other stop. ⚠️ **Each says no more
 * pictures are sent**, because that is what the rider needs to know first.
 */
export const SIDE_INSTANCE_STOPPED_TEXT: Readonly<Record<SideUnavailableReason, string>> = {
  'instance-without-pictures':
    'Your instance does not take pictures: it runs a version from before this. No more pictures are being sent to it.',
  'pictures-off':
    'Your instance has no model that takes pictures: its operator has not named one. No more pictures are being sent to it, and none was kept.',
  'no-hosted-service':
    'Your instance could not use the service you agreed to: it holds no key of yours for it, or your key is now for another service. No more pictures are being sent. On the Camera page, ask your instance which service your key is for.',
  'model-without-pictures':
    'The model answered that it does not take pictures, so it cannot look at the side camera’s. No more pictures are being sent. Choose a model that takes pictures.',
  'not-sealed':
    'The sealed connection to your instance is not available, or this device is no longer signed in, so no picture is being sent.',
  'switched-off':
    'Sending the side camera’s pictures to your instance was switched off, so none is being sent.',
  'not-answering':
    'Your instance gave no usable answer about several pictures in a row, so no more are being sent to it.',
  // #3983: the hosted sign-up's hold.
  'account-unconfirmed': `No more pictures are being sent to your instance. ${ACCOUNT_UNCONFIRMED_TEXT}`,
};

/**
 * The same, when the rider switched the side camera over to their instance
 * (#1106). ⚠️ **Every sentence says the pictures go to the instance**, because
 * that is the promise the switch changed; none says what the model found.
 *
 * Since #2175 two more: with the hosted switch on, the sentence after the
 * first NAMES the service the instance sends each picture on to, as the
 * hosted consent does ({@link sideInstanceOnToText}); and pictures the
 * instance turned away for coming too often are counted on their own, not as
 * failures ({@link instanceRateLimitedText}) — as a part of the pictures sent,
 * since #2192.
 */
function instancePicturesText(state: SideAnalysisState, looked: number): string {
  const onTo = sideInstanceOnToText(state.hostedService);
  switch (state.model) {
    case 'waiting':
      return `The phone’s pictures are sealed and sent on to your instance, about one a second, and not kept on this tablet.${onTo} None has arrived yet.`;
    case 'loading':
      return `Sending the first picture to your instance, sealed.${onTo} Pictures arriving meanwhile wait, one at a time.`;
    case 'unavailable':
      return (
        `${SIDE_INSTANCE_STOPPED_TEXT[state.unavailableBecause ?? 'not-answering']} ` +
        'Pictures are still thrown away here as they arrive.'
      );
    case 'ready':
      // #2192: a picture the instance turned away was still sealed and sent,
      // so it is counted among the sent, and the turned-away count is told as
      // a part OF that count, naming it — never beside a sent count that
      // leaves it out, which read as a contradiction. The hosted sentence
      // stays straight after the first and says it covers pictures READ, as
      // the turned-away ones were never forwarded.
      return (
        `Pictures sealed and sent to your instance, and not kept here: ${String(looked + state.rateLimited)}, ` +
        `with you in ${String(state.posed)} of them.` +
        onTo +
        instanceRateLimitedText(state.rateLimited, looked + state.rateLimited) +
        ` Not sent, because one was already with your instance: ${String(state.skipped)}.`
      );
  }
}

/**
 * The sentence naming the hosted service the instance sends each picture on
 * to, with its leading space, or nothing when the instance's own model looks
 * at them (#2175). `host` is the host the rider's hosted consent named
 * (`camera/instance-pose.ts` §`sideInstanceHostedService`).
 */
function sideInstanceOnToText(host: string | undefined): string {
  return host === undefined
    ? ''
    : ` Your instance sends each one it reads on to ${host}, the service your own key is for.`;
}

/**
 * How many of the pictures sent the instance turned away unread for coming
 * too often, with its leading space, or nothing when none was (#2175). Since
 * #2192 these are a part of the sent count it follows, not apart from it.
 */
function instanceRateLimitedText(count: number, sent: number): string {
  return count === 0
    ? ''
    : ` Of the ${String(sent)} sent, turned away by your instance unread, because it was asked too often: ${String(count)}.`;
}

/**
 * Why the computer's answers came to nobody, when any did — #761. ⚠️ About
 * the computer's ANSWERS, never the body: which of them said nobody was there,
 * which placed too little to use, and which placed points no person on a
 * bicycle could have. The last is the one a rider can act on: it says their
 * computer's model is guessing. That the tablet uses NONE of these answers is
 * a sentence of its own, because as a trailing clause it read as applying to
 * the last count only (#813).
 */
function computerNobodyText(state: SideAnalysisState): string {
  if (state.noRider === 0) {
    return '';
  }
  const because = state.noRiderBecause;
  return (
    ` Your computer said nobody was there in ${String(because['said-nobody'])}, ` +
    `found too little of you to use in ${String(because['too-few-points'])}, ` +
    `and placed points no one on a bicycle could have in ${String(because.implausible)}. ` +
    'This tablet uses none of those answers.'
  );
}

/** What the tablet says about the framing check (ADR 0033 D-7), by where it has got to. */
export const SIDE_FRAMING_TEXT: Readonly<Record<SideFramingState, string>> = {
  checking: 'Checking whether the camera is where it was last time.',
  matches: FRAMING_VERDICT_TEXT.matches,
  differs: FRAMING_VERDICT_TEXT.differs,
  'no-reference': FRAMING_VERDICT_TEXT['no-reference'],
  'not-checked':
    'The session ended before the camera’s position could be checked, so it will only be compared with itself.',
};

function useAnalysisState(analysis: SideAnalysisPort): SideAnalysisState {
  return useSyncExternalStore(
    (listener) => analysis.onSideAnalysisChange(listener),
    () => analysis.sideAnalysisState(),
    () => analysis.sideAnalysisState(),
  );
}

function Analysis({ analysis }: { readonly analysis: SideAnalysisPort }): JSX.Element {
  const state = useAnalysisState(analysis);
  return (
    <>
      {/*
        Not a live region: the count changes five times a second while the
        phone films, and a screen reader told each one would say nothing else.
        The framing check below changes once, and is announced.
      */}
      <p data-oyl-side-pictures={state.model}>{sidePicturesText(state)}</p>
      <StatusMessage tone={state.framing === 'differs' ? 'warning' : 'info'} live>
        {SIDE_FRAMING_TEXT[state.framing]}
      </StatusMessage>
    </>
  );
}

function useControlState(control: SideCameraControlPort): SideControlState {
  return useSyncExternalStore(
    (listener) => control.onSideControlChange(listener),
    () => control.sideControlState(),
    () => control.sideControlState(),
  );
}

function Offer({
  controller,
  pairing,
}: {
  readonly controller: CameraController;
  readonly pairing: TabletSidePairing;
}): JSX.Element {
  const [scanning, setScanning] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  /**
   * Whether THIS section turned the front camera on, so it gives it back
   * again — and only then: a front camera the rider already had on is theirs.
   * A ref, because it is read when the section goes away, not rendered.
   */
  const turnedOn = useRef(false);
  /**
   * Which way the rider's OWN camera faced, when this section turned it round
   * to the front to read the code (#557) — so it is turned back rather than
   * off. `undefined` when no camera was on.
   */
  const restore = useRef<CameraFacing | undefined>(undefined);

  /** Give the camera back as this section found it: off, or facing the way it was. */
  const giveBack = useCallback(() => {
    if (!turnedOn.current) {
      return;
    }
    turnedOn.current = false;
    const facing = restore.current;
    restore.current = undefined;
    if (facing === undefined) {
      controller.turnOff();
    } else {
      void controller.turnOn(facing);
    }
  }, [controller]);

  const stopScanning = useCallback(() => {
    setScanning(false);
    giveBack();
  }, [giveBack]);

  // ADR 0033 D-4: the offer is *"void once an answer is accepted and when the
  // pairing screen closes"*. This section is the pairing screen's offer, so
  // when it goes away with the offer still unanswered, the offer goes too —
  // the five-minute expiry (`side-link.ts` §`OFFER_LIFETIME_MILLISECONDS`)
  // stays as the bound for a screen left open. An ANSWERED pairing is not
  // touched: it outlives the screen so the rider can ride.
  //
  // ⚠️ **Decided a microtask later, and only if no section showing THIS offer
  // came straight back.** React's StrictMode (which `main.tsx` renders under)
  // runs every effect's cleanup and setup a second time on mount, in one
  // synchronous pass; ending the offer in the cleanup itself would void every
  // offer the moment it was shown, in development. `SideCameraControl.test.tsx`
  // §"StrictMode" is the test that says so. ⚠️ **Counted per offer, not per
  // component instance** (#550's second review): a remount in the same tick —
  // a key change, a parent swapping its subtree — is a NEW instance showing
  // the same offer, and a per-instance flag let the old one's microtask void
  // the code the new one had just put on screen. §"a remount in the same tick"
  // is its test.
  useEffect(() => {
    const { control } = pairing;
    OFFERS_ON_SCREEN.set(control, (OFFERS_ON_SCREEN.get(control) ?? 0) + 1);
    return () => {
      OFFERS_ON_SCREEN.set(control, (OFFERS_ON_SCREEN.get(control) ?? 1) - 1);
      queueMicrotask(() => {
        if ((OFFERS_ON_SCREEN.get(control) ?? 0) === 0 && !control.sideControlState().answered) {
          control.endSidePairing();
        }
      });
    };
  }, [pairing]);

  // Leaving mid-scan leaves no camera on that this section turned on (D-4:
  // *"discarded as soon as a code is read or scanning is cancelled"*), and a
  // rider's own camera it turned round is turned back.
  //
  // ⚠️ **Including a camera still coming on when the section went** (#550's
  // second review): `turnOn` can take a few hundred milliseconds, or as long
  // as the platform's permission prompt is up, and a section that left in
  // that window found `turnedOn` false here and did nothing — then the camera
  // came on with no screen owning it. `mounted` is what `startScanning` reads
  // when the camera arrives, and it gives the camera straight back.
  // `side-camera.ts` §`turnOnForFraming` is the phone's half of the same rule.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      giveBack();
    };
  }, [giveBack]);

  // #566's review: "Read the phone's code" has focus the moment it appears,
  // so a double Enter or tap used to start two `turnOn`s at once — and the
  // second `startCamera` replaced the session the first had opened, leaving a
  // stream running that nothing could stop. One start at a time; a press
  // while one is on its way is the same press. A ref rather than state,
  // because two presses in one tick both read the state from before either.
  // Not `disabled`: that would take focus off the control the rider is on
  // (`design/Button.tsx` §`disabled`), and a no-op press says nothing wrong.
  const starting = useRef(false);

  const startScanning = useCallback(() => {
    if (starting.current) {
      return;
    }
    setProblem(undefined);
    const before = controller.state();
    if (before.live && before.facing === 'user') {
      setScanning(true);
      return;
    }
    // #557: the FRONT camera, so the two screens can face each other and the
    // rider can see the viewfinder below. A back camera the rider left on is
    // turned round for the read (`session.ts` §`turnOn`) and back afterwards.
    const facing = before.live ? before.facing : undefined;
    starting.current = true;
    void controller.turnOn('user').then((failed) => {
      if (failed === undefined) {
        starting.current = false;
        turnedOn.current = true;
        restore.current = facing;
      } else if (facing !== undefined) {
        // The rider's own camera went off to be turned round, and the front
        // one would not come on: theirs comes back. The guard stays set until
        // it has (#566's re-review) — a press during the restore finds no
        // live camera and would start a second `turnOn` beside it. `turnOn`
        // never rejects, so `finally` is the settle.
        void controller.turnOn(facing).finally(() => {
          starting.current = false;
        });
      } else {
        starting.current = false;
      }
      if (!mounted.current) {
        // Nobody is here to scan with it: give it back at once.
        giveBack();
        return;
      }
      if (failed === undefined) {
        setScanning(true);
      } else {
        setProblem(
          failed === 'no-consent'
            ? TABLET_SCAN_NEEDS_CONSENT
            : 'This tablet’s camera would not turn on. The Camera section above says why.',
        );
      }
    });
  }, [controller, giveBack]);

  usePairingScan(
    controller,
    scanning,
    (code) => {
      void pairing.acceptSidePhoneCode(code).then((refused) => {
        if (refused === undefined) {
          // The control state now says `answered`, which replaces this section.
          stopScanning();
        } else if (refused !== 'wrong-code') {
          // The tablet's own offer, read off its own screen's reflection, is
          // the one refusal said nowhere: every other one is the rider's to act
          // on, and scanning stops so the sentence is not replaced.
          stopScanning();
          setProblem(PAIRING_REFUSAL_TEXT[refused]);
        }
      });
    },
    () => {
      // The reader would not load: stop, give back a camera this section
      // turned on for the scan, and say so rather than "Looking…" for ever.
      stopScanning();
      setProblem(PAIRING_READER_UNLOADED);
    },
  );

  return (
    <>
      <ol>
        <li>
          On the phone, open <a href="#/camera/side">Side camera</a>, turn its camera on, and hold
          it so it can see this code.
        </li>
        <li>
          The phone then shows a code of its own. On this tablet, press “Read the phone’s code”, and
          hold the two screens facing each other so this tablet’s front camera can see it.
        </li>
      </ol>
      <PairingCode
        code={pairing.offerCode}
        label="Pairing code for the side-camera phone to scan"
      />
      <p>{SIDE_PHONE_STATE_TEXT.pairing}</p>
      {/*
        #557: the tablet's own step, straight after its code, with focus on it
        — the "Pair a phone" button the rider just pressed is gone, and a rider
        whose phone had scanned used to find a tablet that "does not seem to
        be doing anything".
      */}
      <p id={NEXT_STEP_ID}>
        <strong>Next, on this tablet: </strong>
        {TABLET_NEXT_STEP}
      </p>
      {scanning ? (
        <>
          <p role="status">Looking for the phone’s code…</p>
          <ScanViewfinder controller={controller} />
          <Button variant="secondary" onClick={stopScanning} focusOnMount>
            Stop looking
          </Button>
        </>
      ) : (
        <Button variant="secondary" onClick={startScanning} describedBy={NEXT_STEP_ID} focusOnMount>
          Read the phone’s code
        </Button>
      )}
      {problem === undefined ? null : (
        <StatusMessage tone="warning" live>
          {problem}
        </StatusMessage>
      )}
      <Button
        variant="secondary"
        onClick={() => {
          stopScanning();
          pairing.control.endSidePairing();
        }}
      >
        Cancel pairing
      </Button>
    </>
  );
}

function PhoneState({ state }: { readonly state: SideControlState }): JSX.Element {
  return (
    <p role="status" data-oyl-side-phone-state={state.phone}>
      <strong>Phone: </strong>
      {SIDE_PHONE_STATE_TEXT[state.phone]}
      {state.phone === 'stopped' && state.stopReason !== undefined
        ? ` ${SIDE_STOP_REASON_TEXT[state.stopReason]}`
        : null}
    </p>
  );
}

function Controls({
  control,
  state,
}: {
  readonly control: SideCameraControlPort;
  readonly state: SideControlState;
}): JSX.Element {
  return (
    <>
      <PhoneState state={state} />
      {/*
        Only the command that means something now is offered, rather than both
        with one disabled: a disabled button is out of the tab order and says
        nothing about why (`design/Button.tsx` §`disabled`). The phone's state
        above is the why.
      */}
      {state.phone === 'framing' ? (
        <Button
          variant="secondary"
          onClick={() => {
            control.commandSideCamera('start');
          }}
        >
          Start filming
        </Button>
      ) : null}
      {state.phone === 'filming' || state.phone === 'lost' ? (
        <Button
          variant="secondary"
          onClick={() => {
            control.commandSideCamera('stop');
          }}
        >
          Stop filming
        </Button>
      ) : null}
      {state.command === undefined ? null : (
        <StatusMessage tone={state.command.status === 'unacknowledged' ? 'warning' : 'info'} live>
          {sideCommandText(state.command.kind, state.command.status)}
        </StatusMessage>
      )}
      <Button
        variant="secondary"
        onClick={() => {
          control.endSidePairing();
        }}
      >
        End pairing
      </Button>
    </>
  );
}
