// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The side-camera link: two QR codes, one data channel, and what each end
 * does when the other goes quiet** — #529,
 * [ADR 0033](../../../../docs/adr/0033-side-camera-link.md) D-1, D-3, D-4 and
 * D-5.
 *
 * Both ends of one pairing, over {@link SidePeer} — a WebRTC peer connection
 * with no ICE server of any kind (`side-link-transport.ts`) — and a clock.
 *
 * 1. **The tablet offers.** It opens a peer connection, makes the `control`
 *    channel (reliable, ordered: D-3) and `frames` beside it, each negotiated
 *    on an agreed stream, gathers its host candidates, and shows
 *    an offer code carrying the ICE credentials, its DTLS fingerprint, its
 *    candidates and a fresh 32-byte one-time secret.
 * 2. **The phone answers.** It makes the same two channels on the same
 *    streams, reads the offer, builds the tablet's description from the
 *    code's checked fields (`side-link-sdp.ts`), answers, and shows the answer
 *    code.
 * 3. **The tablet reads the answer** — once — and the two connect directly.
 * 4. **The tablet speaks first**: a `ping` as soon as `control` opens, again
 *    every {@link HEARTBEAT_MILLISECONDS} until the phone has proved itself.
 * 5. **The phone proves it read the offer**, in answer to that: its first
 *    message is the secret. Anything else first, or a wrong secret, and the
 *    tablet ends the pairing before it reads another byte (D-4).
 * 6. **The tablet welcomes it**, once the secret is verified, and the phone
 *    says nothing more until it has heard that — so nothing it says can reach
 *    the tablet before its secret did.
 *
 * ## Why the phone waits to be spoken to
 *
 * #568. The phone used to send its secret the moment its `control` channel
 * arrived, inside `ondatachannel`, and Chromium sometimes drops a message sent
 * there: `send` does not throw, the channel says `open`, nothing is buffered,
 * and the message never arrives. Caught by a trace in CI, about one pairing in
 * a hundred. The phone's next message was then the first the tablet heard,
 * and D-4 ended the pairing as `not-our-phone`. It is the engine's and not
 * this code's: on 2026-09-27 a page with none of this code in it — two bare
 * peer connections, the answering end sending once inside `ondatachannel` —
 * lost that send in 3 of 1 860 loopback pairings in the pinned Chromium, on
 * a machine at a load average of 130 to 180, and never lost a reply sent from
 * a `message` handler.
 *
 * Why, read in Blink and libwebrtc on 2026-09-27: a channel the OTHER end
 * opened is created in the engine as `connecting`, and becomes `open` only
 * once the engine has sent its acknowledgement, on the network thread. Blink
 * does not wait for that: `RTCPeerConnection::DidAddRemoteDataChannel` sets
 * the channel `open` without asking (`SetStateToOpenWithoutEvent`) and fires
 * `datachannel`. A send in that window reaches the engine while it is still
 * `connecting`, which refuses it as `INVALID_STATE`, and Blink's
 * `SendDataBuffer` only logs that (`Send failed`). A message this phone has
 * RECEIVED, on the other hand, was handed up by an engine whose channel was
 * `open` — libwebrtc queues anything that arrives before — so a reply sent
 * from there is past the window. The tablet's own channel opens with its
 * `open` event rather than being handed over already open, and its ping
 * repeats in case one is lost all the same. D-4 is unchanged: the secret is
 * still the phone's first message, and nothing the tablet sends before proof
 * carries anything.
 *
 * ## Why the phone says nothing more until it is welcomed
 *
 * #568, a third time. The two fixes here stop the engine dropping the secret
 * in the two windows the source reading found. Neither shows a secret CANNOT
 * be lost anywhere else, and whenever it is, the old order made the fault
 * look like an intruder: the phone sent its secret and went straight on — a
 * `state` report the moment the screen paired it, a heartbeat a second later
 * — on the same ordered channel, so the first thing the tablet heard was the
 * report, and D-4 ended a genuine pairing as `not-our-phone`. That is the
 * message #568 is titled after, and it is not a race between two messages,
 * because `control` is ordered: a message can only reach the tablet ahead of
 * the secret if the secret itself never arrives. (`frames` is a second,
 * unordered channel, but a picture is taken only while filming, which only a
 * `start` from a tablet that has proved the phone begins.)
 *
 * So the race is made impossible rather than tolerated. The tablet sends a
 * `welcome` — carrying nothing — once it has verified the secret, and repeats
 * it as its heartbeat until it hears the phone again. The phone sends nothing
 * after its secret, not a report, an acknowledgement, a heartbeat or a
 * picture, until it hears a `welcome` or a message only a tablet that has
 * proved it sends (a command, a reference, a verdict: its welcome was lost,
 * not skipped); only then is it `connected`. A lost secret now leaves the
 * phone silent, the tablet ends the pairing as `unanswered` three seconds
 * after `control` opened, and the rider pairs again, told the truth. D-4 is
 * unchanged, and strengthened on the phone's side: the first thing the tablet
 * accepts is still the verified secret, nothing arrives before it, and a
 * second `hello` is still `broken` — the phone never repeats its secret,
 * because a secret that was late rather than lost would then arrive twice.
 * `testing.ts` §`losesAnsweringEndsFirstControlMessage` reproduces it.
 *
 * ## A channel that hears and cannot answer
 *
 * #568's second mode, about one pairing in 650 in CI after the fix above: the
 * phone heard the tablet and answered, and nothing it sent — the secret, a
 * report, ten heartbeats — ever reached the tablet, while the tablet's pings
 * went on arriving. The same code explains it. Blink's channel starts
 * listening to the engine a task AFTER `datachannel`, and then asks the engine
 * its state; if the engine still says `connecting`, that answer is posted to
 * the page — and the engine's own `open`, from the network thread, can be
 * posted ahead of it. Blink then applies `open` (nothing to do: it had said
 * so already) and then `connecting`, and nothing ever changes it back. The
 * page's channel says `connecting` for the rest of the pairing; Blink hands
 * up every message regardless of its own state; and a channel that is not
 * `open` refuses every send. ⚠️ **This was read from the source first and has
 * since been caught in the real engine** (§"Why each end makes its own
 * channels", which also removes it). What the product did about it is two
 * rules, neither of which touches D-4, and both stay as a backstop:
 *
 * - **The phone does not spend its secret on a channel that says it cannot
 *   carry it.** A ping heard on one is not answered, and the next heard on a
 *   channel that can answer is; the tablet repeats its ping every heartbeat
 *   until proved. If the channel still cannot answer
 *   {@link SILENCE_IS_LOST_MILLISECONDS} after the tablet was first heard on
 *   it — before proof or after — the phone ends the link, rather than hear a
 *   tablet that cannot hear it and call itself connected for ever.
 * - **The tablet ends a pairing whose `control` has opened and whose phone
 *   has not proved itself {@link SILENCE_IS_LOST_MILLISECONDS} later**, as
 *   `unanswered`: three unanswered pings, the silence a proved link is called
 *   lost after. It used to wait out {@link CONNECT_LIMIT_MILLISECONDS} and then
 *   say the devices could not reach each other, which they had.
 *
 * The pairing still failed and the rider paired again. Recovering inside it
 * would take a channel the PHONE makes — one this bug cannot strand, because
 * Blink asks the engine about a channel it made itself — which is what the
 * next section does.
 *
 * ## Why each end makes its own channels
 *
 * #568 a fourth time, and the flaky `sidelink.browser.spec.ts` on PR #1145
 * (CI run 37356795884: *"picture 0: the phone said no-link"*, every `control`
 * step green). On 2026-10-05 a page with none of this code in it — two bare
 * peer connections, the offerer making `control` and `frames` the way the
 * tablet did — was run 3 000 times in Playwright's Chromium 141 (headless
 * shell revision 1194, NOT the pinned 153, revision 1243) on a loaded
 * machine, and six times one of the ANSWERING end's handed-over
 * channels was still `connecting` five seconds after the connection opened,
 * with `send` throwing `InvalidStateError`: four `control` (the stranding
 * above, now caught) and two `frames` — which the phone, `connected` and
 * filming, could then never send a picture on, and which nothing noticed.
 * The same 3 000 pairings with both channels **negotiated** — each end
 * making `control` on stream 0 and `frames` on stream 2 itself, so nothing
 * is handed over in `datachannel` — stranded none.
 *
 * So both ends make both channels ({@link CONTROL_CHANNEL_INIT},
 * {@link FRAMES_CHANNEL_INIT}), and a channel opened in band by the other end
 * is one D-3 does not list: the phone ends the link. It closes both of the
 * windows above at their cause — no send can be made inside a `datachannel`
 * event, and no channel is opened without the page asking the engine — and
 * D-3's two channels, their delivery and D-4 are unchanged. The ping, the
 * secret in answer to it, the welcome and the backstops stay: nothing here
 * shows a channel an end made itself can never be lost, and the protocol
 * does not lean on that. `testing.ts` §`strandsHandedChannels` and
 * §`losesSendsInDataChannelEvent` still model the engine's two faults, and
 * `side-link.test.ts` pairs, commands and sends pictures with both on.
 *
 * ## Why neither end waits for the connection to say it is gone
 *
 * #529: *"the tablet says so at once"*. A peer connection's own
 * `disconnected` arrives after its consent checks have failed for several
 * seconds, and on a link that simply stops delivering it may take longer. So
 * each end sends a `ping` every {@link HEARTBEAT_MILLISECONDS} and calls the
 * link lost once it has heard NOTHING for {@link SILENCE_IS_LOST_MILLISECONDS}
 * — whichever of that and the connection's own word comes first. The phone's
 * 30 seconds start there (`side-camera.ts`); the tablet shows *link lost*.
 *
 * ## What a command is owed
 *
 * `start` and `stop` are numbered and acknowledged. One that is not
 * acknowledged within {@link COMMAND_ACK_MILLISECONDS} is reported as
 * `unacknowledged` — **never assumed to have arrived**, which is the trainer
 * control point's posture (`docs/agents/game.md` §4h) applied to a camera.
 *
 * ## What neither end keeps
 *
 * Nothing (D-4, D-8). The secret, the codes and the connection live in these
 * objects and go with them; nothing here names a store.
 */

