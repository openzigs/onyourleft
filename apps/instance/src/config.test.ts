// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  readAnalysisModelSettings,
  readConfig,
  readPictureModelSettings,
  readHistorySettings,
  readRoutingSettings,
} from './config.ts';
import { NO_LEGAL_SETTINGS } from './legal.ts';

const COMMIT = 'fedcba9876543210fedcba9876543210fedcba98';

describe('readConfig', () => {
  it('builds the source URL from the commit, on this repository', () => {
    const result = readConfig({ commit: COMMIT });
    expect(result).toEqual({
      ok: true,
      config: {
        host: DEFAULT_HOST,
        port: DEFAULT_PORT,
        commit: COMMIT,
        sourceUrl: `https://github.com/openzigs/onyourleft/tree/${COMMIT}`,
        bodyLimitBytes: 1024 * 1024,
        registration: 'approval',
        usernames: 'off',
        tlsEndsOnBox: false,
        moderators: {},
        publicRooms: { minimumAccountDays: 7, minimumCompletedRides: 3 },
        clientAddressHeader: null,
        trustedProxies: [],
        remotePath: null,
        history: {
          kind: 'off',
          code: 'not-set',
          reason: 'OYL_INSTANCE_EMBEDDING_URL is not set, so no embedding model is configured.',
        },
        analysis: {
          kind: 'off',
          code: 'not-set',
          reason: 'OYL_INSTANCE_ANALYSIS_MODEL_URL is not set, so no analysis model is configured.',
        },
        analysisEnv: {
          analysisModelUrl: undefined,
          analysisModel: undefined,
          analysisModelReasoningTokens: undefined,
        },
        pictures: {
          kind: 'off',
          code: 'not-set',
          reason: 'OYL_INSTANCE_PICTURE_MODEL is not set, so no local model takes pictures.',
        },
        routing: {
          kind: 'off',
          code: 'not-set',
          reason: 'OYL_INSTANCE_ROUTING_URL is not set, so no routing engine is configured.',
        },
        name: null,
        legal: NO_LEGAL_SETTINGS,
        terms: null,
        projectDocuments: false,
        consumerHealthDataPage: false,
        securityTxt: null,
      },
    });
  });

  it('refuses to start knowing neither the commit nor the source (AGPL-3.0 §13)', () => {
    const result = readConfig({});
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.problems.join(' ')).toContain('OYL_INSTANCE_COMMIT');
  });

  it('prefers an operator’s own source URL, and requires it to be https', () => {
    const ours = readConfig({ commit: COMMIT, sourceUrl: 'https://example.org/fork' });
    expect(ours.ok && ours.config.sourceUrl).toBe('https://example.org/fork');
    const plain = readConfig({ sourceUrl: 'http://example.org/fork' });
    expect(plain.ok).toBe(false);
    const nonsense = readConfig({ sourceUrl: 'not a url' });
    expect(nonsense.ok).toBe(false);
  });

  it('refuses a commit that is not a full id, rather than guessing', () => {
    for (const commit of ['abc123', COMMIT.toUpperCase(), `${COMMIT}0`]) {
      const result = readConfig({ commit });
      expect(result.ok ? [] : result.problems).toEqual([
        'OYL_INSTANCE_COMMIT must be a full 40-character lower-case commit id.',
      ]);
    }
  });

  it('reads a host and a port, and refuses a port that is not one', () => {
    const result = readConfig({ commit: COMMIT, host: '0.0.0.0', port: '9000' });
    expect(result.ok && [result.config.host, result.config.port]).toEqual(['0.0.0.0', 9000]);
    for (const port of ['-1', '65536', '80a', '1.5']) {
      expect(readConfig({ commit: COMMIT, port }).ok).toBe(false);
    }
  });

  it('reads the instance’s name, trimmed — #777', () => {
    const result = readConfig({ commit: COMMIT, name: '  Lanes by the old quarry ' });
    expect(result.ok && result.config.name).toBe('Lanes by the old quarry');
    const blank = readConfig({ commit: COMMIT, name: '   ' });
    expect(blank.ok && blank.config.name).toBeNull();
  });

  it('refuses a name a rider’s screen should not be handed, or one too long — #777', () => {
    for (const name of ['a\u202Eb', 'a\u200Bb', 'line\nbreak', 'x'.repeat(65)]) {
      const result = readConfig({ commit: COMMIT, name });
      expect(result.ok ? [] : result.problems.join(' ')).toContain('OYL_INSTANCE_NAME');
    }
    expect(readConfig({ commit: COMMIT, name: 'x'.repeat(64) }).ok).toBe(true);
  });

  it('reports every problem, not only the first', () => {
    const result = readConfig({ commit: 'nope', port: 'nope', sourceUrl: 'nope' });
    expect(result.ok ? 0 : result.problems.length).toBe(3);
  });

  it('registers by approval when nothing is set (owner’s ruling on #775, 2026-10-15), and reads each mode', () => {
    const unset = readConfig({ commit: COMMIT });
    expect(unset.ok && unset.config.registration).toBe('approval');
    const empty = readConfig({ commit: COMMIT, registration: '' });
    expect(empty.ok && empty.config.registration).toBe('approval');
    for (const mode of ['open', 'approval', 'invite', 'closed']) {
      const result = readConfig({ commit: COMMIT, registration: ` ${mode} ` });
      expect(result.ok && result.config.registration).toBe(mode);
    }
    expect(readConfig({ commit: COMMIT, registration: 'anyone' }).ok).toBe(false);
  });

  it('reads the registration mode whatever its case, as main’s reader did (`Closed`, `APPROVAL`)', () => {
    for (const [given, mode] of [
      ['Closed', 'closed'],
      ['APPROVAL', 'approval'],
      ['Invite', 'invite'],
    ] as const) {
      const result = readConfig({ commit: COMMIT, registration: given });
      expect(result.ok && result.config.registration, given).toBe(mode);
    }
  });

  it('names the owner and the deputy by device key, and refuses anything else (#83, ruling Q13)', () => {
    const owner = 'a'.repeat(64);
    const deputy = 'b'.repeat(64);
    const named = readConfig({ commit: COMMIT, ownerKey: owner, deputyKey: deputy });
    expect(named.ok && named.config.moderators).toEqual({ owner, deputy });
    expect(readConfig({ commit: COMMIT, ownerKey: owner.toUpperCase() }).ok).toBe(false);
    expect(readConfig({ commit: COMMIT, deputyKey: 'abc' }).ok).toBe(false);
    const same = readConfig({ commit: COMMIT, ownerKey: owner, deputyKey: owner });
    expect(same.ok ? [] : same.problems).toEqual([
      'OYL_INSTANCE_OWNER_KEY and OYL_INSTANCE_DEPUTY_KEY must be two different keys.',
    ]);
  });

  it('names the owner alone when the deputy is empty, as the project’s instance does (#905)', () => {
    const owner = 'a'.repeat(64);
    const sole = readConfig({ commit: COMMIT, ownerKey: owner, deputyKey: '' });
    expect(sole.ok && sole.config.moderators).toEqual({ owner });
  });

  it('reads the public-room thresholds, defaulting to a week and three rides', () => {
    const unset = readConfig({ commit: COMMIT });
    expect(unset.ok && unset.config.publicRooms).toEqual({
      minimumAccountDays: 7,
      minimumCompletedRides: 3,
    });
    const set = readConfig({
      commit: COMMIT,
      publicRoomMinAccountDays: '30',
      publicRoomMinRides: '0',
    });
    expect(set.ok && set.config.publicRooms).toEqual({
      minimumAccountDays: 30,
      minimumCompletedRides: 0,
    });
    expect(readConfig({ commit: COMMIT, publicRoomMinRides: '-1' }).ok).toBe(false);
  });

  it('reads the client address header in lower case, and refuses one that is not a name', () => {
    const set = readConfig({ commit: COMMIT, clientAddressHeader: 'CF-Connecting-IP' });
    expect(set.ok && set.config.clientAddressHeader).toBe('cf-connecting-ip');
    expect(readConfig({ commit: COMMIT, clientAddressHeader: 'a header' }).ok).toBe(false);
  });

  it('reads the trusted proxies as exact addresses, and refuses anything else (#891)', () => {
    const set = readConfig({
      commit: COMMIT,
      trustedProxies: ' 172.17.0.1, ::FFFF:10.0.0.2 ,fd00::1',
    });
    expect(set.ok && set.config.trustedProxies).toEqual(['172.17.0.1', '10.0.0.2', 'fd00::1']);
    for (const bad of ['172.17.0.0/16', 'proxy.local', '172.17.0.1,,10.0.0.1']) {
      const refused = readConfig({ commit: COMMIT, trustedProxies: bad });
      expect(refused.ok, bad).toBe(false);
      expect(refused.ok ? '' : refused.problems.join(' '), bad).toContain(
        'OYL_INSTANCE_TRUSTED_PROXIES',
      );
    }
  });
});

