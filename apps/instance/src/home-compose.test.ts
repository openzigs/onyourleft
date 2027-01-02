// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The home deployment's client-address settings (#903 item 4): the header is
 * believed only from a trusted proxy, so `compose.yaml` must name EXACTLY the
 * address it gives `cloudflared`, inside the subnet it declares. A compose file
 * that set the header and trusted nobody would count every rider as the
 * tunnel — one rate-limit bucket for everybody — with every other test green.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { clientAddress, isLoopbackAddress } from './client-address.ts';
import {
  DEFAULT_PORT,
  readAnalysisModelSettings,
  readConfig,
  readHistorySettings,
  readRoutingSettings,
  REMOTE_PATH_ADDRESS_HEADER,
} from './config.ts';
import { readServerConfig } from './server-config.ts';

const COMPOSE = readFileSync(new URL('../deploy/home/compose.yaml', import.meta.url), 'utf8');

/**
 * `text` with compose's interpolation done as `docker compose config` does it
 * with `env` as `.env` (#2918): `${NAME:-default}` (unset or empty),
 * `${NAME-default}` (unset only), a default that holds another `${…}`, `$$`
 * for a `$`, and `${NAME}`. A `:?` that is unset is empty here: the bundle
 * job runs the real `docker compose config` over the same file and settings.
 */
function interpolate(text: string, env: Readonly<Record<string, string>>): string {
  let out = '';
  let at = 0;
  while (at < text.length) {
    const dollar = text.indexOf('$', at);
    if (dollar < 0) return out + text.slice(at);
    out += text.slice(at, dollar);
    if (text[dollar + 1] !== '{') {
      // `$$` is one `$`, and a lone `$` is itself.
      out += '$';
      at = dollar + (text[dollar + 1] === '$' ? 2 : 1);
      continue;
    }
    let depth = 0;
    let end = dollar + 1;
    for (; end < text.length; end += 1) {
      if (text[end] === '{') depth += 1;
      if (text[end] === '}' && --depth === 0) break;
    }
    const [, name = '', operator = '', rest = ''] =
      /^([A-Za-z_][A-Za-z0-9_]*)(:-|-|:\?|\?)?([\s\S]*)$/.exec(text.slice(dollar + 2, end)) ?? [];
    const value = env[name];
    if (operator === ':-')
      out += value === undefined || value === '' ? interpolate(rest, env) : value;
    else if (operator === '-') out += value ?? interpolate(rest, env);
    else out += value ?? '';
    at = end + 1;
  }
  return out;
}

/** The file as compose reads it with `.env` setting none of its networks (#2918). */
const RESOLVED = interpolate(COMPOSE, {});

/** The one value a `KEY: value` line in the file sets, or `undefined`. */
function setting(key: string, text = COMPOSE): string | undefined {
  return new RegExp(`^\\s*${key}:\\s*(\\S+)\\s*$`, 'm').exec(text)?.[1];
}

describe('deploy/home/compose.yaml — registration (#775)', () => {
  it('registers by approval when .env leaves it empty, as the instance itself does', () => {
    expect(setting('OYL_INSTANCE_REGISTRATION')).toBe('${OYL_INSTANCE_REGISTRATION:-approval}');
    const example = readFileSync(
      new URL('../deploy/home/instance.env.example', import.meta.url),
      'utf8',
    );
    // #2859: the template leaves it empty, as the guide says, and the setup page chooses.
    expect(example).toMatch(/^OYL_INSTANCE_REGISTRATION=$/m);
    const empty = readConfig({ commit: 'a'.repeat(40), registration: '' });
    expect(empty.ok && empty.config.registration).toBe('approval');
    const configured = readConfig({ commit: 'a'.repeat(40), registration: 'approval' });
    expect(configured.ok && configured.config.registration).toBe('approval');
  });
});

describe('deploy/home/compose.yaml — the admin pages about riders, and the records of sign-ins (#5122, ADR 0130 D-9)', () => {
  it.each([
    'OYL_INSTANCE_ADMIN_RIDER_PAGES',
    'OYL_INSTANCE_SIGN_IN_RECORDS',
    'OYL_INSTANCE_COUNTRY_FILE',
  ])('takes %s from .env, and its template names it, off', (name) => {
    expect(setting(name)).toBe(`\${${name}:-off}`);
    const example = readFileSync(
      new URL('../deploy/home/instance.env.example', import.meta.url),
      'utf8',
    );
    expect(example.match(new RegExp(`^${name}=.*$`, 'gm'))).toEqual([`${name}=off`]);
  });
});

/** Every fixed address a service has, one per network it is on, as compose reads them. */
const fixedAddresses = (name: string, text = RESOLVED): string[] =>
  [...service(name, text).matchAll(/ipv4_address: (\S+)/g)].map((match) => match[1] ?? '');

