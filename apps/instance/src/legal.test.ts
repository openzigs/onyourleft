// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The legal and contact page (#908): what an operator configures is what the
 * page says, read through the real listener — and an instance that offers
 * public rooms with nobody to write to does not start.
 */

import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { readConfig } from './config.ts';
import { startTestInstance, TEST_COMMIT, type TestInstance } from './instance-testing.ts';
import { NO_LEGAL_SETTINGS, readLegalSettings, type LegalSettings } from './legal.ts';

const COMMIT = 'fedcba9876543210fedcba9876543210fedcba98';

let instance: TestInstance | undefined;
afterEach(async () => {
  await instance?.listening.close();
  instance = undefined;
});

async function page(legal: LegalSettings, name: string | null = null): Promise<Response> {
  instance = await startTestInstance({ config: { legal, name } });
  return fetch(`${instance.url}/legal`);
}

const SET: LegalSettings = {
  contactEmail: 'contact@club.example',
  contactLanguages: ['English', 'Welsh'],
  accountablePerson: 'Jo <Bloggs>',
  legalRepresentative: 'Rep GmbH, 1 Strasse, Musterstadt, rep@rep.example, +49 30 000000',
  privacyPolicyUrl: 'https://club.example/privacy',
  publicRooms: false,
  events: false,
};

describe('the legal page (#908)', () => {
  it('names what the operator configured: the contact, its languages, the accountable person, the representative and the documents', async () => {
    const response = await page(SET, 'Club & Co');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    const html = await response.text();
    expect(html).toContain('<a href="mailto:contact@club.example">contact@club.example</a>');
    expect(html).toContain('You can write in: English, Welsh.');
    expect(html).toContain('A person reads every message.');
    expect(html).toContain('Jo &lt;Bloggs&gt; is accountable for keeping illegal content off');
    expect(html).toContain('the instance Club &amp; Co');
    expect(html).toContain('Legal representative in the European Union');
    expect(html).toContain('Rep GmbH, 1 Strasse, Musterstadt');
    expect(html).toContain('<a href="/report">notice page</a>');
    expect(html).toContain('<a href="https://club.example/privacy">Privacy policy</a>');
    expect(html).toContain(
      `<a href="https://github.com/openzigs/onyourleft/tree/${TEST_COMMIT}">The source code of this instance</a>`,
    );
    expect(html).not.toContain('<script');
  });

  it('says plainly what an operator has not set, and shows no representative it was not given', async () => {
    const html = await (await page(NO_LEGAL_SETTINGS)).text();
    expect(html).toContain('has not published a contact address');
    expect(html).toContain('has not named the person accountable');
    expect(html).toContain('This instance has published no privacy policy.');
    expect(html).not.toContain('Legal representative');
    expect(html).not.toContain('mailto:');
  });
});

