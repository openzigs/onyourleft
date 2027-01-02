// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  isTemplateOrigin,
  readDiscordTokenFile,
  readServerConfig,
  type DiscordTokenFile,
} from './server-config.ts';

describe('readServerConfig (#780, #791)', () => {
  it('defaults: compression OFF (ruling Q16), metrics off, a worker per core', () => {
    const result = readServerConfig({}, 4);
    expect(result).toMatchObject({
      ok: true,
      config: {
        databasePath: 'data/instance.sqlite',
        origin: null,
        roomWorkers: 4,
        compression: false,
        metrics: false,
      },
    });
  });

  it('turns compression and metrics on only for the word on', () => {
    const on = readServerConfig(
      { compression: 'on', metrics: 'ON', metricsToken: 'k'.repeat(32) },
      1,
    );
    expect(on.ok && [on.config.compression, on.config.metrics]).toEqual([true, true]);
    expect(readServerConfig({ compression: 'yes' }, 1).ok).toBe(false);
  });

  it('keeps the admin pages OFF unless OYL_INSTANCE_ADMIN_PAGES is the word on (#2641, ADR 0069 D-2)', () => {
    const unset = readServerConfig({}, 1);
    expect(unset.ok && unset.config.adminPages).toBe(false);
    const on = readServerConfig({ adminPages: 'On' }, 1);
    expect(on.ok && on.config.adminPages).toBe(true);
    const off = readServerConfig({ adminPages: 'off' }, 1);
    expect(off.ok && off.config.adminPages).toBe(false);
    expect(readServerConfig({ adminPages: 'yes' }, 1)).toEqual({
      ok: false,
      problems: ['OYL_INSTANCE_ADMIN_PAGES must be on or off.'],
    });
  });

  it('keeps the pages about riders OFF unless OYL_INSTANCE_ADMIN_RIDER_PAGES is the word on, and turns no other setting on with it (#5122, ADR 0130 D-2.10)', () => {
    for (const adminRiderPages of [undefined, '', '  ', 'off', ' OFF ']) {
      const read = readServerConfig({ adminPages: 'on', adminRiderPages }, 1);
      expect(read.ok && read.config.adminRiderPages, String(adminRiderPages)).toBe(false);
    }
    const on = readServerConfig({ adminRiderPages: ' On ' }, 1);
    expect(on.ok && on.config.adminRiderPages).toBe(true);
    expect(on.ok && on.config.adminPages).toBe(false);
    for (const adminRiderPages of ['yes', 'true', '1', 'on off']) {
      expect(readServerConfig({ adminRiderPages }, 1), adminRiderPages).toEqual({
        ok: false,
        problems: ['OYL_INSTANCE_ADMIN_RIDER_PAGES must be on or off.'],
      });
    }
  });

  it('keeps no record of a sign-in unless OYL_INSTANCE_SIGN_IN_RECORDS is the word on, and turns no other setting on with it (#5122, ADR 0130 D-9)', () => {
    for (const signInRecords of [undefined, '', '  ', 'off', ' OFF ']) {
      const read = readServerConfig({ adminPages: 'on', adminRiderPages: 'on', signInRecords }, 1);
      expect(read.ok && read.config.signInRecords, String(signInRecords)).toBe(false);
    }
    const on = readServerConfig({ signInRecords: ' On ' }, 1);
    expect(on.ok && on.config.signInRecords).toBe(true);
    expect(on.ok && [on.config.adminPages, on.config.adminRiderPages]).toEqual([false, false]);
    for (const signInRecords of ['yes', 'true', '1', 'on off']) {
      expect(readServerConfig({ signInRecords }, 1), signInRecords).toEqual({
        ok: false,
        problems: ['OYL_INSTANCE_SIGN_IN_RECORDS must be on or off.'],
      });
    }
  });

  it('has no file of countries unless OYL_INSTANCE_COUNTRY_FILE names one by its whole path (#5122, ADR 0130 D-9)', () => {
    for (const countryFile of [undefined, '', ' ', 'off', ' OFF ']) {
      const read = readServerConfig({ signInRecords: 'on', countryFile }, 1);
      expect(read.ok && read.config.countryFile, String(countryFile)).toBeNull();
    }
    const set = readServerConfig({ countryFile: ' /data/countries.csv ' }, 1);
    expect(set.ok && set.config.countryFile).toBe('/data/countries.csv');
    expect(set.ok && set.config.signInRecords).toBe(false);
    for (const countryFile of ['on', 'countries.csv', './countries.csv', 'https://example.org/']) {
      expect(readServerConfig({ countryFile }, 1), countryFile).toEqual({
        ok: false,
        problems: ['OYL_INSTANCE_COUNTRY_FILE must be off or a whole path, from the first /.'],
      });
    }
  });

  it('refuses hosted re-plans only when OYL_INSTANCE_REFUSE_HOSTED_REPLANS is the word on (#3992)', () => {
    const unset = readServerConfig({}, 1);
    expect(unset.ok && unset.config.refuseHostedReplans).toBe(false);
    const on = readServerConfig({ refuseHostedReplans: ' On ' }, 1);
    expect(on.ok && on.config.refuseHostedReplans).toBe(true);
    const off = readServerConfig({ refuseHostedReplans: 'off' }, 1);
    expect(off.ok && off.config.refuseHostedReplans).toBe(false);
    expect(readServerConfig({ refuseHostedReplans: 'yes' }, 1)).toEqual({
      ok: false,
      problems: ['OYL_INSTANCE_REFUSE_HOSTED_REPLANS must be on or off.'],
    });
  });

  it('says off-box copies are made outside the instance only when OYL_INSTANCE_OFFBOX_SEPARATE is the word on (#5117)', () => {
    const unset = readServerConfig({}, 1);
    expect(unset.ok && unset.config.offBoxSeparate).toBe(false);
    const on = readServerConfig({ offBoxSeparate: ' On ' }, 1);
    expect(on.ok && on.config.offBoxSeparate).toBe(true);
    const off = readServerConfig({ offBoxSeparate: 'off' }, 1);
    expect(off.ok && off.config.offBoxSeparate).toBe(false);
    expect(readServerConfig({ offBoxSeparate: 'restic' }, 1)).toEqual({
      ok: false,
      problems: ['OYL_INSTANCE_OFFBOX_SEPARATE must be on or off.'],
    });
  });

  it('opens no loopback listener unless OYL_INSTANCE_ADMIN_LOOPBACK_PORT names a port (#2643), with the admin pages on or off (#2784)', () => {
    const unset = readServerConfig({ adminPages: 'on' }, 1);
    expect(unset.ok && unset.config.adminLoopbackPort).toBeUndefined();
    const set = readServerConfig({ adminPages: 'on', adminLoopbackPort: ' 8788 ' }, 1);
    expect(set.ok && set.config.adminLoopbackPort).toBe(8788);
    for (const port of ['0', '65536', '87.88', '-1', 'eighty']) {
      expect(readServerConfig({ adminPages: 'on', adminLoopbackPort: port }, 1), port).toEqual({
        ok: false,
        problems: ['OYL_INSTANCE_ADMIN_LOOPBACK_PORT must be a port number from 1 to 65535.'],
      });
    }
    // #2784 (ADR 0080 D-1): the port is the setup wizard's too, so the admin pages may be off.
    const setupOnly = readServerConfig({ adminLoopbackPort: '8788' }, 1);
    expect(setupOnly.ok && setupOnly.config.adminPages).toBe(false);
    expect(setupOnly.ok && setupOnly.config.adminLoopbackPort).toBe(8788);
  });

  it('reads the loopback listener’s peers as addresses, empty by default (#3815)', () => {
    const unset = readServerConfig({}, 1);
    expect(unset.ok && unset.config.adminLoopbackPeers).toEqual([]);
    const listed = readServerConfig({ adminLoopbackPeers: '172.30.90.1, FD6F:796C:7670::1' }, 1);
    expect(listed.ok && listed.config.adminLoopbackPeers).toEqual([
      '172.30.90.1',
      'fd6f:796c:7670::1',
    ]);
    expect(readServerConfig({ adminLoopbackPeers: '172.30.90.0/24' }, 1)).toEqual({
      ok: false,
      problems: [
        'OYL_INSTANCE_ADMIN_LOOPBACK_PEERS must be IP addresses separated by commas, each written exactly as the connection reports it.',
      ],
    });
  });

  it('reads the tunnel sign-in allowlist as addresses, empty by default (#2643)', () => {
    const unset = readServerConfig({}, 1);
    expect(unset.ok && unset.config.adminAddresses).toEqual([]);
    const listed = readServerConfig({ adminAddresses: '198.51.100.7, ::FFFF:203.0.113.9' }, 1);
    expect(listed.ok && listed.config.adminAddresses).toEqual(['198.51.100.7', '203.0.113.9']);
    expect(readServerConfig({ adminAddresses: '198.51.100.0/24' }, 1)).toEqual({
      ok: false,
      problems: [
        'OYL_INSTANCE_ADMIN_ADDRESSES must be IP addresses separated by commas, each written exactly as the connection reports it.',
      ],
    });
  });

  it('takes an origin alone, https unless it is this machine', () => {
    const ok = readServerConfig({ origin: 'https://ride.example' }, 1);
    expect(ok.ok && ok.config.origin).toBe('https://ride.example');
    const local = readServerConfig({ origin: 'http://127.0.0.1:8787' }, 1);
    expect(local.ok && local.config.origin).toBe('http://127.0.0.1:8787');
    for (const origin of ['http://ride.example', 'https://ride.example/path', 'nonsense']) {
      expect(readServerConfig({ origin }, 1).ok, origin).toBe(false);
    }
  });

  it('knows the template’s example address by reading the template, and no real address for it (#2855)', () => {
    // The line an owner copies into `.env`: read from the file, so a template
    // whose example changes without this rule is red here.
    const template = readFileSync(
      new URL('../deploy/home/instance.env.example', import.meta.url),
      'utf8',
    );
    const line = /^OYL_INSTANCE_ORIGIN=(.+)$/m.exec(template)?.[1];
    expect(line).toBeDefined();
    const copied = readServerConfig({ origin: line }, 1);
    // Its shape is right, so the instance starts: it is the setup that does not open.
    expect(copied.ok && copied.config.origin).toBe('https://onyourleft.your-tailnet.ts.net');
    expect(isTemplateOrigin(copied.ok ? copied.config.origin : null)).toBe(true);
    // TAILSCALE_HOSTNAME changed and the tailnet's name left as the example is still the example.
    for (const origin of [
      'https://rides.your-tailnet.ts.net',
      'https://onyourleft-1.your-tailnet.ts.net:8443',
      'https://onyourleft.your-tailnet.ts.net.',
      'https://your-tailnet.ts.net',
    ]) {
      const read = readServerConfig({ origin }, 1);
      expect(read.ok && isTemplateOrigin(read.config.origin), origin).toBe(true);
    }
    for (const origin of [
      'https://onyourleft.tail1a2b.ts.net',
      'https://onyourleft.not-your-tailnet.ts.net',
      'https://your-tailnet.ts.net.example.org',
      'https://ride.example',
      'http://localhost:8787',
    ]) {
      const read = readServerConfig({ origin }, 1);
      expect(read.ok && isTemplateOrigin(read.config.origin), origin).toBe(false);
    }
    // No origin at all serves no account, and no setup: nothing to refuse.
    expect(isTemplateOrigin(null)).toBe(false);
  });

  it('sets no room ceiling by default, today’s behaviour — #3749', () => {
    expect(readServerConfig({}, 1)).toMatchObject({
      config: { roomCeilings: { sockets: undefined, rooms: undefined, seated: undefined } },
    });
  });

  it('reads each room ceiling as a whole number in its range, and refuses anything else at start-up — #3749', () => {
    expect(
      readServerConfig(
        { maxRoomSockets: '150', maxRoomsRunning: ' 30 ', maxRidersSeated: '150' },
        1,
      ),
    ).toMatchObject({ config: { roomCeilings: { sockets: 150, rooms: 30, seated: 150 } } });
    expect(
      readServerConfig(
        { maxRoomSockets: '100000', maxRoomsRunning: '10000', maxRidersSeated: '1' },
        1,
      ),
    ).toMatchObject({ config: { roomCeilings: { sockets: 100_000, rooms: 10_000, seated: 1 } } });
    for (const bad of ['0', '-1', '1.5', 'ten', '1e3', '100001']) {
      const read = readServerConfig({ maxRoomSockets: bad, maxRidersSeated: bad }, 1);
      expect(read.ok, bad).toBe(false);
      expect(read.ok ? [] : read.problems).toEqual([
        'OYL_INSTANCE_MAX_ROOM_SOCKETS must be empty (no ceiling) or a whole number from 1 to 100000.',
        'OYL_INSTANCE_MAX_RIDERS_SEATED must be empty (no ceiling) or a whole number from 1 to 100000.',
      ]);
    }
    const rooms = readServerConfig({ maxRoomsRunning: '10001' }, 1);
    expect(rooms.ok ? [] : rooms.problems).toEqual([
      'OYL_INSTANCE_MAX_ROOMS_RUNNING must be empty (no ceiling) or a whole number from 1 to 10000.',
    ]);
  });

  it('refuses a worker count that is not one, and reports every problem', () => {
    expect(readServerConfig({ roomWorkers: '0' }, 1).ok).toBe(false);
    expect(readServerConfig({ roomWorkers: '2' }, 8)).toMatchObject({ config: { roomWorkers: 2 } });
    const many = readServerConfig({ roomWorkers: 'x', pingIntervalMs: '50', metrics: '1' }, 1);
    expect(many.ok ? 0 : many.problems.length).toBe(3);
  });

  it('pings every 25 s unless told otherwise, and 0 turns the ping off (to measure a tunnel’s idle timeout)', () => {
    expect(readServerConfig({}, 1)).toMatchObject({ config: { pingIntervalMs: 25_000 } });
    expect(readServerConfig({ pingIntervalMs: '0' }, 1)).toMatchObject({
      config: { pingIntervalMs: 0 },
    });
    expect(readServerConfig({ pingIntervalMs: '10000' }, 1)).toMatchObject({
      config: { pingIntervalMs: 10_000 },
    });
    expect(readServerConfig({ pingIntervalMs: '50' }, 1).ok).toBe(false);
  });

  it('beats an analysis stream every 25 s unless told otherwise, 0 for #1105’s control, and never slower than 60 s (#1095)', () => {
    expect(readServerConfig({}, 1)).toMatchObject({ config: { analysisHeartbeatMs: 25_000 } });
    for (const [given, read] of [
      ['0', 0],
      ['1000', 1_000],
      ['60000', 60_000],
    ] as const) {
      expect(readServerConfig({ analysisHeartbeatMs: given }, 1)).toMatchObject({
        config: { analysisHeartbeatMs: read },
      });
    }
    for (const refused of ['60001', '120000', '999', '25s', '-1']) {
      const answer = readServerConfig({ analysisHeartbeatMs: refused }, 1);
      expect(answer.ok, refused).toBe(false);
      expect(answer.ok ? '' : answer.problems.join(' ')).toContain(
        'OYL_INSTANCE_ANALYSIS_HEARTBEAT_MS',
      );
    }
  });

  it('refuses metrics on with no token, or with one too short to be one — #895 N3', () => {
    expect(readServerConfig({ metrics: 'on' }, 1).ok).toBe(false);
    expect(readServerConfig({ metrics: 'on', metricsToken: 'short' }, 1).ok).toBe(false);
    const on = readServerConfig({ metrics: 'on', metricsToken: 'a'.repeat(32) }, 1);
    expect(on.ok && on.config.metricsToken).toBe('a'.repeat(32));
  });

  describe('Discord voice (#874)', () => {
    const TOKEN = 'test-bot-token.not-real.oyl-874-fixture-0123456789';
    const GUILD = '100000000000000001';
    const tokenFile = (text: string): DiscordTokenFile => ({ kind: 'read', text });

    it('is off — not a problem — with neither variable set', () => {
      expect(readServerConfig({}, 1)).toMatchObject({ ok: true, config: { discord: undefined } });
      expect(
        readServerConfig({ discordBotTokenFile: tokenFile(' '), discordGuildId: '' }, 1),
      ).toMatchObject({
        ok: true,
        config: { discord: undefined },
      });
    });

    it('is on with both, trimmed', () => {
      expect(
        readServerConfig(
          { discordBotTokenFile: tokenFile(` ${TOKEN}\n`), discordGuildId: ` ${GUILD}\n` },
          1,
        ),
      ).toMatchObject({ ok: true, config: { discord: { botToken: TOKEN, guildId: GUILD } } });
    });

    it('refuses half of it, or a malformed one, naming the variable and never the value', () => {
      const cases = [
        { discordBotTokenFile: tokenFile(TOKEN) },
        { discordGuildId: GUILD },
        { discordBotTokenFile: tokenFile('short'), discordGuildId: GUILD },
        { discordBotTokenFile: tokenFile(`${TOKEN} with spaces`), discordGuildId: GUILD },
        // #2146: a file holding the token and anything else is not a token file.
        { discordBotTokenFile: tokenFile(`${TOKEN}\nwith spaces`), discordGuildId: GUILD },
        { discordBotTokenFile: tokenFile(TOKEN), discordGuildId: 'my-server' },
      ];
      for (const raw of cases) {
        const read = readServerConfig(raw, 1);
        expect(read.ok, JSON.stringify(Object.keys(raw))).toBe(false);
        const problems = (read.ok ? [] : read.problems).join(' ');
        expect(problems).toMatch(/OYL_INSTANCE_DISCORD_(BOT_TOKEN|GUILD_ID)/);
        expect(problems).not.toContain(TOKEN);
        expect(problems).not.toContain('with spaces');
        expect(problems).not.toContain('my-server');
      }
    });

    it('reads the token from the file the variable names, as serve.ts reads it — #2146', async () => {
      const directory = await mkdtemp(join(tmpdir(), 'oyl-2146-'));
      const path = join(directory, 'discord-bot-token');
      await writeFile(path, `${TOKEN}\n`, { mode: 0o600 });
      const readFile = (named: string): string => readFileSync(named, 'utf8');

      expect(readDiscordTokenFile(undefined, readFile)).toEqual({ kind: 'unset' });
      expect(readDiscordTokenFile('  ', readFile)).toEqual({ kind: 'unset' });
      const file = readDiscordTokenFile(` ${path} `, readFile);
      expect(file).toEqual({ kind: 'read', text: `${TOKEN}\n` });
      expect(
        readServerConfig({ discordBotTokenFile: file, discordGuildId: GUILD }, 1),
      ).toMatchObject({ ok: true, config: { discord: { botToken: TOKEN, guildId: GUILD } } });
    });

    it('refuses a token file it cannot read, naming the variable and saying nothing the read said', async () => {
      const directory = await mkdtemp(join(tmpdir(), 'oyl-2146-'));
      const readFile = (named: string): string => readFileSync(named, 'utf8');
      // A file that is not there, and a directory where the file should be.
      for (const path of [join(directory, 'missing'), directory]) {
        const file = readDiscordTokenFile(path, readFile);
        expect(file).toEqual({ kind: 'unreadable' });
        for (const guild of [GUILD, undefined]) {
          const read = readServerConfig({ discordBotTokenFile: file, discordGuildId: guild }, 1);
          expect(read.ok).toBe(false);
          const problems = read.ok ? [] : read.problems;
          expect(problems).toEqual([
            expect.stringContaining('OYL_INSTANCE_DISCORD_BOT_TOKEN_FILE'),
          ]);
          expect(problems.join(' ')).not.toMatch(/ENOENT|EISDIR|oyl-2146/);
        }
      }
      // A read that throws with the token in its message: dropped, never kept.
      const leaky = readDiscordTokenFile('/run/secrets/token', () => {
        throw new Error(`could not read ${TOKEN}`);
      });
      expect(JSON.stringify(leaky)).not.toContain(TOKEN);
    });
  });
});
