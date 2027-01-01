// SPDX-License-Identifier: AGPL-3.0-or-later

import { TEST_STATEMENT } from './moderation/moderation-testing.ts';
import { readFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { errorBody, ERROR_CODES } from './errors.ts';
import { LINK_PURPOSE, RECOVER_PURPOSE } from '@onyourleft/domain';

import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
  type TestDevice,
} from './auth/identity-testing.ts';
import { startTestInstance, type TestInstance } from './instance-testing.ts';
import { createInstanceKeys } from './keys/instance-keys.ts';
import { secretBytes } from './keys/instance-keys-testing.ts';
import { openSqlStore } from './store/open-sql-store.ts';
import { createStoreHarness, type StoreHarness } from './store/testing/index.ts';
import { base64Of, testPicture } from './camera/picture-testing.ts';
import { EVENT_HAPPY_CALLS } from './events/events-testing.ts';
import { SEGMENT_HAPPY_CALLS } from './segments/segments-testing.ts';
import { SYNC_HAPPY_CALLS } from './sync/sync-testing.ts';
import {
  asksForPacer,
  ATTACK,
  chatServer,
  consentToTactics,
  OFFERED,
  PACER_ANSWER,
  PACER_INPUT,
  TACTICS_INPUT,
} from './analysis/tactics-testing.ts';
import { frames, openFrames, sealedCall, sealFor, sendEnvelope } from './sealed/sealed-testing.ts';
import {
  adultIn,
  madePublicRoom,
  madeRoom,
  PUBLIC_ROOMS_ON,
  riderIn,
  roomBody,
} from './rooms/rooms-testing.ts';
import { jobBody } from './analysis/jobs-testing.ts';
import { replanBody } from './analysis/replan-testing.ts';
import type { AnalysisEngine } from './analysis/jobs.ts';
import type { ScreenedWriteUp } from '@onyourleft/analysis';
import { CURRENT_HEALTH_DATA_CONSENT_VERSION } from './auth/health-data-consent.ts';
import { logEvent } from './log.ts';
import { openApiDocument, openApiText } from './openapi.ts';
import { roomShortCode } from './operate/operate.ts';
import { fakeRoomRouter } from './operate/rooms-testing.ts';
import { assessReadiness } from './readiness.ts';
import { ROUTES, type Schema } from './routes.ts';
import { fakeValhalla, NOWHERE_POINTS } from './routing/valhalla-testing.ts';

/**
 * The specification cannot drift from the implementation (#36): the committed
 * file is what the route table generates, and every route's body is what its
 * entry declares, read through the real listener.
 */

const COMMITTED = new URL('../openapi.json', import.meta.url);
const REGENERATE = 'pnpm --filter @onyourleft/instance run openapi:generate';

/** Problems with `value` against the subset of JSON Schema `routes.ts` allows. */
function violations(value: unknown, schema: Schema, at = '$'): string[] {
  if ('$ref' in schema) {
    const name = schema.$ref.replace('#/components/schemas/', '');
    const components = (openApiDocument(ROUTES).components as { schemas: Record<string, Schema> })
      .schemas;
    const target = components[name];
    return target === undefined
      ? [`${at}: unresolved ${schema.$ref}`]
      : violations(value, target, at);
  }
  if ('enum' in schema) {
    return typeof value === 'string' && schema.enum.includes(value) ? [] : [`${at}: not in enum`];
  }
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const actual =
    value === null
      ? 'null'
      : Array.isArray(value)
        ? 'array'
        : Number.isInteger(value)
          ? 'integer'
          : typeof value;
  const accepted = actual === 'integer' && types.includes('number' as never) ? 'number' : actual;
  if (!types.includes(accepted as never)) return [`${at}: ${actual} is not ${types.join('|')}`];
  if (actual === 'string' && 'format' in schema && schema.format === 'uri') {
    return URL.canParse(value as string) ? [] : [`${at}: not a URI`];
  }
  if (schema.type === 'array') {
    return (value as unknown[]).flatMap((item, index) =>
      violations(item, schema.items, `${at}[${String(index)}]`),
    );
  }
  if (actual === 'object' && 'properties' in schema) {
    const record = value as Record<string, unknown>;
    const found: string[] = [];
    for (const key of schema.required) if (!(key in record)) found.push(`${at}.${key}: missing`);
    for (const [key, item] of Object.entries(record)) {
      const property = schema.properties[key];
      if (property === undefined) found.push(`${at}.${key}: not declared`);
      else found.push(...violations(item, property, `${at}.${key}`));
    }
    return found;
  }
  return [];
}