describe('deploy/home/compose.yaml — the rider’s address behind the tunnel', () => {
  // `${…:-cf-connecting-ip}`: Cloudflare's unless .env names the tailnet's (#2805).
  const header = /^\$\{OYL_INSTANCE_CLIENT_ADDRESS_HEADER:-(\S+)\}$/.exec(
    setting('OYL_INSTANCE_CLIENT_ADDRESS_HEADER') ?? '',
  )?.[1];
  const trusted = setting('OYL_INSTANCE_TRUSTED_PROXIES', RESOLVED);
  const tunnelAddresses = fixedAddresses('tunnel');
  const subnets = [...RESOLVED.matchAll(/- subnet: (\S+)/g)].map((match) => match[1] ?? '');

  it('names the header, and trusts exactly the addresses it gives cloudflared and tailscale, each in a subnet the file declares', () => {
    expect(header).toBe('cf-connecting-ip');
    // #2604: two networks, two addresses — Docker may answer `instance` with either.
    expect(tunnelAddresses).toHaveLength(2);
    expect(trusted?.split(',')).toEqual([...tunnelAddresses, ...fixedAddresses('tailscale')]);
    for (const address of tunnelAddresses) {
      expect(address).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
      const prefix = address.split('.').slice(0, 3).join('.');
      expect(subnets.map((subnet) => subnet.split('.').slice(0, 3).join('.'))).toContain(prefix);
    }
  });

  it('is a configuration the instance accepts, under which the tunnel’s header is believed and nobody else’s is', () => {
    const read = readConfig({
      commit: '0'.repeat(40),
      clientAddressHeader: header,
      trustedProxies: trusted,
    });
    if (!read.ok) throw new Error(read.problems.join(' '));
    const { clientAddressHeader, trustedProxies } = read.config;
    const sent = new Headers({ 'cf-connecting-ip': '203.0.113.9' });
    for (const address of tunnelAddresses) {
      expect(clientAddress(address, sent, clientAddressHeader, trustedProxies)).toBe('203.0.113.9');
      // Another container on the same network is counted as itself.
      const neighbour = address.replace(/\.\d+$/, '.3');
      expect(clientAddress(neighbour, sent, clientAddressHeader, trustedProxies)).toBe(neighbour);
    }
  });
});

