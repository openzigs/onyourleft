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
  it('says who reads a report, that its subject is not told who made it, and that it goes with its maker’s account, but not their name in a moderator’s reasons', () => {
    const [, what, , deletion] = row('A report you make about another rider');
    expect(what).toContain('Its owner and its moderators can read it, your account id included.');
    expect(what).toContain('The rider is not told who reported them, unless a moderator names you');
    expect(deletion).toContain('kept with no end date today, and erased with your account');
    expect(deletion).toContain(
      'If a moderator named you in the reasons they gave, your name stays with those reasons.',
    );
  });

  it('says that a report about a rider stays when that rider’s account is erased, without its two power figures', () => {
    const [, , , deletion] = row('A report about you');
    expect(deletion).toContain(
      'It stays when you delete your account there, but the limit and the seconds are erased from it: your account id stays in it, and then leads to no account.',
    );
    expect(DELETE_PAGE).toContain(
      "A report from a room's check also holds the power limit you went over and for how many seconds. Both are erased when you delete your account.",
    );
  });

  // The whole clause, the kinds of room included: "In a race, the room also
  // reports you by itself" is true and tells a rider in a group ride that it
  // does not happen there. That it does is held by `room-host.test.ts` in
  // `apps/instance`, "flags ... in a group ride as in a race".
  it('says that a room reports a rider by itself in a group ride as in a race, on every page that names the check', () => {
    const [, what, when] = row('A report about you');
    expect(what).toContain(
      'In a group ride or a race, the room also reports you by itself when your power goes past what it accepts as possible for a person: its limit in watts per kilogram, and for how many seconds you were over it.',
    );
    expect(when).toBe("when somebody reports you, or a room's check on power marks you");
    expect(DELETE_PAGE).toContain(
      "each report somebody else made about you, or a room's check on power made,",
    );
    for (const page of [asProse(POLICY), DELETE_PAGE, HEALTH_PAGE]) {
      expect(page).not.toMatch(/race's check on power/);
    }
  });

  it('says in both terms of service that a group ride checks power too, and that only a race shows the mark', () => {
    for (const [file, operator] of [
      ['hosted/terms-of-service.md', 'server'],
      ['moderation/terms-of-service.md', 'instance'],
    ] as const) {
      const terms = asProse(read(`docs/${file}`));
      expect(terms, file).toContain(
        `Group rides and races check power. If a rider's power goes over what this ${operator} accepts as possible for a person, the ${operator} tells the moderator. In a race, it also shows a mark beside their name, for everybody in the race. A mark is not a decision. A person looks at it.`,
      );
      expect(terms, file).not.toContain('A race checks power');
    }
  });

  it('says in the policy that the other riders in a race see the mark too (#5315)', () => {
    const [, what] = row(
      'In a room: power, cadence, the weight you declare, and your display name',
    );
    expect(what).toContain(
      "in a race, they also see your name and, every second while it runs, your power-to-weight (watts per kilogram, W/kg), how many seconds ahead of or behind each of them you are, and a mark if the room's check on power has marked you",
    );
  });

  // `about` in `apps/instance/src/admin/audit-page.ts` names the room of an entry.
  it('says on both pages that the page with both logs shows the room of a decision (#5123)', () => {
    const sentence = 'The page that shows both logs also shows which room a decision was about.';
    // Not between a rider's page and "From there the owner can also suspend",
    // which would then point at the wrong page.
    expect(asProse(POLICY)).toContain(`Each is logged. ${sentence}`);
    // Before "The pages show nothing else of it", which it would contradict after.
    expect(HEALTH_PAGE).toContain(`${sentence} The pages show nothing else of it, except`);
  });

  it('does not say on the health data page that a figure of a room’s check stays', () => {
    expect(HEALTH_PAGE).toContain(
      'One of them can hold a health figure if somebody wrote it there. The only copies',
    );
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
  it('says on both pages what a report or a decision shows by itself: its room, and that a room made it', () => {
    for (const page of [asProse(POLICY), HEALTH_PAGE]) {
      expect(page).toContain(
        "A rider's page also shows which room a report or decision came from, and says when a room reported them because a riding figure looked implausible, without the figure.",
      );
    }
    expect(HEALTH_PAGE).toContain(
      'The pages show nothing else of it, except the time of each of those and where somebody wrote about it in a report, an appeal or a decision.',
    );
  });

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

  it('says in the same paragraph what the owner can do to an account from there, and that each is logged', () => {
    // Straight after a rider's page, so that "From there" is that page.
    expect(asProse(POLICY)).toContain(
      "A rider's page also shows which room a report or decision came from, and says when a room reported them because a riding figure looked implausible, without the figure. From there the owner can also suspend your account or lift that, end its sign-ins, or revoke one of its devices. Each is logged. The page that shows both logs also shows which room a decision was about. When the owner looks riders up",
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