describe('the remote path (#2805, ADR 0079)', () => {
  it('reads each path ADR 0079 names, with the one header its proxy writes', () => {
    for (const [path, header] of [
      ['tailnet', 'x-forwarded-for'],
      ['funnel', 'X-Forwarded-For'],
      [' Cloudflare ', 'cf-connecting-ip'],
    ] as const) {
      const read = readConfig({ commit: COMMIT, remotePath: path, clientAddressHeader: header });
      if (!read.ok) throw new Error(read.problems.join(' '));
      expect(read.config.remotePath).toBe(path.trim().toLowerCase());
    }
  });

  it('names none when it is unset, and asks nothing of the header then', () => {
    const read = readConfig({ commit: COMMIT, clientAddressHeader: 'x-forwarded-for' });
    expect(read.ok && read.config.remotePath).toBeNull();
  });

  it('refuses a path it does not know', () => {
    const read = readConfig({
      commit: COMMIT,
      remotePath: 'lan',
      clientAddressHeader: 'x-forwarded-for',
    });
    expect(read.ok ? [] : read.problems).toEqual([
      'OYL_INSTANCE_REMOTE_PATH must be one of tailnet, funnel or cloudflare.',
    ]);
  });

  it('refuses a path with another proxy’s header, or none, naming the header it needs', () => {
    // Behind Cloudflare X-Forwarded-For is appended to, so a client could pick its own
    // rate-limit bucket; tailscale serve passes a client's CF-Connecting-IP through untouched.
    for (const [path, header, wanted] of [
      ['tailnet', 'cf-connecting-ip', 'x-forwarded-for'],
      ['funnel', undefined, 'x-forwarded-for'],
      ['cloudflare', 'x-forwarded-for', 'cf-connecting-ip'],
    ] as const) {
      const read = readConfig({ commit: COMMIT, remotePath: path, clientAddressHeader: header });
      expect(read.ok ? [] : read.problems, path).toEqual([
        `OYL_INSTANCE_REMOTE_PATH=${path} needs OYL_INSTANCE_CLIENT_ADDRESS_HEADER=${wanted}: that is the header its proxy writes the rider's address in.`,
      ]);
    }
  });
});

