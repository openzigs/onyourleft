// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The VPS deploy's preflight against the instance's own reader (#3899).
 * `deploy/vps/deploy.sh` refuses, before it changes anything, the
 * security.txt settings the instance would refuse at start, with
 * `deploy/vps/lib.sh`'s `vps_security_txt_refusal` and `vps_iso_epoch`. A
 * value the shell let through and the instance refused passed the preflight,
 * failed `/ready` minutes later, and set off the rollback, the snapshot
 * restore and the key rotation. So the rule held here is one way: **every
 * value the instance refuses, the shell refuses.** The shell may refuse more
 * (it cannot repeat the WHATWG URL parser, and it knows the calendar), which
 * stops a deploy before anything changes.
 *
 * Both sides read the real clock (`deploy.sh` reads `date`), and no value is
 * near enough to a limit for the moments between the two to matter.
 *
 * The cases run in ONE `bash` each, under the shell the machine has (a Mac's
 * is 3.2, which `check.sh --outside` runs on, so `lib.sh` keeps to it).
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { readSecurityTxtSettings } from './security-txt.ts';

const LIB = fileURLToPath(new URL('../deploy/vps/lib.sh', import.meta.url));
const ORIGIN = 'https://ride.example.org';
const CONTACT = 'https://code.example.org/security/advisories/new';
const DAY = 86_400_000;

/** Runs `body` in bash with lib.sh sourced, one line of `input` a case; its output's lines. */
function shell(body: string, input: readonly string[]): string[] {
  const run = spawnSync('bash', ['-c', `. "$1"; ${body}`, 'bash', LIB], {
    input: `${input.join('\n')}\n`,
    encoding: 'utf8',
  });
  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
  return run.stdout.split('\n').slice(0, input.length);
}

/** Whether the instance starts with these two settings. */
function instanceTakes(contact: string, expires: string): boolean {
  const problems: string[] = [];
  readSecurityTxtSettings(
    { securityContact: contact, securityExpires: expires, origin: ORIGIN },
    problems,
    new Date(),
  );
  return problems.length === 0;
}

const iso = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z');
const pad = (n: number): string => String(n).padStart(2, '0');

