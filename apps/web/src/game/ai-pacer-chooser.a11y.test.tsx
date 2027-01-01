// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The AI pacer's switch and its consent on the picker, audited — #2712, ADR
 * 0072 D-1. With the pacer on and an instance that offers a local model: the
 * switch, the consent sentence naming the instance and the model address, and
 * its button; then, agreed, the sentence that says so and the withdraw
 * button. Each tree audits clean and every control is in the tab order.
 * #4004: on the project's hosted instance, a refusal that holds for the rest
 * of the ride is read through the port's own parse and said in the HUD's
 * notice, as the AI bots' is.
 */

import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';

import { auditAccessibility, formatViolations, keyboardReachableElements } from '../a11y/audit';
import { ACCOUNT_UNCONFIRMED_TEXT } from '../instance/account-unconfirmed';
import { parsePacerReply, type PacerPort, type PacerStatus } from '../instance/pacer-port';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import { AI_PACER_NOTICE_LABEL, AI_PACER_RIDE_TEXT } from './model-pacer';
import type { GameRenderer } from './port';

function ridableRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 40; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(index * 0.3),
    });
  }
  return { id: 'a', name: 'Quarry climb', profile: routeProfile(points), attempts: 0 };
}

/** An instance that offers a local model: `agreed`, the rider's consent as it stands; `warmed` counts the warm-ups. */
function offering(agreed = false, warmed: { count: number } = { count: 0 }): PacerPort {
  let consented = agreed;
  const status = (): PacerStatus => ({
    kind: 'offered',
    instance: 'https://ride.example',
    modelAddress: 'http://127.0.0.1:11434/v1',
    consented,
  });
  return {
    offered: () => true,
    pacerStatus: () => Promise.resolve(status()),
    consentToPacer: () => {
      consented = true;
      return Promise.resolve(status());
    },
    withdrawPacerConsent: () => {
      consented = false;
      return Promise.resolve(status());
    },
    warmPacer: () => {
      warmed.count += 1;
      return Promise.resolve(true);
    },
    startPacerRide: () => Promise.resolve(true),
    decidePacer: () => Promise.resolve({ kind: 'failed' }),
    endPacerRide: () => Promise.resolve(),
  };
}

const port = (aiPacer: PacerPort = offering()): GamePort => ({
  listRoutes: () => Promise.resolve([ridableRoute()]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(0), live: false, paired: false },
    cadence: { value: undefined, live: false, paired: false },
    heartRate: { value: undefined, live: false, paired: false },
  }),
  aiPacer,
});

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  // #5057: the device keeps the pacer's switch.
  localStorage.clear();
  vi.unstubAllGlobals();
});

function switchNamed(root: ParentNode, words: string): HTMLInputElement | undefined {
  return queryAll<HTMLInputElement>(root, 'input[type="checkbox"]').find((input) =>
    (input.closest('label')?.textContent ?? '').includes(words),
  );
}

function buttonNamed(root: ParentNode, words: string): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(root, 'button').find(
    (button) => (button.textContent ?? '') === words,
  );
}

async function aiPacerOn(aiPacer?: PacerPort): Promise<Mounted> {
  const tree = await mount(
    <main>
      <h1>Trainer game</h1>
      <GameView port={port(aiPacer)} />
    </main>,
  );
  await settle();
  await activateWithKeyboard(switchNamed(tree.container, 'Ride against a pacer') as HTMLElement);
  await settle();
  const ai = switchNamed(tree.container, 'Let the AI on your server coach you through the pacer');
  expect(ai).toBeDefined();
  await activateWithKeyboard(ai as HTMLElement);
  await settle();
  await settle();
  return tree;
}