describe('the routing engine’s settings (#2008)', () => {
  it('is off, and says so, when nothing is set', () => {
    expect(readRoutingSettings({}).kind).toBe('off');
    expect(readRoutingSettings({ routingUrl: '  ' })).toMatchObject({ code: 'not-set' });
  });

  it('is on at the home deployment’s service name, and reaches the server’s config', () => {
    const settings = readRoutingSettings({ routingUrl: 'http://routing:8002' });
    expect(settings).toEqual({ kind: 'on', endpoint: new URL('http://routing:8002') });
    const read = readConfig({ commit: COMMIT, routingUrl: 'http://routing:8002' });
    expect(read.ok && read.config.routing.kind).toBe('on');
  });

  it.each([
    ['not a URL', 'routing', 'not-a-url'],
    ['another scheme', 'ftp://routing:8002', 'not-a-url'],
    ['a path', 'http://routing:8002/route', 'not-origin'],
    ['credentials', 'http://me:secret@routing:8002', 'not-origin'],
    ['a public host', 'http://routing.example.com:8002', 'not-local'],
    ['https by a name', 'https://routing:8002', 'tls-by-name'],
  ])('is off for %s, and says why', (_case, routingUrl, code) => {
    expect(readRoutingSettings({ routingUrl })).toMatchObject({ kind: 'off', code });
  });
});

