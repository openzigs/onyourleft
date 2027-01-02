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
 * Only the quoted lines of a version's block: the words the app shows. The
 * lines between them ("Beside the box:", a later "replaced by" note) are the
 * page's own, and may change without changing what anyone agreed to (the
 * delivery review's finding 3 of the second fix round). So a later note under
 * an old version must be plain text, not a blockquote: a quoted line is
 * hashed, and quoting the note turns this test red (the delivery review's
 * nit 3 of the third fix round).
 */
const quotedWords = (block: string): string =>
  asProse(
    block
      .split('\n')
      .filter((line) => line.startsWith('>'))
      .join('\n'),
  );

/**
 * **The words of each published version, by hash** (the delivery review's
 * finding 3). A version a rider agreed to is the evidence of what they agreed
 * to, so its words never change: a new wording is a new version, with a new
 * line here. Changing a hash here to make this test pass is changing what
 * riders agreed to. The one exception: a version not yet on `main` has been
 * agreed to by nobody, so until it merges its words and its hash may change
 * together, in the same commit.
 */
const PUBLISHED_WORDS: Readonly<Record<string, string>> = {
  '2026-12-08': '7b0466a6df56646860d7d1037a4df8968915bf3bee969a16786532bd565306f3',
};
const POLICY = asProse(read('docs/privacy-policy.md'));