describe('the committed specification', () => {
  it(`is what the route table generates — if not, run \`${REGENERATE}\``, () => {
    expect(readFileSync(COMMITTED, 'utf8')).toBe(openApiText(ROUTES));
  });

  it('describes every route the handler dispatches on, and nothing else', () => {
    const paths = openApiDocument(ROUTES).paths as Record<string, Record<string, unknown>>;
    const described = Object.entries(paths).flatMap(([path, item]) =>
      Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(described.sort()).toEqual(ROUTES.map((route) => `${route.method} ${route.path}`).sort());
  });

  // #3974 and #3982 each added `POST /v1/auth/health-data-consent`: the
  // dispatcher takes the first match, so a second entry is dead code that the
  // specification, keyed by path and method, would silently fold into one.
  it('has no two routes with the same method and path', () => {
    const keys = ROUTES.map((route) => `${route.method} ${route.path}`);
    expect(keys.filter((key, at) => keys.indexOf(key) !== at)).toEqual([]);
  });

  it('declares every error code, and the error schema accepts every error body', () => {
    const document = openApiDocument(ROUTES) as {
      components: { schemas: { Error: Schema }; responses: Record<string, unknown> };
    };
    expect(Object.keys(document.components.responses)).toEqual([...ERROR_CODES]);
    for (const code of ERROR_CODES) {
      const body = errorBody(code, [{ field: 'limit', problem: 'must be a whole number' }]);
      expect(violations(body, document.components.schemas.Error)).toEqual([]);
    }
  });
});

/**
 * How to call each identity route so that it SUCCEEDS, by operation id. A
 * route with no entry here fails the test below, so a new route cannot ship
 * without its success body being checked against its declared schema.
 */
type HappyCall = (world: IdentityInstance) => Promise<Response>;

async function signedIn(world: IdentityInstance): Promise<{ device: TestDevice; token: string }> {
  const device = await testDevice();
  const session = await world.signIn(device);
  return { device, token: session.body.sessionToken as string };
}

/** A rider's own hosted key and consent, both set (#1199). */
async function hostedBoth(world: IdentityInstance, token: string): Promise<void> {
  await send(world, 'POST', '/v1/analysis/hosted/key', token, {
    url: 'https://models.example/v1',
    model: 'a-model',
    key: 'sk-0123456789',
  });
  await send(world, 'POST', '/v1/analysis/hosted/consent', token, {
    endpoint: 'https://models.example',
  });
}

function send(
  world: IdentityInstance,
  method: string,
  path: string,
  token?: string,
  body?: unknown,
) {
  // A sealed route (#1192) is called sealed, and its INNER answer is what the
  // route's entry declares: `IdentityInstance.request` seals and opens it.
  return world.request(method, path, {
    ...(token === undefined ? {} : { token }),
    ...(body === undefined ? {} : { body }),
  });
}

/** The owner's device, named to the world as a moderator (#83). */
let moderator: TestDevice;

/** #2612: the room workers the owner's Rooms reads, as a list. */
const liveRooms = fakeRoomRouter();

async function moderatorToken(world: IdentityInstance): Promise<string> {
  return (await world.signIn(moderator)).body.sessionToken as string;
}

/** Another rider, signed in: their id. */
async function anotherAthlete(world: IdentityInstance): Promise<string> {
  return (await world.signIn(await testDevice())).body.athleteId as string;
}

/** A rider whose display name a moderator hid, with the statement it came with (#911). */
async function restricted(
  world: IdentityInstance,
): Promise<{ token: string; statementId: number }> {
  const { token } = await signedIn(world);
  const me = (await (await send(world, 'GET', '/v1/auth/session', token)).json()) as {
    athleteId: string;
  };
  const hidden = (await (
    await send(
      world,
      'POST',
      `/v1/moderation/athletes/${me.athleteId}/hide-display-name`,
      await moderatorToken(world),
      { reason: 'Slur in the name', statement: TEST_STATEMENT },
    )
  ).json()) as { logId: number };
  return { token, statementId: hidden.logId };
}

async function moderatorAction(world: IdentityInstance, path: string): Promise<Response> {
  const target = await anotherAthlete(world);
  return send(
    world,
    'POST',
    `/v1/moderation/athletes/${target}/${path}`,
    await moderatorToken(world),
    { reason: 'Checked against the rules', statement: TEST_STATEMENT },
  );
}

/** A rider awaiting approval (#775), written beneath the routes: this world registers openly. */
async function pendingAthlete(world: IdentityInstance): Promise<string> {
  const device = await testDevice();
  const athleteId = `pending-${device.publicKey.slice(0, 16)}`;
  await world.freshRead((store) =>
    store.registerAthlete({
      athlete: {
        id: athleteId,
        displayName: 'Pending',
        createdAt: 1,
        registrationState: 'pending',
      },
      key: { publicKey: device.publicKey, athleteId, addedAt: 1, revokedAt: null },
      recoveryCodeSha256s: [],
    }),
  );
  return athleteId;
}

/**
 * A sealed-only route's call (#1191): sealed, signed by the session's key, and
 * the INNER answer handed back as a plain response, so its body is checked
 * against the route's own schema rather than the envelope's.
 */
async function sealedSend(
  world: IdentityInstance,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  const { device, token } = await signedIn(world);
  const answer = await sealedCall(world, {
    method,
    path,
    token,
    signer: device.signingKey,
    ...(body === undefined ? {} : { body }),
  });
  if (answer.reply === undefined) throw new Error(`not sealed: ${answer.raw}`);
  return new Response(JSON.stringify(answer.body), {
    status: answer.reply.status,
    headers: { 'content-type': answer.reply.contentType },
  });
}

/** An engine that writes every ride up at once (#1095): the routes' shapes, not the agent's, are checked here. */
const INSTANT_ENGINE: AnalysisEngine = {
  run: (_job, _signal, emit) => {
    emit({ type: 'progress', step: 1 });
    return Promise.resolve({ kind: 'written', writeUp: 'A steady ride.' as ScreenedWriteUp });
  },
};

/** A rider with a job that has run to its end: their session and the job's id. */
async function finishedJob(
  world: IdentityInstance,
): Promise<{ device: TestDevice; token: string; jobId: string }> {
  const rider = await signedIn(world);
  const answer = await world.call('POST', '/v1/analysis/jobs', {
    token: rider.token,
    body: jobBody(),
  });
  await world.analysis?.idle();
  return { ...rider, jobId: (answer.body as { jobId: string }).jobId };
}

/** Who sits in a room's seat, by `roomId:riderId`, for the #789 probes below. */
const SEATS = new Map<string, string>();

const HAPPY_CALLS: Readonly<Record<string, HappyCall>> = {
  lookAtSidePicture: async (world) =>
    send(world, 'POST', '/v1/camera/side-pose', (await signedIn(world)).token, {
      picture: base64Of(testPicture()),
      source: 'instance-local',
    }),
  // #2008: the route planner's two, against the fake Valhalla the world is handed.
  routeBetweenWaypoints: async (world) =>
    send(world, 'POST', '/v1/routing/route', (await signedIn(world)).token, {
      waypoints: NOWHERE_POINTS,
      preferences: { bicycle: 'road', hills: 'neutral', surface: 'prefer-paved' },
    }),
  heightsAlongLine: async (world) =>
    send(world, 'POST', '/v1/routing/heights', (await signedIn(world)).token, {
      shape: NOWHERE_POINTS,
      interval: 100,
    }),
  startAnalysisJob: async (world) =>
    send(world, 'POST', '/v1/analysis/jobs', (await signedIn(world)).token, jobBody()),
  startReplanJob: async (world) =>
    send(world, 'POST', '/v1/analysis/replans', (await signedIn(world)).token, replanBody()),
  warmReplanModel: async (world) =>
    send(world, 'POST', '/v1/analysis/replans/warm', (await signedIn(world)).token, {
      source: 'instance-local',
    }),
  getAnalysisJob: async (world) => {
    const { token, jobId } = await finishedJob(world);
    return send(world, 'GET', `/v1/analysis/jobs/${jobId}`, token);
  },
  // #1741: a local job's record, which says it sent nothing.
  getAnalysisJobSent: async (world) => {
    const { token, jobId } = await finishedJob(world);
    return send(world, 'GET', `/v1/analysis/jobs/${jobId}/sent`, token);
  },
  streamAnalysisJob: async (world) => {
    const { device, token, jobId } = await finishedJob(world);
    const sealed = await sealFor(world, {
      path: `/v1/analysis/jobs/${jobId}/events`,
      token,
      signer: device.signingKey,
    });
    const response = await sendEnvelope(world.url, sealed.envelope, token);
    const opened = await openFrames(sealed, frames(await response.text()));
    return new Response(opened.events.map((each) => each.kind).join('\n'), {
      status: response.status,
      headers: { 'content-type': response.headers.get('content-type') ?? '' },
    });
  },
  cancelAnalysisJob: async (world) => {
    const { token, jobId } = await finishedJob(world);
    return send(world, 'POST', `/v1/analysis/jobs/${jobId}/cancel`, token, {});
  },
  acknowledgeAnalysisJob: async (world) => {
    const { token, jobId } = await finishedJob(world);
    return send(world, 'POST', `/v1/analysis/jobs/${jobId}/ack`, token, {});
  },
  listAccountChanges: (world) => sealedSend(world, 'GET', '/v1/auth/account-changes'),
  acknowledgeAccountChanges: (world) =>
    sealedSend(world, 'POST', '/v1/auth/account-changes/acknowledge', { through: 0 }),
  getAccount: async (world) =>
    send(world, 'GET', '/v1/auth/account', (await signedIn(world)).token),
  confirmAdult: async (world) =>
    send(world, 'POST', '/v1/auth/adult', (await signedIn(world)).token, { confirmed: true }),
  listPendingRegistrations: async (world) => {
    await pendingAthlete(world);
    return send(world, 'GET', '/v1/moderation/registrations', await moderatorToken(world));
  },
  approveRegistration: async (world) =>
    send(
      world,
      'POST',
      `/v1/moderation/registrations/${await pendingAthlete(world)}/approve`,
      await moderatorToken(world),
      { reason: 'Known to the club' },
    ),
  refuseRegistration: async (world) =>
    send(
      world,
      'POST',
      `/v1/moderation/registrations/${await pendingAthlete(world)}/refuse`,
      await moderatorToken(world),
      { reason: 'Spam account' },
    ),
  createInvite: async (world) =>
    send(world, 'POST', '/v1/moderation/invites', await moderatorToken(world), {
      reason: 'For the Tuesday group',
    }),
  listBlocks: async (world) => send(world, 'GET', '/v1/blocks', (await signedIn(world)).token),
  // #1529: with a block in it, so the answer's items are checked against the schema.
  listBlockHandles: async (world) => {
    const { token } = await signedIn(world);
    await send(world, 'POST', `/v1/blocks/${await anotherAthlete(world)}`, token);
    return send(world, 'GET', '/v1/blocks/handles', token);
  },
  unblockByHandle: async (world) =>
    send(world, 'DELETE', `/v1/blocks/handles/${'0'.repeat(32)}`, (await signedIn(world)).token),
  blockAthlete: async (world) =>
    send(world, 'POST', `/v1/blocks/${await anotherAthlete(world)}`, (await signedIn(world)).token),
  unblockAthlete: async (world) =>
    send(
      world,
      'DELETE',
      `/v1/blocks/${await anotherAthlete(world)}`,
      (await signedIn(world)).token,
    ),
  reportAthlete: async (world) =>
    send(world, 'POST', '/v1/reports', (await signedIn(world)).token, {
      athleteId: await anotherAthlete(world),
      reason: 'Abusive display name',
    }),
  // #907: the notice page and its form, for anybody — no session.
  getNoticePage: async (world) => fetch(`${world.url}/report`),
  submitNotice: async (world) =>
    fetch(`${world.url}/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        kind: 'illegal_content',
        explanation: 'A threat in a room’s route.',
        location: 'The Sunday group ride',
      }).toString(),
    }),
  listNotices: async (world) =>
    send(world, 'GET', '/v1/moderation/notices', await moderatorToken(world)),
  // #912: a step recorded on a notice, and the record read back.
  recordNoticeStep: async (world) => {
    await fetch(`${world.url}/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        kind: 'illegal_content',
        explanation: 'A threat in a room’s route.',
        location: 'The Sunday group ride',
      }).toString(),
    });
    const token = await moderatorToken(world);
    const queue = (await (await send(world, 'GET', '/v1/moderation/notices', token)).json()) as {
      notices: { noticeId: number }[];
    };
    const noticeId = queue.notices.at(-1)?.noticeId ?? 0;
    return send(world, 'POST', `/v1/moderation/notices/${String(noticeId)}/steps`, token, {
      step: 'decided',
      decision: 'Not illegal: the route is an ordinary loop.',
    });
  },
  // #913: the route of a room a rider made, hidden.
  hideItem: async (world) => {
    const { token } = await signedIn(world);
    const made = (await (await send(world, 'POST', '/v1/rooms', token, roomBody())).json()) as {
      roomId: string;
    };
    return send(world, 'POST', '/v1/moderation/items/hide', await moderatorToken(world), {
      item: `route:${made.roomId}`,
      reason: 'From a notice',
      statement: TEST_STATEMENT,
    });
  },
  getModerationRecord: async (world) =>
    send(world, 'GET', '/v1/moderation/record', await moderatorToken(world)),
  listOpenReports: async (world) =>
    send(world, 'GET', '/v1/moderation/reports', await moderatorToken(world)),
  dismissReport: async (world) => {
    const target = await anotherAthlete(world);
    await send(world, 'POST', '/v1/reports', (await signedIn(world)).token, {
      athleteId: target,
      reason: 'Abusive display name',
    });
    const token = await moderatorToken(world);
    const queue = (await (await send(world, 'GET', '/v1/moderation/reports', token)).json()) as {
      reports: { reportId: number; targetAthleteId: string }[];
    };
    const report = queue.reports.find((each) => each.targetAthleteId === target);
    return send(
      world,
      'POST',
      `/v1/moderation/reports/${String(report?.reportId)}/dismiss`,
      token,
      {
        reason: 'Not against the rules',
      },
    );
  },
  suspendAthlete: (world) => moderatorAction(world, 'suspend'),
  unsuspendAthlete: async (world) => {
    const target = await anotherAthlete(world);
    const token = await moderatorToken(world);
    await send(world, 'POST', `/v1/moderation/athletes/${target}/suspend`, token, {
      reason: 'Cheating',
      statement: TEST_STATEMENT,
    });
    return send(world, 'POST', `/v1/moderation/athletes/${target}/unsuspend`, token, {
      reason: 'Appeal upheld',
    });
  },
  hideDisplayName: (world) => moderatorAction(world, 'hide-display-name'),
  listSuspendedAthletes: async (world) => {
    const target = await anotherAthlete(world);
    const token = await moderatorToken(world);
    await send(world, 'POST', `/v1/moderation/athletes/${target}/suspend`, token, {
      reason: 'Cheating',
      statement: TEST_STATEMENT,
    });
    return send(world, 'GET', '/v1/moderation/suspended', token);
  },
  // #910: a rider whose name a moderator hid reads why.
  listStatements: async (world) => {
    const { token } = await signedIn(world);
    const me = (await send(world, 'GET', '/v1/auth/session', token).then((r) => r.json())) as {
      athleteId: string;
    };
    await send(
      world,
      'POST',
      `/v1/moderation/athletes/${me.athleteId}/hide-display-name`,
      await moderatorToken(world),
      { reason: 'Slur in the name', statement: TEST_STATEMENT },
    );
    return send(world, 'GET', '/v1/statements', token);
  },
  // #911: a rider appeals the statement about them, and the moderator decides it.
  appealStatement: async (world) => {
    const { token, statementId } = await restricted(world);
    return send(world, 'POST', `/v1/statements/${String(statementId)}/appeal`, token, {
      grounds: 'The name is a family name, not a slur.',
    });
  },
  listOpenAppeals: async (world) => {
    const { token, statementId } = await restricted(world);
    await send(world, 'POST', `/v1/statements/${String(statementId)}/appeal`, token, {
      grounds: 'The name is a family name, not a slur.',
    });
    return send(world, 'GET', '/v1/moderation/appeals', await moderatorToken(world));
  },
  decideAppeal: async (world) => {
    const { token, statementId } = await restricted(world);
    const filed = (await (
      await send(world, 'POST', `/v1/statements/${String(statementId)}/appeal`, token, {
        grounds: 'The name is a family name, not a slur.',
      })
    ).json()) as { appealId: number };
    return send(
      world,
      'POST',
      `/v1/moderation/appeals/${String(filed.appealId)}/decide`,
      await moderatorToken(world),
      { outcome: 'reversed', decision: 'It is a family name. Restored.' },
    );
  },
  getModerationLog: async (world) =>
    send(world, 'GET', '/v1/moderation/log', await moderatorToken(world)),
  // #2602: the owner's, with an entry of each source to shape-check.
  getOperatorLog: async (world) => {
    const token = await moderatorToken(world);
    const owner = (await world.call('GET', '/v1/auth/session', { token })).body as {
      athleteId: string;
    };
    await world.freshRead(async (store) => {
      await store.recordOperatorAction(
        { actor: { source: 'cli' }, action: 'migrate', at: 1_790_000_000 },
        () => ({ outcome: 'done', detail: 'applied=1', value: undefined }),
      );
      await store.recordOperatorAction(
        {
          actor: { source: 'app', athleteId: owner.athleteId },
          action: 'room_open',
          at: 1_790_000_001,
        },
        () => ({ outcome: 'refused', value: undefined }),
      );
    });
    return send(world, 'GET', '/v1/operate/log', token);
  },
  // #2604: the owner's Status, counts and states only.
  getOperateStatus: async (world) =>
    send(world, 'GET', '/v1/operate/status', await moderatorToken(world)),
  // #2606: a snapshot, a failed run and a waiting request, to shape-check each.
  getOperateBackups: async (world) => {
    await world.freshRead(async (store) => {
      await store.recordBackup({
        outcome: 'done',
        at: 1_790_000_000,
        snapshot: 'snapshot-2026-09-21T00-00-00-000Z',
        rows: 12,
        blobs: 2,
        databaseSha256: 'e'.repeat(64),
        sizeBytes: 4096,
        offBox: 'copied',
        removed: 1,
        backupsFreeBytes: 1_000_000,
        offBoxFreeBytes: null,
        intervalSeconds: 21_600,
      });
      await store.recordBackup({
        outcome: 'failed',
        at: 1_790_000_100,
        error: 'ENOSPC',
        intervalSeconds: null,
      });
      await store.requestBackup(1_790_000_200);
    });
    return send(world, 'GET', '/v1/operate/backups', await moderatorToken(world));
  },
  requestOperateBackup: async (world) =>
    send(world, 'POST', '/v1/operate/backups', await moderatorToken(world)),
  // #2612: a room a worker holds with a rider in it, so a row has every field.
  getOperateRooms: async (world) => {
    const rider = await signedIn(world);
    const athleteId = (
      (await world.call('GET', '/v1/auth/session', { token: rider.token })).body as {
        athleteId: string;
      }
    ).athleteId;
    const room = await madeRoom(world, rider.token);
    liveRooms.held.push({ roomId: room.roomId, phase: 'running', athleteIds: [athleteId] });
    return send(world, 'GET', '/v1/operate/rooms', await moderatorToken(world));
  },
  endOperateRoom: async (world) => {
    const room = await madeRoom(world, (await signedIn(world)).token);
    return send(
      world,
      'POST',
      `/v1/operate/rooms/${room.roomId}/end`,
      await moderatorToken(world),
      { reason: 'other', confirm: roomShortCode(room.roomId) },
    );
  },
  // #2613: the keys, read after a rotation so an older key is held too.
  getOperateKeys: async (world) => {
    const token = await moderatorToken(world);
    await send(world, 'POST', '/v1/operate/keys/rotate', token, { confirm: 'rotate' });
    return send(world, 'GET', '/v1/operate/keys', token);
  },
  rotateOperateKey: async (world) =>
    send(world, 'POST', '/v1/operate/keys/rotate', await moderatorToken(world), {
      confirm: 'rotate',
    }),
  // #2614: a problem line written through the handler's own sink, so a row has every field.
  getOperateLogs: async (world) => {
    logEvent(world.instance.log, 'room-worker-died', { worker: 0, code: 1, roomsLost: 2 });
    return send(world, 'GET', '/v1/operate/logs', await moderatorToken(world));
  },
  // #2609: the operator's analysis settings, read, saved and cleared.
  getOperateAnalysis: async (world) =>
    send(world, 'GET', '/v1/operate/analysis', await moderatorToken(world)),
  setOperateAnalysis: async (world) =>
    send(world, 'POST', '/v1/operate/analysis', await moderatorToken(world), {
      localUrl: 'http://127.0.0.1:11434/v1',
      localModel: 'some-model',
      othersLocal: true,
    }),
  clearOperateAnalysis: async (world) =>
    send(world, 'DELETE', '/v1/operate/analysis', await moderatorToken(world)),
  // #2610: no local address here, so the models read and the check say so.
  getOperateAnalysisModels: async (world) =>
    send(world, 'GET', '/v1/operate/analysis/models', await moderatorToken(world)),
  checkOperateAnalysisModel: async (world) =>
    send(world, 'POST', '/v1/operate/analysis/check', await moderatorToken(world), {
      model: 'some-model',
    }),
  // #2610: a job that ended, to shape-check a row with every field.
  getOperateAnalysisJobs: async (world) => {
    const token = await moderatorToken(world);
    const owner = (await world.call('GET', '/v1/auth/session', { token })).body as {
      athleteId: string;
    };
    await world.freshRead(async (store) => {
      if (
        (await store.createAnalysisJob({
          id: 'openapi-job-2610',
          athleteId: owner.athleteId,
          source: 'instance-local',
          templateVersion: '1',
          inputJson: '{}',
          createdAt: world.clock.ms,
        })) === 'created'
      ) {
        await store.endAnalysisJob(owner.athleteId, 'openapi-job-2610', {
          status: 'failed',
          failure: 'model-unreachable',
          candidate: null,
          data: '{"status":"failed"}',
          at: world.clock.ms,
        });
      }
    });
    return send(world, 'GET', '/v1/operate/analysis/jobs', token);
  },

  createChallenge: async (world) =>
    send(world, 'POST', '/v1/auth/challenge', undefined, {
      publicKey: (await testDevice()).publicKey,
    }),
  createSession: async (world) => {
    const device = await testDevice();
    return send(world, 'POST', '/v1/auth/session', undefined, {
      ...(await device.statement(await world.nonceFor(device))),
      displayName: 'Anna',
    });
  },
  createLeaveSession: async (world) => {
    // A suspended rider's way out (#898).
    const device = await testDevice();
    const athleteId = (await world.signIn(device)).body.athleteId as string;
    await send(
      world,
      'POST',
      `/v1/moderation/athletes/${athleteId}/suspend`,
      await moderatorToken(world),
      { reason: 'Checked against the rules', statement: TEST_STATEMENT },
    );
    world.clock.ms += 60_000;
    return send(
      world,
      'POST',
      '/v1/auth/leave-session',
      undefined,
      await device.statement(await world.nonceFor(device)),
    );
  },
  getSession: async (world) =>
    send(world, 'GET', '/v1/auth/session', (await signedIn(world)).token),
  deleteSession: async (world) =>
    send(world, 'DELETE', '/v1/auth/session', (await signedIn(world)).token),
  setDisplayName: async (world) =>
    send(world, 'POST', '/v1/auth/display-name', (await signedIn(world)).token, {
      displayName: 'Bea',
    }),
  getAthlete: async (world) => {
    const other = await world.signIn(await testDevice());
    const { token } = await signedIn(world);
    return send(world, 'GET', `/v1/athletes/${other.body.athleteId as string}`, token);
  },
  createRoomTicket: async (world) => {
    await world.freshRead((store) =>
      store.putRoom({
        id: 'room-1',
        kind: 'race',
        visibility: 'private',
        routeSha256: 'a'.repeat(64),
        physicsVersion: 1,
      }),
    );
    return send(world, 'POST', '/v1/rooms/room-1/ticket', (await signedIn(world)).token, {
      declaredMassKilograms: 72,
    });
  },
  listDevices: async (world) =>
    send(world, 'GET', '/v1/auth/devices', (await signedIn(world)).token),
  revokeDevice: async (world) => {
    const { token } = await signedIn(world);
    const code = await world.call('POST', '/v1/auth/link-codes', { token });
    const second = await testDevice();
    await world.call('POST', '/v1/auth/link', {
      body: {
        ...(await second.statement(await world.nonceFor(second), { purpose: LINK_PURPOSE })),
        linkCode: (code.body as { linkCode: string }).linkCode,
      },
    });
    return send(world, 'POST', `/v1/auth/devices/${second.publicKey}/revoke`, token, {});
  },
  sealedRequest: async (world) => {
    const { device, token } = await signedIn(world);
    const sealed = await sealFor(world, {
      path: '/v1/auth/session',
      token,
      signer: device.signingKey,
    });
    return sendEnvelope(world.url, sealed.envelope, token);
  },
  createLinkCode: async (world) =>
    send(world, 'POST', '/v1/auth/link-codes', (await signedIn(world)).token),
  linkDevice: async (world) => {
    const { token } = await signedIn(world);
    const code = await world.call('POST', '/v1/auth/link-codes', { token });
    const second = await testDevice();
    return send(world, 'POST', '/v1/auth/link', undefined, {
      ...(await second.statement(await world.nonceFor(second), { purpose: LINK_PURPOSE })),
      linkCode: (code.body as { linkCode: string }).linkCode,
    });
  },
  // #2782: this world names its owner in the environment, which refuses every
  // claim (ADR 0080 Q-2), so the claim's success is a world of its own.
  claimInstanceOwner: async () => {
    const unclaimed = await startIdentityInstance();
    try {
      const minted = await unclaimed.identity.ownerClaim.mint('admin_loopback');
      if (minted === 'claimed') throw new Error('a fresh world is claimed');
      const device = await testDevice();
      const answer = await unclaimed.request('POST', '/v1/auth/owner-claim', {
        body: { publicKey: device.publicKey, claimCode: minted.code },
        signer: device,
      });
      return new Response(await answer.arrayBuffer(), {
        status: answer.status,
        headers: answer.headers,
      });
    } finally {
      await unclaimed.close();
    }
  },
  recoverAccount: async (world) => {
    const session = await world.signIn(await testDevice());
    const [code] = session.body.recoveryCodes as string[];
    const replacement = await testDevice();
    return send(world, 'POST', '/v1/auth/recover', undefined, {
      ...(await replacement.statement(await world.nonceFor(replacement), {
        purpose: RECOVER_PURPOSE,
      })),
      recoveryCode: code,
      // The full reset (#1194), so the answer's optional new codes are checked too.
      reset: true,
    });
  },
  startRoom: async (world) =>
    send(world, 'POST', '/v1/rooms/room-1/start', (await signedIn(world)).token),
  reportInRoom: async (world) => {
    const { token } = await signedIn(world);
    const room = await madeRoom(world, token);
    SEATS.set(`${room.roomId}:1`, await anotherAthlete(world));
    return send(world, 'POST', `/v1/rooms/${room.roomId}/reports`, token, {
      riderId: 1,
      reason: 'cheating',
    });
  },
  removeFromMyRoom: async (world) => {
    const { token } = await signedIn(world);
    const room = await madeRoom(world, token);
    SEATS.set(`${room.roomId}:1`, await anotherAthlete(world));
    return send(world, 'POST', `/v1/rooms/${room.roomId}/remove`, token, {
      riderId: 1,
      reason: 'Abusive in the lobby',
    });
  },
  removeFromRoom: async (world) =>
    send(
      world,
      'POST',
      `/v1/moderation/rooms/room-1/athletes/${await anotherAthlete(world)}/remove`,
      await moderatorToken(world),
      { reason: 'Cheating, from a flag', statement: TEST_STATEMENT },
    ),
  createRoom: async (world) =>
    send(world, 'POST', '/v1/rooms', (await signedIn(world)).token, roomBody()),
  joinRoom: async (world) => {
    const room = await madeRoom(world, (await signedIn(world)).token);
    return send(world, 'POST', '/v1/rooms/join', (await signedIn(world)).token, {
      code: room.code,
    });
  },
  // #788: a public room listed, and joined from the listing, by adults.
  listPublicRooms: async (world) => {
    const { token } = await adultIn(world);
    await madePublicRoom(world, token);
    return send(world, 'GET', '/v1/rooms/public', token);
  },
  joinPublicRoom: async (world) => {
    const room = await madePublicRoom(world, (await adultIn(world)).token);
    return send(world, 'POST', `/v1/rooms/${room.roomId}/join`, (await adultIn(world)).token);
  },
  getRoomRoute: async (world) => {
    const { token } = await signedIn(world);
    const room = await madeRoom(world, token);
    return send(world, 'GET', `/v1/rooms/${room.roomId}/route`, token);
  },
  getRoomResults: async (world) => {
    const rider = await riderIn(world, await testDevice());
    const room = await madeRoom(world, rider.token);
    await world.freshRead((store) =>
      store.putResult({
        roomId: room.roomId,
        athleteId: rider.athleteId,
        finishMs: 61_000,
        flags: 1,
        place: 1,
        wattsPerKilogram: 7.21,
        flaggedDurationsSeconds: [60],
      }),
    );
    // Read once the race is over, and not before (#785, ADR 0028 D-7.7).
    await world.freshRead((store) => store.markRaceFinished(room.roomId, 1_790_000_100));
    return send(world, 'GET', `/v1/rooms/${room.roomId}/results`, rider.token);
  },
  blockFromRaceResult: async (world) => {
    const rider = await riderIn(world, await testDevice());
    const other = await riderIn(world, await testDevice());
    const room = await madeRoom(world, rider.token);
    for (const [athleteId, place] of [
      [rider.athleteId, 1],
      [other.athleteId, 2],
    ] as const) {
      await world.freshRead((store) =>
        store.putResult({
          roomId: room.roomId,
          athleteId,
          finishMs: 61_000 * place,
          flags: 0,
          place,
          wattsPerKilogram: 4,
          flaggedDurationsSeconds: [],
        }),
      );
    }
    await world.freshRead((store) => store.markRaceFinished(room.roomId, 1_790_000_100));
    return send(world, 'POST', `/v1/rooms/${room.roomId}/blocks`, rider.token, { row: 2 });
  },
  requestEmailRecovery: (world) =>
    send(world, 'POST', '/v1/auth/recover/email', undefined, { address: 'anna@example.org' }),
  // #3509: a username, where the instance takes them.
  agreeToHealthData: async (world) =>
    send(world, 'POST', '/v1/auth/health-data-consent', (await signedIn(world)).token, {
      consentsToHealthData: true,
      healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    }),
  setUsername: async (world) =>
    send(world, 'POST', '/v1/auth/username', (await signedIn(world)).token, {
      username: 'happy-rider',
    }),
  requestBillingMail: (world) =>
    send(world, 'POST', '/v1/billing/mail', undefined, { address: 'anna@example.org' }),
  createBillingSession: async (world) => {
    // A billing code is mailed only to an ESTABLISHED address: give one,
    // confirm it and wait out its week, then ask.
    const { token } = await signedIn(world);
    await world.call('POST', '/v1/auth/recovery-email', {
      token,
      body: { address: 'billing@example.org' },
    });
    const confirmation = world.confirmations.at(-1)?.token;
    await world.call('POST', '/v1/auth/recovery-email/confirm', {
      token,
      body: { token: confirmation },
    });
    world.clock.ms += 8 * 24 * 60 * 60_000;
    await world.call('POST', '/v1/billing/mail', { body: { address: 'billing@example.org' } });
    await world.identity.mailSettled();
    return send(world, 'POST', '/v1/billing/session', undefined, {
      token: world.mail.at(-1)?.token,
    });
  },
  setRecoveryEmail: async (world) =>
    send(world, 'POST', '/v1/auth/recovery-email', (await signedIn(world)).token, {
      address: 'bea@example.org',
    }),
  confirmRecoveryEmail: async (world) => {
    const { token } = await signedIn(world);
    await world.call('POST', '/v1/auth/recovery-email', {
      token,
      body: { address: 'cat@example.org' },
    });
    const mailed = world.confirmations.at(-1)?.token;
    return send(world, 'POST', '/v1/auth/recovery-email/confirm', token, { token: mailed });
  },
  clearRecoveryEmail: async (world) => {
    const { token } = await signedIn(world);
    await world.call('POST', '/v1/auth/recovery-email', {
      token,
      body: { address: 'dee@example.org' },
    });
    const mailed = world.confirmations.at(-1)?.token;
    await world.call('POST', '/v1/auth/recovery-email/confirm', { token, body: { token: mailed } });
    // Held, and cleared by the key that bound it (#1194).
    return send(world, 'POST', '/v1/auth/recovery-email/clear', token, {
      address: 'dee@example.org',
    });
  },
  resetRecovery: async (world) => {
    const session = await world.signIn(await testDevice());
    const [code] = session.body.recoveryCodes as string[];
    return send(world, 'POST', '/v1/auth/recovery/reset', session.body.sessionToken as string, {
      recoveryCode: code,
    });
  },
  ...SYNC_HAPPY_CALLS,
  ...SEGMENT_HAPPY_CALLS,
  ...EVENT_HAPPY_CALLS,
  // #69: the moderators' integrity log, with an entry in it.
  listSegmentIntegrityLog: async (world) => {
    await SEGMENT_HAPPY_CALLS.flagSegmentHazard!(world);
    return send(world, 'GET', '/v1/moderation/segment-log', await moderatorToken(world));
  },
  // #1199: a rider's own hosted key and consent — each with both set, so the
  // nullable objects are read as objects.
  getHostedModelSettings: async (world) => {
    const { token } = await signedIn(world);
    await hostedBoth(world, token);
    return send(world, 'GET', '/v1/analysis/hosted', token);
  },
  setHostedModelKey: async (world) => {
    const { token } = await signedIn(world);
    await send(world, 'POST', '/v1/analysis/hosted/consent', token, {
      endpoint: 'https://models.example',
    });
    return send(world, 'POST', '/v1/analysis/hosted/key', token, {
      url: 'https://models.example/v1',
      model: 'a-model',
      key: 'sk-0123456789',
    });
  },
  clearHostedModelKey: async (world) => {
    const { token } = await signedIn(world);
    await hostedBoth(world, token);
    return send(world, 'DELETE', '/v1/analysis/hosted/key', token);
  },
  recordHostedConsent: async (world) => {
    const { token } = await signedIn(world);
    await send(world, 'POST', '/v1/analysis/hosted/key', token, {
      url: 'https://models.example/v1',
      model: 'a-model',
      key: 'sk-0123456789',
    });
    return send(world, 'POST', '/v1/analysis/hosted/consent', token, {
      endpoint: 'https://models.example',
    });
  },
  withdrawHostedConsent: async (world) => {
    const { token } = await signedIn(world);
    await hostedBoth(world, token);
    return send(world, 'DELETE', '/v1/analysis/hosted/consent', token);
  },
  // #2709: a local model offered to every rider, and one that answers at once.
  // A race that takes the one model slot lets it go again, so the next call's
  // rider is not `tactics_busy`.
  getBotTactics: async (world) =>
    send(world, 'GET', '/v1/analysis/tactics', (await signedIn(world)).token),
  recordBotTacticsConsent: async (world) => {
    const { token } = await signedIn(world);
    const status = (await (await send(world, 'GET', '/v1/analysis/tactics', token)).json()) as {
      instance: string;
      modelAddress: string;
    };
    return send(world, 'POST', '/v1/analysis/tactics/consent', token, {
      instance: status.instance,
      modelAddress: status.modelAddress,
    });
  },
  withdrawBotTacticsConsent: async (world) => {
    const { token } = await signedIn(world);
    expect((await consentToTactics(world, token)).status).toBe(200);
    return send(world, 'DELETE', '/v1/analysis/tactics/consent', token);
  },
  startBotTacticsRace: async (world) => {
    const { token } = await signedIn(world);
    expect((await consentToTactics(world, token)).status).toBe(200);
    const started = await send(world, 'POST', '/v1/analysis/tactics/start', token);
    await send(world, 'POST', '/v1/analysis/tactics/end', token);
    await world.tactics.idle();
    return started;
  },
  decideBotTactics: async (world) => {
    const { token } = await signedIn(world);
    expect((await consentToTactics(world, token)).status).toBe(200);
    const decided = await send(world, 'POST', '/v1/analysis/tactics/decide', token, {
      input: TACTICS_INPUT,
    });
    await send(world, 'POST', '/v1/analysis/tactics/end', token);
    return decided;
  },
  // #2712: the AI pacer's one decision, under the same consent and slot.
  decidePacer: async (world) => {
    const { token } = await signedIn(world);
    expect((await consentToTactics(world, token)).status).toBe(200);
    const decided = await send(world, 'POST', '/v1/analysis/pacer/decide', token, {
      input: PACER_INPUT,
    });
    await send(world, 'POST', '/v1/analysis/tactics/end', token);
    return decided;
  },
  // #2835: the pacer's warm-up, which claims no slot.
  warmPacer: async (world) => {
    const { token } = await signedIn(world);
    expect((await consentToTactics(world, token)).status).toBe(200);
    const warmed = await send(world, 'POST', '/v1/analysis/pacer/warm', token);
    await world.tactics.idle();
    return warmed;
  },
  endBotTacticsRace: async (world) => {
    const { token } = await signedIn(world);
    expect((await consentToTactics(world, token)).status).toBe(200);
    await send(world, 'POST', '/v1/analysis/tactics/start', token);
    await world.tactics.idle();
    return send(world, 'POST', '/v1/analysis/tactics/end', token);
  },
  // #1251: nothing is held, so the answer is `not-ready` and nothing is sent
  // anywhere — still the route's own 200 and its declared shape.
  sendHostedTestQuestion: async (world) => {
    const { token } = await signedIn(world);
    return send(world, 'POST', '/v1/analysis/hosted/test', token);
  },
  searchHistory: async (world) => {
    const { token } = await signedIn(world);
    await send(world, 'POST', '/v1/sync/items/note/note-1', token, {
      body: JSON.stringify({ text: 'Hill repeats on Thursday felt strong.' }),
    });
    await world.history.idle();
    return send(world, 'POST', '/v1/history/search', token, {
      query: 'hill repeats',
      limit: 6,
      characters: 5_400,
    });
  },
};