describe('the history index’s settings (#835, ADR 0040 D-5, D-6)', () => {
  it('turns the index off, never the instance, when no address is set', () => {
    expect(readHistorySettings({})).toEqual({
      kind: 'off',
      code: 'not-set',
      reason: 'OYL_INSTANCE_EMBEDDING_URL is not set, so no embedding model is configured.',
    });
    expect(readHistorySettings({ embeddingUrl: '  ' }).kind).toBe('off');
  });

  it('defaults to nomic-embed-text with its own prefixes, and to no prefix for any other model', () => {
    expect(readHistorySettings({ embeddingUrl: 'http://ollama:11434' })).toEqual({
      kind: 'on',
      embedding: {
        endpoint: new URL('http://ollama:11434'),
        model: 'nomic-embed-text',
        documentPrefix: 'search_document: ',
        queryPrefix: 'search_query: ',
      },
    });
    const other = readHistorySettings({
      embeddingUrl: 'http://127.0.0.1:11434/',
      embeddingModel: 'all-minilm:l6-v2',
    });
    expect(other.kind === 'on' && other.embedding).toMatchObject({
      model: 'all-minilm:l6-v2',
      documentPrefix: '',
      queryPrefix: '',
    });
  });

  it('uses a prefix exactly as set, trailing space included, and reads a blank one as unset', () => {
    const set = readHistorySettings({
      embeddingUrl: 'http://ollama:11434',
      embeddingDocumentPrefix: 'passage: ',
      embeddingQueryPrefix: '',
    });
    expect(set.kind === 'on' && set.embedding.documentPrefix).toBe('passage: ');
    expect(set.kind === 'on' && set.embedding.queryPrefix).toBe('search_query: ');
    const control = readHistorySettings({
      embeddingUrl: 'http://ollama:11434',
      embeddingQueryPrefix: 'a\u0007b',
    });
    expect(control.kind).toBe('off');
  });

  it.each([
    ['a public name', 'http://embeddings.example.org:11434', 'not-local', 'refused'],
    ['a .local name', 'http://box.local:11434', 'not-local', 'refused'],
    ['a .internal name', 'http://ollama.internal:11434', 'not-local', 'refused'],
    ['a public address', 'http://8.8.8.8:11434', 'not-local', 'refused'],
    ['a path', 'http://ollama:11434/api', 'not-origin', 'no path'],
    ['credentials', 'http://user:secret@ollama:11434', 'not-origin', 'address alone'],
    ['a query', 'http://ollama:11434/?a=b', 'not-origin', 'address alone'],
    ['another scheme', 'ftp://ollama', 'not-a-url', 'http:'],
    ['not a URL', 'ollama:11434', 'not-a-url', 'http:'],
    ['nonsense', '::::', 'not-a-url', 'not a URL'],
  ])('turns the index off for %s, and says why', (_case, embeddingUrl, code, why) => {
    const settings = readHistorySettings({ embeddingUrl });
    expect(settings.kind === 'off' && settings.code).toBe(code);
    expect(settings.kind === 'off' ? settings.reason : '').toContain(why);
  });

  it('refuses https: by a name, whose certificate could never verify at the checked address (#1248)', () => {
    for (const embeddingUrl of ['https://ollama:11434', 'https://localhost:11434']) {
      const settings = readHistorySettings({ embeddingUrl });
      expect(settings, embeddingUrl).toMatchObject({ kind: 'off', code: 'tls-by-name' });
      expect(settings.kind === 'off' && settings.reason).toContain('cannot verify');
    }
    for (const embeddingUrl of [
      'https://192.168.1.20:11434',
      'https://[fd00::7]',
      'http://ollama',
    ]) {
      const settings = readHistorySettings({ embeddingUrl });
      expect(settings.kind, embeddingUrl).toBe('on');
      expect(settings.kind === 'on' && settings.embedding.endpoint.href).toBe(
        new URL(embeddingUrl).origin + '/',
      );
    }
    const whole = readConfig({ commit: COMMIT, embeddingUrl: 'https://ollama:11434' });
    expect(whole.ok).toBe(true);
    expect(whole.ok && whole.config.history).toMatchObject({ kind: 'off', code: 'tls-by-name' });
  });

  it('refuses a model name that is not one, and starts the instance anyway', () => {
    const settings = readHistorySettings({
      embeddingUrl: 'http://ollama:11434',
      embeddingModel: 'a model; rm -rf',
    });
    expect(settings.kind).toBe('off');
    const whole = readConfig({
      commit: COMMIT,
      embeddingUrl: 'http://embeddings.example.org',
    });
    expect(whole.ok).toBe(true);
    expect(whole.ok && whole.config.history.kind).toBe('off');
  });
});

