// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The project's hosted instance, as this app offers it** — #3510, ADR 0105
 * D-1.2, D-2.5 and D-7; Q8 answered on 2026-12-08: a named choice, never
 * pre-selected.
 *
 * - **The card is compiled in**: `__OYL_HOSTED_CARD__`, which `vite.config.ts`
 *   defines from the reviewed file `apps/web/hosted-instance.card`
 *   (`tools/hosted-card/hosted-card.ts`). It is a constant of the build, and
 *   nothing here or anywhere in the app fetches a card: a build that defines
 *   none (a development or pull-request build, the tests) offers no hosted
 *   instance at all.
 * - **The app pins from it exactly as from a scanned card**: the choice hands
 *   the Connect flow the card, and the rider's press of *Connect* sends it
 *   through `InstancePort.connect` like any other — the instance's keys are
 *   checked against it before anything else is sent, and a mismatch is the
 *   same loud refusal (ADR 0047 D-6).
 * - **Only where sealed features are offered** (ADR 0047 D-11, ADR 0105 D-1.6):
 *   `InstancePort.hostedChoice` answers nothing in a copy loaded from a
 *   website, so a website's copy offers neither the choice nor anything sealed
 *   for it, sync included.
 *
 * ⚠️ **Every sentence here is DRAFT wording for the owner to approve** (#880).
 */

import { parseInstanceCard } from '@onyourleft/domain';

declare const __OYL_HOSTED_CARD__: string | null | undefined;

/** The card this build carries, or `undefined` for none. */
export const COMPILED_HOSTED_CARD: string | undefined =
  typeof __OYL_HOSTED_CARD__ === 'string' ? __OYL_HOSTED_CARD__ : undefined;

/** The hosted instance, read from the compiled card on this device. */
export interface HostedChoice {
  /** The card, as compiled. */
  readonly card: string;
  /** The origin it names. */
  readonly origin: string;
  /** The origin's host, as the rider is shown it. */
  readonly host: string;
  /** The fingerprint it carries: 52 base32 characters. */
  readonly fingerprint: string;
}

/** `card` read as the hosted instance, or `undefined` for no card, or one that is not an `https:` card. */
export function hostedChoiceOf(card: string | undefined): HostedChoice | undefined {
  if (card === undefined) return undefined;
  const parsed = parseInstanceCard(card);
  if (!parsed.ok) return undefined;
  const url = new URL(parsed.card.origin);
  if (url.protocol !== 'https:') return undefined;
  return {
    card: card.trim(),
    origin: parsed.card.origin,
    host: url.host,
    fingerprint: parsed.card.fingerprintText,
  };
}

/**
 * What the Connect flow says of the hosted instance (ADR 0105 D-7: who runs
 * it, that the project can read what is synced to it, and the policy). The
 * flow says *server*, never *instance* (`ConnectFlow.test.tsx`). Draft.
 */
export const HOSTED_CHOICE_TEXT = {
  heading: 'No server of your own?',
  runBy: (host: string) =>
    `The On Your Left project runs a server at ${host} for riders who do not run their own. ` +
    'The project can read what you sync to it.',
  policyLink: 'Read the privacy policy',
  choice: 'Use the project’s server',
  stepHeading: 'Connect to the project’s server',
} as const;

/** What the Instance screen's key section says of the card this app carries. Draft. */
export const HOSTED_KEY_TEXT = {
  lead: (host: string) =>
    `This app carries the card of the project’s instance at ${host}. If its key changed, use ` +
    'that card: a card that differs from the one this device has is shown beside it, and kept ' +
    'only if you confirm it.',
  button: 'Use the card this app carries',
} as const;