describe('every route answers with the shape its entry declares', () => {
  let instance: TestInstance;
  let world: IdentityInstance;
  let keysStore: StoreHarness;
  let keysClose: () => Promise<void> = () => Promise.resolve();
  beforeAll(async () => {
    // Probes that answer as a healthy instance with metrics on, so /ready and
    // /metrics answer their success; a probe-less instance is the other half.
    const probes = {
      ready: () =>
        assessReadiness({
          database: () => Promise.resolve(true),
          migrations: () => Promise.resolve('at-head' as const),
          rooms: () => true,
        }),
      metrics: (authorization: string | null) =>
        Promise.resolve(authorization === null ? 'oyl_rooms{worker="0"} 0\n' : undefined),
      startRoom: () => Promise.resolve('started' as const),
      // #789: the seats a room holds, as the happy calls above set them.
      seatOf: (roomId: string, riderId: number) => {
        const athleteId = SEATS.get(`${roomId}:${String(riderId)}`);
        return Promise.resolve(athleteId === undefined ? undefined : { athleteId, tick: 42 });
      },
      removeFromRoom: () => Promise.resolve(true),
    };
    // The instance's own keys (#1189), over a store of their own, so
    // `/v1/instance/keys` answers its success.
    keysStore = await createStoreHarness();
    const store = await openSqlStore(keysStore.path);
    keysClose = () => store.close();
    instance = await startTestInstance({
      probes,
      // #3733: a security.txt set, so it answers its success. #3882: the
      // route compares Expires with the clock, so a date no run reaches.
      config: {
        // #4006: the project's documents are served, so each answers its page.
        projectDocuments: true,
        consumerHealthDataPage: true,
        securityTxt: {
          contact: 'https://code.example.org/security/advisories/new',
          expires: '9999-12-31T00:00:00.000Z',
          canonical: 'https://ride.example/.well-known/security.txt',
        },
      },
      instanceKeys: createInstanceKeys({
        store,
        secret: secretBytes(3),
        origin: 'https://ride.example',
        now: () => 1_790_000_000,
      }),
    });
    moderator = await testDevice();
    world = await startIdentityInstance({
      emailRecovery: true,
      // #3509: usernames on, and mail links (so the billing routes answer).
      usernames: 'on',
      tlsEndsOnBox: true,
      probes,
      operateRooms: liveRooms,
      moderators: { owner: moderator.publicKey },
      // #788: public rooms on, so their routes answer their success.
      ...PUBLIC_ROOMS_ON,
      // #5129: and upcoming group rides.
      config: { legal: { ...PUBLIC_ROOMS_ON.config.legal, events: true }, eventJoins: true },
      analysis: {
        engine: INSTANT_ENGINE,
        // #1243: a re-plan that keeps the workout at once.
        replan: { run: () => Promise.resolve({ kind: 'proposed', proposal: null }) },
        available: () => true,
      },
      // #1106: a picture model that answers at once, as the engine above does.
      pictures: { local: { look: () => Promise.resolve({ ok: true, text: '{"rider":false}' }) } },
      // #2008: a routing engine that answers at once, in Valhalla's own shapes.
      routing: { engine: fakeValhalla().engine() },
      // #2709: a local model offered to every rider, answering every call with a decision.
      tactics: {
        local: OFFERED,
        fetch: chatServer((body) => (asksForPacer(body) ? PACER_ANSWER : ATTACK)).fetch,
      },
    });
  });
  afterAll(async () => {
    await instance.listening.close();
    await world.close();
    await keysClose();
    await keysStore.destroy();
  });

  const metadata = ROUTES.filter((route) => route.identity !== true);
  const identity = ROUTES.filter((route) => route.identity === true);

  it('has a successful call for every identity route, and no other', () => {
    expect(identity.length).toBeGreaterThan(0);
    expect(Object.keys(HAPPY_CALLS).sort()).toEqual(
      identity.map((route) => route.operationId).sort(),
    );
  });

  it.each(metadata.map((route) => [`${route.method} ${route.path}`, route] as const))(
    '%s',
    async (_, route) => {
      const response = await fetch(`${instance.url}${route.path}`, { method: route.method });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(
        `${route.response.contentType}; charset=utf-8`,
      );
      if (route.response.contentType === 'application/json') {
        expect(violations(await response.json(), route.response.schema)).toEqual([]);
      } else {
        expect(typeof (await response.text())).toBe('string');
      }
    },
  );

  it.each(identity.map((route) => [`${route.method} ${route.path}`, route] as const))(
    '%s',
    async (_, route) => {
      const call = HAPPY_CALLS[route.operationId];
      if (call === undefined) throw new Error(`no happy call for ${route.operationId}`);
      // A minute on, so every call has the per-address challenge allowance to itself.
      world.clock.ms += 60_000;
      const response = await call(world);
      if (route.response.contentType === 'none') {
        expect(response.status, await response.clone().text()).toBe(204);
        expect(await response.text()).toBe('');
      } else if (
        route.response.contentType === 'application/json' ||
        route.response.contentType === 'sealed'
      ) {
        const body: unknown = await response.json();
        expect(response.status, JSON.stringify(body)).toBe(route.accepted === true ? 202 : 200);
        expect(violations(body, route.response.schema)).toEqual([]);
      } else if (route.response.contentType === 'application/octet-stream') {
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('application/octet-stream');
        expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
      } else if (route.response.contentType === 'text/html') {
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
        expect(await response.text()).toMatch(/^<!doctype html>/);
      } else if (route.response.contentType === 'text/event-stream') {
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('text/event-stream');
        // The opened events' kinds, in order: the stream ran to its result.
        expect((await response.text()).split('\n')).toEqual(['progress', 'result', 'end']);
      } else {
        throw new Error('an identity route answers JSON, bytes, a stream or nothing');
      }
    },
  );

  it('answers `unavailable` from every identity route on an instance with no accounts', async () => {
    // A sealed-only route is not reachable in plaintext at all (#1191): on an
    // instance with no accounts it is `/v1/sealed` that answers `unavailable`.
    for (const route of identity.filter((each) => each.sealed !== 'only')) {
      const response = await fetch(`${instance.url}${route.path.replace(/\{[A-Za-z]+\}/g, 'x')}`, {
        method: route.method,
        headers: { 'content-type': 'application/json' },
        ...(route.method === 'GET' ? {} : { body: '{}' }),
      });
      expect(response.status, `${route.method} ${route.path}`).toBe(503);
    }
  });

  it('the checker itself rejects a body that does not match — the control', () => {
    const health = ROUTES.find((route) => route.path === '/health');
    if (health?.response.contentType !== 'application/json') throw new Error('no /health');
    expect(violations({ status: 'ok', version: '1' }, health.response.schema)).toEqual([
      '$.commit: missing',
    ]);
    expect(violations({ status: 'ok', version: 1, commit: null }, health.response.schema)).toEqual([
      '$.version: integer is not string',
    ]);
    expect(
      violations({ status: 'ok', version: '1', commit: null, extra: true }, health.response.schema),
    ).toEqual(['$.extra: not declared']);
  });
});