describe('the legal settings (#908)', () => {
  it('defaults to nothing published, English, and public rooms off', () => {
    const result = readConfig({ commit: COMMIT });
    expect(result.ok && result.config.legal).toEqual({
      contactEmail: null,
      contactLanguages: ['English'],
      accountablePerson: null,
      legalRepresentative: null,
      privacyPolicyUrl: null,
      publicRooms: false,
      events: false,
    });
  });

  it('reads every setting, trimmed', () => {
    const result = readConfig({
      commit: COMMIT,
      contactEmail: ' contact@club.example ',
      contactLanguages: 'English, Welsh ,',
      accountablePerson: ' Jo Bloggs ',
      legalRepresentative: 'Rep GmbH',
      privacyPolicyUrl: 'https://club.example/privacy',
      publicRooms: 'ON',
    });
    expect(result.ok && result.config.legal).toEqual({
      contactEmail: 'contact@club.example',
      contactLanguages: ['English', 'Welsh'],
      accountablePerson: 'Jo Bloggs',
      legalRepresentative: 'Rep GmbH',
      privacyPolicyUrl: 'https://club.example/privacy',
      publicRooms: true,
      events: false,
    });
  });

  it('refuses to start with public rooms on and nobody to write to, or nobody accountable', () => {
    for (const missing of [
      { accountablePerson: 'Jo Bloggs' },
      { contactEmail: 'contact@club.example' },
      {},
    ]) {
      const result = readConfig({ commit: COMMIT, publicRooms: 'on', ...missing });
      expect(result.ok, JSON.stringify(missing)).toBe(false);
      expect(result.ok ? '' : result.problems.join(' ')).toContain(
        'OYL_INSTANCE_PUBLIC_ROOMS is on, so set OYL_INSTANCE_CONTACT_EMAIL and OYL_INSTANCE_ACCOUNTABLE_PERSON',
      );
    }
    // Off, or unset, starts with nothing set: a private instance owes the page less.
    expect(readConfig({ commit: COMMIT, publicRooms: 'off' }).ok).toBe(true);
  });

  it('holds upcoming group rides to the same, by a setting of their own: off unless said (#5129)', () => {
    const contact = { contactEmail: 'contact@club.example', accountablePerson: 'Jo Bloggs' };
    const legalOf = (raw: Parameters<typeof readLegalSettings>[0]) => {
      const problems: string[] = [];
      const { publicRooms, events } = readLegalSettings(raw, problems);
      return { publicRooms, events, problems: problems.length };
    };
    expect(legalOf(contact)).toEqual({ publicRooms: false, events: false, problems: 0 });
    expect(legalOf({ ...contact, publicRooms: 'on' })).toEqual({
      publicRooms: true,
      events: false,
      problems: 0,
    });
    expect(legalOf({ ...contact, events: ' On ' })).toEqual({
      publicRooms: false,
      events: true,
      problems: 0,
    });
    expect(legalOf({ ...contact, events: 'yes' })).toEqual({
      publicRooms: false,
      events: false,
      problems: 1,
    });
    const result = readConfig({ commit: COMMIT, events: 'on' });
    expect(result.ok ? '' : result.problems.join(' ')).toContain(
      'OYL_INSTANCE_EVENTS is on, so set OYL_INSTANCE_CONTACT_EMAIL and OYL_INSTANCE_ACCOUNTABLE_PERSON',
    );
    // And `serve.ts` hands the setting over.
    expect(readFileSync(new URL('./serve.ts', import.meta.url), 'utf8')).toContain(
      'events: process.env.OYL_INSTANCE_EVENTS,',
    );
  });

  it('refuses a contact address that would carry mailto: parameters into the link', () => {
    for (const email of [
      'contact@club.example?bcc=x%40evil.example&subject=hi',
      'contact@club.example&body=hi',
      'contact@club.example\u202E',
      'contact@club.example\u200B',
      `${'a'.repeat(250)}@b.example`,
    ]) {
      const problems: string[] = [];
      expect(readLegalSettings({ contactEmail: email }, problems).contactEmail, email).toBeNull();
      expect(problems, email).toHaveLength(1);
    }
    expect(readLegalSettings({ contactEmail: `${'a'.repeat(241)}@b.example` }, [])).toMatchObject({
      contactEmail: `${'a'.repeat(241)}@b.example`,
    });
  });

  it('refuses a language that is too long or carries an invisible character', () => {
    for (const languages of ['English, Wel\u202Esh', 'English, Wel\u200Bsh', 'x'.repeat(65)]) {
      const problems: string[] = [];
      readLegalSettings({ contactLanguages: languages }, problems);
      expect(problems, languages).toHaveLength(1);
    }
    const problems: string[] = [];
    expect(
      readLegalSettings({ contactLanguages: 'x'.repeat(64) }, problems).contactLanguages,
    ).toEqual(['x'.repeat(64)]);
    expect(problems).toEqual([]);
  });

  it('refuses a setting that is not what it names, and reports each', () => {
    const problems: string[] = [];
    readLegalSettings(
      {
        contactEmail: 'not an address',
        contactLanguages: ' , ',
        accountablePerson: 'Jo\u202EBloggs',
        legalRepresentative: 'x'.repeat(501),
        privacyPolicyUrl: 'http://club.example/privacy',
        publicRooms: 'yes',
      },
      problems,
    );
    expect(problems.map((each) => each.split(' ')[0])).toEqual([
      'OYL_INSTANCE_CONTACT_EMAIL',
      'OYL_INSTANCE_CONTACT_LANGUAGES',
      'OYL_INSTANCE_ACCOUNTABLE_PERSON',
      'OYL_INSTANCE_LEGAL_REPRESENTATIVE',
      'OYL_INSTANCE_PRIVACY_POLICY_URL',
      'OYL_INSTANCE_PUBLIC_ROOMS',
    ]);
  });
});

/**
 * #2857: the home deployment's template is what every new server's `.env` is
 * copied from, and it once set the project's own contact address. Read here
 * as a server would read a `.env` copied from it unedited, through the real
 * listener: the page names nobody, and no placeholder.
 */
describe('the legal page of a server whose operator filled in nothing (#2857)', () => {
  const template = readFileSync(
    new URL('../deploy/home/instance.env.example', import.meta.url),
    'utf8',
  );
  const value = (key: string): string | undefined =>
    new RegExp(`^${key}=(.*)$`, 'm').exec(template)?.[1];

  it('tells a rider to write to nobody: the template sets no contact, and no placeholder for one', async () => {
    const read = readConfig({
      commit: COMMIT,
      contactEmail: value('OYL_INSTANCE_CONTACT_EMAIL'),
      contactLanguages: value('OYL_INSTANCE_CONTACT_LANGUAGES'),
      accountablePerson: value('OYL_INSTANCE_ACCOUNTABLE_PERSON'),
      legalRepresentative: value('OYL_INSTANCE_LEGAL_REPRESENTATIVE'),
      publicRooms: value('OYL_INSTANCE_PUBLIC_ROOMS'),
    });
    if (!read.ok) throw new Error(read.problems.join(' '));
    expect(read.config.legal.contactEmail).toBeNull();
    const html = await (await page(read.config.legal)).text();
    expect(html).toContain('has not published a contact address');
    expect(html).not.toContain('mailto:');
    expect(html).not.toMatch(/@[a-z0-9.-]*openzigs\./i);
  });

  it('publishes an address at the project’s own domain when the operator typed it: the owner’s instance keeps its contact', async () => {
    const read = readConfig({ commit: COMMIT, contactEmail: 'someone@openzigs.ai' });
    if (!read.ok) throw new Error(read.problems.join(' '));
    const html = await (await page(read.config.legal)).text();
    expect(html).toContain('<a href="mailto:someone@openzigs.ai">someone@openzigs.ai</a>');
  });
});