import {
  base64Url,
  candidateAccepted,
  PAIRING_SECRET_BYTES,
  pairingCodeText,
  readPairingCode,
  type PairingCode,
  type PairingRefusal,
} from './side-link-code';
import {
  controlMessageText,
  phoneMessageFrom,
  tabletMessageFrom,
  type PhoneCommand,
  type PhoneMessage,
  type TabletMessage,
} from './side-link-messages';
import {
  MAXIMUM_SIDE_PICTURE_MESSAGE_BYTES,
  sidePictureFrom,
  sidePictureMessage,
  type SidePicture,
} from './side-link-pictures';
import { sdpFromSidePeerParameters, sidePeerParametersFrom, SideSdpError } from './side-link-sdp';
import {
  createSidePeer,
  type SideChannel,
  type SideChannelInit,
  type SidePeer,
} from './side-link-transport';
import { browserAfter, browserEvery } from './side-camera';
import type { FramingReference, FramingVerdict } from './framing';
import type { SideAnalysisPort } from './side-analysis-port';
import { liveViewOf } from './side-live-view-port';
import { snapshotSourceOf } from './side-snapshot-port';
import { NO_SCREEN_LOCK, type ScreenLock, type ScreenLockSource } from '../game/hud/wake-lock';
import type {
  PhoneReport,
  SideCameraLinkPort,
  SideCameraStopReason,
  SideLinkCondition,
  SideLinkEvent,
  SidePictureSent,
} from './side-camera-link-port';
import type {
  PhoneSidePairing,
  SideCameraControlPort,
  SideCommandStatus,
  SideControlState,
  SidePairingEnd,
  SidePairingPort,
  SidePhoneState,
  TabletSidePairing,
} from './side-pairing-port';

/** The channel for commands and state: reliable and ordered (ADR 0033 D-3). */
export const CONTROL_CHANNEL = 'control';

/**
 * The channel for pictures, phone → tablet only — #530, ADR 0033 D-3:
 * *"unordered, no retransmission. A late picture is worth nothing to a pose
 * model and would only queue behind newer ones."* Each end makes it beside
 * `control` (§"Why each end makes its own channels").
 */
export const FRAMES_CHANNEL = 'frames';

/**
 * How each end makes `control`: reliable, ordered, and NEGOTIATED on stream 0
 * — both ends make it themselves, so neither is handed it in a `datachannel`
 * event (#568, §"Why each end makes its own channels").
 *
 * ⚠️ **The ids are even on purpose.** The phone answers `active`, so it is the
 * DTLS client, and a channel the tablet opened in band would take an ODD
 * stream (RFC 8832 §6). An older tablet's in-band `control` therefore arrives
 * on this phone as a `datachannel` event, which ends the link (D-3 lists no
 * channel opened that way), rather than colliding with this one.
 */
export const CONTROL_CHANNEL_INIT: SideChannelInit = Object.freeze({
  ordered: true,
  negotiated: true,
  id: 0,
});

/** How each end makes `frames`: unordered, no retransmission, negotiated on stream 2. */
export const FRAMES_CHANNEL_INIT: SideChannelInit = Object.freeze({
  ordered: false,
  maxRetransmits: 0,
  negotiated: true,
  id: 2,
});

/**
 * How often each end says it is still there: once a second. Spike 0012 measured
 * this link at 64–72 ms p50 and 136–153 ms p99 round trip between two Android
 * WebViews, so a second is several round trips even at the tail.
 */
export const HEARTBEAT_MILLISECONDS = 1000;

/**
 * How long an end hears nothing before it calls the link lost: three missed
 * heartbeats. Short enough to be *"at once"* to a rider looking at the tablet;
 * long enough that one late heartbeat at spike 0012's p99 is not a false alarm.
 * ⚠️ It starts the phone's 30 seconds, so it is added to them in the worst
 * case: a phone stops at most 33 seconds after the tablet last heard it, and
 * never more than 30 after it last heard the tablet — D-5's clock is the
 * phone's own, and it counts from here.
 */
export const SILENCE_IS_LOST_MILLISECONDS = 3000;

/**
 * How long a command waits for its acknowledgement before the tablet says it
 * was not acknowledged: three seconds, the same silence that calls the whole
 * link lost — a command that has waited that long is on a link the tablet
 * would already be calling lost.
 */
export const COMMAND_ACK_MILLISECONDS = 3000;

