// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The hosted instance's card, compiled into the build (#3510, ADR 0105
 * D-2.5): read from the one reviewed file, the placeholder refused by a
 * release build and compiled as nothing by any other, anything else held to
 * the domain's own card grammar, and the define in the product build.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseInstanceCard } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import {
  cardLine,
  compiledHostedCard,
  HOSTED_CARD_FILE,
  HOSTED_CARD_GRAMMAR,
  HOSTED_CARD_PLACEHOLDER,
  hostedCardDefine,
  isReleaseBuild,
} from './hosted-card';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const FINGERPRINT = `${'ABCD'.repeat(12)}EFGA`;
const CARD = `oyl-instance:https://hosted.example#${FINGERPRINT}`;
const RELEASE = { VITE_OYL_RELEASE_CHANNEL: 'play' };
const NOT_A_RELEASE = {};

/** A file as the owner would write it: the comment block, then the line. */
const file = (line: string): string =>
  `# SPDX-License-Identifier: AGPL-3.0-or-later\n#\n# A note.\n${line}\n`;

describe('the hosted card in the build — #3510, ADR 0105 D-2.5', () => {
  it('compiles no card from the placeholder in a build that is not a release', () => {
    expect(compiledHostedCard(file(HOSTED_CARD_PLACEHOLDER), NOT_A_RELEASE)).toBeUndefined();
    expect(
      compiledHostedCard(file(HOSTED_CARD_PLACEHOLDER), { VITE_OYL_RELEASE_CHANNEL: ' ' }),
    ).toBeUndefined();
  });

  it('refuses the placeholder in a release build, naming the release step', () => {
    for (const channel of ['play', 'direct', 'testflight', 'app-store']) {
      expect(() =>
        compiledHostedCard(file(HOSTED_CARD_PLACEHOLDER), { VITE_OYL_RELEASE_CHANNEL: channel }),
      ).toThrow(
        /apps\/mobile\/RELEASE\.md §8, “Before every release build — the hosted instance's card”/,
      );
    }
  });

  it('compiles a real card in every build, release or not', () => {
    expect(compiledHostedCard(file(CARD), RELEASE)).toBe(CARD);
    expect(compiledHostedCard(file(CARD), NOT_A_RELEASE)).toBe(CARD);
    expect(compiledHostedCard(file(`  ${CARD}-hybrid  `), RELEASE)).toBe(`${CARD}-hybrid`);
  });

  it('fails any build on a line that is neither the placeholder nor an https: card', () => {
    for (const line of [
      `oyl-instance:http://hosted.example#${FINGERPRINT}`,
      `oyl-instance:https://hosted.example#${FINGERPRINT.slice(0, -1)}`,
      `oyl-instance:https://hosted.example#${FINGERPRINT.slice(0, -1)}B`,
      `oyl-instance:https://hosted.example/path#${FINGERPRINT}`,
      'oyl-instance:https://hosted.example#placeholder',
      `https://hosted.example#${FINGERPRINT}`,
    ]) {
      expect(() => compiledHostedCard(file(line), NOT_A_RELEASE), line).toThrow(HOSTED_CARD_FILE);
    }
  });

  it('takes exactly one line, past blank lines and # comments', () => {
    expect(cardLine(`\n# one\n\n${CARD}\n\n`)).toBe(CARD);
    expect(() => cardLine('# only a comment\n')).toThrow(/holds 0/);
    expect(() => cardLine(`${CARD}\n${CARD}\n`)).toThrow(/holds 2/);
  });

  it('restates the domain’s card grammar exactly, for an https: origin', () => {
    for (const line of [
      CARD,
      `${CARD}-hybrid`,
      `oyl-instance:https://hosted.example:8443#${FINGERPRINT}`,
      `oyl-instance:http://hosted.example#${FINGERPRINT}`,
      `oyl-instance:https://hosted.example#${FINGERPRINT.slice(0, -1)}B`,
      `oyl-instance:https://hosted.example#${FINGERPRINT.slice(0, -1)}Q`,
      `oyl-instance:https://hosted.example#${FINGERPRINT.toLowerCase()}`,
      `oyl-instance:https://hosted.example#${FINGERPRINT}=`,
      `oyl-instance:https://#${FINGERPRINT}`,
      HOSTED_CARD_PLACEHOLDER,
    ]) {
      const parsed = parseInstanceCard(line);
      const domain = parsed.ok && parsed.card.origin.startsWith('https:');
      expect(HOSTED_CARD_GRAMMAR.test(line), line).toBe(domain);
    }
  });

  it('reads a release from the channel alone', () => {
    expect(isReleaseBuild({})).toBe(false);
    expect(isReleaseBuild({ VITE_OYL_RELEASE_CHANNEL: '' })).toBe(false);
    expect(isReleaseBuild({ VITE_OYL_RELEASE_CHANNEL: 'direct' })).toBe(true);
  });
});

describe('the reviewed file and the product build — #3510', () => {
  it('commits the placeholder or a real card, which every build can read', () => {
    const line = cardLine(readFileSync(join(ROOT, HOSTED_CARD_FILE), 'utf8'));
    expect(line === HOSTED_CARD_PLACEHOLDER || HOSTED_CARD_GRAMMAR.test(line), line).toBe(true);
    expect(() => hostedCardDefine(ROOT, NOT_A_RELEASE)).not.toThrow();
  });

  it('is defined for the product build from that file and the build’s own environment', () => {
    const config = readFileSync(join(ROOT, 'apps/web/vite.config.ts'), 'utf8');
    expect(config).toMatch(
      /define:\s*\{[^}]*\.\.\.hostedCardDefine\(join\(ROOT, '\.\.\/\.\.'\), process\.env\)/,
    );
    const line = cardLine(readFileSync(join(ROOT, HOSTED_CARD_FILE), 'utf8'));
    const compiled: unknown = JSON.parse(
      hostedCardDefine(ROOT, NOT_A_RELEASE).__OYL_HOSTED_CARD__ ?? '"unset"',
    );
    expect(compiled).toBe(line === HOSTED_CARD_PLACEHOLDER ? null : line);
  });
});