describe('the analysis model’s settings (#1096, ADR 0046 D-9)', () => {
  it('is off, saying nothing is set, with no address', () => {
    expect(readAnalysisModelSettings({})).toMatchObject({ kind: 'off', code: 'not-set' });
    expect(readAnalysisModelSettings({ analysisModelUrl: ' ', analysisModel: 'm' }).kind).toBe(
      'off',
    );
  });

  it('takes a Compose service name, a loopback or a private literal, with its path', () => {
    for (const [url, href] of [
      ['http://ollama:11434/v1', 'http://ollama:11434/v1'],
      ['http://ollama:11434/v1/', 'http://ollama:11434/v1'],
      ['http://127.0.0.1:11434/v1', 'http://127.0.0.1:11434/v1'],
      ['http://localhost:11434/v1', 'http://localhost:11434/v1'],
      ['http://192.168.1.20:11434/v1', 'http://192.168.1.20:11434/v1'],
      ['http://[fd00::7]:11434/v1', 'http://[fd00::7]:11434/v1'],
    ] as const) {
      const settings = readAnalysisModelSettings({ analysisModelUrl: url, analysisModel: 'm:7b' });
      expect(settings.kind === 'on' && settings.baseUrl.href, url).toBe(href);
      expect(settings.kind === 'on' && settings.model).toBe('m:7b');
    }
  });

  it('takes an operator’s reasoning allowance, and turns analysis off for one it cannot read (#1268)', () => {
    const base = { analysisModelUrl: 'http://ollama:11434/v1', analysisModel: 'm' };
    const said = readAnalysisModelSettings({ ...base, analysisModelReasoningTokens: ' 3072 ' });
    expect(said.kind === 'on' && said.reasoningTokens).toBe(3_072);
    const none = readAnalysisModelSettings({ ...base, analysisModelReasoningTokens: ' ' });
    expect(none.kind === 'on' && none.reasoningTokens).toBeUndefined();
    for (const bad of ['0', '-4', '1.5', 'many', '16385', '1e3x']) {
      expect(
        readAnalysisModelSettings({ ...base, analysisModelReasoningTokens: bad }),
        bad,
      ).toMatchObject({ kind: 'off', code: 'bad-reasoning' });
    }
  });

  it('takes the model’s context the operator states, and turns analysis off for one it cannot read (#2840)', () => {
    const base = { analysisModelUrl: 'http://ollama:11434/v1', analysisModel: 'm' };
    const said = readAnalysisModelSettings({ ...base, analysisModelContextTokens: ' 16384 ' });
    expect(said.kind === 'on' && said.contextTokens).toBe(16_384);
    const both = readAnalysisModelSettings({
      ...base,
      analysisModelContextTokens: '2048',
      analysisModelReasoningTokens: '512',
    });
    expect(both).toMatchObject({ kind: 'on', contextTokens: 2_048, reasoningTokens: 512 });
    const none = readAnalysisModelSettings({ ...base, analysisModelContextTokens: ' ' });
    expect(none.kind === 'on' && 'contextTokens' in none).toBe(false);
    for (const bad of ['0', '2047', '-4', '8192.5', 'many', '1048577', '16k']) {
      const settings = readAnalysisModelSettings({ ...base, analysisModelContextTokens: bad });
      expect(settings, bad).toMatchObject({ kind: 'off', code: 'bad-context' });
      expect(settings.kind === 'off' && settings.reason).toContain(
        'OYL_INSTANCE_ANALYSIS_MODEL_CONTEXT_TOKENS',
      );
    }
  });

  it('refuses a public name and a .local name at reading, and says why', () => {
    for (const url of [
      'https://models.example.com/v1',
      'http://ollama.local:11434/v1',
      'http://8.8.8.8/v1',
    ]) {
      const settings = readAnalysisModelSettings({ analysisModelUrl: url, analysisModel: 'm' });
      expect(settings, url).toMatchObject({ kind: 'off', code: 'not-local' });
      expect(settings.kind === 'off' && settings.reason).toContain('ADR 0046 D-9');
    }
  });

  it('refuses https: by a name, whose certificate could never verify at the checked address (#1187)', () => {
    for (const url of ['https://ollama:11434/v1', 'https://localhost:11434/v1']) {
      const settings = readAnalysisModelSettings({ analysisModelUrl: url, analysisModel: 'm' });
      expect(settings, url).toMatchObject({ kind: 'off', code: 'tls-by-name' });
      expect(settings.kind === 'off' && settings.reason).toContain('cannot verify');
    }
    for (const url of ['https://192.168.1.20:11434/v1', 'https://[fd00::7]/v1']) {
      expect(
        readAnalysisModelSettings({ analysisModelUrl: url, analysisModel: 'm' }).kind,
        url,
      ).toBe('on');
    }
  });

  it('names no picture model unless the operator does: the analysis model is never used for pictures (#1106)', () => {
    const server = { analysisModelUrl: 'http://ollama:11434/v1', analysisModel: 'writes' };
    expect(readPictureModelSettings(server)).toMatchObject({ kind: 'off', code: 'not-set' });
    expect(readPictureModelSettings({ ...server, pictureModel: ' ' })).toMatchObject({
      kind: 'off',
      code: 'not-set',
    });
    const on = readPictureModelSettings({ ...server, pictureModel: ' sees:4b ' });
    expect(on.kind === 'on' && on.model).toBe('sees:4b');
    expect(on.kind === 'on' && on.baseUrl.href).toBe('http://ollama:11434/v1');
    // It needs the server's address and not the analysis model's name.
    expect(
      readPictureModelSettings({ analysisModelUrl: server.analysisModelUrl, pictureModel: 'sees' })
        .kind,
    ).toBe('on');
  });

  it('turns pictures off, saying why, for a bad model name or a server it cannot use (#1106)', () => {
    expect(
      readPictureModelSettings({ analysisModelUrl: 'http://ollama/v1', pictureModel: 'a b' }),
    ).toMatchObject({ kind: 'off', code: 'bad-model' });
    const unset = readPictureModelSettings({ pictureModel: 'sees' });
    expect(unset).toMatchObject({ kind: 'off', code: 'no-server' });
    expect(unset.kind === 'off' && unset.reason).toContain('OYL_INSTANCE_ANALYSIS_MODEL_URL');
    // The local-address rule is the analysis model's own: a public host takes no picture.
    const remote = readPictureModelSettings({
      analysisModelUrl: 'http://models.example.com/v1',
      pictureModel: 'sees',
    });
    expect(remote).toMatchObject({ kind: 'off', code: 'no-server' });
    expect(remote.kind === 'off' && remote.reason).toContain('private network');
  });

  it('has NO default model: an address with no model is off, and says so', () => {
    const settings = readAnalysisModelSettings({ analysisModelUrl: 'http://ollama:11434/v1' });
    expect(settings).toMatchObject({ kind: 'off', code: 'no-model' });
    expect(settings.kind === 'off' && settings.reason).toContain('There is no default');
  });

  it('refuses a URL with credentials, a query or a fragment, a non-HTTP scheme, and a bad model name', () => {
    expect(
      readAnalysisModelSettings({ analysisModelUrl: 'http://u:p@ollama/v1', analysisModel: 'm' }),
    ).toMatchObject({ code: 'not-base-url' });
    expect(
      readAnalysisModelSettings({ analysisModelUrl: 'http://ollama/v1?x=1', analysisModel: 'm' }),
    ).toMatchObject({ code: 'not-base-url' });
    expect(
      readAnalysisModelSettings({ analysisModelUrl: 'ftp://ollama/v1', analysisModel: 'm' }),
    ).toMatchObject({ code: 'not-a-url' });
    expect(
      readAnalysisModelSettings({ analysisModelUrl: 'not a url', analysisModel: 'm' }),
    ).toMatchObject({ code: 'not-a-url' });
    expect(
      readAnalysisModelSettings({ analysisModelUrl: 'http://ollama/v1', analysisModel: 'a b' }),
    ).toMatchObject({ code: 'bad-model' });
  });

  it('never stops the instance starting: readConfig is ok with analysis refused', () => {
    const result = readConfig({
      commit: 'fedcba9876543210fedcba9876543210fedcba98',
      analysisModelUrl: 'https://models.example.com/v1',
      analysisModel: 'm',
    });
    expect(result.ok && result.config.analysis.kind).toBe('off');
  });
});