/**
 * How long a tablet's offer stays answerable: five minutes. D-4 asks for a
 * bound and its provenance: long enough to walk to the tripod, turn a phone's
 * camera on, agree to its consent screen and scan, which the owner's own runs
 * of spike 0012's procedure took well under a minute; short enough that a
 * code photographed off the tablet is dead before anybody could do much with
 * it. The offer is also void the moment an answer is accepted and when the
 * pairing screen closes (`views/SideCameraControl.tsx` §`Offer`, since #550's
 * review), which are the rules that do the real work; this bound is what is
 * left for a screen left open.
 */
export const OFFER_LIFETIME_MILLISECONDS = 5 * 60 * 1000;

/**
 * How long a device waits, once it has an answer, for the connection to open
 * and the phone to prove itself. Spike 0012 measured 72–158 ms from applying
 * the answer to both channels open; fifteen seconds is two orders of magnitude
 * over that, and far under the offer's own lifetime.
 */
export const CONNECT_LIMIT_MILLISECONDS = 15_000;

/**
 * How long the phone waits, once its code is on the screen, for the tablet to
 * read it: two minutes — #1108.
 *
 * ⚠️ **A person's wait, not a machine's.** Between the phone showing its
 * answer and the connection opening, somebody has to press *Read the phone's
 * code* on the tablet and hold the phone up to the tablet's front camera until
 * it reads. On the owner's Pixel Tablet (2026-10-04) that ran past
 * {@link CONNECT_LIMIT_MILLISECONDS}' fifteen seconds while the rider was
 * still aiming, and the phone gave up under them. Two minutes is several
 * attempts at aiming; it is well under {@link OFFER_LIFETIME_MILLISECONDS}, so
 * the offer the phone answered can still be live when it runs out; and it is
 * short enough that a code left on a phone nobody is holding up stops being
 * answerable. Once the tablet has the answer — the phone's `control` channel
 * opens — the wait is the machine handshake's again,
 * {@link CONNECT_LIMIT_MILLISECONDS}.
 */
export const TABLET_READ_LIMIT_MILLISECONDS = 2 * 60 * 1000;

/**
 * How long to wait for candidates. D-1: *"Host candidates gather within
 * milliseconds"*; this bounds a platform that never says it has finished, and
 * whatever was gathered by then is what the code carries.
 */
export const GATHER_LIMIT_MILLISECONDS = 5000;

/**
 * How long a deliberate end waits for the channel to close before the
 * connection is torn down regardless: one second, several of spike 0012's p99
 * round trips.
 *
 * ⚠️ **Why there is a wait at all.** A data channel's `close()` is graceful —
 * what was already sent is delivered first — and a peer connection's is not:
 * it drops anything in flight. So the tablet's last `stop`, and the phone's
 * last *stopped, and why*, would be lost to a `close()` on the connection
 * straight after them, and the other end would show *link lost* for a pairing
 * somebody ended on purpose. `side-link.test.ts` §"ending a pairing" is what
 * went red without it.
 */
export const CLOSE_GRACE_MILLISECONDS = 1000;

/**
 * Let a connection go: the channel closes gracefully, and the connection goes
 * once it has — or after {@link CLOSE_GRACE_MILLISECONDS}, whichever is first.
 */
function letGo(peer: SidePeer, channel: SideChannel | undefined, timers: Resolved): void {
  if (channel?.readyState !== 'open') {
    channel?.close();
    peer.close();
    return;
  }
  const cancel = timers.after(() => {
    peer.close();
  }, CLOSE_GRACE_MILLISECONDS);
  channel.onclose = () => {
    cancel();
    peer.close();
  };
  channel.close();
}

/** What the tablet says, per way a pairing ended. Nothing here names a body (ADR 0030). */
export const SIDE_PAIRING_END_TEXT: Readonly<Record<SidePairingEnd, string>> = {
  'ended-here': 'You ended the session on this tablet.',
  'phone-ended': 'The session was ended on the phone.',
  'link-lost':
    'Lost touch with the phone. If it was filming, it stops by itself within 30 seconds.',
  'no-path':
    'The tablet and the phone could not reach each other. Check that both are on the same Wi-Fi, ' +
    'and that the router lets devices on it talk to each other.',
  'names-only':
    'The tablet and the phone could not reach each other. Both hid their network addresses ' +
    'behind names this phone cannot look up. Open the side camera in the On Your Left app on ' +
    'both devices and pair again.',
  'not-our-phone':
    'A device connected without this pairing’s code, so the tablet closed the connection. ' +
    'Pair again.',
  unanswered:
    'The phone connected, but nothing it sent reached this tablet, so the pairing ended. ' +
    'Pair again.',
  broken: 'The other device sent something this version does not understand, so the pairing ended.',
  'offer-expired': 'The pairing code was not scanned in time. Pair again to show a fresh one.',
};

/** What the tablet says about the phone, per state. */
export const SIDE_PHONE_STATE_TEXT: Readonly<Record<SidePhoneState, string>> = {
  pairing: 'Pairing — waiting for the phone.',
  framing: 'Framing — the phone’s camera is on and it is not filming.',
  filming: 'Filming.',
  stopped: 'Stopped.',
  lost: 'Link lost — the tablet cannot hear the phone.',
};

/** What the tablet says about why the phone stopped. */
export const SIDE_STOP_REASON_TEXT: Readonly<Record<SideCameraStopReason, string>> = {
  rider: 'It was stopped on the phone.',
  tablet: 'It was stopped from this tablet.',
  'link-lost': 'It stopped by itself after losing touch with this tablet for 30 seconds.',
  camera: 'Its camera went off.',
};

/** What the tablet says about a command, per status. */
export function sideCommandText(kind: PhoneCommand, status: SideCommandStatus): string {
  const what = kind === 'start' ? 'start' : 'stop';
  switch (status) {
    case 'waiting':
      return `Sent ${what} to the phone. Waiting for it to confirm.`;
    case 'acknowledged':
      return `The phone confirmed the ${what}.`;
    case 'unacknowledged':
      return (
        `The phone did not confirm the ${what}. It may not have heard it — look at the phone, ` +
        'or press it again.'
      );
  }
}

/** A clock and two timers, as `side-camera.ts` takes them. */
export interface SideLinkTimers {
  readonly clock?: (() => number) | undefined;
  readonly after?: ((task: () => void, milliseconds: number) => () => void) | undefined;
  readonly every?: ((task: () => void, milliseconds: number) => () => void) | undefined;
}

/** How a pairing port is built. Every member but `analyse` has a production default. */
export interface SidePairingOptions extends SideLinkTimers {
  /** A new peer connection, or `undefined` with no WebRTC. */
  readonly peer?: (() => SidePeer | undefined) | undefined;
  /** `length` cryptographically random bytes. */
  readonly randomBytes?: ((length: number) => Uint8Array) | undefined;
  /**
   * What the tablet makes of a pairing's pictures — #530. Called once per
   * offer, with that offer's control; `late-ports.ts` passes `side-analysis.ts`
   * §`SideAnalysis` over the tablet's pose model. Without it the tablet
   * receives pictures and looks at none of them.
   */
  readonly analyse?: ((control: SideCameraControlPort) => SideAnalysisPort) | undefined;
  /**
   * Where the tablet's screen lock comes from — #557. Taken when an offer is
   * made and given back when that pairing ends, however it ends.
   *
   * ⚠️ **The lock belongs to the PAIRING, not to the Camera screen.** A tablet
   * that slept mid-pairing voided the offer or dropped the link (D-4, #550),
   * twice in the owner's first attempt; and the pairing outlives the screen so
   * the rider can ride (`side-pairing-port.ts` §`currentSideCamera`), so a
   * lock held by the screen would have let go the moment they left it.
   * `late-ports.ts` passes the browser's own; without one, nothing is held.
   */
  readonly screenLock?: ScreenLockSource | undefined;
}

