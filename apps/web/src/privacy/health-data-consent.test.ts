// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The consent to health data is published word for word, under its
 * version, and the policy says what the hosted instance is** — #3515, ADR
 * 0105 D-4.5 and D-5.1, and its amendment of 2026-12-04, points 2, 3 and 9.
 *
 * The app's words (`health-data-consent.ts`) are what the rider agrees to,
 * and the instance keeps only their version: so the published Consumer Health
 * Data page must hold those words, under that version, or the evidence names
 * words nobody can read. That the instance accepts and stores the version is
 * proved against the real instance in `instance-port.sign-up.test.ts`.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CONSUMER_HEALTH_DATA_PATH, CONSUMER_HEALTH_DATA_URL } from './policy';
import { SIGN_UP_TEXT } from '../views/SignUpFields';
import { HEALTH_DATA_CONSENT, HEALTH_DATA_CONSENT_VERSION } from './health-data-consent';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (path: string): string => readFileSync(`${ROOT}${path}`, 'utf8');

/** Markdown as one line of words: no quote marks at line starts, no emphasis, one space. */
function asProse(markdown: string): string {
  return markdown.replaceAll(/^> ?/gm, '').replaceAll('*', '').replaceAll(/\s+/g, ' ').trim();
}

/** The text of the `### Version …` block for `version`, up to the next heading. */
function versionBlock(page: string, version: string): string {
  const start = page.indexOf(`### Version ${version}\n`);
  if (start === -1) return '';
  const body = page.indexOf('\n', start) + 1;
  const next = page.slice(body).search(/^#{2,3} /m);
  return next === -1 ? page.slice(start) : page.slice(start, body + next);
}

const PAGE = read(CONSUMER_HEALTH_DATA_PATH);

/** Every `### Version …` heading on the page, in the order it gives them. */
const PUBLISHED_VERSIONS = [...PAGE.matchAll(/^### Version (\S+)$/gm)].map(
  (match) => match[1] ?? '',
);

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/**
 * **The words of each published version, by hash** (the delivery review's
 * finding 3). A version a rider agreed to is the evidence of what they agreed
 * to, so its words never change: a new wording is a new version, with a new
 * line here. Changing a hash here to make this test pass is changing what
 * riders agreed to.
 */
const PUBLISHED_WORDS: Readonly<Record<string, string>> = {
  '2026-12-08': 'db15f3e981ea7046dd5105a11ca4d78b720a49b59e1e16214d0980c5c6d71cfc',
};
const POLICY = asProse(read('docs/privacy-policy.md'));

describe('the consent to health data, as published (#3515)', () => {
  it('is on the screen in the words of the module that names its version', () => {
    expect(SIGN_UP_TEXT.consentLabel).toBe(HEALTH_DATA_CONSENT.label);
    expect(SIGN_UP_TEXT.consentHint).toBe(HEALTH_DATA_CONSENT.hint);
  });

  it('is on the Consumer Health Data page word for word, under its own version', () => {
    expect(existsSync(`${ROOT}${CONSUMER_HEALTH_DATA_PATH}`)).toBe(true);
    expect(CONSUMER_HEALTH_DATA_URL.endsWith(`/${CONSUMER_HEALTH_DATA_PATH}`)).toBe(true);
    const block = asProse(versionBlock(PAGE, HEALTH_DATA_CONSENT_VERSION));
    expect(block, `no "### Version ${HEALTH_DATA_CONSENT_VERSION}" on the page`).not.toBe('');
    expect(block).toContain(HEALTH_DATA_CONSENT.label);
    expect(block).toContain(HEALTH_DATA_CONSENT.hint);
  });

  it('says the four things Washington’s Act asks a consent to say: what, why, with whom, how to withdraw', () => {
    const { hint } = HEALTH_DATA_CONSENT;
    expect(hint).toContain('heart rate, power and cadence');
    expect(hint).toContain('uses it only to give you what you ask for');
    expect(hint).toContain('The companies that run this server for its operator store it');
    expect(hint).toContain('It is never sold.');
    expect(hint).toContain('To withdraw your consent, delete your account');
  });

  it('says what the server really collects: rooms and races without a sync, and pictures only on the rider’s own key (Fable findings 2 and 3)', () => {
    const { hint } = HEALTH_DATA_CONSENT;
    expect(hint).not.toContain('only when you sync');
    expect(hint).toContain(
      'This server collects it when you sync and when you ask for a write-up of a ride, and while you ride in a room or race you join',
    );
    expect(hint).toContain(
      'your declared weight as you join, and the result of a race, which it keeps',
    );
    expect(hint).not.toContain('each time you send one');
    expect(hint).not.toContain('switched that on');
    expect(hint).toContain(
      "sent only while you have switched on sending the side camera's pictures to this server",
    );
    expect(hint).toContain('is looked at only by a service you hold your own key for');
  });

  it('has a section on the page for every version the instance accepts, and no other, and the app sends the newest', () => {
    const instance = read('apps/instance/src/auth/health-data-consent.ts');
    const list = /HEALTH_DATA_CONSENT_VERSIONS: readonly string\[\] = \[([^\]]*)\]/.exec(instance);
    const versions = [...(list?.[1] ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1]);
    expect(versions.length).toBeGreaterThan(0);
    expect(versions.at(-1)).toBe(HEALTH_DATA_CONSENT_VERSION);
    for (const version of versions) {
      expect(versionBlock(PAGE, version ?? ''), `no "### Version ${version}" on the page`).not.toBe(
        '',
      );
    }
    expect(PUBLISHED_VERSIONS).toEqual(versions);
  });

  it('keeps every published version’s words unchanged: a later edit to one goes red (review finding 3)', () => {
    expect(Object.keys(PUBLISHED_WORDS)).toEqual(PUBLISHED_VERSIONS);
    for (const version of PUBLISHED_VERSIONS) {
      expect(sha256(asProse(versionBlock(PAGE, version))), `the words of version ${version}`).toBe(
        PUBLISHED_WORDS[version],
      );
    }
  });

  it('is named by the privacy policy and the policy links the page', () => {
    expect(read('docs/privacy-policy.md')).toContain('(hosted/consumer-health-data.md)');
  });
});

describe('the privacy policy on the project’s hosted instance (#3515, ADR 0105 D-5)', () => {
  it('says in its short version that the project runs it and can read what is synced', () => {
    const short = POLICY.slice(0, POLICY.indexOf('## What the app holds'));
    expect(short).toContain('The project runs it, and the project can read what you sync to it');
    expect(short).toContain(
      'We never sell it, never use it for advertising and never train an AI model on it.',
    );
  });

  it('rewrites the two sentences the hosted instance makes untrue (D-5.1), keeping "nothing before Connect"', () => {
    expect(POLICY).not.toContain('until you type its address and press Connect');
    expect(POLICY).toContain(
      'nothing is sent to any instance until you choose it — by typing its address, or, where the app offers it, by picking it from a list that names it — and press Connect',
    );
    expect(POLICY).not.toContain(
      "with, the operator's key is never used for you, and nothing is sent",
    );
    expect(POLICY).toContain(
      "The project's hosted instance is the exception: there the project's own key is used",
    );
  });

  it.each([
    'OVHcloud',
    'Backblaze',
    'Resend',
    'The AI model service',
    'Paddle',
    'Cloudflare',
    'Grafana Cloud, healthchecks.io and Better Stack',
    'ntfy',
  ])('names the processor %s in its section, with what it receives', (company) => {
    const start = POLICY.indexOf("## The project's hosted instance");
    const section = POLICY.slice(start, POLICY.indexOf('## ', start + 3));
    expect(section).toContain(`| ${company}`);
  });

  it('says how the beta is narrowed, and that pictures of the body are consumer health data', () => {
    for (const fact of [
      'by invitation only, for adults aged 18 or over, in the United States only',
      'not offered in the European Union or the United Kingdom',
      'Pictures of your body are consumer health data',
      "The project's key is never used for a picture",
      'zero data retention',
      'when you consented and which version',
    ]) {
      expect(POLICY).toContain(fact);
    }
  });

  it('names Zylos Labs LLC as the operator, in the short version and in the hosted section', () => {
    const short = POLICY.slice(0, POLICY.indexOf('## What the app holds'));
    expect(short).toContain('operated by Zylos Labs LLC');
    expect(POLICY).toContain('Zylos Labs LLC, a US company, operates it for the project');
    expect(asProse(PAGE)).toContain('Zylos Labs LLC operates it for the project');
  });

  it('says reading is not logged, on the policy and the page (Fable finding 1)', () => {
    for (const text of [POLICY, asProse(PAGE)]) {
      expect(text).not.toContain('every action taken there is written');
      expect(text).not.toContain('every action there is written');
      expect(text).toContain('Reading is not logged');
    }
  });

  it('puts only write-ups on the project’s key: no pacer, bot minutes or fit checks (Fable finding 4)', () => {
    const terms = asProse(read('docs/hosted/terms-of-service.md'));
    const record = asProse(read('docs/hosted/processing-agreements.md'));
    for (const text of [POLICY, asProse(PAGE), terms, record]) {
      expect(text).not.toMatch(/bike-fit check|fit checks a month|allowance of minutes/);
    }
    expect(POLICY).toContain(
      'write-ups only; never the AI pacer, the AI bots, a picture or a re-plan',
    );
    expect(asProse(PAGE)).toContain(
      'write-ups only: never the AI pacer, the AI bots, a picture or a re-plan',
    );
    expect(record).toContain("write-ups on the project's key, and nothing else");
  });

  it('lists every mail Resend sends, not only codes (Fable finding 8)', () => {
    const row = read('docs/privacy-policy.md')
      .split('\n')
      .find((line) => line.startsWith('| **Resend** |'));
    expect(row).toContain('a code for your account page');
    expect(row).toContain('a device key was added');
    expect(row).toContain('a link on the hosted instance');
  });
});
