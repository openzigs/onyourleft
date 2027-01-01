// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The instance's admin passkeys, through a real browser and a real
 * authenticator protocol (#2642, ADR 0069 D-1, D-6).
 *
 * The instance runs in THIS process: the production `startInstance` behind
 * its Node listener, a SQLite file, the admin pages on, at
 * `http://localhost:<port>` — a secure context — from `apps/instance`'s own
 * test support (`src/admin/admin-browser-testing.ts`), imported by a computed
 * path as `identity.browser.spec.ts` imports its instance. The page is the
 * instance's own: its HTML, its one script (`/admin/passkey.js`) and
 * Chromium's **virtual authenticator** (CDP `WebAuthn.addVirtualAuthenticator`),
 * which speaks CTAP2 to the browser's real WebAuthn stack.
 *
 * A passkey is enrolled through the pages from a one-time code's session, the
 * instance is restarted over the same file, and the passkey signs in. Its two
 * controls: an assertion from a second virtual authenticator that never
 * enrolled — its own key, under the enrolled credential's id — and one whose
 * origin was changed on its way to the instance. Each must be refused.
 */

import { expect, test, type CDPSession, type Page } from '@playwright/test';

interface AdminBrowserInstance {
  readonly origin: string;
  mint(): Promise<string>;
  open(): Promise<string>;
  letReadCheckLapse(): void;
  confirm(id: string): Promise<void>;
  passkeys(): Promise<readonly { readonly id: string; readonly algorithm: string }[]>;
  sessions(): Promise<number>;
  othersLocal(): Promise<boolean | null | undefined>;
  restart(): Promise<void>;
  close(): Promise<void>;
}

interface AdminBrowserTesting {
  startAdminInstance(options?: {
    readonly loopback?: boolean;
    readonly entries?: string;
    readonly riders?: readonly {
      readonly id: string;
      readonly displayName: string;
      readonly createdAt: number;
      readonly registrationState: string;
      readonly email?: string;
      readonly ownService?: true;
      readonly secondDevice?: true;
    }[];
  }): Promise<AdminBrowserInstance>;
}

const ADMIN_TESTING = new URL('../../instance/src/admin/admin-browser-testing.ts', import.meta.url)
  .href;

let testing: AdminBrowserTesting;
let instance: AdminBrowserInstance;

test.beforeAll(async () => {
  testing = (await import(ADMIN_TESTING)) as AdminBrowserTesting;
});

test.beforeEach(async () => {
  instance = await testing.startAdminInstance();
});

test.afterEach(async () => {
  await instance.close();
});

/** A virtual CTAP2 platform authenticator that verifies the user and is always present. */
async function virtualAuthenticator(cdp: CDPSession): Promise<string> {
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return authenticatorId;
}

async function signInWithCode(page: Page): Promise<void> {
  await page.goto(`${instance.origin}/admin/sign-in`);
  await page.getByLabel('One-time code').fill(await instance.mint());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('with a one-time code', { exact: false })).toBeVisible();
}

/** Enrol the authenticator through the real pages; answers its credential's id, base64. */
async function enrol(page: Page, cdp: CDPSession, authenticatorId: string): Promise<string> {
  await signInWithCode(page);
  await page.getByRole('link', { name: 'Passkeys' }).click();
  await page.getByLabel('A name for this passkey').fill('Gate laptop');
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByText('Your passkey was added')).toBeVisible();
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  expect(credentials).toHaveLength(1);
  return (credentials[0] as { credentialId: string }).credentialId;
}

async function passkeySignIn(page: Page): Promise<void> {
  await page.goto(`${instance.origin}/admin/sign-in`);
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
}