/** A source that never holds anything: no wake lock was supplied. */
const NO_SCREEN_LOCK_SOURCE: ScreenLockSource = {
  acquire: async () => Promise.resolve(NO_SCREEN_LOCK),
};

interface Resolved {
  readonly peer: () => SidePeer | undefined;
  readonly analyse: ((control: SideCameraControlPort) => SideAnalysisPort) | undefined;
  readonly screenLock: ScreenLockSource;
  readonly randomBytes: (length: number) => Uint8Array;
  readonly clock: () => number;
  readonly after: (task: () => void, milliseconds: number) => () => void;
  readonly every: (task: () => void, milliseconds: number) => () => void;
}

function resolve(options: SidePairingOptions): Resolved {
  return {
    peer: options.peer ?? (() => createSidePeer()),
    analyse: options.analyse,
    screenLock: options.screenLock ?? NO_SCREEN_LOCK_SOURCE,
    randomBytes:
      options.randomBytes ??
      ((length) => globalThis.crypto.getRandomValues(new Uint8Array(length))),
    clock: options.clock ?? Date.now,
    after: options.after ?? browserAfter,
    every: options.every ?? browserEvery,
  };
}

/** The pairing port over WebRTC. `late-ports.ts` builds one per tab. */
export function sidePairingPort(options: SidePairingOptions = {}): SidePairingPort {
  const resolved = resolve(options);
  let current: TabletSidePairing | undefined;
  return {
    offerSideCamera: async () => {
      current?.control.endSidePairing();
      current = undefined;
      const made = await offerFrom(resolved);
      if (typeof made === 'object') {
        current = made;
      }
      return made;
    },
    currentSideCamera: () => current,
    answerSideCamera: async (offerCode) => answerFrom(offerCode, resolved),
  };
}

/** Wait until `peer` has gathered, or {@link GATHER_LIMIT_MILLISECONDS} has passed. */
async function gathered(peer: SidePeer, timers: Resolved): Promise<void> {
  if (peer.iceGatheringState === 'complete') {
    return;
  }
  await new Promise<void>((done) => {
    const cancel = timers.after(() => {
      peer.onicegatheringstatechange = null;
      done();
    }, GATHER_LIMIT_MILLISECONDS);
    peer.onicegatheringstatechange = () => {
      if (peer.iceGatheringState === 'complete') {
        peer.onicegatheringstatechange = null;
        cancel();
        done();
      }
    };
  });
}

/** This end's fields, once its description is set and its candidates gathered. */
async function localParameters(
  peer: SidePeer,
  timers: Resolved,
): Promise<ReturnType<typeof sidePeerParametersFrom> | undefined> {
  await gathered(peer, timers);
  const sdp = peer.localDescription?.sdp;
  if (sdp === undefined) {
    return undefined;
  }
  try {
    return sidePeerParametersFrom(sdp);
  } catch (error) {
    if (error instanceof SideSdpError) {
      return undefined;
    }
    throw error;
  }
}

/** Whether every candidate a code carries is an mDNS name. */
function namesOnly(code: PairingCode): boolean {
  return code.parameters.candidates.every((candidate) => candidate.address.endsWith('.local'));
}

/** A comparison whose time does not depend on where two equal-length strings first differ. */
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

async function offerFrom(timers: Resolved): Promise<TabletSidePairing | PairingRefusal> {
  const peer = timers.peer();
  if (peer === undefined) {
    return 'unavailable';
  }
  const channel = peer.createDataChannel(CONTROL_CHANNEL, CONTROL_CHANNEL_INIT);
  const frames = peer.createDataChannel(FRAMES_CHANNEL, FRAMES_CHANNEL_INIT);
  frames.binaryType = 'arraybuffer';
  try {
    await peer.setLocalDescription(await peer.createOffer());
  } catch {
    peer.close();
    return 'unavailable';
  }
  const parameters = await localParameters(peer, timers);
  if (parameters === undefined) {
    peer.close();
    return 'unavailable';
  }
  const secret = timers.randomBytes(PAIRING_SECRET_BYTES);
  // #1110: read before the link starts its own expiry, so the time the code
  // names is never after the moment this tablet stops accepting an answer.
  const expiresAt = timers.clock() + OFFER_LIFETIME_MILLISECONDS;
  const made = pairingCodeText('offer', parameters, secret, expiresAt);
  if ('refusal' in made) {
    peer.close();
    return made.refusal;
  }
  // Over the candidates the code actually carries, which are the ones the
  // phone was given — not the ones the encoder left out.
  const offerOnlyNames = parameters.candidates
    .filter(candidateAccepted)
    .every((candidate) => candidate.address.endsWith('.local'));
  const control = new TabletSideLink(peer, channel, frames, base64Url(secret), timers);
  const analysis = timers.analyse?.(control);
  return {
    offerCode: made.text,
    acceptSidePhoneCode: async (answerCode) => control.accept(answerCode, offerOnlyNames),
    control,
    analysis,
    // #1061: the same object, when it can show its pictures (`SideAnalysis` can).
    liveView: liveViewOf(analysis),
    // #1063: the same analysis hands over the picture on screen for a snapshot.
    snapshots: snapshotSourceOf(analysis),
  };
}

/**
 * The tablet's end — {@link SideCameraControlPort}.
 *
 * Exported for its test, which drives it through {@link sidePairingPort} like
 * the screen does; nothing else constructs one.
 */
export class TabletSideLink implements SideCameraControlPort {
  readonly #peer: SidePeer;
  readonly #channel: SideChannel;
  readonly #frames: SideChannel;
  readonly #secret: string;
  readonly #timers: Resolved;
  readonly #listeners = new Set<() => void>();
  readonly #pictureListeners = new Set<(picture: SidePicture) => void>();
  readonly #cancels: (() => void)[] = [];

  /** Whether an answer has been accepted — D-4's single use. */
  #answered = false;
  /** Whether both codes carried only names, for the failure's wording. */
  #namesOnly = false;
  /** Whether the phone has proved it read this offer. */
  #proved = false;
  #phone: Exclude<SidePhoneState, 'lost'> = 'pairing';
  #lost = false;
  #stopReason: SideCameraStopReason | undefined;
  #command: { kind: PhoneCommand; number: number; status: SideCommandStatus } | undefined;
  #cancelAck: (() => void) | undefined;
  /** The opening ping's repeat, until the phone has proved itself (#568). */
  #cancelInvite: (() => void) | undefined;
  /** Whether `control` has opened — there was a path, whatever happens next (#568). */
  #opened = false;
  /**
   * Whether the phone has been heard since it proved itself. Until it has, the
   * heartbeat is a `welcome` rather than a `ping`, so a lost welcome does not
   * leave the phone silent for good (#568, §"Why the phone says nothing more
   * until it is welcomed").
   */
  #heardSinceProof = false;
  #nextCommand = 0;
  #lastHeard = 0;
  #ended: SidePairingEnd | undefined;
  #snapshot: SideControlState;
  /** The screen lock this pairing holds (#557), given back in {@link #end}. */
  readonly #screenLock: Promise<ScreenLock>;

