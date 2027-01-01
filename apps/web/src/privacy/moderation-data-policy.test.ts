// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The policy names what moderation keeps, the username, and what the admin
 * pages show the owner** — #5174, and the words ADR 0130 D-11 asks for
 * (#5119).
 *
 * What the store does is proved elsewhere: what erasure deletes and keeps in
 * `apps/instance/src/store/sql-store.erasure.test.ts`, that an appeal is never
 * deleted in migration 0028, and what the page about a rider shows in
 * `apps/instance/src/admin/rider-page.ts`'s own tests. This file holds the
 * published pages to it, and to one another.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (path: string): string => readFileSync(`${ROOT}${path}`, 'utf8');
const asProse = (markdown: string): string =>
  markdown.replaceAll('*', '').replaceAll(/\s+/g, ' ').trim();

const POLICY = read('docs/privacy-policy.md');
const HEALTH_PAGE = asProse(read('docs/hosted/consumer-health-data.md'));
const TERMS = asProse(read('docs/hosted/terms-of-service.md'));
const DELETE_PAGE = asProse(read('docs/delete-your-account.md'));
const MODERATION = asProse(read('docs/moderation.md'));

/** The cells of the one row of the policy's table that starts with `name`. */
function row(name: string): string[] {
  const found = POLICY.split('\n').filter((line) => line.startsWith(`| ${name} |`));
  expect(found, name).toHaveLength(1);
  const cells = asProse(found[0] ?? '').split(' | ');
  expect(cells, name).toHaveLength(4);
  return cells;
}

describe('what moderation keeps, in the table of data (#5174)', () => {
  it('says who reads a report, that its subject is not told who made it, and that it goes with its maker’s account', () => {
    const [, what, , deletion] = row('A report you make about another rider');
    expect(what).toContain('Its owner and its moderators can read it, your account id included.');
    expect(what).toContain('The rider is not told who reported them, unless a moderator names you');
    expect(deletion).toContain('kept with no end date today, and erased with your account');
  });

  it('says that a report about a rider stays when that rider’s account is erased, and that a race’s check makes one by itself', () => {
    const [, what, , deletion] = row('A report about you');
    expect(what).toContain('the room also reports you by itself');
    expect(deletion).toContain('It stays when you delete your account there:');
  });

  it('says that an appeal, its answer and the decision stay', () => {
    const [, what, , deletion] = row("An appeal against a moderator's decision");
    expect(what).toContain('Its owner and its moderators can read it');
    expect(deletion).toContain('They stay when you delete your account there:');
  });

  it('says who sees a username, and that it goes with the account', () => {
    const [, what, , deletion] = row('Your username');
    expect(what).toContain('No other rider is shown it');
    expect(what).toContain('The owner of the server can see it on its admin pages.');
    expect(deletion).toContain('it is erased with your account');
  });

  it('names what stays wherever deleting an account is described', () => {
    expect(asProse(POLICY)).toContain(
      'It also keeps the reports about you, the decisions about you with the reasons you were given, and your appeals with their answers.',
    );
    expect(DELETE_PAGE).toContain('Reports about you, decisions about you and your appeals.');
    expect(HEALTH_PAGE).toContain(
      'What moderation leaves stays, as the privacy policy says: reports about you, decisions about you and your appeals.',
    );
    expect(TERMS).toContain('Reports about you, decisions about you and your appeals stay;');
    expect(MODERATION).toContain('A report has no end date, decided or not:');
  });
});

describe('what the admin pages show the owner (#5119, ADR 0130 D-11)', () => {
  it('is in the policy, with what they never show', () => {
    const policy = asProse(POLICY);
    expect(policy).toContain(
      'The admin pages can show the owner your account: your name, username',
    );
    expect(policy).toContain('They show your email address when the owner asks for it.');
    expect(policy).toContain(
      'They never show a recorded ride, a place or a figure of your riding or your health, except where somebody wrote about one in a report, an appeal or a decision.',
    );
  });

  it('is on the health data page as what of that data they show, and not as none of it', () => {
    expect(HEALTH_PAGE).toContain(
      "Of the data on this page, the server's admin pages show the owner each consent you gave and when",
    );
    expect(HEALTH_PAGE).not.toContain('show none of your consumer health data');
  });

  it('is in the terms, which promise free write-ups only where the server offers AI', () => {
    expect(TERMS).toContain('Its owner can look up your account: your name, email address');
    expect(TERMS).toContain(
      'Where this server offers AI, each rider also has 3 free AI write-ups on our key',
    );
  });
});
