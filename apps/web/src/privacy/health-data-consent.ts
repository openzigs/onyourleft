// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The consent to health data a new rider gives at the hosted sign-up, and
 * which wording it is** — #3515, ADR 0105 D-4.5 and D-7, and the owner's
 * ruling of 2026-12-04 to comply with Washington's My Health My Data Act
 * (ADR 0105's amendment of that date, point 3).
 *
 * The Act asks for consent that is separate, opt-in and informed: before it is
 * given, the rider is told which health data is collected, why and how it is
 * used, with whom it is shared, and how to withdraw it. So the box is its own,
 * unticked, never folded into the terms (`views/SignUpFields.tsx`), and the
 * sentence beside it says all four. The same words are published, word for
 * word, under their version in `docs/hosted/consumer-health-data.md`, and
 * `health-data-consent.test.ts` holds the two together.
 *
 * ⚠️ **The version is a contract with the instance.** The app sends
 * {@link HEALTH_DATA_CONSENT_VERSION} beside the consent, and the instance
 * refuses a version its `auth/health-data-consent.ts` does not list and stores
 * the one it was given beside the time, as the evidence of what the rider
 * agreed to. **Change a word here and you change the version**: a new date
 * here, the same date added to the instance's list, and the new words under
 * that date on the published page. The old version stays on both.
 *
 * ⚠️ DRAFT wording for the owner to approve (#3515).
 */

/** The date of this wording, which the app sends beside the consent. */
export const HEALTH_DATA_CONSENT_VERSION = '2026-12-08';

/** What the rider reads and ticks. */
export const HEALTH_DATA_CONSENT = {
  label: 'I consent to this server collecting and keeping my consumer health data',
  /** What is collected, why, with whom it is shared, and how to withdraw: the Act's four. */
  hint: "We treat everything you sync to this server as consumer health data: your rides, with your heart rate, power and cadence, and where and when you rode. This server collects it when you sync, when you make a room (its route) or publish a segment (its path), and when you ask for an AI feature, such as a write-up of a ride, a re-plan or the AI pacer and bots; and while you ride in a room or race you join it collects your power and cadence, your declared weight as you join, and the result of a race, which it keeps. It keeps it with your account, and uses it only to give you what you ask for: your rides on your other devices, rooms and races, and AI features you ask for. The companies that run this server for its operator store it for them, and an AI service is sent a ride only when you ask for an AI feature and have agreed to that service. A picture of you is sent only while you have switched on sending the side camera's pictures to this server, is not kept by this server, and is looked at only by a service you hold your own key for. It is never sold. The operator of this server can read it. To withdraw your consent, delete your account on the Instance screen, and this server deletes your health data; the rides on this device stay.",
  /** The link beside it, to the page that says the rest. */
  pageLink: 'Consumer health data: what this server does with it',
} as const;