  constructor(
    peer: SidePeer,
    channel: SideChannel,
    frames: SideChannel,
    secret: string,
    timers: Resolved,
  ) {
    this.#peer = peer;
    this.#channel = channel;
    this.#frames = frames;
    this.#secret = secret;
    this.#timers = timers;
    this.#snapshot = this.#build();
    // Not awaited: a platform that is slow to answer, or refuses, must not
    // hold up the offer. `acquire` resolves rather than rejects when it cannot
    // (`wake-lock.ts`), and the catch is for a source that breaks that.
    this.#screenLock = timers.screenLock.acquire().catch(() => NO_SCREEN_LOCK);
    this.#cancels.push(
      timers.after(() => {
        if (!this.#answered) {
          this.#end('offer-expired');
        }
      }, OFFER_LIFETIME_MILLISECONDS),
    );
    channel.onmessage = (event) => {
      this.#hear(event.data);
    };
    // #568: the tablet speaks first, and keeps speaking until it is answered.
    if (channel.readyState === 'open') {
      this.#invite();
    } else {
      channel.onopen = () => {
        this.#invite();
      };
    }
    frames.onmessage = (event) => {
      this.#hearPicture(event.data);
    };
    channel.onclose = () => {
      this.#end(this.#phone === 'stopped' ? this.#stoppedEnd() : this.#failure());
    };
    peer.onconnectionstatechange = () => {
      const state = peer.connectionState;
      if (state === 'disconnected' && this.#proved) {
        this.#setLost(true);
      } else if (state === 'failed' || state === 'closed') {
        this.#end(this.#failure());
      }
    };
  }

  sideControlState(): SideControlState {
    return this.#snapshot;
  }

  onSideControlChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  async accept(answerCode: string, offerOnlyNames: boolean): Promise<PairingRefusal | undefined> {
    if (this.#answered || this.#ended !== undefined) {
      return 'used';
    }
    const read = readPairingCode(answerCode, 'answer');
    if ('refusal' in read) {
      // Not this pairing's answer: the offer stays up and the rider can scan
      // again. A refusal does not use the offer.
      return read.refusal;
    }
    this.#answered = true;
    this.#namesOnly = offerOnlyNames && namesOnly(read.code);
    // ⚠️ Bounded from HERE, before the answer is applied, and not after it
    // (#568's review of what bounds an unproved pairing): the offer's own
    // expiry stops counting the moment an answer is accepted, so a platform
    // whose `setRemoteDescription` never settled left the tablet answered,
    // unproved and never ended.
    this.#cancels.push(
      this.#timers.after(() => {
        if (!this.#proved) {
          this.#end(this.#failure());
        }
      }, CONNECT_LIMIT_MILLISECONDS),
    );
    this.#announce();
    try {
      await this.#peer.setRemoteDescription({
        type: 'answer',
        sdp: sdpFromSidePeerParameters(read.code.parameters),
      });
    } catch {
      this.#end('broken');
      return undefined;
    }
    return undefined;
  }

  commandSideCamera(command: PhoneCommand): void {
    if (this.#ended !== undefined || !this.#proved) {
      return;
    }
    const number = this.#nextCommand;
    this.#nextCommand += 1;
    this.#cancelAck?.();
    const sent = this.#send({ t: command, n: number });
    this.#command = { kind: command, number, status: sent ? 'waiting' : 'unacknowledged' };
    if (sent) {
      this.#cancelAck = this.#timers.after(() => {
        if (this.#command?.number === number && this.#command.status === 'waiting') {
          this.#command = { ...this.#command, status: 'unacknowledged' };
          this.#announce();
        }
      }, COMMAND_ACK_MILLISECONDS);
    }
    this.#announce();
  }

  endSidePairing(): void {
    if (this.#ended !== undefined) {
      return;
    }
    // A camera still on is told to stop before the connection goes, so the
    // phone stops now rather than 30 seconds from now. Not waited for: if it
    // does not arrive, the phone's own 30 seconds are the backstop (D-5).
    if (this.#proved && (this.#phone === 'framing' || this.#phone === 'filming')) {
      this.#send({ t: 'stop', n: this.#nextCommand });
      this.#nextCommand += 1;
    }
    this.#end('ended-here');
  }

  onSideCameraPicture(listener: (picture: SidePicture) => void): () => void {
    this.#pictureListeners.add(listener);
    return () => {
      this.#pictureListeners.delete(listener);
    };
  }

  shareFramingReference(reference: FramingReference): void {
    if (this.#ended === undefined && this.#proved) {
      this.#send({ t: 'reference', reference });
    }
  }

  shareFramingVerdict(verdict: FramingVerdict): void {
    if (this.#ended === undefined && this.#proved) {
      this.#send({ t: 'verdict', verdict });
    }
  }

  /**
   * One message on `frames`. D-4 applies to it exactly as to `control`: a
   * picture before the phone has proved itself, or anything that is not a
   * picture, ends the pairing before another byte is read.
   */
  #hearPicture(data: unknown): void {
    if (this.#ended !== undefined) {
      return;
    }
    if (!this.#proved) {
      this.#end('not-our-phone');
      return;
    }
    const picture = sidePictureFrom(data);
    if (picture === undefined) {
      this.#end('broken');
      return;
    }
    this.#heardSinceProof = true;
    this.#heard();
    for (const listener of [...this.#pictureListeners]) {
      listener(picture);
    }
  }

  /**
   * Who ended a pairing the phone closed after saying it had stopped — #557.
   *
   * ⚠️ **The phone's own reason decides it**, because the phone is the one
   * that knows. *Stop filming* on this tablet makes the phone stop with reason
   * `tablet` and then close — one session per pairing (D-4) — and this used to
   * read every close after a stop as `phone-ended`, so the tablet said *"The
   * phone ended the pairing"* while the phone said *"Your tablet ended the
   * session"*: the owner's fifth finding on #557.
   */
  #stoppedEnd(): SidePairingEnd {
    return this.#stopReason === 'tablet' ? 'ended-here' : 'phone-ended';
  }

  /** The failure's reason, by how far the pairing got. */
  #failure(): SidePairingEnd {
    if (this.#proved) {
      return 'link-lost';
    }
    if (this.#opened) {
      // The devices reached each other — `control` opened — so it was not
      // the path, and "check the Wi-Fi" would send the rider the wrong way.
      return 'unanswered';
    }
    return this.#namesOnly ? 'names-only' : 'no-path';
  }

  #hear(data: unknown): void {
    if (this.#ended !== undefined) {
      return;
    }
    const message = phoneMessageFrom(data);
    if (!this.#proved) {
      // D-4: the secret is the FIRST message. Anything else first — a valid
      // message included — and the connection is closed before another byte
      // of it is read.
      if (message?.t === 'hello' && sameSecret(message.k, this.#secret)) {
        this.#proved = true;
        this.#cancelInvite?.();
        this.#cancelInvite = undefined;
        // #568: the phone says nothing after its secret until it hears this,
        // so nothing it says can reach this tablet before the secret did.
        this.#send({ t: 'welcome' });
        this.#heard();
        this.#cancels.push(
          this.#timers.every(() => {
            this.#beat();
          }, HEARTBEAT_MILLISECONDS),
        );
        this.#announce();
        return;
      }
      this.#end('not-our-phone');
      return;
    }
    if (message === undefined || message.t === 'hello') {
      this.#end('broken');
      return;
    }
    this.#heardSinceProof = true;
    this.#heard();
    this.#apply(message);
  }

  #apply(message: Exclude<PhoneMessage, { t: 'hello' }>): void {
    switch (message.t) {
      case 'state':
        this.#phone = message.report.state;
        this.#stopReason = message.report.state === 'stopped' ? message.report.reason : undefined;
        this.#announce();
        return;
      case 'ack':
        if (this.#command?.number === message.n) {
          this.#cancelAck?.();
          this.#cancelAck = undefined;
          this.#command = { ...this.#command, status: 'acknowledged' };
          this.#announce();
        }
        return;
      case 'ping':
        return;
    }
  }

  #heard(): void {
    this.#lastHeard = this.#timers.clock();
    this.#setLost(false);
  }

  /**
   * The tablet's opening `ping`, and again every {@link HEARTBEAT_MILLISECONDS}
   * until the phone has proved itself — the phone says nothing until it has
   * heard one (#568). It carries nothing, so sending it before proof tells
   * whoever is at the other end of this DTLS connection nothing.
   */
  #invite(): void {
    if (this.#proved || this.#ended !== undefined || this.#cancelInvite !== undefined) {
      return;
    }
    this.#opened = true;
    this.#send({ t: 'ping' });
    const cancel = this.#timers.every(() => {
      this.#send({ t: 'ping' });
    }, HEARTBEAT_MILLISECONDS);
    this.#cancelInvite = cancel;
    this.#cancels.push(cancel);
    // #568's second mode: a phone that hears these pings and whose every
    // answer is lost. Three unanswered pings is the silence a proved link is
    // called lost after, and the rider is told now rather than at the
    // connect limit, in words that do not blame the Wi-Fi.
    this.#cancels.push(
      this.#timers.after(() => {
        if (!this.#proved) {
          this.#end('unanswered');
        }
      }, SILENCE_IS_LOST_MILLISECONDS),
    );
  }

  #beat(): void {
    // A `welcome` until the phone has been heard since it proved itself: the
    // first may have been lost, and a phone that never hears one says nothing
    // at all (#568). It carries no more than a ping.
    this.#send(this.#heardSinceProof ? { t: 'ping' } : { t: 'welcome' });
    if (this.#timers.clock() - this.#lastHeard >= SILENCE_IS_LOST_MILLISECONDS) {
      this.#setLost(true);
    }
  }

  #setLost(lost: boolean): void {
    if (this.#lost !== lost) {
      this.#lost = lost;
      this.#announce();
    }
  }

  /** Send one message. @returns whether the channel took it. Never throws. */
  #send(message: TabletMessage): boolean {
    if (this.#channel.readyState !== 'open') {
      return false;
    }
    try {
      this.#channel.send(controlMessageText(message));
      return true;
    } catch {
      return false;
    }
  }

  #end(reason: SidePairingEnd): void {
    if (this.#ended !== undefined) {
      return;
    }
    this.#ended = reason;
    if (reason === 'link-lost') {
      this.#lost = true;
    }
    this.#cancelAck?.();
    for (const cancel of this.#cancels.splice(0)) {
      cancel();
    }
    this.#channel.onmessage = null;
    this.#channel.onclose = null;
    // Belt and braces (#573): an `open` arriving after the end would reach
    // `#invite`, which already returns on `#ended`; this takes the handler
    // away so it is not asked at all. `side-link.test.ts` §"lets go of the
    // channel's open handler" pins each half separately.
    this.#channel.onopen = null;
    this.#frames.onmessage = null;
    this.#peer.onconnectionstatechange = null;
    letGo(this.#peer, this.#channel, this.#timers);
    // ⚠️ **Released on EVERY end, and that is the half that matters** (#557,
    // `wake-lock.ts`'s own emphasis): a lock leaked here keeps the tablet
    // awake on a stand until its battery is flat, and nothing about that
    // looks like this feature's fault. Through the promise, so a lock that
    // arrives after the pairing ended is given back as soon as it does.
    void this.#screenLock.then(async (lock) => lock.release()).catch(() => undefined);
    this.#announce();
    // ⚠️ No `#pictureListeners.clear()` here, and one was removed in #555's
    // review: `#hearPicture` returns on `#ended` before it reads a byte, and
    // the handler above is gone too, so a picture after this reaches nobody —
    // whether they subscribed before the end or after it. `side-link.test.ts`
    // §"hands no picture to anybody once the pairing has ended" is the pin,
    // and deleting the `#ended` guard turns it red where the clear could not.
  }

  #build(): SideControlState {
    return {
      phone: this.#lost ? 'lost' : this.#phone,
      answered: this.#answered,
      stopReason: this.#stopReason,
      command:
        this.#command === undefined
          ? undefined
          : { kind: this.#command.kind, status: this.#command.status },
      ended: this.#ended,
    };
  }

  #announce(): void {
    this.#snapshot = this.#build();
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }
}