/** One service's block of the file: from its name to the next line at the same indent. */
function service(name: string, text = COMPOSE): string {
  const start = text.search(new RegExp(`^  ${name}:\\s*$`, 'm'));
  if (start < 0) return '';
  const rest = text.slice(start + 1);
  const end = rest.search(/^ {2}[a-z#]|^[a-z]/m);
  return end < 0 ? rest : rest.slice(0, end);
}

describe('deploy/home/compose.yaml — the remote path is a profile (#2805, ADR 0079 D-1)', () => {
  /** A service's uncommented lines. */
  const code = (name: string): string =>
    service(name)
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');

  it('runs cloudflared only with the cloudflare profile, and tailscale only with its own', () => {
    expect(code('tunnel')).toMatch(/^ {4}profiles: \['cloudflare'\]$/m);
    expect(code('tailscale')).toMatch(/^ {4}profiles: \['tailscale'\]$/m);
  });

  it('needs no setting of either path to read the file: compose interpolates every service, profile on or not', () => {
    // A `:?` anywhere in them would stop `docker compose config` with neither profile on.
    for (const name of ['tunnel', 'tailscale']) expect(code(name), name).not.toContain(':?');
    expect(code('tunnel')).toContain('TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL_TOKEN:-}');
    expect(code('tailscale')).toContain('TS_AUTHKEY: ${TAILSCALE_AUTH_KEY:-}');
  });

  it('is read by the server, under the key readConfig takes', () => {
    const serve = readFileSync(new URL('./serve.ts', import.meta.url), 'utf8');
    expect(serve).toContain('  remotePath: process.env.OYL_INSTANCE_REMOTE_PATH,\n');
  });

  it('keeps the tunnel as it was when its profile is on: the same image, command and addresses', () => {
    const command = (text: string): string[] =>
      [
        ...(/^ {4}command:\n((?: {6}- .*\n)+)/m.exec(text)?.[1]?.matchAll(/^ {6}- (.*)$/gm) ?? []),
      ].map((match) => match[1] ?? '');
    expect(command(code('tunnel'))).toEqual([
      'tunnel',
      '--no-autoupdate',
      '--metrics',
      '${OYL_TUNNEL_METRICS_PREFIX:-172.30.88}.10:20241',
      'run',
    ]);
    // #2918: with .env naming no network, compose reads the addresses it always had.
    expect(command(service('tunnel', RESOLVED))).toEqual([
      'tunnel',
      '--no-autoupdate',
      '--metrics',
      '172.30.88.10:20241',
      'run',
    ]);
    expect(fixedAddresses('tunnel')).toEqual(['172.30.87.10', '172.30.88.10']);
  });

  it('runs cloudflared 2026.5.0 or later, which offers X25519MLKEM768 to the edge by default (#3915)', () => {
    const [year = 0, month = 0] = (
      /image: cloudflare\/cloudflared:(\d+)\.(\d+)\.\d+@/.exec(code('tunnel')) ?? []
    )
      .slice(1)
      .map(Number);
    expect(year > 2026 || (year === 2026 && month >= 5), `${String(year)}.${String(month)}`).toBe(
      true,
    );
  });
});

describe('deploy/home/compose.yaml — the tailscale service (#2805, ADR 0079 D-2, D-3)', () => {
  const tailscale = service('tailscale');
  const lines = tailscale
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
  const serveFile = (path: string): unknown =>
    JSON.parse(
      readFileSync(new URL(`../deploy/home/tailscale/serve-${path}.json`, import.meta.url), 'utf8'),
    );

  it('is pinned by digest, publishes and exposes nothing, and is on the project network alone', () => {
    expect(lines).toMatch(/image: tailscale\/tailscale:v[0-9.]+@sha256:[0-9a-f]{64}/);
    expect(lines).not.toMatch(/^\s*(ports|expose|network_mode|cap_add|devices|privileged):/m);
    expect(lines).not.toContain('tunnel_metrics');
    expect(lines).toMatch(/TS_USERSPACE: 'true'/);
    const [address, ...more] = fixedAddresses('tailscale');
    expect(more).toEqual([]);
    expect(address).toMatch(/^172\.30\.87\.\d+$/);
    expect(fixedAddresses('tunnel')).not.toContain(address);
  });

  it('runs Tailscale 1.106 or later, whose WireGuard handshake includes ML-KEM-768 (#3914)', () => {
    const [major = 0, minor = 0] = (
      /image: tailscale\/tailscale:v(\d+)\.(\d+)\.\d+@/.exec(lines) ?? []
    )
      .slice(1)
      .map(Number);
    expect(major > 1 || (major === 1 && minor >= 106), `v${String(major)}.${String(minor)}`).toBe(
      true,
    );
  });

  it('is a proxy whose connections the admin pages’ loopback listener closes unread (ADR 0069 D-5)', () => {
    // instance.ts passes config.trustedProxies to the loopback listener as `refusePeers`.
    const read = readConfig({
      commit: '0'.repeat(40),
      clientAddressHeader: 'x-forwarded-for',
      trustedProxies: setting('OYL_INSTANCE_TRUSTED_PROXIES', RESOLVED),
      remotePath: 'tailnet',
    });
    if (!read.ok) throw new Error(read.problems.join(' '));
    expect(read.config.trustedProxies).toContain(fixedAddresses('tailscale')[0]);
  });

  it('serves the configuration OYL_INSTANCE_REMOTE_PATH names, from a directory mounted read-only', () => {
    expect(lines).toContain(
      'TS_SERVE_CONFIG: /config/serve-${OYL_INSTANCE_REMOTE_PATH:-unset}.json',
    );
    expect(lines).toMatch(/^ {6}- \.\/tailscale:\/config:ro$/m);
    expect(COMPOSE).toMatch(/OYL_INSTANCE_REMOTE_PATH: \$\{OYL_INSTANCE_REMOTE_PATH:-\}$/m);
  });

  it.each([
    ['tailnet', false],
    ['funnel', true],
  ] as const)(
    'serve-%s.json answers HTTPS on 443 alone, proxies to the public listener alone, and Funnel is %s',
    (path, funnel) => {
      expect(serveFile(path)).toStrictEqual({
        TCP: { '443': { HTTPS: true } },
        Web: {
          '${TS_CERT_DOMAIN}:443': {
            Handlers: { '/': { Proxy: `http://instance:${String(DEFAULT_PORT)}` } },
          },
        },
        AllowFunnel: { '${TS_CERT_DOMAIN}:443': funnel },
      });
    },
  );

  it('starts from a template whose remote path, header and origin the instance accepts together', () => {
    const env = readFileSync(
      new URL('../deploy/home/instance.env.example', import.meta.url),
      'utf8',
    );
    const value = (key: string): string | undefined =>
      new RegExp(`^${key}=(.*)$`, 'm').exec(env)?.[1];
    expect(value('COMPOSE_PROFILES')).toBe('tailscale');
    const read = readConfig({
      commit: '0'.repeat(40),
      remotePath: value('OYL_INSTANCE_REMOTE_PATH'),
      clientAddressHeader: value('OYL_INSTANCE_CLIENT_ADDRESS_HEADER'),
    });
    expect(read.ok && read.config.remotePath).toBe('tailnet');
    expect(value('OYL_INSTANCE_ORIGIN')).toMatch(/^https:\/\/onyourleft\.[a-z0-9-]+\.ts\.net$/);
    // One line each: compose and deploy.sh read the last, and a second would hide the first.
    for (const key of ['COMPOSE_PROFILES', 'OYL_INSTANCE_REMOTE_PATH', 'OYL_INSTANCE_ORIGIN']) {
      expect(env.match(new RegExp(`^${key}=`, 'gm')), key).toHaveLength(1);
    }
  });

  it('has no serve configuration for the cloudflare path, so the two never serve one instance', () => {
    expect(() => serveFile('cloudflare')).toThrow(/ENOENT/);
  });

  it('under the tailnet path, believes the address serve writes from it alone, and never as loopback', () => {
    const read = readConfig({
      commit: '0'.repeat(40),
      clientAddressHeader: REMOTE_PATH_ADDRESS_HEADER.tailnet,
      trustedProxies: setting('OYL_INSTANCE_TRUSTED_PROXIES', RESOLVED),
      remotePath: 'tailnet',
    });
    if (!read.ok) throw new Error(read.problems.join(' '));
    const { clientAddressHeader, trustedProxies } = read.config;
    const proxy = fixedAddresses('tailscale')[0] ?? '';
    // What serve sent for a rider at 100.64.0.1, measured: it replaces a copy the client sent.
    const sent = new Headers({ 'x-forwarded-for': '100.64.0.1' });
    const rider = clientAddress(proxy, sent, clientAddressHeader, trustedProxies);
    expect(rider).toBe('100.64.0.1');
    // A tailnet address is a rider's, never the server machine's (ADR 0046, 2026-10-07).
    expect(isLoopbackAddress(rider ?? '')).toBe(false);
    const neighbour = proxy.replace(/\.\d+$/, '.3');
    expect(clientAddress(neighbour, sent, clientAddressHeader, trustedProxies)).toBe(neighbour);
  });
});

describe('deploy/home/compose.yaml — the embedding model (#835, ADR 0040 D-6)', () => {
  const ollama = service('ollama');

  it('runs Ollama only with the history or the analysis profile, pinned by digest', () => {
    expect(ollama).toMatch(/profiles: \['history', 'analysis'\]/);
    expect(ollama).toMatch(/image: ollama\/ollama:[0-9.]+@sha256:[0-9a-f]{64}/);
  });

  it('publishes no port for it, and exposes none: its API has no authentication', () => {
    expect(ollama).not.toBe('');
    // Every uncommented line of the service, so a comment naming ports is not a finding.
    const lines = ollama.split('\n').filter((line) => !/^\s*#/.test(line));
    expect(lines.join('\n')).not.toMatch(/^\s*(ports|expose|network_mode):/m);
    // And no service in the file publishes one but the instance, once: the
    // admin pages' loopback listener (#2643), the debugging line aside.
    const published = COMPOSE.split('\n').filter((line) => /^\s*ports:/.test(line));
    expect(published).toStrictEqual(['    ports:']);
    expect(service('instance')).toContain('\n    ports:\n');
  });

  it('is reached by a service name the instance accepts as local', () => {
    const settings = readHistorySettings({ embeddingUrl: 'http://ollama:11434' });
    expect(settings.kind).toBe('on');
    expect(COMPOSE).toMatch(/OYL_INSTANCE_EMBEDDING_URL: \$\{OYL_INSTANCE_EMBEDDING_URL:-\}/);
  });

  it('names no embedding model under a non-OSI licence (ADR 0040 D-5)', () => {
    const env = readFileSync(
      new URL('../deploy/home/instance.env.example', import.meta.url),
      'utf8',
    );
    for (const text of [COMPOSE, env]) expect(text).not.toMatch(/gemma/i);
  });
});

describe('deploy/home/compose.yaml — the routing engine (#2008)', () => {
  const build = service('routing-build');
  const engine = service('routing');
  /** A service's uncommented lines. */
  const code = (text: string): string =>
    text
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');

  it('builds and runs Valhalla each behind its own profile, one image pinned by digest', () => {
    expect(build).toMatch(/profiles: \['routing-build'\]/);
    expect(engine).toMatch(/profiles: \['routing'\]/);
    expect(build).toMatch(
      /image: &valhalla-image ghcr\.io\/valhalla\/valhalla:3\.9\.1@sha256:[0-9a-f]{64}$/m,
    );
    expect(engine).toMatch(/image: \*valhalla-image$/m);
  });

  it('publishes no port for it, and exposes none: its API has no authentication', () => {
    for (const text of [build, engine]) {
      expect(text).not.toBe('');
      expect(code(text)).not.toMatch(/^\s*(ports|expose|network_mode):/m);
    }
  });

  it('builds with heights, prints what it measures, and serves the graph it built read-only', () => {
    expect(build).toContain('valhalla_build_elevation --from-tiles');
    // Tiles are built again once the heights are there, so edges carry grades.
    expect(build.indexOf('step tiles-with-heights')).toBeGreaterThan(
      build.indexOf('step elevation'),
    );
    for (const said of ['peak memory', 'disk', 'done in']) expect(build).toContain(said);
    expect(build).toContain('- ${OYL_ROUTING_PBF:-/dev/null}:/input/extract.osm.pbf:ro');
    expect(engine).toContain("command: ['valhalla_service', '/data/graph/valhalla.json',");
    expect(engine).toContain('- routing:/data:ro');
  });

  it('is reached by a service name the instance accepts as local, set from .env', () => {
    expect(readRoutingSettings({ routingUrl: 'http://routing:8002' }).kind).toBe('on');
    expect(COMPOSE).toMatch(/OYL_INSTANCE_ROUTING_URL: \$\{OYL_INSTANCE_ROUTING_URL:-\}$/m);
    const env = readFileSync(
      new URL('../deploy/home/instance.env.example', import.meta.url),
      'utf8',
    );
    for (const name of ['OYL_INSTANCE_ROUTING_URL', 'OYL_ROUTING_PBF', 'OYL_ROUTING_THREADS']) {
      expect(env).toMatch(new RegExp(`^${name}=$`, 'm'));
    }
  });
});

describe('deploy/home/compose.yaml — the analysis model (#1096, ADR 0046 D-9)', () => {
  it('is reached by a service name the instance accepts as local, at its OpenAI-compatible path', () => {
    const settings = readAnalysisModelSettings({
      analysisModelUrl: 'http://ollama:11434/v1',
      analysisModel: 'any',
    });
    expect(settings.kind).toBe('on');
    expect(COMPOSE).toMatch(
      /OYL_INSTANCE_ANALYSIS_MODEL_URL: \$\{OYL_INSTANCE_ANALYSIS_MODEL_URL:-\}/,
    );
  });

  it('names no model: the setting defaults to nothing, in the file and its template (ADR 0031 D-4)', () => {
    expect(COMPOSE).toMatch(/OYL_INSTANCE_ANALYSIS_MODEL: \$\{OYL_INSTANCE_ANALYSIS_MODEL:-\}$/m);
    const env = readFileSync(
      new URL('../deploy/home/instance.env.example', import.meta.url),
      'utf8',
    );
    expect(env).toMatch(/^OYL_INSTANCE_ANALYSIS_MODEL=$/m);
  });

  it('passes the picture model through, and names none (#1106)', () => {
    expect(COMPOSE).toMatch(/OYL_INSTANCE_PICTURE_MODEL: \$\{OYL_INSTANCE_PICTURE_MODEL:-\}$/m);
    const env = readFileSync(
      new URL('../deploy/home/instance.env.example', import.meta.url),
      'utf8',
    );
    expect(env).toMatch(/^OYL_INSTANCE_PICTURE_MODEL=$/m);
  });
});

/**
 * #807's Windows run: `OYL_INSTANCE_PING_INTERVAL_MS=0` in `.env`, as the guide's
 * idle probe says, reached nothing — compose never passed it on, and the probe
 * measured a socket the instance was still pinging. The list is DERIVED from
 * what `serve.ts` reads, so a setting added there and forgotten here is red.
 */
describe('deploy/home/compose.yaml — every setting the server reads reaches it (#807)', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
  const serverReads = new Set(
    [...read('./serve.ts').matchAll(/process\.env\.(OYL_INSTANCE_[A-Z_]+)/g)].map((m) => m[1]),
  );
  // The image sets these itself (its `ENV`): where the data is, and the commit it was built from.
  const imageSets = new Set(
    [...read('../Dockerfile').matchAll(/\b(OYL_INSTANCE_[A-Z_]+)=/g)].map((m) => m[1]),
  );
  // `\r?`: a Windows checkout (core.autocrlf) reads this file with CRLF.
  const instance = /^ {2}instance:\r?\n([\s\S]*?)^ {2}\w/m.exec(COMPOSE)?.[1] ?? '';

  it('reads the lists it compares from the files themselves', () => {
    expect(serverReads.size).toBeGreaterThan(10);
    expect(imageSets).toContain('OYL_INSTANCE_DATABASE');
    expect(instance).toContain('environment:');
  });

  /** Read by the server, and deliberately not passed here: the project's hosted instance's only. */
  const hostedOnly = new Set(['OYL_INSTANCE_HOSTED']);

  it.each(
    [...serverReads].filter(
      (name) => name !== undefined && !imageSets.has(name) && !hostedOnly.has(name),
    ),
  )('passes %s from .env to the instance', (name) => {
    expect(instance).toMatch(new RegExp(`^ {6}${name}: `, 'm'));
  });

  it('never passes the hosted declaration, so Share mode here is a refusal to start (ADR 0105 D-6.7, the Fable review of #3979)', () => {
    expect(serverReads).toContain('OYL_INSTANCE_HOSTED');
    expect(instance).not.toMatch(/^ {6}OYL_INSTANCE_HOSTED: /m);
    expect(instance).toMatch(/^ {6}OYL_INSTANCE_SHARED_MODEL: \$\{OYL_INSTANCE_SHARED_MODEL:-\}$/m);
  });

  it('serves neither the project’s documents nor its Consumer Health Data page: both off, not from .env (#4006, #4052)', () => {
    expect(instance).toMatch(/^ {6}OYL_INSTANCE_PROJECT_DOCUMENTS: 'off'\r?$/m);
    expect(instance).toMatch(/^ {6}OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE: 'off'\r?$/m);
  });

  it('never says the off-box copy is made elsewhere: its backup service makes it, so one missing is warned of (#5117)', () => {
    expect(instance).toMatch(/^ {6}OYL_INSTANCE_OFFBOX_SEPARATE: 'off'\r?$/m);
    expect(service('backup')).toMatch(/- --copy-to\s+- \/offbox/);
  });
});

describe('deploy/home/compose.yaml — the tunnel’s readiness (#2604)', () => {
  const tunnel = service('tunnel', RESOLVED);
  const env = readFileSync(new URL('../deploy/home/instance.env.example', import.meta.url), 'utf8');
  /** The top-level `networks:` block. */
  const networks = /^networks:\n([\s\S]*?)(?=^\S)/m.exec(RESOLVED)?.[1] ?? '';
  /**
   * Every service a compose file declares, read from it, so a new one is held
   * too. The block ends at the next top-level key, not at any column-0 line,
   * so a `# comment` at column 0 inside it does not cut it short.
   */
  const serviceNames = (text: string): string[] => {
    const services = /^services:\n([\s\S]*?)(?=^[a-z])/m.exec(text)?.[1] ?? '';
    return [...services.matchAll(/^ {2}([a-z][a-z0-9_-]*):\s*$/gm)].map((match) => match[1] ?? '');
  };
  const SERVICES = serviceNames(COMPOSE);

  it('reads every service even past a column-0 comment inside `services:`', () => {
    const commented = COMPOSE.replace(/^ {2}tunnel:$/m, '# a column-0 comment\n  tunnel:');
    expect(commented).not.toBe(COMPOSE);
    expect(serviceNames(commented)).toEqual(SERVICES);
  });

  it('binds cloudflared’s metrics to its address on an internal network only it and the instance join', () => {
    const bound = /^ {6}- --metrics\n {6}- (\d+\.\d+\.\d+\.\d+):(\d+)$/m.exec(tunnel);
    expect(bound).not.toBeNull();
    const [, address = '', port = ''] = bound ?? [];
    // Not 0.0.0.0, which is every network the tunnel is on.
    expect(address).not.toBe('0.0.0.0');
    expect(tunnel).toMatch(
      new RegExp(`tunnel_metrics:\\s*\\n\\s*ipv4_address: ${address.replaceAll('.', '\\.')}`),
    );
    // Internal: no route out of it, and a subnet the address is in.
    const metrics =
      /^ {2}tunnel_metrics:\n([\s\S]*?)(?=^ {2}\S|$(?![\s\S]))/m.exec(networks)?.[1] ?? '';
    expect(metrics).toMatch(/^\s*internal: true$/m);
    const subnet = /subnet: (\d+\.\d+\.\d+)\.0\/24/.exec(metrics)?.[1];
    expect(address.split('.').slice(0, 3).join('.')).toBe(subnet);
    // Exactly the instance and the tunnel are on it, of every service in the file.
    expect(SERVICES).toEqual(
      expect.arrayContaining(['migrate', 'instance', 'tunnel', 'tailscale', 'ollama', 'backup']),
    );
    expect(SERVICES.filter((name) => service(name).includes('tunnel_metrics'))).toEqual([
      'instance',
      'tunnel',
    ]);
    // No port for it, and the template asks that address, which the instance accepts.
    const lines = tunnel.split('\n').filter((line) => !/^\s*#/.test(line));
    expect(lines.join('\n')).not.toMatch(/^\s*(ports|expose|network_mode):/m);
    // #2918: compose asks that address unless .env names one, and the template names none, so
    // it follows the metrics network's prefix. Set empty in .env, nothing is asked.
    const url = setting('OYL_INSTANCE_TUNNEL_READY_URL', RESOLVED);
    expect(url).toBe(`http://${address}:${port}/ready`);
    const read = readServerConfig({ tunnelReadyUrl: url }, 1);
    expect(read.ok && read.config.tunnelReadyUrl?.hostname).toBe(address);
    expect(env).not.toMatch(/^OYL_INSTANCE_TUNNEL_READY_URL=/m);
    expect(env).toMatch(/^# OYL_INSTANCE_TUNNEL_READY_URL=$/m);
    const off = interpolate(COMPOSE, { OYL_INSTANCE_TUNNEL_READY_URL: '' });
    expect(off).toMatch(/^ {6}OYL_INSTANCE_TUNNEL_READY_URL: $/m);
    const named = interpolate(COMPOSE, {
      OYL_INSTANCE_TUNNEL_READY_URL: 'http://10.1.2.3:1/ready',
    });
    expect(setting('OYL_INSTANCE_TUNNEL_READY_URL', named)).toBe('http://10.1.2.3:1/ready');
  });
});

describe('deploy/home/compose.yaml — the networks are .env settings, so an update keeps a change (#2918)', () => {
  const env = readFileSync(new URL('../deploy/home/instance.env.example', import.meta.url), 'utf8');
  const MOVED_ENV = { OYL_NETWORK_PREFIX: '10.77.1', OYL_TUNNEL_METRICS_PREFIX: '10.77.2' };
  const moved = interpolate(COMPOSE, MOVED_ENV);
  /** The file's lines that are not comments, as compose reads them. */
  const code = (text: string): string =>
    text
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');

  it('has today’s subnets and addresses when .env names none', () => {
    expect([...RESOLVED.matchAll(/- subnet: (\S+)/g)].map((match) => match[1])).toEqual([
      '172.30.87.0/24',
      '172.30.88.0/24',
    ]);
    expect(fixedAddresses('tunnel')).toEqual(['172.30.87.10', '172.30.88.10']);
    expect(fixedAddresses('tailscale')).toEqual(['172.30.87.11']);
    expect(setting('OYL_INSTANCE_TRUSTED_PROXIES', RESOLVED)).toBe(
      '172.30.87.10,172.30.88.10,172.30.87.11',
    );
    // Empty in .env, as the template ships them, is the same as unset.
    expect(interpolate(COMPOSE, { OYL_NETWORK_PREFIX: '', OYL_TUNNEL_METRICS_PREFIX: '' })).toBe(
      RESOLVED,
    );
  });

  it('moves every dependent address with the two settings, and leaves none behind', () => {
    expect([...moved.matchAll(/- subnet: (\S+)/g)].map((match) => match[1])).toEqual([
      '10.77.1.0/24',
      '10.77.2.0/24',
    ]);
    expect(fixedAddresses('tunnel', moved)).toEqual(['10.77.1.10', '10.77.2.10']);
    expect(fixedAddresses('tailscale', moved)).toEqual(['10.77.1.11']);
    expect(setting('OYL_INSTANCE_TRUSTED_PROXIES', moved)).toBe('10.77.1.10,10.77.2.10,10.77.1.11');
    expect(service('tunnel', moved)).toMatch(/^ {6}- --metrics\n {6}- 10\.77\.2\.10:20241$/m);
    expect(setting('OYL_INSTANCE_TUNNEL_READY_URL', moved)).toBe('http://10.77.2.10:20241/ready');
    // Nothing that is not a comment still names the old networks: no address was left literal.
    expect(code(moved)).not.toContain('172.30.');
    // The instance accepts what it is given, and believes the moved proxies alone.
    const read = readConfig({
      commit: '0'.repeat(40),
      clientAddressHeader: 'cf-connecting-ip',
      trustedProxies: setting('OYL_INSTANCE_TRUSTED_PROXIES', moved),
    });
    if (!read.ok) throw new Error(read.problems.join(' '));
    const sent = new Headers({ 'cf-connecting-ip': '203.0.113.9' });
    for (const proxy of ['10.77.1.10', '10.77.2.10', '10.77.1.11']) {
      expect(
        clientAddress(proxy, sent, read.config.clientAddressHeader, read.config.trustedProxies),
      ).toBe('203.0.113.9');
    }
    expect(
      clientAddress(
        '172.30.87.10',
        sent,
        read.config.clientAddressHeader,
        read.config.trustedProxies,
      ),
    ).toBe('172.30.87.10');
  });

  it('names both settings once, empty, in the template and in .env.example', () => {
    const repository = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8');
    for (const key of Object.keys(MOVED_ENV)) {
      expect(env.match(new RegExp(`^${key}=$`, 'gm')), key).toHaveLength(1);
      expect(repository.match(new RegExp(`^${key}=$`, 'gm')), key).toHaveLength(1);
    }
  });
});

describe('deploy/home/compose.yaml — the backup service (#2606)', () => {
  /** The backup service's `command:` list, one item per argument, as compose resolves it. */
  const command = (text: string): string[] => {
    const block = /^ {4}command:\n((?: {6}- .*\n)+)/m.exec(service('backup', text))?.[1] ?? '';
    return [...block.matchAll(/^ {6}- (.*)$/gm)].map((match) => match[1] ?? '');
  };

  it('runs backup-loop with today’s keep, off-box copy and interval, in exec form (#3776)', () => {
    expect(command(RESOLVED)).toEqual([
      'node',
      'src/operator/cli.ts',
      'backup-loop',
      '/backups',
      '--keep',
      '14',
      '--copy-to',
      '/offbox',
      '--interval',
      '21600',
    ]);
  });

  it('takes the keep and the interval from .env, as compose fills them in', () => {
    const env = { OYL_BACKUP_KEEP: '7', OYL_BACKUP_INTERVAL_SECONDS: '3600' };
    const resolved = command(interpolate(COMPOSE, env));
    expect(resolved.slice(4, 6)).toEqual(['--keep', '7']);
    expect(resolved.slice(-2)).toEqual(['--interval', '3600']);
  });

  it('asks for the very word this checkout’s run.ts answers to', () => {
    const run = readFileSync(new URL('./operator/run.ts', import.meta.url), 'utf8');
    expect(command(COMPOSE)[2]).toBe('backup-loop');
    expect(run).toContain("case 'backup-loop':");
  });

  it('is the only service that mounts the backup folders: the instance, which holds the secret key, does not', () => {
    const block = /^services:\n([\s\S]*?)(?=^[a-z])/m.exec(COMPOSE)?.[1] ?? '';
    const services = [...block.matchAll(/^ {2}([a-z][a-z0-9_-]*):\s*$/gm)].map(
      (match) => match[1] ?? '',
    );
    expect(services).toContain('instance');
    for (const folder of ['OYL_BACKUP_DIR', 'OYL_OFFBOX_DIR']) {
      expect(services.filter((name) => service(name).includes(folder))).toEqual(['backup']);
    }
  });
});

/**
 * #3776: the instance image is to run on a Docker Hardened Image, which has
 * no shell. A service that starts one in it would start on today's image and
 * fail on that one, so every deploy's compose file is read here, every
 * service that uses the instance image, and every `entrypoint:` and
 * `command:` it sets.
 */
describe('deploy/*/compose.yaml — nothing starts a shell in the instance image (#3776)', () => {
  const deploy = new URL('../deploy/', import.meta.url);
  const files = readdirSync(deploy, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(new URL(`${entry.name}/compose.yaml`, deploy)),
    )
    .map((entry) => `${entry.name}/compose.yaml`);
  /** Every service in `text` that uses the instance image, by the anchor or by the variable. */
  const instanceServices = (text: string): string[] => {
    const block = /^services:\n([\s\S]*?)(?=^[a-z])/m.exec(text)?.[1] ?? '';
    return [...block.matchAll(/^ {2}([a-z][a-z0-9_-]*):\s*$/gm)]
      .map((match) => match[1] ?? '')
      .filter((name) =>
        /^ {4}(<<: \*instance-image|image: \$\{OYL_INSTANCE_IMAGE)/m.test(service(name, text)),
      );
  };
  /**
   * The first word of each `entrypoint:` and `command:` a service sets, in the
   * order they appear: flow (`['sh', '-c']`), block (`- sh` on the next line)
   * or a plain string (`sh -c …`).
   */
  const starts = (body: string): string[] =>
    [...body.matchAll(/^ {4}(?:entrypoint|command):(.*)\n(?: {6}- (.*))?/gm)].map((match) => {
      const rest = (match[1] ?? '').trim();
      const first = rest === '' ? (match[2] ?? '') : rest.replace(/^\[\s*/, '');
      return /^['"]?([^'",\s\]]*)/.exec(first)?.[1] ?? '';
    });
  const SHELL = /^(\/(usr\/)?bin\/)?(sh|bash|ash|dash|zsh)$/;

  it('reads at least the home deploy’s file, and in it the three services on the image', () => {
    expect(files).toContain('home/compose.yaml');
    expect(instanceServices(COMPOSE)).toEqual(['migrate', 'instance', 'backup']);
  });

  it.each(files)('%s: every service on the instance image starts node, never a shell', (file) => {
    const text = readFileSync(new URL(file, deploy), 'utf8');
    for (const name of instanceServices(text)) {
      for (const word of starts(service(name, text))) {
        expect(word, name).toBe('node');
      }
    }
  });

  it.each([
    ["    entrypoint: ['sh', '-c']\n    command:\n      - echo hi\n", 'sh'],
    ['    entrypoint: ["/bin/bash", "-c"]\n', '/bin/bash'],
    ['    command: sh -c "node src/main.ts"\n', 'sh'],
    ['    command:\n      - /bin/sh\n      - -c\n', '/bin/sh'],
  ])('finds the shell in %j', (lines, word) => {
    const text = COMPOSE.replace(/^( {2}backup:\n {4}<<: \*instance-image\n)/m, `$1${lines}`);
    expect(text).not.toBe(COMPOSE);
    expect(starts(service('backup', text))[0]).toBe(word);
    expect(word).toMatch(SHELL);
  });
});

describe('deploy/home/compose.yaml — the admin pages’ loopback listener (#2643, ADR 0069 D-5)', () => {
  /** Every uncommented line of the instance's service. */
  const lines = (): string[] =>
    service('instance')
      .split('\n')
      .filter((line) => !/^\s*#/.test(line));

  it('publishes it on the host’s loopback only, the same port on both sides, and nothing else', () => {
    const at = lines().indexOf('    ports:');
    expect(at).toBeGreaterThan(-1);
    const published = lines()
      .slice(at + 1)
      .filter((line) => /^ {6}- /.test(line));
    expect(published).toEqual([
      "      - '127.0.0.1:${OYL_INSTANCE_ADMIN_LOOPBACK_PORT:-8788}:${OYL_INSTANCE_ADMIN_LOOPBACK_PORT:-8788}'",
    ]);
    // Never every interface, and never the main port.
    expect(lines().join('\n')).not.toMatch(/0\.0\.0\.0|\[::\]|:8787:/);
  });

  it('listens on 8788 unless .env says otherwise, the published port, and passes the tunnel sign-in allowlist through empty (#2784)', () => {
    // ADR 0080 D-1: the first-run setup is served there on a fresh install, with no .env edit.
    expect(setting('OYL_INSTANCE_ADMIN_LOOPBACK_PORT')).toBe(
      '${OYL_INSTANCE_ADMIN_LOOPBACK_PORT:-8788}',
    );
    expect(setting('OYL_INSTANCE_ADMIN_ADDRESSES')).toBe('${OYL_INSTANCE_ADMIN_ADDRESSES:-}');
    const example = readFileSync(
      new URL('../deploy/home/instance.env.example', import.meta.url),
      'utf8',
    );
    expect(example).toMatch(/^OYL_INSTANCE_ADMIN_LOOPBACK_PORT=$/m);
    expect(example).toMatch(/^OYL_INSTANCE_ADMIN_ADDRESSES=$/m);
  });

  it('is a configuration the instance accepts with the admin pages on, and off (#2784)', () => {
    const on = readServerConfig({ adminPages: 'on', adminLoopbackPort: '8788' }, 1);
    expect(on.ok && on.config.adminLoopbackPort).toBe(8788);
    // The compose file's own default, admin pages off: the setup wizard's listener.
    const off = readServerConfig({ adminPages: 'off', adminLoopbackPort: '8788' }, 1);
    expect(off.ok && off.config.adminLoopbackPort).toBe(8788);
    expect(off.ok && off.config.adminPages).toBe(false);
  });
});

describe('deploy/home/compose.yaml — the secrets folder (#2781, ADR 0080 D-4)', () => {
  const block = /^services:\n([\s\S]*?)(?=^[a-z])/m.exec(COMPOSE)?.[1] ?? '';
  const services = [...block.matchAll(/^ {2}([a-z][a-z0-9_-]*):\s*$/gm)].map(
    (match) => match[1] ?? '',
  );
  /** A service's lines that are not comments. */
  const lines = (name: string): string[] =>
    service(name)
      .split('\n')
      .filter((line) => !/^\s*#/.test(line));

  it('mounts ./secrets into the instance alone, writable, where OYL_INSTANCE_SECRETS_DIR names it', () => {
    const mounting = services.filter((name) =>
      lines(name).some((line) => line.includes('./secrets')),
    );
    expect(mounting).toEqual(['instance']);
    const mount = lines('instance').find((line) => line.includes('./secrets')) ?? '';
    expect(mount.trim()).toBe('- ./secrets:/run/secrets/onyourleft');
    expect(setting('OYL_INSTANCE_SECRETS_DIR')).toBe('/run/secrets/onyourleft');
  });

  it('names a folder outside the data volume the backups copy', () => {
    expect(lines('instance').map((line) => line.trim())).toContain('- data:/data');
    expect(setting('OYL_INSTANCE_SECRETS_DIR')?.startsWith('/data')).toBe(false);
    const image = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
    expect(image).toMatch(/OYL_INSTANCE_DATABASE=\/data\//);
  });
});

/**
 * #2857: the template shipped the project's own contact address, the release
 * bundle copied it, and every new server's `/legal` page told its riders, and
 * anybody with a complaint, to write to the maintainer. The address is the
 * operator's own or there is none: the template names nobody, and compose
 * starts nothing until `.env` names somebody.
 */
describe('deploy/home — the contact address is the operator’s own (#2857)', () => {
  const file = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
  const template = file('../deploy/home/instance.env.example');

  it('starts nothing until .env names a contact address: compose requires the line, once, in the instance', () => {
    const lines = COMPOSE.match(/^.*\bOYL_INSTANCE_CONTACT_EMAIL:.*$/gm) ?? [];
    expect(lines).toHaveLength(1);
    expect(service('instance')).toContain(lines[0]);
    // `:?` refuses an unset line and an empty one alike. A `$` or a brace in
    // the message would end the interpolation before the sentence did.
    const message =
      /^ {6}OYL_INSTANCE_CONTACT_EMAIL: \$\{OYL_INSTANCE_CONTACT_EMAIL:\?([^${}]+)\}$/.exec(
        lines[0] ?? '',
      )?.[1];
    expect(message).toContain('set OYL_INSTANCE_CONTACT_EMAIL in .env');
    // A plain YAML scalar ends at a colon followed by a space.
    expect(message).not.toMatch(/: /);
  });

  it('offers the line in the template once, and empty: it names nobody to write to', () => {
    expect(template.match(/^OYL_INSTANCE_CONTACT_EMAIL=.*$/gm)).toEqual([
      'OYL_INSTANCE_CONTACT_EMAIL=',
    ]);
  });

  it.each([
    '../deploy/home/instance.env.example',
    '../deploy/home/compose.yaml',
    '../deploy/home/deploy.sh',
    '../../../.env.example',
  ])('names no address at the project’s own domain in %s, a setting or a comment', (path) => {
    expect(file(path)).not.toMatch(/[a-z0-9._%+-]+@([a-z0-9-]+\.)*openzigs\.[a-z]/i);
  });
});

describe('deploy/home/compose.yaml — hardening of the instance image’s services (#4112)', () => {
  /** Every service in the file, by name. */
  const block = /^services:\n([\s\S]*?)(?=^[a-z])/m.exec(COMPOSE)?.[1] ?? '';
  const names = [...block.matchAll(/^ {2}([a-z][a-z0-9_-]*):\s*$/gm)].map(
    (match) => match[1] ?? '',
  );
  /** The services that run the instance image, read from the file rather than listed here. */
  const onImage = names.filter((name) => /^ {4}<<: \*instance-image$/m.test(service(name)));

  it('finds the instance image’s services: migrate, the instance and backup', () => {
    expect(onImage).toEqual(['migrate', 'instance', 'backup']);
  });

  it('drops every capability and forbids gaining a privilege on each, as the VPS compose does', () => {
    for (const name of onImage) {
      expect(setting('cap_drop', service(name)), name).toBe('[ALL]');
      expect(service(name), name).toMatch(/^ {4}security_opt:\n {6}- no-new-privileges:true$/m);
    }
  });

  it('adds no capability back and runs nothing privileged, anywhere in the file', () => {
    const code = COMPOSE.split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');
    expect(code).not.toMatch(/^\s*(cap_add|privileged):/m);
  });
});