describe('the AI pacer on the picker — #2712', () => {
  it('is not drawn until the pacer is on', async () => {
    mounted = await mount(<GameView port={port()} />);
    await settle();
    expect(switchNamed(mounted.container, 'Let the AI')).toBeUndefined();
  });

  it('asks for consent naming the place, reachable by keyboard, and audits clean', async () => {
    mounted = await aiPacerOn();
    const text = mounted.container.textContent ?? '';
    expect(text).toContain('http://127.0.0.1:11434/v1');
    expect(text).toContain('https://ride.example');
    const allow = buttonNamed(mounted.container, 'Allow the AI pacer');
    expect(allow).toBeDefined();
    expect(keyboardReachableElements(document)).toContain(allow);
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('says it is on once agreed, offers the withdrawal, and audits clean', async () => {
    mounted = await aiPacerOn();
    await activateWithKeyboard(buttonNamed(mounted.container, 'Allow the AI pacer') as HTMLElement);
    await settle();
    await settle();
    expect(mounted.container.textContent).toContain('The AI will coach you on this ride.');
    const withdraw = buttonNamed(mounted.container, 'Withdraw consent');
    expect(withdraw).toBeDefined();
    expect(keyboardReachableElements(document)).toContain(withdraw);
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);

    await activateWithKeyboard(withdraw as HTMLElement);
    await settle();
    await settle();
    expect(buttonNamed(mounted.container, 'Allow the AI pacer')).toBeDefined();
  });
});

describe('the AI pacer on the project’s hosted instance, on its own key — #4004', () => {
  /** {@link offering}, as the hosted instance says it: an AI service at its origin. */
  function hostedOffering(): PacerPort {
    const local = offering();
    const hosted = (status: PacerStatus): PacerStatus =>
      status.kind === 'offered'
        ? { ...status, modelAddress: 'https://models.example', hosted: true }
        : status;
    return {
      ...local,
      pacerStatus: async () => hosted(await local.pacerStatus()),
      consentToPacer: async (status) => hosted(await local.consentToPacer(status)),
    };
  }

  it('words the consent for the AI service and its minutes, and once agreed says nothing of write-ups waiting', async () => {
    mounted = await aiPacerOn(hostedOffering());
    const asked = mounted.container.textContent ?? '';
    expect(asked).toContain('asks the AI service at https://models.example on its own key');
    // #4002: the service's own checks may keep a flagged request, whatever it is asked.
    expect(asked).toContain(
      'is asked to keep none of it, but may keep a request its safety checks flag.',
    );
    expect(asked).toContain('monthly AI minutes');
    expect(asked).toContain('heart rate');
    expect(formatViolations(auditAccessibility(document))).toBe('');
    await activateWithKeyboard(buttonNamed(mounted.container, 'Allow the AI pacer') as HTMLElement);
    await settle();
    await settle();
    const agreed = mounted.container.textContent ?? '';
    expect(agreed).toContain('The AI will coach you on this ride, within your monthly AI minutes.');
    expect(agreed).not.toContain('Write-ups on your server wait');
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });
});

describe('the AI pacer refused for the month on the project’s hosted instance — #4004', () => {
  const RENDERER: GameRenderer = {
    loadRealisticWorld: () =>
      Promise.resolve({ loaded: false, offline: false, detail: 'no realistic world here' }),
    create: () => ({
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: () => undefined,
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };

  /**
   * The HUD's notice labelled for the AI pacer, as the rider reads it: the
   * label and the words, without the tone's aria-hidden glyph before them.
   */
  function aiPacerNotice(): string | undefined {
    return [...document.querySelectorAll('.oyl-hud__notices .oyl-status')]
      .map((each) => each.lastElementChild?.textContent ?? '')
      .find((text) => text.startsWith(`${AI_PACER_NOTICE_LABEL}:`));
  }

  /**
   * A consented pacer ride whose every question the hosted instance refuses
   * with `code`, read through the port's own parse of the refusal's body;
   * the HUD's notice twelve seconds in, and how many were asked in `frames`
   * frames of half a second of ride.
   */
  async function refusedRide(
    code: string,
    frames = 24,
  ): Promise<{ notice: string | undefined; asked: number }> {
    let pending: FrameRequestCallback[] = [];
    let nowMs = 1_000_000;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      pending.push(callback);
      return pending.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    let asked = 0;
    const refusing: PacerPort = {
      ...offering(true),
      decidePacer: () => {
        asked += 1;
        return Promise.resolve(parsePacerReply(409, { error: { code } }));
      },
    };
    mounted = await mount(
      <main>
        <h1>Trainer game</h1>
        <GameView
          port={port(refusing)}
          renderer={() => Promise.resolve(RENDERER)}
          now={() => nowMs}
        />
      </main>,
    );
    await settle();
    await activateWithKeyboard(
      switchNamed(mounted.container, 'Ride against a pacer') as HTMLElement,
    );
    await settle();
    await activateWithKeyboard(
      switchNamed(
        mounted.container,
        'Let the AI on your server coach you through the pacer',
      ) as HTMLElement,
    );
    await settle();
    await settle();
    await activateWithKeyboard(
      queryAll<HTMLButtonElement>(mounted.container, 'button').find((each) =>
        (each.textContent ?? '').startsWith('Ride '),
      ) as HTMLElement,
    );
    const ride = async (count: number): Promise<void> => {
      for (let frame = 0; frame < count; frame += 1) {
        const due = pending;
        pending = [];
        nowMs += 500;
        await act(async () => {
          for (const callback of due) callback(nowMs);
          await Promise.resolve();
          await Promise.resolve();
        });
      }
      await settle();
    };
    // The notice is read while the HUD still shows it; the asks, at the ride's end.
    await ride(Math.min(frames, 24));
    const notice = aiPacerNotice();
    await ride(frames - Math.min(frames, 24));
    return { notice, asked };
  }

  it('says the month’s AI minutes are used, and asks nothing more', async () => {
    // #4075: 75 s of ride, past MODEL_PACER_SAY_MOST_S, when a line is due
    // again whatever the reason: only the stop after the refusal keeps it at one.
    const ride = await refusedRide('hosted_quota_used', 150);
    expect(ride.notice).toBe(`${AI_PACER_NOTICE_LABEL}: ${AI_PACER_RIDE_TEXT.minutesUsed}`);
    expect(ride.asked).toBe(1);
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('says the AI pacer is not available when the month’s AI budget is used', async () => {
    const ride = await refusedRide('hosted_ceiling_reached');
    expect(ride.notice).toBe(`${AI_PACER_NOTICE_LABEL}: ${AI_PACER_RIDE_TEXT.unavailable}`);
    expect(ride.asked).toBe(1);
  });

  it('says nothing for a refusal that is not the hosted instance’s', async () => {
    const ride = await refusedRide('tactics_busy');
    expect(ride.notice).toBeUndefined();
    expect(ride.asked).toBe(1);
  });
});

describe('the model is warmed from the ride menu, not at “Go” — #2835, ADR 0083 D-4', () => {
  it('warms it when the switch goes on and the rider had already agreed', async () => {
    const warmed = { count: 0 };
    mounted = await aiPacerOn(offering(true, warmed));
    expect(mounted.container.textContent).toContain('The AI will coach you on this ride.');
    expect(warmed.count).toBe(1);
  });

  it('sends nothing before the rider has agreed, and warms it once they do', async () => {
    const warmed = { count: 0 };
    mounted = await aiPacerOn(offering(false, warmed));
    expect(warmed.count).toBe(0);
    await activateWithKeyboard(buttonNamed(mounted.container, 'Allow the AI pacer') as HTMLElement);
    await settle();
    await settle();
    expect(warmed.count).toBe(1);
  });
});

describe('the AI pacer on a held account (#3983)', () => {
  it('says to confirm the address when the hosted sign-up held the consent, and audits clean', async () => {
    const held: PacerPort = {
      ...offering(),
      consentToPacer: () => Promise.resolve({ kind: 'unconfirmed' }),
    };
    mounted = await aiPacerOn(held);
    const allow = buttonNamed(mounted.container, 'Allow the AI pacer');
    expect(allow).toBeDefined();
    await activateWithKeyboard(allow as HTMLElement);
    await settle();
    const text = mounted.container.textContent ?? '';
    expect(text).toContain(`The pacer rides as usual. ${ACCOUNT_UNCONFIRMED_TEXT}`);
    expect(text).not.toContain('Your instance could not be reached');
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
  });
});