async function answerFrom(
  offerCode: string,
  timers: Resolved,
): Promise<PhoneSidePairing | PairingRefusal> {
  const read = readPairingCode(offerCode, 'offer');
  if ('refusal' in read) {
    return read.refusal;
  }
  const { code } = read;
  // #1110: an offer that has already run out is said so here, before a
  // connection is made for a tablet that will not accept the answer.
  if (code.expiresAt <= timers.clock()) {
    return 'expired';
  }
  const peer = timers.peer();
  if (peer === undefined) {
    return 'unavailable';
  }
  const link = new PhoneSideLink(peer, base64Url(code.secret), timers);
  try {
    await peer.setRemoteDescription({
      type: 'offer',
      sdp: sdpFromSidePeerParameters(code.parameters),
    });
    await peer.setLocalDescription(await peer.createAnswer());
  } catch {
    link.endSideLink();
    return 'unavailable';
  }
  const parameters = await localParameters(peer, timers);
  if (parameters === undefined) {
    link.endSideLink();
    return 'unavailable';
  }
  const made = pairingCodeText('answer', parameters);
  if ('refusal' in made) {
    link.endSideLink();
    return made.refusal;
  }
  // The code goes on the screen now: from here the wait is a person's (#1108),
  // and never longer than the offer it answers (#1110).
  link.waitForTabletRead(code.expiresAt);
  return {
    answerCode: made.text,
    link,
    secondsForTabletToRead: () => link.secondsForTabletToRead(),
    onTabletReadCountdown: (listener) => link.onTabletReadCountdown(listener),
    tabletReadTimedOut: () => link.tabletReadTimedOut(),
  };
}

/**
 * The phone's end — `side-camera-link-port.ts` §`SideCameraLinkPort`.
 *
 * Exported for its test, which drives it through {@link sidePairingPort};
 * nothing else constructs one.
 */