describe('deploy/vps/lib.sh against readSecurityTxtSettings (#3899)', () => {
  it('vps_iso_epoch refuses every time Date.parse does, and reads every other as it does', () => {
    // This year's dates are never more than a year ahead, and one that has
    // passed is read, so only the form decides.
    const year = new Date().getUTCFullYear();
    const times: string[] = [];
    for (let month = 0; month <= 13; month += 1) {
      for (let day = 0; day <= 32; day += 1)
        times.push(`${year}-${pad(month)}-${pad(day)}T12:00:00Z`);
    }
    for (let hour = 0; hour <= 25; hour += 1) {
      for (const minute of [0, 59, 60]) {
        for (const second of [0, 59, 60]) {
          times.push(`${year}-06-15T${pad(hour)}:${pad(minute)}:${pad(second)}Z`);
        }
      }
    }
    for (const sign of ['+', '-']) {
      for (let hour = 0; hour <= 25; hour += 1) {
        for (const minute of [0, 30, 59, 60]) {
          times.push(`${year}-06-15T12:00:00.5${sign}${pad(hour)}:${pad(minute)}`);
        }
      }
    }
    times.push(`June ${year}`, `${year}-06-15`, `${year}-06-15T12:00Z`, `${year}-06-15 12:00:00Z`);

    const epochs = shell(
      'while IFS= read -r t; do vps_iso_epoch "$t" || printf refused; printf "\\n"; done',
      times,
    );
    const refusedBoth: string[] = [];
    times.forEach((time, i) => {
      const said = epochs[i];
      if (!instanceTakes(CONTACT, time)) {
        expect(said, time).toBe('refused');
        refusedBoth.push(time);
      } else if (said !== 'refused') {
        // Whole seconds: the shell drops a fraction.
        expect(Number(said) * 1000, time).toBe(Math.floor(Date.parse(time) / 1000) * 1000);
      }
    });
    // Every real calendar day of the year is read, so the shell is not
    // simply refusing everything.
    const real = times.filter((t) => /T12:00:00Z$/.test(t) && !Number.isNaN(Date.parse(t)));
    const days = real.filter((t) =>
      new Date(Date.parse(t)).toISOString().startsWith(t.slice(0, 10)),
    );
    expect(days.length).toBeGreaterThanOrEqual(365);
    for (const time of days) expect(epochs[times.indexOf(time)], time).not.toBe('refused');
    expect(refusedBoth.length).toBeGreaterThan(100);
  });

  it('vps_security_txt_refusal refuses every pair the instance refuses, and takes the good ones', () => {
    const now = Date.now();
    const soon = iso(now + 60 * DAY);
    const good: [string, string][] = [
      ['', ''],
      [CONTACT, soon],
      [CONTACT, iso(now - 10 * DAY)],
      ['mailto:security@example.org', iso(now + 360 * DAY)],
      ['MAILTO:security@example.org', soon],
      ['HTTPS://Code.Example.org:8443/report?from=txt#form', soon],
      [`  ${CONTACT}  `, `  ${soon}  `],
      [CONTACT, soon.replace('Z', '.123456789+14:00')],
    ];
    const refused: [string, string][] = [
      [CONTACT, ''],
      ['', soon],
      ['   ', soon],
      [CONTACT, iso(now + 400 * DAY)],
      [CONTACT, 'June 2027'],
      [CONTACT, soon.replace(/^(\d{4})-\d{2}/, '$1-13')],
      [CONTACT, soon.replace(/T\d{2}/, 'T25')],
      [CONTACT, soon.replace(/:\d{2}Z$/, ':60Z')],
      ['http://example.org/security', soon],
      ['ftp://example.org/security', soon],
      ['javascript:alert(1)', soon],
      ['https://192.0.2.999/', soon],
      ['https://example.org.0x1f/', soon],
      ['https://example.org:70000/', soon],
      ['https://user:secret@example.org/', soon],
      ['https://ex ample.org/', soon],
      ['mailto:security', soon],
      ['mailto:security@localhost', soon],
      ['security@example.org', soon],
      [`https://example.org/${'a'.repeat(500)}`, soon],
    ];
    const pairs = [...good, ...refused];
    const said = shell(
      'while IFS="|" read -r c e; do vps_security_txt_refusal "$c" "$e" && printf takes; printf "\\n"; done',
      pairs.map(([contact, expires]) => `${contact}|${expires}`),
    );
    pairs.forEach(([contact, expires], i) => {
      const what = `${contact}|${expires}`;
      if (!instanceTakes(contact, expires)) expect(said[i], what).not.toBe('takes');
    });
    good.forEach(([contact, expires], i) => {
      expect(instanceTakes(contact, expires), `${contact}|${expires}`).toBe(true);
      expect(said[i], `${contact}|${expires}`).toBe('takes');
    });
    refused.forEach(([contact, expires]) => {
      expect(instanceTakes(contact, expires), `${contact}|${expires}`).toBe(false);
    });
  });
});

/**
 * What the hosted guide and the compose file say (#3899 N1, N2, N6). The
 * daily check passes only when every line of `check.sh --inside` does, and
 * that checklist fails while either setting is unset: set after `alerting.sh`
 * turns the check on, that one FAIL would hide every other. So the guide sets
 * both as a numbered step of section 5.1, and offers no 404.
 */
describe('the hosted guide and compose file on security.txt (#3899)', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
  const guide = read('../../../docs/self-hosting/vps.md');
  const section = (heading: string): string => {
    const start = guide.indexOf(`\n### ${heading}`);
    const end = guide.indexOf('\n#', start + 1);
    return guide.slice(start, end);
  };

  it('sets both settings as a numbered step before alerting.sh, and offers no 404', () => {
    const setup = section('5.1 Set it up');
    expect(setup).toMatch(
      /^\d+\. \*\*Set both `security\.txt` settings in `\.env`\*\*[^]*before\*\* section 7\.3's `alerting\.sh`/m,
    );
    expect(guide).not.toMatch(/Leave both empty/i);
    expect(section('7.3 Set it up')).toMatch(/sets both `security\.txt` settings[^]*alerting\.sh/);
  });

  it('does not say in compose.yaml that a past Expires stops the instance', () => {
    const compose = read('../deploy/vps/compose.yaml');
    const comment = compose.slice(compose.indexOf('# /.well-known/security.txt'));
    const block = comment.slice(0, comment.indexOf('OYL_INSTANCE_SECURITY_CONTACT:'));
    expect(block).not.toMatch(/in the past[^.]*stops the instance/i);
    expect(block).toMatch(/has passed does NOT stop it/);
  });
});
