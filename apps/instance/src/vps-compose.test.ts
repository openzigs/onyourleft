// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The hosted VPS deploy's compose file and Caddyfile (#3729, epic #3507),
 * held line by line to what the issue names: only Caddy publishes, and only
 * TCP 80 and 443; every image is pinned; the instance believes the
 * client-address header from Caddy's two fixed addresses and nobody else's;
 * the secrets are the instance's alone; and Caddy logs no address, pins its
 * issuer, sends HSTS without includeSubDomains, speaks no HTTP/3, keeps its
 * admin API off the network and answers 404 for the internal paths. Modelled
 * on `home-compose.test.ts`. `deploy/vps/smoke.sh` proves the same lines
 * through real requests; this file is what fails before a merge.
 */

import { readFileSync } from 'node:fs';

import { OFF_BOX_CHECK_COMMAND, OFF_BOX_CHECK_FAIL_TEXT } from '@onyourleft/operate-text';
import { describe, expect, it } from 'vitest';

import { clientAddress } from './client-address.ts';
import { DEFAULT_PORT, readConfig } from './config.ts';
import {
  DEFAULT_MAIL_DAILY_BUDGET,
  readSmtpSettings,
  SMTP_PASSWORD_FILE,
} from './mail/smtp-settings.ts';
import { DEFAULT_ROOM_CAPACITY } from './room/core/settings.ts';
import { UNRIDDEN_ROOM_LIFETIME_MS } from './rooms/rooms.ts';
import { readRiderLimits } from './rider-limits.ts';
import { readServerConfig } from './server-config.ts';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

const COMPOSE = read('../deploy/vps/compose.yaml');
const CADDYFILE = read('../deploy/vps/caddy/Caddyfile');
const ENV_TEMPLATE = read('../deploy/vps/instance.env.example');
const SERVE = read('./serve.ts');
const DEPENDABOT = read('../../../.github/dependabot.yml');

/** The text without its comment lines. */
const code = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');

const CODE = code(COMPOSE);

/** One top-level key's block of the compose file (`services:`, `networks:`, …). */
function topLevel(key: string): string {
  const start = CODE.search(new RegExp(`^${key}:\\s*$`, 'm'));
  if (start < 0) return '';
  const rest = CODE.slice(start + key.length + 2);
  const end = rest.search(/^[a-z]/m);
  return end < 0 ? rest : rest.slice(0, end);
}

const SERVICES = topLevel('services');

/** The names of the services, in the file's order. */
const SERVICE_NAMES = [...SERVICES.matchAll(/^ {2}([a-z][a-z0-9_-]*):\s*$/gm)].map(
  (match) => match[1] ?? '',
);

/** One service's block: from its name to the next service. */
function service(name: string): string {
  const start = SERVICES.search(new RegExp(`^ {2}${name}:\\s*$`, 'm'));
  if (start < 0) return '';
  const rest = SERVICES.slice(start + name.length + 4);
  const end = rest.search(/^ {2}[a-z]/m);
  return end < 0 ? rest : rest.slice(0, end);
}

/** The value one `KEY: value` line of a block sets, or `undefined`. */
function setting(key: string, text: string): string | undefined {
  return new RegExp(`^\\s*${key}:\\s*(.+?)\\s*$`, 'm').exec(text)?.[1];
}

/** A service's `environment:` entries, as written. */
function environment(name: string): Map<string, string> {
  const block = /^ {4}environment:\n((?: {6}.*\n)+)/m.exec(service(name))?.[1] ?? '';
  return new Map(
    [...block.matchAll(/^ {6}([A-Z0-9_]+):\s*(.*)$/gm)].map((match) => [
      match[1] ?? '',
      (match[2] ?? '').replace(/^'(.*)'$/, '$1'),
    ]),
  );
}

/** A service's fixed address in each family. */
function fixedAddresses(name: string): { v4: string | undefined; v6: string | undefined } {
  const block = service(name);
  return { v4: setting('ipv4_address', block), v6: setting('ipv6_address', block) };
}

/** An IPv6 address's eight groups, `::` expanded. */
function groups(address: string): string[] {
  const [head = '', tail] = address.toLowerCase().split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const fill = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill('0');
  return [...left, ...fill, ...right].map((group) => group.replace(/^0+(?=.)/, ''));
}

/** Whether an address is inside a subnet (`a.b.c.0/24`, or an IPv6 `/64`). */
function inSubnet(address: string, subnet: string): boolean {
  const [network = '', bits] = subnet.split('/');
  if (address.includes(':') !== network.includes(':')) return false;
  if (!address.includes(':')) {
    expect(bits).toBe('24');
    return address.split('.').slice(0, 3).join('.') === network.split('.').slice(0, 3).join('.');
  }
  expect(bits).toBe('64');
  return groups(address).slice(0, 4).join(':') === groups(network).slice(0, 4).join(':');
}

const SUBNETS = [...topLevel('networks').matchAll(/- subnet: (\S+)/g)].map(
  (match) => match[1] ?? '',
);

/** The Caddyfile without comments, its global options block, and its site blocks. */
const CADDY = code(CADDYFILE);
const GLOBAL = /^\{\n([\s\S]*?)^\}/m.exec(CADDY)?.[1] ?? '';

/** A top-level Caddyfile block by its address, without the braces. */
function site(address: string): string {
  const start = CADDY.indexOf(`\n${address} {\n`);
  if (start < 0) return '';
  const rest = CADDY.slice(start + address.length + 4);
  return rest.slice(0, rest.search(/^\}/m));
}

const PUBLIC_SITE = site('{$OYL_VPS_HOSTNAME}');
const METRICS_SITE = site('http://:9180');

/** A Caddy duration in milliseconds: `24h`, `90m`, `1h30m`. */
function durationMs(text: string): number {
  const units: Record<string, number> = { h: 3_600_000, m: 60_000, s: 1000 };
  let total = 0;
  for (const [, amount = '0', unit = 's'] of text.matchAll(/(\d+)([hms])/g)) {
    total += Number(amount) * (units[unit] ?? 0);
  }
  return total;
}