export class PhoneSideLink implements SideCameraLinkPort {
  readonly #peer: SidePeer;
  readonly #secret: string;
  readonly #timers: Resolved;
  readonly #listeners = new Set<(event: SideLinkEvent) => void>();
  readonly #countdownListeners = new Set<() => void>();
  readonly #cancels: (() => void)[] = [];
  /**
   * The one bound on a phone not yet connected, replaced as the pairing moves
   * on (#1108): {@link CONNECT_LIMIT_MILLISECONDS} while the answer is made,
   * {@link TABLET_READ_LIMIT_MILLISECONDS} while it is on the screen, and
   * {@link CONNECT_LIMIT_MILLISECONDS} again once the tablet has read it.
   */
  #cancelWait: () => void = () => undefined;
  /** When the tablet's time to read the answer runs out, on the timers' clock. */
  #readDeadline: number | undefined;
  #cancelReadTick: () => void = () => undefined;
  /**
   * Whether the tablet's time to read the answer ran out — set by the read
   * wait's own timer as it fires (#1110), so that a wall clock moved under the
   * countdown cannot make the screen say the wrong one of its two failures.
   */
  #readTimedOut = false;

  /** `control`, made by this phone itself (§"Why each end makes its own channels"). */
  readonly #channel: SideChannel;
  /** The `frames` channel, which this phone only ever sends on. */
  readonly #frames: SideChannel;
  /** Whether `control` has opened: the tablet has read the answer (#1108). */
  #opened = false;
  #condition: SideLinkCondition = 'connecting';
  #lastHeard = 0;
  /** The last command number obeyed, so a repeated one is not obeyed twice. */
  #lastCommand = -1;
  /** Whether the secret has been sent — the first thing this phone says (#568). */
  #greeted = false;
  /**
   * Whether the tablet has said it verified the secret — its `welcome`, or a
   * message only a tablet that has proved this phone sends. Until then this
   * phone says nothing after its secret (#568).
   */
  #welcomed = false;
  /**
   * Whether the bound on a `control` channel that hears the tablet and says
   * it cannot answer is running (§"A channel that hears and cannot answer").
   */
  #unanswerableTimed = false;

  constructor(peer: SidePeer, secret: string, timers: Resolved) {
    this.#peer = peer;
    this.#secret = secret;
    this.#timers = timers;
    this.#waitFor(CONNECT_LIMIT_MILLISECONDS);
    // #568: both channels are this phone's own, made on the streams the
    // tablet makes them on, so neither is handed over in `datachannel` —
    // where the engine was caught leaving a channel `connecting` for good.
    const channel = peer.createDataChannel(CONTROL_CHANNEL, CONTROL_CHANNEL_INIT);
    const frames = peer.createDataChannel(FRAMES_CHANNEL, FRAMES_CHANNEL_INIT);
    this.#channel = channel;
    this.#frames = frames;
    frames.binaryType = 'arraybuffer';
    // Phone → tablet only: the tablet never sends a picture, or anything
    // else, on `frames`, so anything that arrives on it is not the tablet.
    frames.onmessage = () => {
      this.endSideLink();
    };
    channel.onopen = () => {
      this.#open();
    };
    // #568: nothing is sent on `open` either. The phone waits for the
    // tablet's opening ping and sends its secret in answer (§`#greet`).
    channel.onmessage = (event) => {
      this.#hear(event.data);
    };
    channel.onclose = () => {
      this.endSideLink();
    };
    // D-3 lists two channels, and each end makes both. A channel opened in
    // band by the other end — an older tablet's, or a third of anybody's — is
    // not one of them, and the pairing ends (D-4).
    peer.ondatachannel = (event) => {
      event.channel.close();
      this.endSideLink();
    };
    peer.onconnectionstatechange = () => {
      const state = peer.connectionState;
      if (state === 'disconnected' && this.#condition === 'connected') {
        this.#setCondition('lost');
      } else if (state === 'failed' || state === 'closed') {
        this.endSideLink();
      }
    };
  }

  sideLinkCondition(): SideLinkCondition {
    return this.#condition;
  }

