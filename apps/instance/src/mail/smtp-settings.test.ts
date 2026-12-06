// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The SMTP mailer's configuration (#3734): unset is no mailer; TLS is
 * required; the password comes from a file in the secrets folder; and a
 * refusal names the variable, never what it holds.
 */

import { describe, expect, it } from 'vitest';

import { readServerConfig } from '../server-config.ts';
import {
  DEFAULT_MAIL_DAILY_BUDGET,
  readSmtpSettings,
  type RawSmtpSettings,
} from './smtp-settings.ts';

const PASSWORD = 'synthetic-password-opens-nothing';

const FULL: RawSmtpSettings = {
  host: 'smtp.example.org',
  tls: 'implicit',
  user: 'mailer-user',
  from: 'recovery@example.org',
  secretsDirectory: '/run/secrets-example',
  passwordFile: { kind: 'read', text: `${PASSWORD}\n` },
};

function problemsOf(raw: RawSmtpSettings): readonly string[] {
  const read = readSmtpSettings(raw);
  expect(read.ok).toBe(false);
  return read.ok ? [] : read.problems;
}

describe('the SMTP settings (#3734)', () => {
  it('unset is no mailer, and no problem', () => {
    expect(readSmtpSettings({})).toEqual({ ok: true, settings: undefined });
    expect(readSmtpSettings({ host: '  ', secretsDirectory: '/run/x' })).toEqual({
      ok: true,
      settings: undefined,
    });
  });

  it('reads a full configuration, the password from its file, the budget 80 and the port by the TLS mode unless given', () => {
    expect(readSmtpSettings(FULL)).toEqual({
      ok: true,
      settings: {
        host: 'smtp.example.org',
        port: 465,
        tls: 'implicit',
        user: 'mailer-user',
        password: PASSWORD,
        from: 'recovery@example.org',
        dailyBudget: DEFAULT_MAIL_DAILY_BUDGET,
      },
    });
    expect(DEFAULT_MAIL_DAILY_BUDGET).toBe(80);
    const starttls = readSmtpSettings({ ...FULL, tls: 'STARTTLS', dailyBudget: '40' });
    expect(starttls.ok && starttls.settings).toMatchObject({
      tls: 'starttls',
      port: 587,
      dailyBudget: 40,
    });
    const port = readSmtpSettings({ ...FULL, port: '2465' });
    expect(port.ok && port.settings?.port).toBe(2465);
  });

  it.each(['', 'none', 'plain', 'off', 'tls', 'ssl'])(
    'refuses to start with OYL_INSTANCE_SMTP_TLS=%j: there is no plaintext mode',
    (tls) => {
      const [problem] = problemsOf({ ...FULL, tls });
      expect(problem).toContain('OYL_INSTANCE_SMTP_TLS must be implicit');
      expect(problem).toContain('never sends mail in plaintext');
    },
  );

  it('refuses half a configuration: another SMTP variable with no host', () => {
    expect(problemsOf({ from: 'recovery@example.org' })).toEqual([
      expect.stringContaining('OYL_INSTANCE_SMTP_HOST must be set'),
    ]);
    expect(problemsOf({ dailyBudget: '50' })).toHaveLength(1);
  });

  it('reads the password only from its file in OYL_INSTANCE_SECRETS_DIR', () => {
    expect(problemsOf({ ...FULL, secretsDirectory: undefined })).toEqual([
      expect.stringContaining('OYL_INSTANCE_SECRETS_DIR is not'),
    ]);
    expect(problemsOf({ ...FULL, passwordFile: { kind: 'unreadable' } })).toEqual([
      expect.stringContaining('could not be read'),
    ]);
    expect(problemsOf({ ...FULL, passwordFile: { kind: 'unset' } })).toHaveLength(1);
    expect(problemsOf({ ...FULL, passwordFile: { kind: 'read', text: 'two\nlines' } })).toEqual([
      expect.stringContaining('the SMTP password alone'),
    ]);
  });

  it('names the variable and never the value in every refusal', () => {
    const problems = problemsOf({
      host: 'https://smtp.example.org:465',
      tls: 'plain',
      port: '99999',
      user: ' ',
      from: 'Recovery <recovery@example.org>',
      dailyBudget: '0',
      secretsDirectory: '/run/secrets-example',
      passwordFile: { kind: 'read', text: `${PASSWORD} with\ta tab` },
    });
    expect(problems).toHaveLength(7);
    const said = problems.join('\n');
    for (const value of ['https://smtp.example.org', '99999', 'Recovery <', PASSWORD, '/run/']) {
      expect(said).not.toContain(value);
    }
  });

  it('is read by readServerConfig: unset is mail undefined, and a refusal refuses the start', () => {
    const unset = readServerConfig({}, 2);
    expect(unset.ok && unset.config.mail).toBeUndefined();
    const set = readServerConfig({ mail: FULL }, 2);
    expect(set.ok && set.config.mail?.host).toBe('smtp.example.org');
    const refused = readServerConfig({ mail: { ...FULL, tls: 'none' } }, 2);
    expect(refused.ok).toBe(false);
    expect(refused.ok ? [] : refused.problems).toEqual([
      expect.stringContaining('OYL_INSTANCE_SMTP_TLS'),
    ]);
  });
});
