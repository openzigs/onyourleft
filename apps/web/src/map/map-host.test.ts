// SPDX-License-Identifier: AGPL-3.0-or-later

/** The map host's gate — #5060, ADR 0124 D-4. */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createMapHosts,
  FAILURES_BEFORE_PAUSE,
  FIRST_PAUSE_MS,
  LONGEST_PAUSE_MS,
  LONGEST_READ_MS,
  MapHostPaused,
  NO_ANSWER_MS,
  PAUSE_SPREAD,
  RETRY_AFTER_MS,
  SLOWEST_CONNECTION,
  type MapHostGate,
  type MapHosts,
} from './map-host';
import { REFUSALS } from './map-host-testing';

const URL_ = 'https://tiles.example.org/basemap.pmtiles';

interface Clocked {
  readonly hosts: MapHosts;
  readonly gate: MapHostGate;
  readonly pass: (ms: number) => void;
  readonly set: (state: { online: boolean }) => void;
  /** Every wait between two tries of one request, in order. */
  readonly waits: number[];
  /** How many time limits are still running. */
  readonly running: () => number;
}

function clocked(random = 0): Clocked {
  let now = 1_000_000;
  let online = true;
  const waits: number[] = [];
  const timers = new Set<{ readonly at: number; readonly late: () => void }>();
  const hosts = createMapHosts({
    now: () => now,
    random: () => random,
    online: () => online,
    wait: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    after: (ms, late) => {
      const timer = { at: now + ms, late };
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
  });
  return {
    hosts,
    waits,
    running: () => timers.size,
    gate: hosts.gate(URL_),
    pass: (ms) => {
      now += ms;
      for (const timer of [...timers]) {
        if (timer.at <= now && timers.delete(timer)) timer.late();
      }
    },
    set: (state) => {
      online = state.online;
    },
  };
}

/** A host that counts what it is asked, and answers as told. */
function host(answer: () => Promise<Response>) {
  const it_ = { asked: 0, answer };
  const ask = (gate: MapHostGate, signal?: AbortSignal): Promise<unknown> =>
    gate
      .ask(() => {
        it_.asked += 1;
        return it_.answer();
      }, signal)
      .catch((error: unknown) => error);
  return Object.assign(it_, { ask });
}

const fine = (): Promise<Response> => Promise.resolve(new Response(null, { status: 206 }));

describe.each(REFUSALS)('$name', ({ answer, atOnce }) => {
  it('closes the gate, and nothing more is sent however often it is asked', async () => {
    const { gate } = clocked();
    const tiles = host(answer);
    for (let tile = 0; tile < 600; tile += 1) await tiles.ask(gate);
    expect(tiles.asked).toBe(atOnce ? 1 : FAILURES_BEFORE_PAUSE);
    expect(gate.closed).toBe(true);
    expect(await tiles.ask(gate)).toBeInstanceOf(MapHostPaused);
  });

  it('is asked once after each pause, and each pause is twice the last up to its limit', async () => {
    const { gate, pass } = clocked();
    const tiles = host(answer);
    for (let tile = 0; tile < 10; tile += 1) await tiles.ask(gate);
    const first = tiles.asked;
    const longest = LONGEST_PAUSE_MS[atOnce ? 'refused' : 'failing'];
    for (let pause = 0; pause < 8; pause += 1) {
      const length = Math.min(FIRST_PAUSE_MS * 2 ** pause, longest);
      pass(length - 1);
      await tiles.ask(gate);
      expect(tiles.asked, `before pause ${String(pause)} ends`).toBe(first + pause);
      pass(1);
      await Promise.all(Array.from({ length: 20 }, () => tiles.ask(gate)));
      expect(tiles.asked, `after pause ${String(pause)}`).toBe(first + pause + 1);
    }
  });

  it('opens again on the first answer, and those who waited for it are let through', async () => {
    const { gate, pass } = clocked();
    const tiles = host(answer);
    for (let tile = 0; tile < 10; tile += 1) await tiles.ask(gate);
    tiles.answer = fine;
    tiles.asked = 0;
    pass(FIRST_PAUSE_MS);
    const answers = await Promise.all(Array.from({ length: 20 }, () => tiles.ask(gate)));
    expect(answers.every((each) => each instanceof Response)).toBe(true);
    expect(tiles.asked).toBe(20);
    // And a later refusal starts from the shortest pause again.
    tiles.answer = answer;
    for (let tile = 0; tile < 10; tile += 1) await tiles.ask(gate);
    pass(FIRST_PAUSE_MS);
    expect(gate.closed).toBe(false);
  });

  it('makes the rider’s sentence due once, and never again', async () => {
    const { gate, hosts, pass } = clocked();
    const tiles = host(answer);
    let changes = 0;
    hosts.notice.subscribe(() => {
      changes += 1;
    });
    expect(hosts.notice.state()).toBe('none');
    for (let tile = 0; tile < 10; tile += 1) await tiles.ask(gate);
    expect(hosts.notice.state()).toBe('due');
    hosts.notice.claim('ride');
    hosts.notice.claim('shell');
    expect(hosts.notice.state()).toBe('ride');
    hosts.notice.dismiss();
    for (let pause = 0; pause < 5; pause += 1) {
      pass(LONGEST_PAUSE_MS.refused);
      await tiles.ask(gate);
    }
    hosts.notice.claim('shell');
    expect(hosts.notice.state()).toBe('said');
    expect(changes).toBe(3);
  });
});

describe('a request the host fails to answer', () => {
  it('is made again after half a second and after one, and then the host is left alone', async () => {
    const { gate, hosts, waits } = clocked();
    const map = host(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await map.ask(gate)).toBeInstanceOf(TypeError);
    expect(map.asked).toBe(FAILURES_BEFORE_PAUSE);
    expect(waits).toStrictEqual([RETRY_AFTER_MS, 2 * RETRY_AFTER_MS]);
    // The one request the ride map opens with is enough for the rider to be told.
    expect(hosts.notice.state()).toBe('due');
  });

  it('is answered by its second try when one moment was lost, and nobody is told', async () => {
    const { gate, hosts } = clocked();
    const map = host(() =>
      map.asked === 1 ? Promise.resolve(new Response(null, { status: 503 })) : fine(),
    );
    expect(((await map.ask(gate)) as Response).status).toBe(206);
    expect(map.asked).toBe(2);
    expect(hosts.notice.state()).toBe('none');
  });

  it('is tried three times at most, though others are answered between its tries', async () => {
    const { gate } = clocked();
    const map = host(async () => {
      await gate.ask(fine);
      throw new TypeError('Failed to fetch');
    });
    for (let tile = 1; tile <= 5; tile += 1) {
      await map.ask(gate);
      expect(map.asked).toBe(tile * FAILURES_BEFORE_PAUSE);
    }
    expect(gate.closed).toBe(false);
  });

  it('is not made again once it was given up on', async () => {
    const { gate, pass } = clocked();
    const stop = new AbortController();
    const map = host(() => {
      pass(NO_ANSWER_MS);
      stop.abort();
      return Promise.reject(new DOMException('stopped', 'AbortError'));
    });
    await map.ask(gate, stop.signal);
    expect(map.asked).toBe(1);
  });
});

/** A request that is never answered, whatever is done to stop it. */
const never = (): Promise<Response> => new Promise(() => undefined);

/** Lets everything that can go on without the clock go on. */
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

describe('a host that takes a request and says nothing', () => {
  it('is left alone after ten seconds, though no caller ever gives up, and the rider is told', async () => {
    const { gate, hosts, pass } = clocked();
    const tiles = host(never);
    const asks = Array.from({ length: 50 }, () => tiles.ask(gate));
    pass(NO_ANSWER_MS - 1);
    await settle();
    expect(gate.closed).toBe(false);
    pass(1);
    const outcomes = await Promise.all(asks);
    expect(outcomes.every((each) => each instanceof Error)).toBe(true);
    expect(gate.closed).toBe(true);
    expect(hosts.notice.state()).toBe('due');
    expect(tiles.asked).toBe(50);
  });

  it('holds up those who wait for the trial ten seconds and no more', async () => {
    const { gate, pass } = clocked();
    const tiles = host(() => Promise.resolve(new Response(null, { status: 429 })));
    await tiles.ask(gate);
    tiles.answer = never;
    pass(FIRST_PAUSE_MS);
    const trial = tiles.ask(gate);
    const waiting = tiles.ask(gate);
    pass(NO_ANSWER_MS);
    expect(await trial).toMatchObject({ name: 'TimeoutError' });
    expect(await waiting).toBeInstanceOf(MapHostPaused);
    expect(tiles.asked).toBe(2);
    // The second pause, twice the first, and then it is asked again.
    pass(2 * FIRST_PAUSE_MS - 1);
    expect(gate.closed).toBe(true);
    pass(1);
    tiles.answer = fine;
    expect(await tiles.ask(gate)).toBeInstanceOf(Response);
  });

  it('does not keep a waiting request whose caller gives it up, before or while it waits', async () => {
    const { gate, pass } = clocked();
    const tiles = host(() => Promise.resolve(new Response(null, { status: 429 })));
    await tiles.ask(gate);
    tiles.answer = never;
    pass(FIRST_PAUSE_MS);
    void tiles.ask(gate);
    const left = new AbortController();
    left.abort();
    expect(await tiles.ask(gate, left.signal)).toBe(left.signal.reason);
    const leaves = new AbortController();
    const waiting = tiles.ask(gate, leaves.signal);
    leaves.abort();
    expect(await waiting).toBe(leaves.signal.reason);
    // Only the refused one and the trial were ever sent.
    expect(tiles.asked).toBe(2);
  });
});

describe('the clock the app itself runs on', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stops a request nobody answers after ten seconds, with nothing handed in', async () => {
    vi.useFakeTimers();
    const gate = createMapHosts({ online: () => true }).gate(URL_);
    let stop: AbortSignal | undefined;
    const given = new AbortController();
    const outcome = gate
      .ask((signal) => {
        stop = signal;
        return never();
      }, given.signal)
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(NO_ANSWER_MS - 1);
    expect(stop?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(stop?.aborted).toBe(true);
    given.abort();
    await vi.runAllTimersAsync();
    expect(await outcome).toBeInstanceOf(Error);
  });

  it('leaves no timer running behind an answer', async () => {
    vi.useFakeTimers();
    await createMapHosts({ online: () => true })
      .gate(URL_)
      .ask(fine);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('reads that share one connection, and say nothing until their last byte', () => {
  const KB = 1_000;

  /** `rate` bytes a millisecond, split evenly between the reads on it, as #5073's review ran it. */
  function connection(rate: number) {
    const { gate, hosts, pass } = clocked();
    const under = new Set<{ left: number; readonly done: () => void }>();
    const outcomes: unknown[] = [];
    const read = (bytes: number): void => {
      void gate
        .ask(
          (stop) =>
            new Promise<object>((resolve, reject) => {
              const one = {
                left: bytes,
                done: () => {
                  resolve({});
                },
              };
              under.add(one);
              stop.addEventListener('abort', () => {
                under.delete(one);
                reject(new DOMException('stopped', 'AbortError'));
              });
            }),
          undefined,
          undefined,
          bytes,
        )
        .then(
          () => outcomes.push('arrived'),
          (error: unknown) => outcomes.push(error),
        );
    };
    const run = async (ms: number): Promise<void> => {
      for (let at = 0; at < ms; at += 100) {
        const share = (rate * 100) / under.size;
        for (const one of [...under]) {
          one.left -= share;
          if (one.left <= 0 && under.delete(one)) one.done();
        }
        // An answer is heard before the clock says it is late.
        await settle();
        pass(100);
      }
      await settle();
    };
    return { gate, hosts, outcomes, read, run };
  }

  it.each([
    ['200 kbit/s, 8 tiles of 60 KB', 25, 8, 60 * KB],
    ['300 kbit/s, 12 tiles of 100 KB', 37.5, 12, 100 * KB],
  ])('%s: every one arrives, and nobody is told', async (_, rate, tiles, bytes) => {
    const { gate, hosts, outcomes, read, run } = connection(rate);
    for (let tile = 0; tile < tiles; tile += 1) read(bytes);
    await run((tiles * bytes) / rate + 200);
    expect(outcomes).toStrictEqual(Array.from({ length: tiles }, () => 'arrived'));
    expect(gate.closed).toBe(false);
    expect(hosts.notice.state()).toBe('none');
  });

  it('allows for reads begun after one that had the connection to itself', async () => {
    // Alone the first would be given 17.5 s; with the others beside it, it needs 23.
    const { outcomes, read, run } = connection(25);
    read(60 * KB);
    await run(500);
    for (let tile = 0; tile < 11; tile += 1) read(60 * KB);
    await run(29_000);
    expect(outcomes).toStrictEqual(Array.from({ length: 12 }, () => 'arrived'));
  });

  /** When a read that never arrives is given up, beside `others` begun `after` ms later. */
  const givenUpAt = async (bytes: number, others: readonly number[], later = 0) => {
    const { gate, pass } = clocked();
    let stopped = false;
    const ask = (size: number, first: boolean): void => {
      void gate
        .ask(
          (stop) => {
            if (first) {
              stop.addEventListener('abort', () => {
                stopped = true;
              });
            }
            return never();
          },
          undefined,
          undefined,
          size,
        )
        .catch(() => undefined);
    };
    ask(bytes, true);
    pass(later);
    for (const other of others) ask(other, false);
    let at = later;
    while (!stopped && at < 10 * LONGEST_READ_MS) {
      pass(500);
      at += 500;
      await settle();
    }
    return at;
  };

  it('gives a silent read ten seconds, and what it and those beside it bring in', async () => {
    const each = 8 * KB;
    expect(await givenUpAt(each, [])).toBe(NO_ANSWER_MS + each / SLOWEST_CONNECTION);
    expect(await givenUpAt(each, [each, each])).toBe(
      NO_ANSWER_MS + (3 * each) / SLOWEST_CONNECTION,
    );
    // Begun while it was under way: they take its share from then on.
    expect(await givenUpAt(each, [each, each], 5_000)).toBe(
      NO_ANSWER_MS + (3 * each) / SLOWEST_CONNECTION,
    );
  });

  it('never gives one more than a minute, so a view of tiles does not hide a silent host', async () => {
    const view = Array.from({ length: 16 }, () => 300 * KB);
    expect(await givenUpAt(300 * KB, view)).toBe(LONGEST_READ_MS);
  });

  it('does not count a read that is over against the next', async () => {
    const { gate, pass, running } = clocked();
    await gate.ask(fine, undefined, undefined, 400 * KB);
    void gate.ask(never, undefined, undefined, 8 * KB).catch(() => undefined);
    pass(NO_ANSWER_MS + (8 * KB) / SLOWEST_CONNECTION);
    expect(running()).toBe(0);
  });

  it('leaves a request that is answered by its beginning its ten seconds', async () => {
    const { gate, pass } = clocked();
    void gate.ask(never, undefined, undefined, 400 * KB).catch(() => undefined);
    const heights = host(never).ask(gate);
    for (let tries = 0; tries < FAILURES_BEFORE_PAUSE; tries += 1) {
      pass(NO_ANSWER_MS);
      await settle();
    }
    expect(await Promise.race([heights, settle()])).toMatchObject({ name: 'TimeoutError' });
  });
});

describe('the signal a request is handed', () => {
  /** Asks once, and gives what `run` was handed. */
  const handed = async (
    gate: MapHostGate,
    answer: () => Promise<Response>,
    signal?: AbortSignal,
  ): Promise<{ readonly stop: AbortSignal; readonly outcome: Promise<unknown> }> => {
    let stop: AbortSignal | undefined;
    const outcome = gate
      .ask((given) => {
        stop = given;
        return answer();
      }, signal)
      .catch((error: unknown) => error);
    await settle();
    if (stop === undefined) throw new Error('nothing was sent');
    return { stop, outcome };
  };

  it('stops the request when its time is up', async () => {
    const { gate, pass } = clocked();
    const { stop } = await handed(gate, never);
    expect(stop.aborted).toBe(false);
    pass(NO_ANSWER_MS);
    await settle();
    expect(stop.aborted).toBe(true);
  });

  it('follows the caller’s, and goes on doing so while an answer’s body arrives', async () => {
    const { gate, pass, running } = clocked();
    const caller = new AbortController();
    const { stop, outcome } = await handed(gate, fine, caller.signal);
    expect(await outcome).toBeInstanceOf(Response);
    // Its beginning came in time, so the limit no longer applies.
    expect(running()).toBe(0);
    pass(NO_ANSWER_MS);
    expect(stop.aborted).toBe(false);
    caller.abort();
    expect(stop.aborted).toBe(true);
    expect(stop.reason).toBe(caller.signal.reason);
  });

  it('is already stopped for a caller that had given up', async () => {
    const { gate } = clocked();
    const { stop } = await handed(gate, fine, AbortSignal.abort());
    expect(stop.aborted).toBe(true);
  });

  it('stops an answer whose reader refused it half read', async () => {
    const { gate } = clocked();
    const { stop } = await handed(gate, () =>
      Promise.reject(Object.assign(new Error('a whole file'), { status: 200 })),
    );
    expect(stop.aborted).toBe(true);
  });
});

describe('what is not a refusal', () => {
  it.each([200, 206, 304, 404, 416])('HTTP %i never closes it', async (status) => {
    const { gate, hosts } = clocked();
    const tiles = host(() => Promise.resolve(new Response(null, { status })));
    for (let tile = 0; tile < 50; tile += 1) await tiles.ask(gate);
    expect(tiles.asked).toBe(50);
    expect(hosts.notice.state()).toBe('none');
  });

  it('a device that says it is offline is not told the map is unavailable', async () => {
    const { gate, hosts, set } = clocked();
    set({ online: false });
    const tiles = host(() => Promise.reject(new TypeError('Failed to fetch')));
    for (let tile = 0; tile < 50; tile += 1) await tiles.ask(gate);
    gate.found('failing');
    expect(gate.closed).toBe(false);
    expect(hosts.notice.state()).toBe('none');
  });

  it('a request given up on early says nothing; one left unanswered is a failure', async () => {
    const { gate, pass } = clocked();
    const gaveUp = async (after: number): Promise<void> => {
      const stop = new AbortController();
      await host(() => {
        pass(after);
        stop.abort();
        return Promise.reject(new DOMException('stopped', 'AbortError'));
      }).ask(gate, stop.signal);
    };
    for (let tile = 0; tile < 50; tile += 1) await gaveUp(NO_ANSWER_MS - 1);
    expect(gate.closed).toBe(false);
    for (let tile = 0; tile < FAILURES_BEFORE_PAUSE; tile += 1) await gaveUp(NO_ANSWER_MS);
    expect(gate.closed).toBe(true);
  });
});

describe('the pause', () => {
  it('is drawn longer at random, so riders stopped together do not all come back together', async () => {
    const { gate, pass } = clocked(1);
    await host(() => Promise.resolve(new Response(null, { status: 429 }))).ask(gate);
    pass(FIRST_PAUSE_MS * (1 + PAUSE_SPREAD) - 1);
    expect(gate.closed).toBe(true);
    pass(1);
    expect(gate.closed).toBe(false);
  });

  it('is not lengthened by the requests already on their way when it began', async () => {
    const { gate, pass } = clocked();
    const tiles = host(() => Promise.resolve(new Response(null, { status: 429 })));
    await Promise.all([tiles.ask(gate), tiles.ask(gate), tiles.ask(gate), tiles.ask(gate)]);
    expect(tiles.asked).toBe(4);
    pass(FIRST_PAUSE_MS);
    expect(gate.closed).toBe(false);
  });

  it('lets the next request through when the one tried was given up on', async () => {
    const { gate, pass } = clocked();
    await host(() => Promise.resolve(new Response(null, { status: 429 }))).ask(gate);
    pass(FIRST_PAUSE_MS);
    const stop = new AbortController();
    stop.abort();
    const early = host(() => Promise.reject(new DOMException('stopped', 'AbortError')));
    const next = host(fine);
    const [, answered] = await Promise.all([early.ask(gate, stop.signal), next.ask(gate)]);
    expect(answered).toBeInstanceOf(Response);
    expect(next.asked).toBe(1);
  });

  it('is one host’s: every address on it shares it, and another host’s is its own', async () => {
    const { hosts } = clocked();
    await host(() => Promise.resolve(new Response(null, { status: 429 }))).ask(hosts.gate(URL_));
    expect(hosts.gate('https://tiles.example.org/terrain.pmtiles').closed).toBe(true);
    expect(hosts.gate('https://other.example.org/basemap.pmtiles').closed).toBe(false);
  });

  it('is begun by an engine that makes its own requests, once a pause', () => {
    const { gate, pass } = clocked();
    gate.found('failing');
    gate.found('failing');
    expect(gate.closed).toBe(true);
    pass(FIRST_PAUSE_MS);
    expect(gate.closed).toBe(false);
  });

  it('is the shortest again once such an engine was answered, and not while it lasts', () => {
    const { gate, pass } = clocked();
    gate.found('failing');
    pass(FIRST_PAUSE_MS);
    gate.found('failing');
    // An answer to what was asked before the pause does not end it.
    gate.found('answered');
    expect(gate.closed).toBe(true);
    pass(2 * FIRST_PAUSE_MS);
    gate.found('answered');
    gate.found('failing');
    pass(FIRST_PAUSE_MS);
    expect(gate.closed).toBe(false);
  });

  it.each([
    [429, true],
    [206, false],
  ])(
    'is decided by the one request let through (%i), whatever an engine finds meanwhile',
    async (status, closed) => {
      const { gate, pass } = clocked();
      gate.found('refused');
      pass(FIRST_PAUSE_MS);
      let answer: (response: Response) => void = () => undefined;
      const trial = gate.ask(
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      );
      // A leg begun before the trial, answered from what the browser held.
      gate.found('answered');
      answer(new Response(null, { status }));
      await trial;
      expect(gate.closed).toBe(closed);
      if (closed) pass(2 * FIRST_PAUSE_MS - 1);
      expect(gate.closed).toBe(closed);
    },
  );

  it('names no address in what it throws (ADR 0004 D)', () => {
    expect(new MapHostPaused().message).not.toMatch(/https?:|tiles\.|\d/);
  });
});