test.describe('the admin passkeys, through Chromium’s virtual authenticator (#2642)', () => {
  test('enrols through the pages, survives a restart over the same file, and signs in with the passkey', async ({
    page,
  }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const authenticatorId = await virtualAuthenticator(cdp);
    await enrol(page, cdp, authenticatorId);
    // Read back: the instance kept one passkey, of an algorithm ADR 0069 D-1 admits.
    const kept = await instance.passkeys();
    expect(kept).toHaveLength(1);
    expect(['es256', 'ed25519']).toContain(kept[0]?.algorithm);
    // The code session ended at its enrolment.
    expect(await instance.sessions()).toBe(0);

    await instance.restart();
    await passkeySignIn(page);
    // A sign-in lands on Status (#2645), in the shell, which says how the session was opened.
    await expect(page).toHaveURL(`${instance.origin}/admin/status`);
    await page.goto(`${instance.origin}/admin`);
    await expect(page).toHaveURL(`${instance.origin}/admin/status`);
    await expect(
      page.getByText('Signed in as the instance’s owner with a passkey, through the tunnel.'),
    ).toBeVisible();
    expect(await instance.sessions()).toBe(1);
  });

  test('the control: an assertion from a second authenticator that never enrolled is refused', async ({
    page,
  }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const first = await virtualAuthenticator(cdp);
    const credentialId = await enrol(page, cdp, first);
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: first });
    // A second authenticator, holding a key of its own — of the enrolled
    // passkey's algorithm, so its signature has the right shape — under the enrolled id.
    const second = await virtualAuthenticator(cdp);
    const algorithm = (await instance.passkeys())[0]?.algorithm;
    const stranger =
      algorithm === 'ed25519'
        ? await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
        : await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
            'sign',
            'verify',
          ]);
    if (!('privateKey' in stranger)) throw new Error('key generation made one key, not a pair');
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', stranger.privateKey));
    await cdp.send('WebAuthn.addCredential', {
      authenticatorId: second,
      credential: {
        credentialId,
        isResidentCredential: false,
        rpId: 'localhost',
        privateKey: Buffer.from(pkcs8).toString('base64'),
        // Ahead of the enrolled counter, so the signature, not the counter, is what refuses it.
        signCount: 100,
      },
    });
    await passkeySignIn(page);
    await expect(page.getByText('That passkey was not accepted')).toBeVisible();
    expect(await instance.sessions()).toBe(0);
    await page.goto(`${instance.origin}/admin`);
    await expect(page).toHaveURL(`${instance.origin}/admin/sign-in`);
  });

  test('the control: an assertion whose origin was changed on the way is refused', async ({
    page,
  }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const authenticatorId = await virtualAuthenticator(cdp);
    await enrol(page, cdp, authenticatorId);
    // The form the page's script submits, with its client data's origin rewritten.
    await page.route(`${instance.origin}/admin/sign-in/passkey`, async (route) => {
      const form = new URLSearchParams(route.request().postData() ?? '');
      const clientData = JSON.parse(
        Buffer.from(form.get('clientDataJSON') ?? '', 'base64url').toString('utf8'),
      ) as { origin: string };
      clientData.origin = 'http://localhost:1';
      form.set('clientDataJSON', Buffer.from(JSON.stringify(clientData)).toString('base64url'));
      await route.continue({ postData: form.toString() });
    });
    await passkeySignIn(page);
    await expect(page.getByText('That passkey was not accepted')).toBeVisible();
    expect(await instance.sessions()).toBe(0);
    // The control's control: unrewritten, the same passkey signs in.
    await page.unroute(`${instance.origin}/admin/sign-in/passkey`);
    await passkeySignIn(page);
    await expect(page).toHaveURL(`${instance.origin}/admin/status`);
  });

  test('a change on the AI backend page asks the passkey again, through the page’s one script, and is read back (#2648)', async ({
    page,
  }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const authenticatorId = await virtualAuthenticator(cdp);
    await enrol(page, cdp, authenticatorId);
    const [kept] = await instance.passkeys();
    await instance.confirm(kept?.id as string);
    await passkeySignIn(page);
    await expect(page).toHaveURL(`${instance.origin}/admin/status`);
    await page.getByRole('link', { name: 'AI backend' }).click();
    expect(await instance.othersLocal()).toBeUndefined();
    const before = (
      (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials[0] as {
        signCount: number;
      }
    ).signCount;
    // By keyboard: the switch's own button, focused and pressed.
    const others = page.getByRole('form', {
      name: 'Riders other than you may use the model on this instance',
    });
    await others.getByRole('button', { name: 'Turn on' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Saved. This is what the instance now offers.')).toBeVisible();
    await expect(
      page.getByText('Riders other than you may use the model on this instance: on.'),
    ).toBeVisible();
    // Read back through the store, and the authenticator was asked once more.
    expect(await instance.othersLocal()).toBe(true);
    const after = (
      (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials[0] as {
        signCount: number;
      }
    ).signCount;
    expect(after).toBeGreaterThan(before);
  });

  test('at the server machine’s own address: from `localhost` to the name, a passkey for it, and the passkey asked again to read a page that names riders (#5122)', async ({
    page,
  }) => {
    await instance.close();
    instance = await testing.startAdminInstance({ loopback: true });
    const own = new URL(await instance.open());
    expect(own.hostname).toMatch(/^oyl-[a-z0-9]{8}\.localhost$/);
    // Where a bookmark from before still points, and a path that is nobody's: each says how to learn
    // the address and not the address, drawn by the stylesheet it holds, which the policy lets in.
    for (const [path, heading] of [
      ['/admin', 'The admin pages have their own address'],
      ['/nowhere', 'There is no page here'],
    ] as const) {
      await page.goto(`${instance.origin}${path}`);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(page.getByText('admin-code')).toBeVisible();
      expect(await page.content()).not.toContain(own.hostname);
      await expect(page.locator('main .panel')).not.toHaveCSS('border-top-width', '0px');
    }
    await page.goto(`${own.origin}/admin`);
    await expect(page).toHaveURL(`${own.origin}/admin/sign-in`);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const authenticatorId = await virtualAuthenticator(cdp);
    await page.getByLabel('One-time code').fill(await instance.mint());
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(`${own.origin}/admin/status`);
    await page.getByRole('link', { name: 'Rooms' }).click();
    await expect(page.getByText('This page needs a confirmed passkey.')).toBeVisible();
    await page.getByRole('link', { name: 'Go to Passkeys' }).click();
    await page.getByLabel('A name for this passkey').fill('Server machine');
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByText('Your passkey was added')).toBeVisible();
    // The browser keeps it for the one name, and not for `localhost`.
    const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
    expect(credentials.map(({ rpId }) => rpId)).toEqual([own.hostname]);

    const [kept] = await instance.passkeys();
    await instance.confirm(kept?.id as string);
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await expect(page).toHaveURL(`${own.origin}/admin/status`);
    await page.getByRole('link', { name: 'Log', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Operator log' })).toBeVisible();

    instance.letReadCheckLapse();
    await page.getByRole('link', { name: 'Rooms' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Use your passkey to go on' }),
    ).toBeVisible();
    // By keyboard, and back to the page that asked.
    await page.getByRole('button', { name: 'Use your passkey' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${own.origin}/admin/rooms`);
    await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();
  });

  test('200 waiting, ten at a time: a decision on the page that has used the passkey’s answer up is made, asks before it shows who waits, and leads back to that page (#5119)', async ({
    page,
  }) => {
    await instance.close();
    instance = await testing.startAdminInstance({
      loopback: true,
      riders: Array.from({ length: 200 }, (_, index) => ({
        id: `example${String(index).padStart(3, '0')}`,
        displayName: `Example Rider ${String(index).padStart(3, '0')}`,
        createdAt: 1_790_000_000 + index * 60,
        registrationState: 'pending',
      })),
    });
    const own = new URL(await instance.open());
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await virtualAuthenticator(cdp);
    await page.goto(`${own.origin}/admin`);
    await page.getByLabel('One-time code').fill(await instance.mint());
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('link', { name: 'Passkeys', exact: true }).click();
    await page.getByLabel('A name for this passkey').fill('Server machine');
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByText('Your passkey was added')).toBeVisible();
    const [kept] = await instance.passkeys();
    await instance.confirm(kept?.id as string);
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await page.getByRole('link', { name: 'Accounts', exact: true }).click();
    // The way through all of them is twenty pages, the 200 riders one answer shows.
    const waiting = page.locator('.registrations h3');
    for (let at = 2; at <= 20; at += 1) {
      await page.getByRole('link', { name: 'Next riders' }).click();
      await expect(page).toHaveURL(`${own.origin}/admin/accounts?page=${String(at)}`);
      await expect(waiting).toHaveCount(10);
    }
    await expect(page.getByRole('link', { name: 'Next riders' })).toHaveCount(0);
    for (const rider of ['Example Rider 190', 'Example Rider 191']) {
      const form = page.getByRole('form', { name: `Approve ${rider}` });
      await form.getByLabel(`Reason for approving ${rider}`).fill('Known to the club');
      await form.getByRole('button', { name: 'Approve' }).click();
      // In sight at once, above whatever list follows, and what a screen reader is put on.
      const outcome = page.getByText('Approved.', { exact: true });
      await expect(outcome).toBeInViewport({ ratio: 1 });
      await expect(outcome).toBeFocused();
      if (rider.endsWith('190')) {
        await expect(page.getByText('Example Rider')).toHaveCount(0);
        const use = page.getByRole('button', { name: 'Use your passkey' });
        await expect(use).toBeInViewport({ ratio: 1 });
        await use.click();
        await expect(page).toHaveURL(`${own.origin}/admin/accounts?page=20`);
        await expect(page.getByRole('heading', { name: rider })).toHaveCount(0);
      }
    }
    await expect(waiting).toHaveText(
      Array.from({ length: 8 }, (_, index) => `Example Rider ${String(192 + index)}`),
    );
  });

  test('the Audit log, on the server machine: both logs, its filters, a search and the older page of one, whose words are in no address, and no width it runs out of (#5123)', async ({
    page,
  }) => {
    await instance.close();
    const wide = 'W'.repeat(120);
    instance = await testing.startAdminInstance({
      loopback: true,
      riders: [
        {
          id: 'example1',
          displayName: `Example${'W'.repeat(57)}`,
          createdAt: 1_790_000_000,
          registrationState: 'active',
        },
      ],
      entries: `
        insert into moderation_log (actor_athlete_id, action, target_athlete_id, report_id, reason, at)
        with recursive n(i) as (select 1 union all select i + 1 from n where i < 60)
        select 'admin-browser-owner', 'dismiss_report', 'example1', i, 'Example ${wide}', 1790000000 + i from n;
        insert into operator_log (at, source, action, outcome) values (1790000030, 'cli', 'backup', 'failed');`,
    });
    const own = new URL(await instance.open());
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await virtualAuthenticator(cdp);
    await page.goto(`${own.origin}/admin`);
    await page.getByLabel('One-time code').fill(await instance.mint());
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('link', { name: 'Passkeys', exact: true }).click();
    await page.getByLabel('A name for this passkey').fill('Server machine');
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByText('Your passkey was added')).toBeVisible();
    await instance.confirm((await instance.passkeys())[0]?.id as string);
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();

    await page.getByRole('link', { name: 'Audit log', exact: true }).click();
    await expect(page).toHaveURL(`${own.origin}/admin/audit`);
    await expect(page.getByRole('rowheader').first()).toHaveText('Audit log opened');
    const box = page.getByRole('region', { name: 'Log entries, newest first' });
    const beyond = () => box.evaluate((region) => region.scrollWidth - region.clientWidth);
    const wider = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    for (const width of [1280, 1024, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect([width, await beyond(), await wider()]).toEqual([width, 0, 0]);
    }
    await expect(page.getByRole('columnheader')).toHaveCount(7);
    // With the text at twice its size too.
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect([width, await beyond(), await wider()]).toEqual([width, 0, 0]);
    }

    await page.getByLabel('Outcome').selectOption({ label: 'Failed' });
    await page.getByLabel('From', { exact: true }).fill('2026-09-21');
    await page.getByRole('button', { name: 'Show entries' }).click();
    await expect(page).toHaveURL(`${own.origin}/admin/audit?from=2026-09-21&outcome=failed`);
    await expect(page.getByText('1 entry matches. 1 on this page.')).toBeVisible();
    await page.getByRole('link', { name: 'Show every entry' }).click();

    await page.getByLabel('Words or account id').fill('example w');
    await page.getByRole('button', { name: 'Show entries' }).click();
    await expect(page.getByText('60 entries match. 50 on this page.')).toBeVisible();
    await page.getByRole('button', { name: 'Older entries' }).click();
    await expect(page.getByText('60 entries match. 10 on this page.')).toBeVisible();
    await expect(page).toHaveURL(`${own.origin}/admin/audit/search`);
    await expect(page).toHaveTitle(/^Audit log — /);
    await expect(page.getByLabel('Words or account id')).toHaveValue('example w');
  });

  test('Sign-ins, on the server machine: riders’ and the owner’s own, the filter, the older page and the failures, and no width it runs out of (#5122)', async ({
    page,
  }) => {
    await instance.close();
    instance = await testing.startAdminInstance({
      loopback: true,
      riders: [
        {
          id: 'example1',
          displayName: `Example${'W'.repeat(57)}`,
          createdAt: 1_790_000_000,
          registrationState: 'active',
        },
      ],
      entries: `
        insert into sign_in (athlete_id, at, kind, why, device_key, device_kind, country)
        with recursive n(i) as (select 1 union all select i + 1 from n where i < 60)
        select 'example1', unixepoch() - 3600 - i, 'refused', 'registration_refused',
          (select public_key from device_key where athlete_id = 'example1'), 'android_app', 'NL' from n;
        insert into sign_in_count (hour, reason, count)
        values (unixepoch() - 7200 - unixepoch() % 3600, 'past_limit', 1234567);`,
    });
    const own = new URL(await instance.open());
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await virtualAuthenticator(cdp);
    await page.goto(`${own.origin}/admin`);
    await page.getByLabel('One-time code').fill(await instance.mint());
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('link', { name: 'Passkeys', exact: true }).click();
    await page.getByLabel('A name for this passkey').fill('Server machine');
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByText('Your passkey was added')).toBeVisible();
    await instance.confirm((await instance.passkeys())[0]?.id as string);
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();

    await page.getByRole('link', { name: 'Sign-ins', exact: true }).click();
    await expect(page).toHaveURL(`${own.origin}/admin/sign-ins`);
    await expect(page.getByText('62 sign-ins. 50 on this page')).toBeVisible();
    // The newest is the owner's own, just now, and it has the passkey's id.
    const newest = page
      .getByRole('region', { name: 'Sign-ins', exact: true })
      .getByRole('row')
      .nth(1);
    await expect(newest).toContainText('With a passkey');
    await expect(newest).toContainText((await instance.passkeys())[0]?.id as string);

    const boxes = [
      page.getByRole('region', { name: 'Sign-ins', exact: true }),
      page.getByRole('region', { name: 'Failed sign-ins' }),
    ];
    const beyond = async () =>
      Promise.all(
        boxes.map((box) => box.evaluate((region) => region.scrollWidth - region.clientWidth)),
      );
    const wider = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    for (const width of [1280, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect([width, await beyond(), await wider()]).toEqual([width, [0, 0], 0]);
    }
    // With the text at twice its size too.
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect([width, await beyond(), await wider()]).toEqual([width, [0, 0], 0]);
    }

    await page.getByRole('link', { name: 'Older sign-ins' }).click();
    await expect(page.getByText('62 sign-ins. 12 on this page')).toBeVisible();
    await page.getByLabel('Country').fill('nl');
    await page.getByLabel('How').selectOption('Refused');
    await page.getByRole('button', { name: 'Show sign-ins' }).click();
    await expect(page.getByText('60 sign-ins match. 50 on this page')).toBeVisible();
    await expect(page.getByLabel('Country')).toHaveValue('NL');
  });

  test('Riders, on the server machine: the list, its filter, a search and the next page of one, whose words are in no address and no title (#5119)', async ({
    page,
  }) => {
    await instance.close();
    instance = await testing.startAdminInstance({
      loopback: true,
      riders: Array.from({ length: 55 }, (_, index) => ({
        id: `example${String(index).padStart(2, '0')}`,
        // The newest two: a name with a mark that cannot be seen, and one with nowhere to break it.
        displayName:
          index === 54
            ? 'Example \u202eMark'
            : index === 53
              ? `Example${'W'.repeat(57)}`
              : `Example Rider ${String(index).padStart(2, '0')}`,
        createdAt: 1_790_000_000 + index * 86_400,
        registrationState: index === 0 ? 'refused' : 'active',
        ...(index === 53
          ? { email: `${'example'.repeat(9)}@${'example'.repeat(8)}.org`, ownService: true }
          : {}),
      })),
    });
    const own = new URL(await instance.open());
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await virtualAuthenticator(cdp);
    await page.goto(`${own.origin}/admin`);
    await page.getByLabel('One-time code').fill(await instance.mint());
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('link', { name: 'Passkeys', exact: true }).click();
    await page.getByLabel('A name for this passkey').fill('Server machine');
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByText('Your passkey was added')).toBeVisible();
    const [kept] = await instance.passkeys();
    await instance.confirm(kept?.id as string);
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();

    await page.getByRole('link', { name: 'Riders', exact: true }).click();
    await expect(page).toHaveURL(`${own.origin}/admin/riders`);
    await expect(page.getByText('56 riders. 50 on this page.')).toBeVisible();
    // On a screen 1280 wide: every column in sight without scrolling its box, and a rider without scrolling the page.
    await page.setViewportSize({ width: 1280, height: 800 });
    const box = page.getByRole('region', { name: 'Riders' });
    const beyond = () => box.evaluate((region) => region.scrollWidth - region.clientWidth);
    expect(await beyond()).toBe(0);
    await expect(page.getByRole('rowheader').first()).toBeInViewport({ ratio: 1 });
    // On a phone each rider is a block, and still a row of a table under its columns.
    await page.setViewportSize({ width: 390, height: 800 });
    expect(await beyond()).toBe(0);
    await expect(page.getByRole('columnheader')).toHaveCount(8);
    await expect(
      page.getByRole('row').nth(1).getByRole('cell', { name: 'Active', exact: true }),
    ).toHaveCount(1);
    // The mark stands in the name's own line, and the account id under it.
    const hidden = page.getByText('U+202E', { exact: true });
    expect(await hidden.evaluate((mark) => getComputedStyle(mark).display)).toBe('inline');
    // With the text at twice its size too, nothing is wider than the screen, the header included.
    const wider = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect([width, await beyond(), await wider()]).toEqual([width, 0, 0]);
    }
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '';
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    expect(await beyond()).toBe(0);
    const title = await page.title();
    await page.getByLabel('Show', { exact: true }).selectOption('Refused');
    await page.getByRole('button', { name: 'Show riders' }).click();
    await expect(page).toHaveURL(`${own.origin}/admin/riders?state=refused&sort=newest`);
    await expect(page.getByText('1 rider matches. 1 on this page.')).toBeVisible();

    await page.getByRole('link', { name: 'Riders', exact: true }).click();
    await page.getByLabel('Name or account id').fill('Example');
    await page.getByLabel('Show', { exact: true }).selectOption('Refused');
    await page.getByLabel('Name or account id').press('Enter');
    // The filter and the search go together, and stay in the form.
    await expect(page.getByText('1 rider matches. 1 on this page.')).toBeVisible();
    await expect(page.getByLabel('Name or account id')).toHaveValue('Example');
    await page.getByLabel('Show', { exact: true }).selectOption('Every rider');
    await page.getByRole('button', { name: 'Show riders' }).click();
    await expect(page.getByText('55 riders match. 50 on this page.')).toBeVisible();
    await page.getByRole('button', { name: 'Next riders' }).click();
    await expect(page.getByText('55 riders match. 5 on this page.')).toBeVisible();
    await expect(page).toHaveURL(`${own.origin}/admin/riders/search`);
    expect(await page.title()).toBe(title);
    // The table scrolls in its own box: the page is no wider than a phone.
    await page.setViewportSize({ width: 390, height: 800 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);

    // One rider, by the name on the list that has nowhere to break. Nothing of them is in the title, and no part is cut off at either width.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('link', { name: 'Riders', exact: true }).click();
    const longName = `Example${'W'.repeat(57)}`;
    await page.getByRole('link', { name: longName }).click();
    // Past 200 riders shown, the passkey is asked for, and leads back to this rider.
    await page.getByRole('button', { name: 'Use your passkey' }).click();
    await expect(page).toHaveURL(`${own.origin}/admin/riders/example53`);
    await expect(page.getByRole('heading', { name: longName })).toBeVisible();
    expect(await page.title()).not.toContain('Example');
    await expect(page.getByText('Hidden: 1 confirmed.')).toBeVisible();
    const cutOff = () =>
      page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('.scroll')].map(
          (each) => each.scrollWidth - each.clientWidth,
        ),
      );
    for (const [width, size] of [
      [1280, ''],
      [390, ''],
      [390, '200%'],
      [320, '200%'],
    ] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate((each) => {
        document.documentElement.style.fontSize = each;
      }, size);
      expect(await cutOff(), `${String(width)} ${size}`).toEqual([0, 0, 0]);
    }
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '';
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    // The running instance asks its own keys whether a consent is for what is in use now.
    await expect(page.getByText(/^Given 2026-/)).toHaveCount(2);
    // An address as long as one may be is not cut off either.
    await page.getByRole('button', { name: 'Show', exact: true }).click();
    const address = page.getByText('.org (confirmed)');
    await expect(address).toBeVisible();
    for (const [width, size] of [
      [1280, ''],
      [390, ''],
      [320, '200%'],
    ] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate((each) => {
        document.documentElement.style.fontSize = each;
      }, size);
      expect(await cutOff(), `${String(width)} ${size}, an address`).toEqual([0, 0, 0]);
    }
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '';
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    // Opened again, it is hidden; and its address, typed, opens nothing.
    await page.getByRole('link', { name: 'Hide', exact: true }).click();
    await expect(page.getByText('Hidden: 1 confirmed.')).toBeVisible();
    await expect(address).toHaveCount(0);
    await page.goto('about:blank');
    await page.goto(`${own.origin}/admin/riders/example53`);
    await expect(page.getByText('Open this page from the admin pages.')).toBeVisible();
  });

  test('one rider’s page hides an address after 2 minutes and leaves the reader there, says before it closes, stays for one press, and closes to a page that leads back (#5119)', async ({
    page,
  }) => {
    await instance.close();
    instance = await testing.startAdminInstance({
      loopback: true,
      riders: [
        {
          id: 'example',
          displayName: 'Example Rider',
          createdAt: 1_790_000_000,
          registrationState: 'active',
          email: 'example@example.org',
        },
      ],
    });
    const own = new URL(await instance.open());
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await virtualAuthenticator(cdp);
    // Each second the page's own clock is moved by the test; the header's is the browser's, and is
    // made 5 seconds here, so that a page that leaves it running is gone while the test looks.
    await page.clock.install();
    let shortened = 0;
    await cdp.send('Fetch.enable', {
      patterns: [{ urlPattern: '*/admin/riders/example*', requestStage: 'Response' }],
    });
    cdp.on('Fetch.requestPaused', ({ requestId, responseStatusCode, responseHeaders = [] }) => {
      const headers = responseHeaders.map(({ name, value }) => {
        if (name.toLowerCase() !== 'refresh') return { name, value };
        shortened += 1;
        return { name, value: value.replace(/^[0-9]+/, '5') };
      });
      void cdp.send('Fetch.continueResponse', {
        requestId,
        responseCode: responseStatusCode ?? 200,
        responseHeaders: headers,
      });
    });
    await page.goto(`${own.origin}/admin`);
    await page.getByLabel('One-time code').fill(await instance.mint());
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('link', { name: 'Passkeys', exact: true }).click();
    await page.getByLabel('A name for this passkey').fill('Server machine');
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByText('Your passkey was added')).toBeVisible();
    const [kept] = await instance.passkeys();
    await instance.confirm(kept?.id as string);
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await page.getByRole('link', { name: 'Riders', exact: true }).click();
    await page.getByRole('link', { name: 'Example Rider' }).click();
    await page.getByRole('button', { name: 'Show', exact: true }).click();

    const address = page.getByText('example@example.org');
    await expect(address).toBeVisible();
    await page.clock.runFor(1_000);
    await page.getByRole('link', { name: 'Hide', exact: true }).focus();
    const place = await page.evaluate(() => {
      window.scrollTo(0, 400);
      return window.scrollY;
    });
    expect(place).toBeGreaterThan(0);
    await page.clock.runFor(105_000);
    await expect(address).toBeVisible();
    await page.clock.runFor(16_000);
    await expect(address).toHaveCount(0);
    const note = page.getByText('Hidden again, because 2 minutes are over.');
    await expect(note).toHaveRole('status');
    // What had the focus went with the address.
    await expect(note).toBeFocused();
    // Past the header's own time: nothing else of the page has gone.
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    expect(shortened).toBe(2);
    await expect(page).toHaveURL(`${own.origin}/admin/riders/example/email#email`);
    expect(await page.evaluate(() => window.scrollY)).toBe(place);
    await expect(page.getByRole('heading', { name: 'Example Rider' })).toBeVisible();

    const stay = page.getByRole('link', { name: 'Stay on this page' });
    await page.clock.runFor(440_000);
    await expect(stay).toBeHidden();
    // It appears over nothing that has the focus: here a link at the very top of what is seen.
    const back = page.getByRole('link', { name: 'Back to Riders' });
    await back.focus();
    await back.evaluate((node) => {
      node.scrollIntoView({ block: 'start' });
    });
    await page.clock.runFor(40_000);
    const clear = (): Promise<boolean> =>
      back.evaluate((node) => {
        const { top, bottom } = node.getBoundingClientRect();
        const note = document.querySelector('.closing')?.getBoundingClientRect();
        // The ring round it is 5 pixels wide.
        return note !== undefined && top - 5 >= note.bottom && bottom <= window.innerHeight;
      });
    expect(await clear()).toBe(true);
    // Where large text makes it most of a small screen, it covers nothing that has the focus.
    const size = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await page.clock.runFor(1_000);
    const warning = page.locator('.closing');
    const heightOf = (): Promise<number> =>
      warning.evaluate((node) => node.getBoundingClientRect().height);
    expect(await heightOf()).toBeGreaterThan(640 / 2);
    await back.focus();
    expect(
      await back.evaluate((node) => {
        node.scrollIntoView({ block: 'start' });
        const { left, top, height } = node.getBoundingClientRect();
        return {
          // 3rem, at twice the text.
          height,
          seen: document.elementFromPoint(left + 5, top + height / 2) === node,
        };
      }),
    ).toEqual({ height: 96, seen: true });
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    await expect(warning).not.toBeInViewport();
    // Up to half of the screen it stays in sight, and what takes the focus from below stops under
    // it. The screen is made from the note's own height: how many lines it takes is the font's, and
    // that is not one font on every system.
    await page.setViewportSize({ width: 390, height: 844 });
    const tall = await warning.evaluate((node) => (node as HTMLElement).offsetHeight);
    await back.blur();
    const atTheEnd = async (height: number): Promise<void> => {
      await page.setViewportSize({ width: 390, height });
      await page.clock.runFor(1_000);
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
      });
    };
    await atTheEnd(tall * 2 - 1);
    await expect(warning).not.toBeInViewport();
    await atTheEnd(tall * 2);
    await expect(stay).toBeInViewport({ ratio: 1 });
    await back.focus();
    expect(await clear()).toBe(true);
    // Also at the very edge, where a browser puts what is only just out of sight.
    await back.evaluate((node) => {
      node.scrollIntoView({ block: 'start' });
    });
    expect(await clear()).toBe(true);
    if (size !== null) await page.setViewportSize(size);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '';
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    await page.clock.runFor(1_000);
    // Wherever the reader is on the page, and said to a screen reader.
    await expect(stay).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole('status').filter({ hasText: 'This page closes in less than 2 minutes.' }),
    ).toHaveCount(1);
    await stay.click();
    await expect(page).toHaveURL(`${own.origin}/admin/riders/example`);
    await expect(page.getByRole('heading', { name: 'Example Rider' })).toBeVisible();
    await expect(stay).toBeHidden();

    // A computer that slept: its timers stood still, and the clock on its wall went on.
    await page.clock.runFor(1_000);
    await page.clock.fastForward(13 * 60_000);
    await expect(page).toHaveURL(`${own.origin}/admin/riders/example/closed`);
    await expect(page.getByText('Example Rider')).toHaveCount(0);
    // The passkey answered moments ago by the server's clock, and still has to again.
    await page.getByRole('link', { name: 'Open that rider’s page again' }).click();
    await expect(page.getByText('This page shows information about riders.')).toBeVisible();
    await expect(page.getByText('Example Rider')).toHaveCount(0);
    await page.getByRole('button', { name: 'Use your passkey' }).click();
    await expect(page.getByRole('heading', { name: 'Example Rider' })).toBeVisible();
    await expect(page).toHaveURL(`${own.origin}/admin/riders/example`);
  });

  test('suspends a rider and lifts it, signs their devices out and revokes one; and what is typed outlasts every check that sends nothing (#5119)', async ({
    page,
  }) => {
    await instance.close();
    instance = await testing.startAdminInstance({
      loopback: true,
      riders: [
        {
          id: 'example',
          displayName: 'Example Rider',
          createdAt: 1_790_000_000,
          registrationState: 'active',
          secondDevice: true,
        },
      ],
    });
    const own = new URL(await instance.open());
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const authenticatorId = await virtualAuthenticator(cdp);
    await page.clock.install();
    await page.goto(`${own.origin}/admin`);
    await page.getByLabel('One-time code').fill(await instance.mint());
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('link', { name: 'Passkeys', exact: true }).click();
    await page.getByLabel('A name for this passkey').fill('Server machine');
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByText('Your passkey was added')).toBeVisible();
    const [kept] = await instance.passkeys();
    await instance.confirm(kept?.id as string);
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await page.getByRole('link', { name: 'Riders', exact: true }).click();
    await page.getByRole('link', { name: 'Example Rider' }).click();

    // The result of each change is at the top, and has the focus.
    const result = async (text: string): Promise<void> => {
      const said = page.getByText(text);
      await expect(said).toBeVisible();
      await expect(said).toBeFocused();
      await expect(page.getByRole('heading', { name: 'Example Rider' })).toBeVisible();
    };
    const ending = page.getByRole('form', { name: 'Sign every device out' });
    await ending.getByLabel('Why').selectOption('The rider asked');
    await ending.getByRole('button', { name: 'End sessions' }).click();
    await result('Every device is signed out. No session was open.');
    const revoking = page.getByRole('form', { name: 'Revoke the device 5ec0dde1' });
    await revoking.getByLabel('Why').selectOption('The device was lost');
    await revoking.getByRole('button', { name: 'Revoke' }).click();
    await result('The device is revoked. No session was open.');
    await expect(page.getByRole('button', { name: 'Revoke' })).toHaveCount(0);
    await expect(page.getByText('This is the account’s last working device')).toBeVisible();

    await page.getByRole('link', { name: 'Suspend this account' }).click();
    const address = `${own.origin}/admin/riders/example/suspend`;
    await expect(page).toHaveURL(address);
    const typed = [
      ['Reason for the log', 'The third time'],
      [
        'What they did: the facts you relied on',
        'They shouted at others.\n\nIn two rooms, & “twice”.',
      ],
      ['The terms it breaks, and why (if it breaks them)', 'The rule about other riders'],
    ] as const;
    const fillIn = async (): Promise<void> => {
      for (const [label, text] of typed) await page.getByLabel(label).fill(text);
      await page.getByLabel('A notice').check();
      await page.getByLabel('This involves me: declare a conflict of interest').check();
    };
    const still = async (): Promise<void> => {
      for (const [label, text] of typed) await expect(page.getByLabel(label)).toHaveValue(text);
      await expect(page.getByLabel('A notice')).toBeChecked();
      await expect(
        page.getByLabel('This involves me: declare a conflict of interest'),
      ).toBeChecked();
      await expect(page).toHaveURL(address);
    };
    await fillIn();
    const send = page.getByRole('button', { name: 'Suspend this account' });
    const status = page.locator('form[data-step-up] [data-passkey-status]');
    // Presses it with nothing said of the press before.
    const press = async (): Promise<void> => {
      await status.evaluate((node) => {
        node.textContent = '';
      });
      await send.click();
    };
    // Cancelled: what a browser answers the page with when somebody closes its passkey window.
    await page.evaluate(() => {
      const { credentials } = navigator;
      const get = credentials.get.bind(credentials);
      credentials.get = () => {
        credentials.get = get;
        return Promise.reject(new DOMException('Cancelled', 'NotAllowedError'));
      };
    });
    await press();
    await expect(status).toHaveText(
      'Nothing was changed: the passkey check did not finish. Try again.',
    );
    await still();
    // Failed: the authenticator does not know its user.
    await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
    await press();
    await expect(status).toHaveText(
      'Nothing was changed: the passkey check did not finish. Try again.',
    );
    await still();
    await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
    // The server not reached, and the server's own sentence about the form.
    await page.route('**/admin/step-up', (route) => route.abort());
    await press();
    await expect(status).toHaveText(
      'Nothing was changed: the passkey check did not finish. Try again.',
    );
    await page.unroute('**/admin/step-up');
    await still();
    const terms = page.getByLabel(typed[2][0]);
    await terms.fill('');
    await press();
    await expect(status).toHaveText('Nothing was changed. Give the law, the terms or both.');
    await terms.fill(typed[2][1]);
    await still();
    // As long as every field takes, in a script whose letters are three bytes each: too long to send.
    await page.getByLabel(typed[1][0]).fill('例'.repeat(800));
    await press();
    await expect(status).toHaveText(
      'Nothing was changed: the text is too long to send from this page. Make it shorter.',
    );
    await page.getByLabel(typed[1][0]).fill(typed[1][1]);
    await still();
    // Nothing of it is kept by the browser either: what it holds for this address is nothing.
    expect(
      await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]),
    ).toEqual([0, 0, '']);

    // Before it closes it says to send the text or to copy it; then it takes it away.
    const note = page.getByRole('status').filter({ hasText: 'This page closes in less than' });
    await page.clock.runFor(590_000);
    await expect(note).toBeHidden();
    await page.clock.runFor(20_000);
    await expect(note).toHaveText(
      'This page closes in less than 2 minutes. Send it now, or copy what you have typed. Start again What you have typed is lost then.',
    );
    await still();
    await page.getByRole('link', { name: 'Start again' }).click();
    await expect(page.getByLabel(typed[0][0])).toHaveValue('');
    // Nor does the browser bring it back to somebody who left the page and returns.
    await fillIn();
    await page.getByRole('link', { name: 'Go back to that rider’s page' }).click();
    await expect(page).toHaveURL(`${own.origin}/admin/riders/example`);
    await page.goBack();
    await expect(page).toHaveURL(address);
    await expect(page.getByLabel(typed[0][0])).toHaveValue('');
    await fillIn();
    await page.clock.runFor(1_000);
    await page.clock.fastForward(13 * 60_000);
    await expect(page).toHaveURL(`${own.origin}/admin/riders/example/closed`);
    await expect(page.locator('body')).not.toContainText(/shouted|third time/);

    // Sent just before it closes: the page is cleared, and what came of it still arrives.
    await page.goto(`${own.origin}/admin/riders`);
    await page.getByRole('button', { name: 'Use your passkey' }).click();
    await page.getByRole('link', { name: 'Example Rider' }).click();
    await page.getByRole('link', { name: 'Suspend this account' }).click();
    await fillIn();
    // As its form is on its way, 13 minutes are over and the page looks at the time.
    const cleared = page.waitForEvent('console', (message) => message.text() === 'left: ""');
    await page.evaluate(() => {
      const form = document.querySelector<HTMLFormElement>('form[data-step-up]');
      if (form === null) throw new Error('the page has no form');
      form.submit = () => {
        HTMLFormElement.prototype.submit.call(form);
        const late = Date.now() + 13 * 60_000;
        Date.now = () => late;
        document.dispatchEvent(new Event('visibilitychange'));
        console.log(`left: ${JSON.stringify(document.querySelector('main')?.textContent)}`);
      };
    });
    await page.clock.runFor(1_000);
    await send.click();
    await cleared;
    await result('The account is suspended.');
    await expect(page.getByText('The rider is signed out everywhere')).toBeVisible();

    await page.getByRole('link', { name: 'Lift the suspension' }).click();
    await expect(page.getByRole('heading', { name: 'Lift a suspension' })).toBeVisible();
    await page.getByLabel(typed[0][0]).fill('It is over');
    await page.getByRole('button', { name: 'Lift the suspension' }).click();
    await result('The suspension is lifted. The rider can sign in again.');
  });
});