describe('deploy/vps/compose.yaml — what is published (#3729)', () => {
  // #3806's second security review: REL005 reads `image:` lines, and Compose
  // has other keys that bring in an image (`build`, a `type: image` volume,
  // `models`, `provider`). Every key each service uses is named here, so a
  // new one fails until someone reads it; scripts/check-compose-images.sh
  // holds the resolved model to an allow-list as well.
  it('gives each service exactly the keys it is known to use, and no other', () => {
    const keys = (name: string): string[] =>
      [...service(name).matchAll(/^ {4}([^\s#][^:]*):/gm)].map((match) => match[1] ?? '').sort();
    const hardening = ['cap_drop', 'mem_limit', 'pids_limit', 'read_only', 'security_opt'];
    const expected: Record<string, string[]> = {
      migrate: [
        '<<',
        'command',
        'environment',
        'healthcheck',
        'restart',
        'tmpfs',
        'volumes',
        ...hardening,
      ],
      instance: [
        '<<',
        'depends_on',
        'environment',
        'networks',
        'restart',
        'stop_grace_period',
        'tmpfs',
        'ulimits',
        'volumes',
        ...hardening,
      ],
      backup: [
        '<<',
        'command',
        'depends_on',
        'healthcheck',
        'restart',
        'stop_grace_period',
        'tmpfs',
        'volumes',
        ...hardening,
      ],
      caddy: [
        'depends_on',
        'environment',
        'image',
        'networks',
        'ports',
        'restart',
        'ulimits',
        'volumes',
        ...hardening,
      ],
      // #3732: no ports, no networks entry, no tmpfs.
      alloy: ['command', 'depends_on', 'environment', 'image', 'restart', 'volumes', ...hardening],
    };
    for (const name of SERVICE_NAMES) {
      expect(keys(name), name).toEqual([...(expected[name] ?? [])].sort());
    }
    // The anchor the three merge is the image and nothing else.
    expect(
      /^x-instance-image: &instance-image\n((?: {2}.*\n| *#.*\n)+)/m
        .exec(COMPOSE)?.[1]
        ?.split('\n')
        .filter((line) => /^ {2}[^\s#]/.test(line))
        .map((line) => line.trim().split(':')[0]),
    ).toEqual(['image']);
  });

  it('runs migrate, instance, backup, caddy and alloy, and no tunnel', () => {
    expect(SERVICE_NAMES).toEqual(['migrate', 'instance', 'backup', 'caddy', 'alloy']);
    expect(CODE).not.toMatch(/cloudflared|tailscale\/tailscale/);
  });

  it('gives only caddy a ports: entry', () => {
    for (const name of SERVICE_NAMES) {
      if (name === 'caddy') continue;
      expect(service(name), name).not.toMatch(/^\s*(ports|expose|network_mode):/m);
    }
    expect(service('caddy')).toMatch(/^ {4}ports:$/m);
  });

  it('publishes exactly TCP 80 and 443, on 0.0.0.0 and ::, and nothing over UDP', () => {
    const ports = /^ {4}ports:\n((?: {6}.*\n)+)/m.exec(service('caddy'))?.[1] ?? '';
    const entries = ports.split(/^ {6}- /m).filter((entry) => entry.trim() !== '');
    const published = entries.map((entry) => {
      const field = (key: string): string => (setting(key, entry) ?? '').replace(/^'(.*)'$/, '$1');
      return `${field('host_ip')} ${field('published')}->${field('target')}/${field('protocol')}`;
    });
    expect(published).toEqual([
      '0.0.0.0 80->80/tcp',
      ':: 80->80/tcp',
      '0.0.0.0 443->443/tcp',
      ':: 443->443/tcp',
    ]);
    expect(CODE).not.toMatch(/udp/i);
  });

  it('binds no service but caddy to every interface: the admin listener stays off the network', () => {
    for (const name of SERVICE_NAMES) {
      if (name !== 'caddy') expect(service(name), name).not.toMatch(/0\.0\.0\.0|\[::\]/);
    }
    const instance = environment('instance');
    expect(instance.get('OYL_INSTANCE_ADMIN_LOOPBACK_PORT')).toMatch(/^\d+$/);
    expect(instance.has('OYL_INSTANCE_ADMIN_ADDRESSES')).toBe(false);
    expect(CODE).not.toContain('OYL_INSTANCE_ADMIN_ADDRESSES');
  });

  it('reads the admin listener’s connections from the host’s end of the network alone (#3815)', () => {
    // The host's own address on a bridge network is its gateway: where the
    // operator's SSH forward arrives from, and no container's address.
    const gateways = [...topLevel('networks').matchAll(/^ {10}gateway: (\S+)$/gm)].map(
      (match) => match[1] ?? '',
    );
    expect(gateways).toHaveLength(2);
    gateways.forEach((gateway, index) => {
      expect(inSubnet(gateway, SUBNETS[index] ?? ''), gateway).toBe(true);
    });
    const peers = environment('instance').get('OYL_INSTANCE_ADMIN_LOOPBACK_PEERS');
    expect(peers?.split(',')).toEqual(gateways);
    for (const name of SERVICE_NAMES) {
      const { v4, v6 } = fixedAddresses(name);
      for (const address of [v4, v6])
        if (address !== undefined) expect(gateways).not.toContain(address);
    }
    const read = readServerConfig({ adminLoopbackPort: '8788', adminLoopbackPeers: peers }, 1);
    expect(read.ok && read.config.adminLoopbackPeers).toEqual(gateways);
    // serve.ts reads the variable by name, so the setting is not a dead line.
    expect(SERVE).toContain('process.env.OYL_INSTANCE_ADMIN_LOOPBACK_PEERS');
  });
});

describe('deploy/vps/compose.yaml — images (#3729, #3776)', () => {
  const images = [...CODE.matchAll(/^\s*image:\s*(.+?)\s*$/gm)].map((match) => match[1] ?? '');

  it('pins every image by digest, but the instance image the box builds from a signed tag', () => {
    expect(images.length).toBeGreaterThanOrEqual(2);
    for (const image of images) {
      if (image.startsWith('${OYL_INSTANCE_IMAGE')) {
        // `:?`, never `:-`: a default would run an image nobody built.
        expect(image).toMatch(/^\$\{OYL_INSTANCE_IMAGE:\?[^}]+\}$/);
      } else {
        expect(image).toMatch(
          /^ghcr\.io\/openzigs\/dhi\/[a-z0-9-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$/,
        );
      }
    }
    expect(setting('image', service('caddy'))).toMatch(/^ghcr\.io\/openzigs\/dhi\/caddy:/);
    for (const name of ['migrate', 'instance', 'backup']) {
      expect(service(name), name).toMatch(/^ {4}<<: \*instance-image$/m);
    }
  });

  it('starts no shell: the Docker Hardened runtime image has none', () => {
    expect(CODE).not.toMatch(/\bsh\b\s*['",]?\s*-c|entrypoint:|\/bin\/(ba)?sh/);
  });

  it('is in Dependabot’s docker-compose ecosystem, so a digest bump comes as a pull request', () => {
    expect(DEPENDABOT).toMatch(
      /- package-ecosystem: docker-compose\n\s+directory: \/apps\/instance\/deploy\/vps\n/,
    );
  });
});

describe('deploy/vps/compose.yaml — the rider’s address behind Caddy (#3729)', () => {
  const instance = environment('instance');
  const caddy = fixedAddresses('caddy');
  const trusted = instance.get('OYL_INSTANCE_TRUSTED_PROXIES');

  it('has a fixed IPv4 and IPv6 subnet, with IPv6 on', () => {
    expect(topLevel('networks')).toMatch(/^ {4}enable_ipv6: true$/m);
    expect(SUBNETS).toHaveLength(2);
    expect(SUBNETS.filter((subnet) => subnet.includes(':'))).toHaveLength(1);
  });

  it('trusts exactly Caddy’s fixed IPv4 and IPv6 addresses, each inside a subnet the file declares', () => {
    expect(caddy.v4).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
    expect(caddy.v6).toMatch(/:/);
    expect(trusted?.split(',')).toEqual([caddy.v4, caddy.v6]);
    for (const address of [caddy.v4 ?? '', caddy.v6 ?? '']) {
      expect(
        SUBNETS.some((subnet) => inSubnet(address, subnet)),
        address,
      ).toBe(true);
    }
  });

  it('reads x-forwarded-for, and names no cf-connecting-ip anywhere', () => {
    expect(instance.get('OYL_INSTANCE_CLIENT_ADDRESS_HEADER')).toBe('x-forwarded-for');
    expect(CODE).not.toMatch(/cf-connecting-ip/i);
    expect(CADDY).not.toMatch(/cf-connecting-ip|trusted_proxies/i);
  });

  it('is a configuration the instance accepts, under which Caddy’s header is believed on both families and nobody else’s is', () => {
    const config = readConfig({
      commit: '0'.repeat(40),
      registration: instance.get('OYL_INSTANCE_REGISTRATION'),
      clientAddressHeader: instance.get('OYL_INSTANCE_CLIENT_ADDRESS_HEADER'),
      trustedProxies: trusted,
    });
    if (!config.ok) throw new Error(config.problems.join(' '));
    const { clientAddressHeader, trustedProxies } = config.config;
    const sent = new Headers({ 'x-forwarded-for': '203.0.113.9' });
    for (const proxy of [caddy.v4 ?? '', caddy.v6 ?? '']) {
      expect(clientAddress(proxy, sent, clientAddressHeader, trustedProxies)).toBe('203.0.113.9');
    }
    // Another container on the same network is counted as itself, on either family.
    for (const neighbour of ['172.30.90.3', 'fd6f:796c:7670::3']) {
      expect(clientAddress(neighbour, sent, clientAddressHeader, trustedProxies)).toBe(neighbour);
    }
  });

  it('listens on both families, so Caddy reaches the instance over IPv6 as well as IPv4', () => {
    // The image's own OYL_INSTANCE_HOST is 0.0.0.0, which takes IPv4 alone.
    expect(instance.get('OYL_INSTANCE_HOST')).toBe('::');
    // An IPv4 hop then arrives as ::ffff:a.b.c.d, and is still Caddy's.
    const config = readConfig({
      commit: '0'.repeat(40),
      clientAddressHeader: 'x-forwarded-for',
      trustedProxies: trusted,
    });
    if (!config.ok) throw new Error(config.problems.join(' '));
    const sent = new Headers({ 'x-forwarded-for': '2001:db8::9' });
    expect(
      clientAddress(
        `::ffff:${caddy.v4 ?? ''}`,
        sent,
        config.config.clientAddressHeader,
        config.config.trustedProxies,
      ),
    ).toBe('2001:db8::9');
  });

  it('proxies to the port the instance listens on, by its name', () => {
    expect(PUBLIC_SITE).toMatch(new RegExp(`reverse_proxy instance:${String(DEFAULT_PORT)} \\{`));
  });
});

describe('deploy/vps/compose.yaml — the instance’s settings (#3729)', () => {
  const instance = environment('instance');

  it('registers by invitation, keeps rooms private, and takes its origin from the environment', () => {
    expect(instance.get('OYL_INSTANCE_REGISTRATION')).toBe('invite');
    // #3918: usernames from `.env`, so the hosted box can run `required`.
    expect(instance.get('OYL_INSTANCE_USERNAMES')).toBe('${OYL_INSTANCE_USERNAMES:-}');
    expect(instance.get('OYL_INSTANCE_PUBLIC_ROOMS')).toBe('off');
    // #5129 (ADR 0128 D-11): off here until the hosted terms and privacy text name it.
    expect(instance.get('OYL_INSTANCE_EVENTS')).toBe('off');
    // #3992: the privacy pages say a re-plan never goes to a hosted service.
    expect(instance.get('OYL_INSTANCE_REFUSE_HOSTED_REPLANS')).toBe('on');
    // And `serve.ts` reads it into the setting `readServerConfig` parses.
    expect(SERVE).toContain('refuseHostedReplans: process.env.OYL_INSTANCE_REFUSE_HOSTED_REPLANS,');
    // #5117: `backup` makes no off-box copy and restic.sh does, which the
    // instance cannot see: its pages say so, and never that there is none.
    expect(instance.get('OYL_INSTANCE_OFFBOX_SEPARATE')).toBe('on');
    expect(SERVE).toContain('offBoxSeparate: process.env.OYL_INSTANCE_OFFBOX_SEPARATE,');
    expect(service('backup')).not.toContain('--copy-to');
    // The command and the line those pages name are check.sh's own.
    expect(OFF_BOX_CHECK_COMMAND).toBe('sudo bash check.sh --inside');
    expect(read('../deploy/vps/check.sh')).toContain(
      "'inside: the newest complete restic snapshot, and the local snapshot it copies, are under 7 hours old'",
    );
    // And the section they send a FAIL to is the guide's own, by number and by name.
    const section = /section (\d+) of the VPS guide, “([^”]+)”/.exec(OFF_BOX_CHECK_FAIL_TEXT);
    expect(read('../../../docs/self-hosting/vps.md').split(/\r?\n/)).toContain(
      `## ${section?.[1] ?? 'none'}. ${section?.[2] ?? 'none'}`,
    );
    // #4006: the project's instance serves the project's documents, which the
    // app links to, and the hosted terms from the date the owner gives.
    expect(instance.get('OYL_INSTANCE_PROJECT_DOCUMENTS')).toBe('on');
    expect(SERVE).toContain('projectDocuments: process.env.OYL_INSTANCE_PROJECT_DOCUMENTS,');
    expect(instance.get('OYL_INSTANCE_TERMS_VERSION')).toBe('${OYL_INSTANCE_TERMS_VERSION:-}');
    expect(ENV_TEMPLATE).toMatch(/^OYL_INSTANCE_TERMS_VERSION=$/m);
    // #3515: but not its Consumer Health Data page, until the owner approves
    // the text and the operator says so in `.env`: off by default.
    expect(instance.get('OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE')).toBe(
      '${OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE:-off}',
    );
    expect(SERVE).toContain(
      'consumerHealthDataPage: process.env.OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE,',
    );
    expect(ENV_TEMPLATE).toMatch(/^OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE=$/m);
    expect(instance.get('OYL_INSTANCE_ORIGIN')).toMatch(
      /^https:\/\/\$\{OYL_VPS_HOSTNAME:\?[^}]+\}$/,
    );
    // The Caddyfile serves the same name.
    expect(environment('caddy').get('OYL_VPS_HOSTNAME')).toMatch(
      /^\$\{OYL_VPS_HOSTNAME:\?[^}]+\}$/,
    );
  });

  it('declares the hosted instance only from .env, empty unless set, with Share mode off (ADR 0105 D-6.7, the Fable review of #3979)', () => {
    expect(instance.get('OYL_INSTANCE_HOSTED')).toBe('${OYL_INSTANCE_HOSTED:-}');
    expect(instance.get('OYL_INSTANCE_SHARED_MODEL')).toBe('${OYL_INSTANCE_SHARED_MODEL:-off}');
    expect(ENV_TEMPLATE).toMatch(/^OYL_INSTANCE_HOSTED=$/m);
    // #4002: the shared key's extra request fields, from .env and empty in the template.
    expect(instance.get('OYL_INSTANCE_SHARED_MODEL_REQUEST')).toBe(
      '${OYL_INSTANCE_SHARED_MODEL_REQUEST:-}',
    );
    expect(SERVE).toContain('sharedModelRequest: process.env.OYL_INSTANCE_SHARED_MODEL_REQUEST,');
    expect(ENV_TEMPLATE).toMatch(/^OYL_INSTANCE_SHARED_MODEL_REQUEST=$/m);
  });

  it('sets the owner’s room ceilings of 2026-12-05: 200 sockets, 150 seated, 30 rooms, 50 a room', () => {
    expect(instance.get('OYL_INSTANCE_MAX_ROOM_SOCKETS')).toBe('200');
    expect(instance.get('OYL_INSTANCE_MAX_RIDERS_SEATED')).toBe('150');
    expect(instance.get('OYL_INSTANCE_MAX_ROOMS_RUNNING')).toBe('30');
    // The fourth ruling is every room's own default, which nothing here overrides.
    expect(DEFAULT_ROOM_CAPACITY).toBe(50);
  });

  it('gives the service `event-add` is run in the ceilings the instance has (#5131)', () => {
    for (const name of ['OYL_INSTANCE_MAX_RIDERS_SEATED', 'OYL_INSTANCE_MAX_ROOMS_RUNNING']) {
      expect(environment('migrate').get(name)).toBe(instance.get(name));
    }
  });

  it('holds each rider to 2 GB of storage, and leaves the rides a month and rooms a day unset until ADR 0105 Q5 (#4318)', () => {
    expect(instance.get('OYL_INSTANCE_STORAGE_PER_RIDER_MB')).toBe('2000');
    // Read by the server under the name the compose file sets.
    expect(SERVE).toContain('storagePerRiderMb: process.env.OYL_INSTANCE_STORAGE_PER_RIDER_MB,');
    const problems: string[] = [];
    expect(
      readRiderLimits(
        { storagePerRiderMb: instance.get('OYL_INSTANCE_STORAGE_PER_RIDER_MB') },
        problems,
      ),
    ).toEqual({ storageBytes: 2_000_000_000 });
    expect(problems).toEqual([]);
    // Built, and not set here: no figure is ruled yet.
    expect(instance.has('OYL_INSTANCE_RIDES_PER_MONTH')).toBe(false);
    expect(instance.has('OYL_INSTANCE_ROOMS_PER_DAY')).toBe(false);
  });

  it('lets caddy and the instance hold at least 4 096 open files', () => {
    for (const name of ['caddy', 'instance']) {
      const limits = /^ {4}ulimits:\n {6}nofile:\n {8}soft: (\d+)\n {8}hard: (\d+)$/m.exec(
        service(name),
      );
      expect(Number(limits?.[1]), name).toBeGreaterThanOrEqual(4096);
      expect(Number(limits?.[2]), name).toBeGreaterThanOrEqual(4096);
    }
  });

  it('keeps few local snapshots, says why, and copies none off the box here', () => {
    const backup = service('backup');
    const keep = /- \$\{OYL_BACKUP_KEEP:-(\d+)\}/.exec(backup)?.[1];
    expect(Number(keep)).toBeGreaterThan(0);
    expect(Number(keep)).toBeLessThanOrEqual(7);
    expect(backup).not.toContain('--copy-to');
    // The value and its reason, in the comment above it.
    expect(COMPOSE).toMatch(new RegExp(`# OYL_BACKUP_KEEP, ${keep ?? 'x'} unless`));
  });
});

/** A `mem_limit:` in MiB (`2560m`, `1g`), or NaN for any other form. */
function mebibytes(value: string | undefined): number {
  const match = /^(\d+)([mg])$/.exec(value ?? '');
  if (!match) return Number.NaN;
  return Number(match[1]) * (match[2] === 'g' ? 1024 : 1);
}

describe('deploy/vps/compose.yaml — hardening and limits (#3729, #3806’s review)', () => {
  /** The beta box's memory (#3516), and what is left for sshd, the tailnet, dockerd and the kernel. */
  const BOX_MIB = 4096;
  const HOST_MIB = 512;

  it('drops every capability and adds none back, on every service', () => {
    for (const name of SERVICE_NAMES) {
      expect(setting('cap_drop', service(name)), name).toBe('[ALL]');
    }
    expect(CODE).not.toMatch(/^\s*(cap_add|privileged):/m);
  });

  it('forbids gaining privileges and runs a read-only root, on every service', () => {
    for (const name of SERVICE_NAMES) {
      const block = service(name);
      expect(block, name).toMatch(/^ {4}security_opt:\n {6}- no-new-privileges:true$/m);
      expect(setting('read_only', block), name).toBe('true');
    }
  });

  it('gives each service on the instance image a small /tmp, and caddy, which writes only its volumes, none', () => {
    for (const name of ['migrate', 'instance', 'backup']) {
      expect(service(name), name).toMatch(/^ {4}tmpfs:\n {6}- \/tmp:size=64m$/m);
    }
    expect(service('caddy')).not.toContain('tmpfs:');
    // #3732: Alloy writes only its data volume.
    expect(service('alloy')).not.toContain('tmpfs:');
  });

  it('caps memory and processes on every service, within the 4 GB box with room left for the host', () => {
    const memory = new Map(
      SERVICE_NAMES.map((name) => [name, mebibytes(setting('mem_limit', service(name)))]),
    );
    for (const name of SERVICE_NAMES) {
      expect(memory.get(name), name).toBeGreaterThan(0);
      const pids = Number(setting('pids_limit', service(name)));
      expect(pids, name).toBeGreaterThanOrEqual(64);
      expect(pids, name).toBeLessThanOrEqual(1024);
    }
    // migrate has finished before instance and backup start, so these three
    // are what run at once.
    for (const name of ['instance', 'backup']) {
      expect(service(name), name).toMatch(
        /^ {6}migrate:\n {8}condition: service_completed_successfully$/m,
      );
    }
    const together = ['instance', 'backup', 'caddy', 'alloy'].reduce(
      (sum, name) => sum + (memory.get(name) ?? Number.NaN),
      0,
    );
    expect(together).toBeLessThanOrEqual(BOX_MIB - HOST_MIB);
    // Above #3516's 2 GiB room-worker alarm, so the alarm fires before the kernel kills it.
    expect(memory.get('instance')).toBeGreaterThan(2048);
  });
});

describe('deploy/vps/compose.yaml — secrets (#3729, ADR 0080 D-4)', () => {
  const SECRET_NAME = /SECRET(?!S_DIR)|TOKEN|PASSWORD|PRIVATE|_KEY$/;

  it('mounts the secrets folder on the instance only', () => {
    const mount = /^ {6}- \.\/secrets:\/run\/secrets\/onyourleft$/m;
    expect(service('instance')).toMatch(mount);
    expect(environment('instance').get('OYL_INSTANCE_SECRETS_DIR')).toBe('/run/secrets/onyourleft');
    for (const name of ['migrate', 'backup', 'caddy']) {
      expect(service(name), name).not.toMatch(/secrets/i);
    }
    // #3732: Alloy has a folder of its own, and not this one.
    expect(service('alloy')).not.toMatch(/\.\/secrets:/);
  });

  it('mounts Alloy’s own secrets folder read-only, on Alloy only (#3732)', () => {
    expect(service('alloy')).toMatch(/^ {6}- \.\/secrets-alloy:\/run\/secrets\/alloy:ro$/m);
    for (const name of SERVICE_NAMES) {
      if (name !== 'alloy') expect(service(name), name).not.toContain('secrets-alloy');
    }
    // Its config read-only too, and the host's numbers read-only.
    expect(service('alloy')).toMatch(/^ {6}- \.\/alloy:\/etc\/alloy:ro$/m);
    expect(service('alloy')).toMatch(
      /^ {6}- \/var\/lib\/onyourleft\/host-metrics:\/host-metrics:ro$/m,
    );
  });

  it('puts no secret-named variable in any service’s environment, and none in the .env template', () => {
    for (const name of SERVICE_NAMES) {
      for (const key of environment(name).keys()) expect(key, name).not.toMatch(SECRET_NAME);
    }
    expect(CODE).not.toMatch(/OYL_INSTANCE_SECRET_KEY|OYL_INSTANCE_METRICS_TOKEN/);
    const keys = [...ENV_TEMPLATE.matchAll(/^([A-Z0-9_]+)=/gm)].map((match) => match[1] ?? '');
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key).not.toMatch(SECRET_NAME);
  });

  it('leaves every value in the .env template empty: no real default', () => {
    expect(ENV_TEMPLATE).toMatch(/^OYL_VPS_HOSTNAME=$/m);
    for (const line of ENV_TEMPLATE.split('\n')) {
      if (/^[A-Z0-9_]+=/.test(line)) expect(line).toMatch(/=$/);
    }
  });
});

describe('deploy/vps/compose.yaml — email recovery over SMTP (#3508)', () => {
  const instance = environment('instance');
  /** Every mail setting the instance reads, as `serve.ts` names them: derived, never written down. */
  const MAIL_SETTINGS = [
    ...new Set(
      [...SERVE.matchAll(/process\.env\.(OYL_INSTANCE_(?:SMTP|MAIL)_[A-Z_]+)/g)].map(
        (match) => match[1] ?? '',
      ),
    ),
  ];

  /** The instance's mail settings under a synthetic `.env`: Compose's `${NAME:-}`, resolved. */
  function resolved(dotenv: Record<string, string>): Record<string, string | undefined> {
    return Object.fromEntries(
      MAIL_SETTINGS.map((name) => {
        const written = instance.get(name);
        const from = /^\$\{([A-Z0-9_]+):-\}$/.exec(written ?? '')?.[1];
        return [name, from === undefined ? written : (dotenv[from] ?? '')];
      }),
    );
  }

  function mailer(dotenv: Record<string, string>) {
    const env = resolved(dotenv);
    return readSmtpSettings({
      host: env.OYL_INSTANCE_SMTP_HOST,
      port: env.OYL_INSTANCE_SMTP_PORT,
      tls: env.OYL_INSTANCE_SMTP_TLS,
      user: env.OYL_INSTANCE_SMTP_USER,
      from: env.OYL_INSTANCE_SMTP_FROM,
      dailyBudget: env.OYL_INSTANCE_MAIL_DAILY_BUDGET,
      secretsDirectory: instance.get('OYL_INSTANCE_SECRETS_DIR'),
      passwordFile: { kind: 'read', text: 'synthetic-password' },
    });
  }

  it('passes the instance every mail setting it reads, each optional from .env, with an empty placeholder in the template', () => {
    expect(MAIL_SETTINGS).toContain('OYL_INSTANCE_SMTP_HOST');
    expect(MAIL_SETTINGS).toContain('OYL_INSTANCE_MAIL_DAILY_BUDGET');
    for (const name of MAIL_SETTINGS) {
      // `:-`, never `:?`: an instance with no mailer deploys as before.
      expect(instance.get(name), name).toBe(`\${${name}:-}`);
      expect(ENV_TEMPLATE, name).toMatch(new RegExp(`^${name}=$`, 'm'));
    }
    // The password is the file in the secrets folder, never a setting.
    expect(CODE).not.toMatch(/SMTP_PASS/);
    expect(ENV_TEMPLATE).not.toMatch(/^[A-Z0-9_]*PASS[A-Z0-9_]*=/m);
    expect(ENV_TEMPLATE).toContain(`secrets/${SMTP_PASSWORD_FILE}`);
  });

  it('is no mailer with .env left empty, and a mailer the instance accepts once it is filled in', () => {
    expect(mailer({})).toEqual({ ok: true, settings: undefined });
    const filled = mailer({
      OYL_INSTANCE_SMTP_HOST: 'smtp.example.org',
      OYL_INSTANCE_SMTP_TLS: 'implicit',
      OYL_INSTANCE_SMTP_USER: 'example-user',
      OYL_INSTANCE_SMTP_FROM: 'recovery@mail.example.org',
    });
    if (!filled.ok) throw new Error(filled.problems.join(' '));
    expect(filled.settings).toEqual({
      host: 'smtp.example.org',
      port: 465,
      tls: 'implicit',
      user: 'example-user',
      password: 'synthetic-password',
      from: 'recovery@mail.example.org',
      dailyBudget: DEFAULT_MAIL_DAILY_BUDGET,
    });
    // A budget the template sets reaches the instance too.
    const budget = mailer({
      OYL_INSTANCE_SMTP_HOST: 'smtp.example.org',
      OYL_INSTANCE_SMTP_TLS: 'starttls',
      OYL_INSTANCE_SMTP_USER: 'example-user',
      OYL_INSTANCE_SMTP_FROM: 'recovery@mail.example.org',
      OYL_INSTANCE_MAIL_DAILY_BUDGET: '60',
    });
    expect(budget.ok && budget.settings?.dailyBudget).toBe(60);
    expect(budget.ok && budget.settings?.port).toBe(587);
  });
});

describe('deploy/vps/compose.yaml — Alloy (#3732)', () => {
  const alloy = service('alloy');
  const command = [...alloy.matchAll(/^ {6}- (\S+)$/gm)].map((match) => match[1] ?? '');

  it('pins the Docker Hardened Alloy image from the project mirror, by digest', () => {
    expect(setting('image', alloy)).toMatch(
      /^ghcr\.io\/openzigs\/dhi\/alloy:[0-9.]+-debian13@sha256:[0-9a-f]{64}$/,
    );
  });

  it('turns reporting off, keeps its HTTP server on its own loopback, and offers no support bundle', () => {
    expect(command).toContain('--disable-reporting');
    expect(command).toContain('--server.http.listen-addr=127.0.0.1:12345');
    expect(command).toContain('--server.http.disable-support-bundle');
    expect(command).toContain('/etc/alloy/config.alloy');
    expect(alloy).not.toMatch(/^\s*(ports|expose|network_mode|user):/m);
  });

  it('takes its push URL and user from .env, required, and no token from the environment', () => {
    const env = environment('alloy');
    expect([...env.keys()].sort()).toEqual([
      'OYL_ALLOY_REMOTE_WRITE_URL',
      'OYL_ALLOY_REMOTE_WRITE_USER',
    ]);
    for (const [key, value] of env) {
      expect(value, key).toMatch(new RegExp(`^\\$\\{${key}:\\?[^}]+\\}$`));
      expect(ENV_TEMPLATE, key).toMatch(new RegExp(`^${key}=$`, 'm'));
    }
  });
});

/** The public site's one `tls` block: the key exchange it offers, and nothing else (#3902). */
const PUBLIC_TLS = '\ttls {\n\t\tcurves x25519mlkem768 x25519\n\t}\n';

describe('deploy/vps/caddy/Caddyfile (#3729)', () => {
  it('serves the hostname from the environment, and no other name', () => {
    expect(PUBLIC_SITE).not.toBe('');
    const sites = [...CADDY.matchAll(/^(\S[^{\n]*?) \{$/gm)].map((match) => match[1]);
    expect(sites).toEqual(['{$OYL_VPS_HOSTNAME}', 'http://:9180']);
  });

  it('pins the Let’s Encrypt issuer, with no ZeroSSL fallback and no internal CA', () => {
    expect([...GLOBAL.matchAll(/^\s*cert_issuer\s+(.*)$/gm)].map((match) => match[1])).toEqual([
      'acme https://acme-v02.api.letsencrypt.org/directory',
    ]);
    // The one `tls` block is the key exchange's (#3902), and holds nothing
    // else: an issuer set there would win over the global one.
    expect(CADDY.replace(PUBLIC_TLS, '')).not.toMatch(
      /zerossl|acme_ca|local_certs|tls internal|\btls\b/i,
    );
  });

  it('names its TLS key exchange: hybrid post-quantum first, X25519 after it, nothing else (#3902)', () => {
    expect(PUBLIC_SITE).toContain(PUBLIC_TLS);
    expect([...CADDY.matchAll(/^\s*tls\b.*$/gm)]).toHaveLength(1);
    expect([...CADDY.matchAll(/^\s*curves\s+(.*)$/gm)].map((match) => match[1])).toEqual([
      'x25519mlkem768 x25519',
    ]);
  });

  it('redirects HTTP to HTTPS: automatic HTTPS stays on', () => {
    expect(CADDY).not.toMatch(/auto_https|disable_redirects/);
    expect(CADDY).not.toMatch(/^http:\/\/\{\$OYL_VPS_HOSTNAME\}/m);
  });

  it('sends HSTS without includeSubDomains or preload', () => {
    const hsts = /header Strict-Transport-Security "([^"]*)"/.exec(PUBLIC_SITE)?.[1];
    expect(hsts).toMatch(/^max-age=\d+$/);
    expect(CADDY).not.toMatch(/includeSubDomains|preload/i);
  });

  it('speaks HTTP/1.1 and HTTP/2 only: no h3', () => {
    expect([...GLOBAL.matchAll(/^\s*protocols\s+(.*)$/gm)].map((match) => match[1])).toEqual([
      'h1 h2',
    ]);
    expect(CADDY).not.toMatch(/\bh3\b/);
  });

  it('closes a connection that sends no request header within 10 s, and sets no other timeout (#3850)', () => {
    const timeouts = /^\s*timeouts \{\n([\s\S]*?)\n\s*\}/m.exec(GLOBAL)?.[1] ?? '';
    const lines = timeouts
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
    expect(lines).toEqual([expect.stringMatching(/^read_header \S+$/)]);
    const readHeader = durationMs(lines[0]?.split(/\s+/)[1] ?? '');
    expect(readHeader).toBeGreaterThan(0);
    expect(readHeader).toBeLessThanOrEqual(10_000);
    expect([...CADDY.matchAll(/^\s*timeouts\b/gm)]).toHaveLength(1);
  });

  it('has no access log, and discards the error log that writes a 5xx’s whole request', () => {
    // A `log` directive in a site turns on its access log.
    expect(PUBLIC_SITE).not.toMatch(/^\s*log\b/m);
    expect(METRICS_SITE).not.toMatch(/^\s*log\b/m);
    expect([...CADDY.matchAll(/^\s*log\b.*$/gm)].map((match) => match[0].trim())).toEqual([
      'log default {',
    ]);
    const excluded = /^\s*exclude\s+(.*)$/m.exec(GLOBAL)?.[1]?.split(/\s+/) ?? [];
    expect(excluded).toContain('http.log.error');
    expect(excluded).toContain('http.log.access');
    // The reverse proxy writes the whole request under http.handlers when the
    // instance cuts a response off part-way (#3806).
    expect(excluded).toContain('http.handlers');
    expect(GLOBAL).not.toMatch(/^\s*include\b/m);
  });

  it('deletes every address field from the lines it keeps, the ACME validators’ included (#3815)', () => {
    const filter = /^\t\tformat filter \{\n([\s\S]*?)^\t\t\}/m.exec(GLOBAL)?.[1] ?? '';
    expect(filter).toMatch(/^\t\t\twrap json$/m);
    const deleted = [...filter.matchAll(/^\t{4}(\S+) delete$/gm)].map((match) => match[1]);
    // certmagic's names for the peer of a challenge it answers or looks up.
    expect(deleted).toEqual(['remote', 'remote_addr', 'remote_ip', 'remote_port']);
    expect([...GLOBAL.matchAll(/^\s*format\b/gm)]).toHaveLength(1);
  });

  it('keeps the admin API off every network address: a unix socket in Caddy’s own volume', () => {
    expect([...GLOBAL.matchAll(/^\s*admin\s+(.*)$/gm)].map((match) => match[1])).toEqual([
      'unix//config/caddy/admin.sock',
    ]);
    expect(service('caddy')).toMatch(/^ {6}- caddy_config:\/config$/m);
    for (const name of SERVICE_NAMES) {
      if (name !== 'caddy') expect(service(name), name).not.toMatch(/caddy_(config|data)/);
    }
  });

  it('serves Caddy’s own metrics on an internal listener nothing publishes', () => {
    expect(GLOBAL).toMatch(/^\s*metrics$/m);
    expect(METRICS_SITE.trim()).toBe('metrics');
    expect(PUBLIC_SITE).not.toMatch(/^\s*metrics\b/m);
    expect(service('caddy')).not.toMatch(/9180/);
  });

  it('answers 404 for /metrics, /admin and /setup before anything reaches the instance', () => {
    const matcher = /^\s*@internal path (.*)$/m.exec(PUBLIC_SITE)?.[1]?.split(/\s+/) ?? [];
    for (const path of ['/metrics', '/admin', '/setup']) {
      expect(matcher).toContain(path);
      expect(matcher).toContain(`${path}/*`);
    }
    expect(PUBLIC_SITE).toMatch(/handle @internal \{\n\s*respond 404\n\s*\}/);
    expect(PUBLIC_SITE.indexOf('handle @internal')).toBeLessThan(
      PUBLIC_SITE.indexOf('reverse_proxy'),
    );
  });

  it('keeps a room socket through a config reload longer than any room lives, with no idle timeout', () => {
    const proxy = /reverse_proxy [^\n]*\{\n([\s\S]*?)\n\s*\}/.exec(PUBLIC_SITE)?.[1] ?? '';
    const delay = /^\s*stream_close_delay\s+(\S+)$/m.exec(proxy)?.[1] ?? '';
    expect(durationMs(delay)).toBeGreaterThanOrEqual(UNRIDDEN_ROOM_LIFETIME_MS);
    expect(CADDY).not.toMatch(/stream_timeout/);
    expect([...PUBLIC_SITE.matchAll(/reverse_proxy/g)]).toHaveLength(1);
  });
});

// --- the off-box backup (#3731) ------------------------------------------------

const RESTIC_COMPOSE = read('../deploy/vps/restic.compose.yaml');
const RESTIC_CODE = code(RESTIC_COMPOSE);
const RESTIC_DOCKERFILE = read('../deploy/vps/restic/Dockerfile');

/** `restic.compose.yaml`'s one service block, from its name to the next top-level key. */
const RESTIC_SERVICE = (() => {
  const start = RESTIC_CODE.search(/^ {2}restic:\s*$/m);
  if (start < 0) return '';
  const rest = RESTIC_CODE.slice(start + '  restic:\n'.length);
  const end = rest.search(/^\S/m);
  return end < 0 ? rest : rest.slice(0, end);
})();

/** A service block's `volumes:` entries, as written. */
function volumesOf(block: string): string[] {
  const list = /^ {4}volumes:\n((?: {6}.*\n?)+)/m.exec(block)?.[1] ?? '';
  return [...list.matchAll(/^ {6}- (.+?)\s*$/gm)].map((match) => match[1] ?? '');
}

describe('deploy/vps/restic.compose.yaml — the off-box backup (#3731)', () => {
  it('runs one service, restic, in a project of its own that compose.yaml does not load', () => {
    expect(/^name: (\S+)$/m.exec(RESTIC_CODE)?.[1]).toBe('onyourleft-restic');
    expect([...RESTIC_CODE.matchAll(/^ {2}([a-z][a-z0-9_-]*):\s*$/gm)].map((m) => m[1])).toEqual([
      'restic',
      'cache',
    ]);
    expect(CODE).not.toContain('restic');
  });

  it('gives restic exactly the keys it is known to use, and no other', () => {
    const keys = [...RESTIC_SERVICE.matchAll(/^ {4}([^\s#][^:]*):/gm)]
      .map((m) => m[1] ?? '')
      .sort();
    expect(keys).toEqual(
      [
        'cap_drop',
        'environment',
        'image',
        'mem_limit',
        'pids_limit',
        'read_only',
        'restart',
        'security_opt',
        'volumes',
      ].sort(),
    );
    expect(RESTIC_SERVICE).not.toMatch(/^\s*(ports|expose|network_mode|entrypoint|build):/m);
  });

  it('runs the image restic.sh built, named in .env, with no default', () => {
    expect(setting('image', RESTIC_SERVICE)).toMatch(/^\$\{OYL_RESTIC_IMAGE:\?[^}]+\}$/);
  });

  it('reads each credential from a file it names, and holds none in its environment', () => {
    const block = /^ {4}environment:\n((?: {6}.*\n)+)/m.exec(RESTIC_SERVICE)?.[1] ?? '';
    const environment = new Map(
      [...block.matchAll(/^ {6}([A-Z0-9_]+):\s*(.*)$/gm)].map((m) => [m[1] ?? '', m[2] ?? '']),
    );
    expect(Object.fromEntries(environment)).toEqual({
      RESTIC_REPOSITORY_FILE: '/run/secrets/restic/repository',
      RESTIC_PASSWORD_FILE: '/run/secrets/restic/restic-password',
      AWS_SHARED_CREDENTIALS_FILE: '/run/secrets/restic/b2-credentials',
      RESTIC_CACHE_DIR: '/cache',
      TMPDIR: '/tmp',
      GOMEMLIMIT: '288MiB',
    });
  });

  it('mounts the snapshots read-only, its own credentials read-only, and its cache: never the instance’s secrets', () => {
    expect(volumesOf(RESTIC_SERVICE)).toEqual([
      '${OYL_BACKUP_DIR:?set OYL_BACKUP_DIR to the folder the backup service writes its snapshots into}:/backups:ro',
      './secrets-restic:/run/secrets/restic:ro',
      'cache:/cache',
      '/tmp',
    ]);
    // The instance's secrets folder, by its host path or its mount point.
    expect(RESTIC_CODE).not.toMatch(/\.\/secrets:|\/run\/secrets\/onyourleft/);
  });

  it('keeps the restic password, its credentials and the instance’s secrets out of the backup service', () => {
    // Exactly the data volume and the snapshot folder: nothing else is mounted
    // into the service whose output restic copies off the box.
    expect(volumesOf(service('backup'))).toEqual([
      'data:/data',
      '${OYL_BACKUP_DIR:?set OYL_BACKUP_DIR to a directory on the box, owned by uid 1000, for the snapshots}:/backups',
    ]);
    expect(service('backup')).not.toMatch(/secrets|restic|password/i);
  });

  it('is hardened as compose.yaml’s services are, and fits beside them on the 4 GB box', () => {
    expect(setting('cap_drop', RESTIC_SERVICE)).toBe('[ALL]');
    expect(RESTIC_SERVICE).toMatch(/^ {4}security_opt:\n {6}- no-new-privileges:true$/m);
    expect(setting('read_only', RESTIC_SERVICE)).toBe('true');
    expect(RESTIC_CODE).not.toMatch(/^\s*(cap_add|privileged):/m);
    expect(Number(setting('pids_limit', RESTIC_SERVICE))).toBeLessThanOrEqual(1024);
    const memory = mebibytes(setting('mem_limit', RESTIC_SERVICE));
    // The packs waiting for upload are on disk, in an anonymous volume, not
    // a tmpfs that would count against the ceiling (owner, 2026-12-06).
    expect(RESTIC_SERVICE).not.toContain('tmpfs:');
    expect(volumesOf(RESTIC_SERVICE)).toContain('/tmp');
    expect(memory).toBe(384);
    // Go's own limit sits below the ceiling, with room for what it does not
    // count (stacks, the binary): measured peaks are in #3731's PR.
    const goLimit = /^ {6}GOMEMLIMIT:\s*(\d+)MiB$/m.exec(RESTIC_SERVICE)?.[1];
    expect(Number(goLimit)).toBeGreaterThan(0);
    expect(Number(goLimit)).toBeLessThanOrEqual(memory * 0.75);
    // Every service compose.yaml runs all the time (migrate has finished
    // before the others start), whatever is added to it later, with restic.
    const running = SERVICE_NAMES.filter((name) => name !== 'migrate');
    expect(running).toEqual(expect.arrayContaining(['instance', 'backup', 'caddy']));
    const together = running.reduce(
      (sum, name) => sum + mebibytes(setting('mem_limit', service(name))),
      memory,
    );
    // The host keeps at least 384 MiB with all of them at their ceilings.
    expect(together).toBeLessThanOrEqual(4096 - 384);
  });

  it('is built from restic’s pinned source on the mirrored Docker Hardened Images, static and with no shell', () => {
    const froms = [...RESTIC_DOCKERFILE.matchAll(/^FROM (\S+)/gm)].map((m) => m[1] ?? '');
    expect(froms).toHaveLength(2);
    expect(froms[0]).toMatch(
      /^ghcr\.io\/openzigs\/dhi\/golang:[0-9.]+-debian13-dev@sha256:[0-9a-f]{64}$/,
    );
    expect(froms[1]).toMatch(/^ghcr\.io\/openzigs\/dhi\/static:[\w.-]+@sha256:[0-9a-f]{64}$/);
    // The source tarball's SHA-256 is checked before anything unpacked is built.
    expect(RESTIC_DOCKERFILE).toMatch(
      /^RUN printf '%s {2}%s\\n' [0-9a-f]{64} \/tmp\/restic-[0-9.]+\.tar\.gz \\\n\s+\| sha256sum -c - \\$/m,
    );
    expect(RESTIC_DOCKERFILE).toMatch(/^ENV CGO_ENABLED=0 GOTOOLCHAIN=local /m);
    // The final stage runs no command: the static image has no shell.
    const final = RESTIC_DOCKERFILE.slice(RESTIC_DOCKERFILE.lastIndexOf('\nFROM '));
    expect(final).not.toMatch(/^RUN /m);
    expect(final).toMatch(/^USER 1000:1000$/m);
    expect(final).toMatch(/^ENTRYPOINT \["\/usr\/local\/bin\/restic"\]$/m);
  });
});