  /**
   * The answer is on the screen: wait {@link TABLET_READ_LIMIT_MILLISECONDS}
   * for the tablet to read it, and count it down (#1108) — or, since #1110,
   * only until `offerExpiresAt`, the time the tablet's offer named, when that
   * is sooner: a phone that scanned at 4:30 of the offer's five minutes has
   * thirty seconds, not two minutes. Called once, by {@link answerFrom}.
   *
   * ⚠️ `offerExpiresAt` is on the tablet's clock and is read against this
   * phone's. Two devices that set their time automatically agree to within a
   * second or so. A phone whose clock is behind the tablet's waits at most
   * {@link TABLET_READ_LIMIT_MILLISECONDS}, as before #1110; one whose clock
   * is ahead counts down short, and one ahead by more than the offer has left
   * is refused at the scan as `expired`, whose words name the date and time.
   */
  waitForTabletRead(offerExpiresAt: number): void {
    if (this.#condition !== 'connecting' || this.#opened) {
      return;
    }
    const limit = Math.max(
      0,
      Math.min(TABLET_READ_LIMIT_MILLISECONDS, offerExpiresAt - this.#timers.clock()),
    );
    this.#readDeadline = this.#timers.clock() + limit;
    this.#waitFor(limit, true);
    this.#cancelReadTick = this.#timers.every(() => {
      this.#countdownChanged();
    }, 1000);
    this.#countdownChanged();
  }

  /**
   * Whole seconds left for the tablet to read the answer: `undefined` before
   * the answer is shown and once the tablet has read it, and `0` once the time
   * ran out — which is how the screen tells a wait that ran out from any other
   * end (#1108).
   */
  secondsForTabletToRead(): number | undefined {
    if (this.#readDeadline === undefined) {
      return undefined;
    }
    return Math.max(0, Math.ceil((this.#readDeadline - this.#timers.clock()) / 1000));
  }

  /** Call `listener` whenever {@link secondsForTabletToRead} may have changed. */
  onTabletReadCountdown(listener: () => void): () => void {
    this.#countdownListeners.add(listener);
    return () => {
      this.#countdownListeners.delete(listener);
    };
  }

  /**
   * Whether the link ended because the tablet's time to read the answer ran
   * out, as that wait's own timer recorded it (#1110).
   */
  tabletReadTimedOut(): boolean {
    return this.#readTimedOut;
  }

  /**
   * Replace the one bound on a phone still `connecting` with one of
   * `milliseconds`. `reading`: it is the tablet's time to read the answer,
   * and its running out is recorded as {@link tabletReadTimedOut}.
   */
  #waitFor(milliseconds: number, reading = false): void {
    this.#cancelWait();
    this.#cancelWait = this.#timers.after(() => {
      if (this.#condition === 'connecting') {
        this.#readTimedOut = reading;
        this.endSideLink();
      }
    }, milliseconds);
  }

  /** The tablet has read the answer, or the link ended: the countdown stops. */
  #stopCountdown(): void {
    this.#cancelReadTick();
    this.#cancelReadTick = () => undefined;
  }

  #countdownChanged(): void {
    for (const listener of [...this.#countdownListeners]) {
      listener();
    }
  }

  onSideLinkEvent(listener: (event: SideLinkEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  reportToTablet(report: PhoneReport): void {
    this.#send({ t: 'state', report });
  }

  sendPictureToTablet(picture: SidePicture): SidePictureSent {
    const frames = this.#frames;
    if (this.#condition !== 'connected' || frames.readyState !== 'open') {
      return 'no-link';
    }
    // ⚠️ **One picture in memory, not a queue** — ADR 0033 D-6's rule, on
    // the sending end. Anything still buffered is the last picture not yet
    // handed to the network, and a new one would queue behind it.
    if (frames.bufferedAmount > 0) {
      return 'busy';
    }
    const message = sidePictureMessage(picture, this.#pictureRoom());
    if (message === undefined) {
      return 'too-large';
    }
    try {
      frames.send(message);
      return 'sent';
    } catch {
      return 'no-link';
    }
  }

  picturesWaiting(): number {
    return this.#frames.bufferedAmount;
  }

  /**
   * How long a message this connection will carry — D-3's *"checks the size
   * rather than assuming it"*. The connection's own figure where it states a
   * finite positive one, and {@link MAXIMUM_SIDE_PICTURE_MESSAGE_BYTES}
   * otherwise; `side-link-pictures.ts` §`sidePictureMessage` takes the smaller
   * of that and its own bound.
   */
  #pictureRoom(): number {
    const stated = this.#peer.sctp?.maxMessageSize;
    return typeof stated === 'number' && Number.isFinite(stated) && stated > 0
      ? stated
      : MAXIMUM_SIDE_PICTURE_MESSAGE_BYTES;
  }

  endSideLink(): void {
    if (this.#condition === 'ended') {
      return;
    }
    for (const cancel of this.#cancels.splice(0)) {
      cancel();
    }
    this.#cancelWait();
    this.#stopCountdown();
    this.#peer.ondatachannel = null;
    this.#peer.onconnectionstatechange = null;
    this.#channel.onmessage = null;
    this.#channel.onclose = null;
    this.#channel.onopen = null;
    this.#frames.onmessage = null;
    letGo(this.#peer, this.#channel, this.#timers);
    this.#setCondition('ended');
    this.#countdownChanged();
  }

  /**
   * `control` has opened, or the tablet has been heard on it: the tablet has
   * read the answer and the connection is up. Whichever comes first; the
   * other does nothing.
   */
  #open(): void {
    if (this.#condition !== 'connecting' || this.#opened) {
      return;
    }
    this.#opened = true;
    // #1108: the tablet has read the answer, so the person's wait is over and
    // the rest is the machine handshake's.
    this.#readDeadline = undefined;
    this.#stopCountdown();
    this.#waitFor(CONNECT_LIMIT_MILLISECONDS);
    this.#countdownChanged();
  }

  /**
   * D-4: the secret first, before anything else this phone says — sent in
   * answer to the first thing the tablet says (#568). Nothing follows it
   * until the tablet has welcomed this phone ({@link #welcome}).
   */
  #greet(): void {
    this.#greeted = true;
    this.#send({ t: 'hello', k: this.#secret });
  }

  /**
   * The tablet has verified the secret: only now is the link `connected`, the
   * heartbeat started and a report, an acknowledgement or a picture sent —
   * so none of them can reach the tablet before the secret did (#568).
   */
  #welcome(): void {
    this.#welcomed = true;
    this.#cancels.push(
      this.#timers.every(() => {
        this.#beat();
      }, HEARTBEAT_MILLISECONDS),
    );
  }

  #hear(data: unknown): void {
    if (this.#condition === 'ended') {
      return;
    }
    const message = tabletMessageFrom(data);
    if (message === undefined) {
      this.endSideLink();
      return;
    }
    if (!this.#greeted && message.t !== 'ping') {
      // Before the secret, an honest tablet has said nothing but its opening
      // ping: it welcomes, commands and shares only once it has proved this
      // phone, which it cannot have done yet (#568).
      this.endSideLink();
      return;
    }
    // Hearing the tablet proves it read the answer, as `control` opening does:
    // a `control` the engine leaves `connecting` never fires `open`, and the
    // read countdown would go on ticking while the phone hears pings (#568).
    this.#open();
    if (this.#channel.readyState !== 'open') {
      this.#unanswerable();
      if (!this.#greeted) {
        // The secret is not spent on a channel that would drop it: the tablet
        // pings again every heartbeat until it is proved, and the next ping
        // heard on a channel that can answer is answered (#568).
        return;
      }
    }
    if (!this.#greeted) {
      this.#greet();
      return;
    }
    if (!this.#welcomed) {
      // Between its secret and the welcome the phone has no silence check of
      // its own: these pings are dropped before `#heard()` and its heartbeat
      // has not started. What ends a phone that is never welcomed is the
      // CONNECT_LIMIT_MILLISECONDS set when `control` opened or the tablet was
      // first heard, or the tablet closing
      // `control` (its three-second `unanswered` does, for a lost secret).
      if (message.t === 'ping') {
        // One of the opening pings, sent before the tablet had the secret.
        return;
      }
      // A `welcome`, or a command or a share, which the tablet sends only
      // once it has verified the secret — so its welcome was lost, not skipped.
      this.#welcome();
    }
    this.#heard();
    switch (message.t) {
      case 'start':
      case 'stop':
        // Acknowledged whether or not it is obeyed: the ack says it ARRIVED,
        // and the phone's state report says what it did about it.
        this.#send({ t: 'ack', n: message.n });
        if (message.n > this.#lastCommand) {
          this.#lastCommand = message.n;
          this.#emit({ kind: message.t });
        }
        return;
      case 'reference':
        this.#emit({ kind: 'reference', reference: message.reference });
        return;
      case 'verdict':
        this.#emit({ kind: 'verdict', verdict: message.verdict });
        return;
      case 'ping':
      case 'welcome':
        return;
    }
  }

  /**
   * The tablet was heard on a channel that says it cannot carry an answer.
   * If it still says so after {@link SILENCE_IS_LOST_MILLISECONDS} — the
   * silence the tablet itself calls lost — this phone ends the link rather
   * than go on hearing a tablet that cannot hear it (#568).
   */
  #unanswerable(): void {
    if (this.#unanswerableTimed) {
      return;
    }
    this.#unanswerableTimed = true;
    this.#cancels.push(
      this.#timers.after(() => {
        this.#unanswerableTimed = false;
        if (this.#channel.readyState !== 'open') {
          this.endSideLink();
        }
      }, SILENCE_IS_LOST_MILLISECONDS),
    );
  }

  #heard(): void {
    this.#lastHeard = this.#timers.clock();
    if (this.#condition !== 'connected') {
      this.#setCondition('connected');
    }
  }

  #beat(): void {
    this.#send({ t: 'ping' });
    if (
      this.#condition === 'connected' &&
      this.#timers.clock() - this.#lastHeard >= SILENCE_IS_LOST_MILLISECONDS
    ) {
      this.#setCondition('lost');
    }
  }

  #setCondition(condition: SideLinkCondition): void {
    if (this.#condition === 'ended' || this.#condition === condition) {
      return;
    }
    this.#condition = condition;
    this.#emit({ kind: 'condition', condition });
  }

  /** Never throws: on a lost link there is nobody to tell (the port's rule). */
  #send(message: PhoneMessage): void {
    const channel = this.#channel;
    // Nothing before the secret (D-4), and nothing after it until the tablet
    // has welcomed this phone (#568): a report made before then is dropped, as
    // one made before the channel opens always was, and `side-camera.ts`
    // reports again on `connected`.
    if (channel.readyState !== 'open' || (!this.#welcomed && message.t !== 'hello')) {
      return;
    }
    try {
      channel.send(controlMessageText(message));
    } catch {
      // Nothing to do: the heartbeat is what notices a link that has gone.
    }
  }

  #emit(event: SideLinkEvent): void {
    for (const listener of [...this.#listeners]) {
      listener(event);
    }
  }
}