/** How a rider gets the entries of the log of look-ups that are about them. */
const ASK =
  'These entries are not in your account export. Ask us, and we will tell you the ones about you.';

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
      'This server collects it when you sync, when you make a room (its route) or publish a segment (its path), and when you ask for an AI feature, such as a write-up of a ride, a re-plan or the AI pacer and bots; and while you ride in a room or race you join',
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
      expect(
        sha256(quotedWords(versionBlock(PAGE, version))),
        `the words of version ${version}`,
      ).toBe(PUBLISHED_WORDS[version]);
    }
  });

  it('hashes only the quoted words, so a note beside a version leaves its hash alone (delivery review finding 3)', () => {
    const block = versionBlock(PAGE, HEALTH_DATA_CONSENT_VERSION);
    const noted = block.replace('With a link to this page.', 'Replaced by a later version.');
    expect(noted).not.toBe(block);
    expect(sha256(quotedWords(noted))).toBe(sha256(quotedWords(block)));
    expect(quotedWords(block)).toBe(
      asProse(`${HEALTH_DATA_CONSENT.label}\n${HEALTH_DATA_CONSENT.hint}`),
    );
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

  it('says what the operator log keeps of a rider after their account is erased (#5119)', () => {
    expect(POLICY).toContain(
      'It also keeps its operator log. If the owner opened a page about you, asked to see your email address, suspended your account or lifted that, ended its sessions or revoked one of its devices on the admin pages, the entry holds your account id, and never your name, your address or anything the owner typed. An entry for a try that was refused can hold your account id too. For ended sessions and a revoked device, it also holds a reason from a short list, such as that a device was lost. These entries have no end date today.',
    );
  });

  it('says the same on the page about deleting an account, under what is kept (#5119)', () => {
    const page = asProse(read('docs/delete-your-account.md'));
    expect(page.slice(page.indexOf('Kept:'))).toContain(
      "The instance's operator log. If the owner opened a page about you, asked to see your email address, suspended your account or lifted that, ended its sessions or revoked one of its devices on the admin pages, the entry holds your account id, and never your name, your address or anything the owner typed. An entry for a try that was refused can hold your account id too. For ended sessions and a revoked device, it also holds a reason from a short list, such as that a device was lost. These entries have no end date today.",
    );
  });

  it('says that the owner can be shown a recovery address, and that each try is logged (#5119)', () => {
    expect(POLICY).toContain(
      'The owner of the server can show this address on its admin pages, to answer you when you write. Each time it is shown is logged, and so is a try that was refused.',
    );
  });

  it('says that a server with the pages about riders keeps how an account was made (#5119)', () => {
    expect(POLICY).toContain(
      'On a server where the owner has turned on the pages about riders, your account also keeps how it was made: by invitation, by approval or by open sign-up. The owner can see it. It is erased with your account.',
    );
  });

  it('says what the log keeps when the owner looks riders up, on the policy and the page (#5119, #5123)', () => {
    for (const text of [POLICY, asProse(PAGE)]) {
      expect(text).not.toContain('every action taken there is written');
      expect(text).not.toContain('every action there is written');
      expect(text).not.toContain('Reading is not logged');
      // The policy alone says how to ask for them, just before "Other reading".
      expect(text.replace(` ${ASK} Other reading`, ' Other reading')).toContain(
        `When the owner looks riders up on the server's admin pages, that is logged: when, which list or which rider's page, how many names it showed, whether a list was searched or narrowed, and each time an email address was shown, but never the words that were looked for. An entry about a list does not say who was on it. One about a rider's page or email address holds that rider's account id, and it stays when the account is erased. So does an entry for a time the address was asked for and not shown. A rider's page also names the accounts that reported the rider or decided about them. Its entry counts them, and does not say whose they are. The page that shows both logs names accounts too. Opening it is logged once for each sign-in, without how many names it showed. When many riders have been shown in one day, the log notes that number too, and names no account. Other reading is not logged, and the owner, who signs in to the server itself, can also read its database and backup files directly, which leaves no entry anywhere.`,
      );
    }
  });

  it('says in the policy that the log of look-ups is not in the export, and how to ask for it (ADR 0130 D-6)', () => {
    expect(POLICY).toContain(`the log notes that number too, and names no account. ${ASK}`);
  });

  it('says on both pages what the phone alerts are about, and that they say nobody’s name (ADR 0130 D-11, #5124)', () => {
    expect(POLICY).toContain(
      "carries the server's alerts to the owner's phone, including one when somebody signs in to the server itself or to its admin pages, one when a report or a notice comes in, and one when the admin pages have shown many riders' details | no rider's data: fixed sentences that never say who or what an alert is about |",
    );
    expect(asProse(PAGE)).toContain(
      "which receive the server's own numbers and fixed sentences, such as whether it is up, how busy it is, that somebody signed in to it or that a report came in, and no rider's data.",
    );
  });

  it('puts write-ups and, since #4004, the AI pacer’s and AI bots’ minutes on the project’s key, and no fit checks (Fable finding 4; the owner’s ruling of 2026-12-08 on #4004)', () => {
    const terms = asProse(read('docs/hosted/terms-of-service.md'));
    const record = asProse(read('docs/hosted/processing-agreements.md'));
    for (const text of [POLICY, asProse(PAGE), terms, record]) {
      expect(text).not.toMatch(/bike-fit check|fit checks a month/);
      expect(text).not.toContain('never the AI pacer, the AI bots');
    }
    expect(POLICY).toContain(
      'write-ups, and the AI pacer and the AI bots during a ride; never a picture or a re-plan',
    );
    expect(POLICY).toContain('a monthly allowance of minutes of the AI pacer and the AI bots');
    expect(asProse(PAGE)).toContain(
      'write-ups, and the AI pacer and the AI bots during a ride: never a picture or a re-plan',
    );
    expect(terms).toContain('some minutes a month of the AI pacer and AI bots on our key');
    expect(record).toContain(
      "write-ups, and the AI pacer and AI bots during a ride ([#4004](https://github.com/openzigs/onyourleft/issues/4004)), on the project's key, and nothing else",
    );
  });

  it('says an app or admin change is kept only with its log entry, and a decision made from the admin pages goes to both logs (delivery review findings 1 and 5; #5119)', () => {
    for (const text of [POLICY, asProse(PAGE)]) {
      expect(text).not.toContain('If that entry cannot be written, the change still happens');
      expect(text).not.toContain('if that entry cannot be written, the change still happens');
      expect(text).toContain(
        'From the app or the admin pages, a change is kept only with its entry: if the entry cannot be written, neither is the change.',
      );
      expect(text).toContain(
        "Only the operator command's migrations, backups and restores still stand if their entry cannot be written",
      );
      expect(text).toContain('One made from the admin pages is written to both logs.');
    }
  });

  it('sends only a write-up, with the history it looks up, or a picture to a rider’s own-key service; the app never asks it for a re-plan, the pacer or the bots; and says what other riders see (Fable checks of the third and fourth pushes; #4004)', () => {
    const page = asProse(PAGE);
    expect(page).toContain(
      'on a key you hold yourself, the hosted instance passes a ride for a write-up, with the parts of your history the model looks up, or a picture, to the service you named',
    );
    expect(page).toContain(
      "This app never asks it for a re-plan, the AI pacer or the AI bots: on the hosted instance those two run only on the project's key, through the AI model service below.",
    );
    expect(page).not.toContain('never go to it, or to any other service');
    expect(page).not.toContain("a re-plan's blocks");
    expect(page).not.toContain('the numbers the AI pacer and AI bots are sent');
    expect(page).toContain(
      "What you choose to show other riders is seen by them, and the privacy policy's tables list each thing and who sees it.",
    );
    for (const shown of [
      "in a room, where you are on the room's road, and in a race also your name and, every second while it runs, your power-to-weight, by the riders in it",
      "your display name and fastest time on a segment's board, once you share your efforts on it, by every rider on the hosted instance but those you blocked or who blocked you",
      'a segment you publish, by every rider on the hosted instance',
      'the route of a room you make, by the riders you share its code with',
      "a race's result, by the riders in that race",
      'a ride you say may be raced, as your display name and speed, by a rider who races it as a ghost',
    ]) {
      expect(page).toContain(shown);
    }
  });

  it('puts a moderation decision in the moderation log, and one made from the admin pages in both (delivery review nit 4 of the third fix round; #5119)', () => {
    for (const text of [POLICY, asProse(PAGE)]) {
      expect(text).not.toContain("written to the server's moderation log instead");
      expect(text).not.toContain('and not to the operator log');
      expect(text).toContain(
        "A moderation decision, such as a suspension, is written to the server's moderation log. One made from the admin pages is written to both logs.",
      );
    }
  });

  it('promises the processor notice on each deletion to each processor it was shared with, which runbooks.test.sh holds the runbook step for (owner ruling 1; Fable check of the third push, finding 5)', () => {
    const page = asProse(PAGE);
    expect(page).not.toContain('each processor that holds a copy');
    expect(page).toContain(
      'We also tell each processor we shared it with (OVHcloud, Backblaze and the AI model service) that a deletion was asked for, in a notice that names no rider, and record that we did and when.',
    );
  });

  it('gives the host backup the same bound in the terms as in the policy (Fable nit 5)', () => {
    const terms = asProse(read('docs/hosted/terms-of-service.md'));
    expect(terms).not.toContain('the privacy policy says how long');
    expect(terms).toContain(
      "the server host's own automatic backup keeps them for the time its plan keeps it, as the privacy policy says",
    );
    expect(POLICY).toContain(
      "the server's host keeps its own automatic backup of the server for the time its plan keeps it",
    );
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
