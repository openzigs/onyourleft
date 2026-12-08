// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The hosted instance's card, compiled into the app** (#3510, ADR 0105
 * D-2.5, extending ADR 0047 D-6).
 *
 * A rider joining the project's hosted instance has no box to read `operator
 * instance-key show` from and no friend's device to scan, so the card
 * (`oyl-instance:<origin>#<fingerprint>`) ships inside the signed app build,
 * for ADR 0047 D-11's reason: code inside the signed app, not from an edge
 * that could serve other code. **It is read here, at build time, from one
 * reviewed file**, {@link HOSTED_CARD_FILE}, and nothing in the app fetches a
 * card from the network.
 *
 * - **The committed file holds a placeholder** ({@link HOSTED_CARD_PLACEHOLDER})
 *   until the owner supplies the real card at release (the lane's scope of
 *   2026-12-08): a development, test or pull-request build compiles no card,
 *   so the app offers no hosted instance, and **a release build refuses the
 *   placeholder** — one that sets `VITE_OYL_RELEASE_CHANNEL`, which only the
 *   release workflows do (`.github/workflows/release.yml`, `ios-release.yml`).
 *   `apps/mobile/RELEASE.md` names the step that writes the real card.
 * - **A card that is not the placeholder must be a card**, in any build: the
 *   grammar of `@onyourleft/domain` §`parseInstanceCard`, restated here
 *   because Vite loads this file to read its own config and Node cannot load
 *   the domain package's extensionless imports there (as
 *   `tools/app-version/app-version.ts` says of its grammar), with the
 *   fingerprint's padding bits zero, and an `https:` origin: the hosted
 *   instance ends TLS on its own box (ADR 0105 D-2.3). `hosted-card.test.ts`
 *   holds the restatement equal to the domain's parser.
 *
 * `vite.config.ts` defines `__OYL_HOSTED_CARD__` from {@link hostedCardDefine}:
 * the card as a JSON string, or `null` for none. `src/instance/hosted-card.ts`
 * reads it.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The reviewed file, from the repository root. */
export const HOSTED_CARD_FILE = 'apps/web/hosted-instance.card';

/**
 * What the committed file says until the owner supplies the real card. It is
 * not a card (its fingerprint is not 52 base32 characters), so nothing could
 * pin from it even if it were compiled.
 */
export const HOSTED_CARD_PLACEHOLDER = 'oyl-instance:https://hosted.example#PLACEHOLDER';

/** `parseInstanceCard`'s grammar for a card with an `https:` origin, restated (see the header). */
export const HOSTED_CARD_GRAMMAR =
  /^oyl-instance:https:\/\/[^\s/?#]+#[A-Z2-7]{51}[AQ](?:-hybrid)?$/;

/** The card's one line: every line but blank ones and `#` comments. */
export function cardLine(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  if (lines.length !== 1) {
    throw new Error(
      `${HOSTED_CARD_FILE} must hold exactly one card line (and # comments); it holds ${String(lines.length)}.`,
    );
  }
  return lines[0] ?? '';
}

/** Whether this build is a release: the release workflows alone set a channel. */
export function isReleaseBuild(environment: Readonly<Record<string, string | undefined>>): boolean {
  return (environment.VITE_OYL_RELEASE_CHANNEL ?? '').trim() !== '';
}

/**
 * The card this build compiles, or `undefined` for none: the placeholder in a
 * build that is not a release. Throws, failing the build, for the placeholder
 * in a release build and for a line that is not an `https:` card.
 */
export function compiledHostedCard(
  text: string,
  environment: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const line = cardLine(text);
  if (line === HOSTED_CARD_PLACEHOLDER) {
    if (isReleaseBuild(environment)) {
      throw new Error(
        `${HOSTED_CARD_FILE} still holds the placeholder, and a release build must carry the hosted instance’s real card (ADR 0105 D-2.5). Write the card \`operator instance-key show\` prints on the hosted instance into that file, in a reviewed commit, before building a release: apps/mobile/RELEASE.md §8, “Before every release build — the hosted instance's card”.`,
      );
    }
    return undefined;
  }
  if (!HOSTED_CARD_GRAMMAR.test(line)) {
    throw new Error(
      `${HOSTED_CARD_FILE} holds neither the placeholder nor an instance card with an https: origin: oyl-instance:https://<host>#<52 base32 characters>, as \`operator instance-key show\` prints it.`,
    );
  }
  return line;
}

/** Vite's `define` for the card: `__OYL_HOSTED_CARD__`, a JSON string or `null`. */
export function hostedCardDefine(
  repositoryRoot: string,
  environment: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const text = readFileSync(join(repositoryRoot, HOSTED_CARD_FILE), 'utf8');
  return { __OYL_HOSTED_CARD__: JSON.stringify(compiledHostedCard(text, environment) ?? null) };
}
