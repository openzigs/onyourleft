// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **When the map host refuses, stop asking it** — #5060, ADR 0124 D-4.
 *
 * The map host has a daily ceiling: past it every request is refused until
 * midnight UTC. Before this module a refusal was met by asking again: a route's
 * corridor read asked for each of its hundreds of tiles in turn, an open-world
 * ride asked for its heights every half minute, and the ride map stayed dead
 * until the app was restarted. Four modules ask the host for map data
 * (`world-data/corridor-source.ts`, `terrain/terrain-source.ts`,
 * `map/archive-reader.ts` and `routing/valhalla-browser-provider.ts`), and
 * each asks through the one {@link MapHostGate} of the host it reads.
 *
 * ## The rule
 *
 * - **Refused** (403 or 429, the ceiling's own answer among them): the gate
 *   closes at once.
 * - **Failing** (no answer, a 5xx, or {@link NO_ANSWER_MS} of silence): it
 *   closes after {@link FAILURES_BEFORE_PAUSE} in a row. A request that failed
 *   so is made again, after {@link RETRY_AFTER_MS} and then twice that, and no
 *   more: the ride map opens with a single request and never repeats it, so
 *   one lost moment left it empty for good. ⚠️ The ceiling's page
 *   carries no CORS header, so a browser hands this app a network error and
 *   not a status: a spent day usually looks like a dead host from here.
 * - **Closed**, a request fails at once with {@link MapHostPaused} and nothing
 *   is sent. After {@link FIRST_PAUSE_MS} **one** request is let through and
 *   the rest wait for its answer; if that fails the pause doubles, up to
 *   {@link LONGEST_PAUSE_MS}. Each pause is lengthened by a random part, so
 *   riders stopped at one moment do not all come back at another.
 * - **Any other answer**, a 404 included, opens it.
 *
 * The gate itself keeps that time, and stops the request when it is up: most
 * readers have no limit of their own, and the one let through after a pause
 * holds up all the others. A request that waits for it leaves when its own
 * caller gives it up.
 *
 * A reader that says nothing until its last byte is in (the ride map's) is given
 * longer, by the bytes of every such read under way beside it: they share one
 * connection, so eight tiles over a poor one all arrive late, and none is a host
 * that does not answer. {@link LONGEST_READ_MS} bounds it, so a host that falls
 * silent in the middle of a view of tiles is found out within a minute.
 *
 * A failure while the device says it is offline is not the host's and counts
 * for nothing: nothing was sent. ⚠️ The Android shell's WebView says it is
 * online with no network at all (`map/online.ts`), so there a lost connection
 * is taken for a failing host: the rider is told, and once the network is back
 * the map waits out what is left of the pause ({@link LONGEST_PAUSE_MS}).
 *
 * Nothing here makes a request, reads a clock but the one it is given, or is
 * kept past the page. No message names the host, a tile or a place (ADR 0004 D).
 *
 * ## Telling the rider, once
 *
 * The first time a gate closes the rider is told, in one sentence
 * (`MapHostNotice.tsx`), and never again until the app is started again.
 * {@link MapHostNotice.claim} is what makes it once: the shell and a ride's
 * HUD can each show it, and the first to do so is the only one that does.
 */

/** The first pause after a refusal. */
export const FIRST_PAUSE_MS = 60_000;

/** The longest pause, by why the gate closed: a day's ceiling outlasts a lost connection. */
export const LONGEST_PAUSE_MS = { refused: 30 * 60_000, failing: 5 * 60_000 } as const;

/** How much longer than its length a pause may be drawn: half as long again. */
export const PAUSE_SPREAD = 0.5;

/** How many requests in a row must fail before a host that does not refuse is left alone. */
export const FAILURES_BEFORE_PAUSE = 3;

/** How long a request that failed waits before its second try; twice this before its third and last. */
export const RETRY_AFTER_MS = 500;

/** A request with no answer after this long is stopped, and is a failure. One its caller gives up on sooner says nothing. */
export const NO_ANSWER_MS = 10_000;

/**
 * The slowest connection, in bytes a millisecond, that is not taken for a silent
 * host: what the reads that share it may bring in between them (64 kbit/s).
 */
export const SLOWEST_CONNECTION = 8;

/** The longest any read is given, however much is under way beside it. */
export const LONGEST_READ_MS = 60_000;

/** Thrown instead of making a request while the gate is closed. */
export class MapHostPaused extends Error {
  constructor() {
    super('The map host is not being asked for now.');
    this.name = 'MapHostPaused';
  }
}

/** Why a gate closes. */
export type MapHostTrouble = 'refused' | 'failing';

export interface MapHostGate {
  /**
   * Runs `run`, which makes one request, unless the gate is closed; and again
   * if the host failed to answer it, at most {@link FAILURES_BEFORE_PAUSE} times.
   *
   * @param run is handed the signal its request must stop on: `signal`'s
   * abort, for as long as the answer is read, and the gate's own time limit.
   * @param statusOf the HTTP status in what `run` resolved or rejected with;
   * `undefined` for a rejection that carries none, which is no answer at all.
   * @param bytes how much `run` takes in before it settles, where it settles
   * with an answer's last byte and not its beginning.
   * @throws {MapHostPaused} with nothing sent, while the gate is closed.
   */
  ask<T>(
    run: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
    statusOf?: (outcome: unknown) => number | undefined,
    bytes?: number,
  ): Promise<T>;
  /** Whether a request made now would be turned away here: for an engine that makes its own. */
  readonly closed: boolean;
  /** Settles once no request let through after a pause is still unanswered. Never rejects. */
  trialOver(): Promise<void>;
  /**
   * What an engine that makes its own requests found: the host refusing, or
   * failing after its own retries, or answering.
   */
  found(verdict: MapHostTrouble | 'answered'): void;
}

/** Where the one sentence is shown. */
export type NoticePlace = 'shell' | 'ride';

/** `none`: nothing to say. `due`: to be shown. A place: shown there. `said`: over. */
export type NoticeState = 'none' | 'due' | NoticePlace | 'said';

export interface MapHostNotice {
  readonly state: () => NoticeState;
  readonly subscribe: (listener: () => void) => () => void;
  /** `place` shows it, if it is due: the first to claim it is the only one that does. */
  readonly claim: (place: NoticePlace) => void;
  /** The rider has been told, and is not told again. */
  readonly dismiss: () => void;
}

export interface MapHosts {
  /** The one gate for the host `url` is on. */
  gate(url: string): MapHostGate;
  readonly notice: MapHostNotice;
}

export interface MapHostsOptions {
  readonly now?: () => number;
  readonly random?: () => number;
  readonly online?: () => boolean;
  readonly wait?: (ms: number) => Promise<void>;
  /** Calls `late` once `ms` have passed, unless what it returns is called first. */
  readonly after?: (ms: number, late: () => void) => () => void;
}

/** What one try came to. */
type Tried<T> = { readonly verdict: Verdict } & (
  { readonly value: T } | { readonly error: unknown }
);

/** `nothing`: a request given up on early, or never sent. */
type Verdict = MapHostTrouble | 'answered' | 'nothing';

/** The status of an HTTP answer, read by its shape: this module names no HTTP type. */
const answerStatus = (outcome: unknown): number | undefined =>
  typeof outcome === 'object' &&
  outcome !== null &&
  'status' in outcome &&
  typeof outcome.status === 'number'
    ? outcome.status
    : undefined;

/** Settles with `work`, which never rejects, or rejects as soon as `signal` aborts. */
function unlessGivenUp(work: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) return work;
  return new Promise((resolve, reject) => {
    const leave = (): void => {
      reject(signal.reason as Error);
    };
    if (signal.aborted) {
      leave();
      return;
    }
    signal.addEventListener('abort', leave, { once: true });
    void work.then(() => {
      signal.removeEventListener('abort', leave);
      resolve();
    });
  });
}

/** What an HTTP status says about the host. */
function verdictOf(status: number): MapHostTrouble | 'answered' {
  if (status === 403 || status === 429) return 'refused';
  return status >= 500 ? 'failing' : 'answered';
}

export function createMapHosts(options: MapHostsOptions = {}): MapHosts {
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const online = options.online ?? ((): boolean => globalThis.navigator?.onLine !== false);
  const wait =
    options.wait ??
    ((ms: number): Promise<void> =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }));
  const after =
    options.after ??
    ((ms: number, late: () => void): (() => void) => {
      const timer = setTimeout(late, ms);
      return () => {
        clearTimeout(timer);
      };
    });

  let state: NoticeState = 'none';
  const listeners = new Set<() => void>();
  const become = (next: NoticeState): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const createGate = (): MapHostGate => {
    /** How many pauses in a row, and when this one ends. */
    let pauses = 0;
    let until = Number.NEGATIVE_INFINITY;
    let failures = 0;
    /** The one request let through after a pause; the rest wait for it. */
    let probe: Promise<void> | undefined;
    /** The reads under way that settle with their last byte, and all each has shared the connection with. */
    const reads = new Set<{ readonly bytes: number; shared: number }>();

    const close = (trouble: MapHostTrouble): void => {
      const length = Math.min(FIRST_PAUSE_MS * 2 ** pauses, LONGEST_PAUSE_MS[trouble]);
      pauses += 1;
      failures = 0;
      until = now() + length * (1 + PAUSE_SPREAD * random());
      if (state === 'none') become('due');
    };

    const heard = (verdict: Verdict, asked: number): void => {
      // An answer to a request made before the last pause began says nothing new.
      if (verdict === 'nothing' || asked !== pauses) return;
      if (verdict === 'answered') {
        pauses = 0;
        failures = 0;
        return;
      }
      failures += 1;
      if (verdict === 'refused' || pauses > 0 || failures >= FAILURES_BEFORE_PAUSE) close(verdict);
    };

    const once = async <T>(
      run: (signal: AbortSignal) => Promise<T>,
      signal: AbortSignal | undefined,
      statusOf: (outcome: unknown) => number | undefined,
      bytes: number,
    ): Promise<Tried<T>> => {
      const asked = pauses;
      // Not `AbortSignal.any`, which iOS has only from 17.4 and the app runs from 17.0.
      const request = new AbortController();
      const giveUp = (): void => {
        request.abort(signal?.reason);
      };
      // Left in place once there is an answer: its body may still be on its way.
      if (signal?.aborted === true) giveUp();
      else signal?.addEventListener('abort', giveUp, { once: true });
      const read = { bytes, shared: bytes };
      if (bytes > 0) {
        for (const other of reads) {
          other.shared += bytes;
          read.shared += other.bytes;
        }
        reads.add(read);
      }
      const allowed = (): number =>
        Math.min(NO_ANSWER_MS + read.shared / SLOWEST_CONNECTION, LONGEST_READ_MS);
      let silent = false;
      let answered = (): void => undefined;
      const silence = new Promise<never>((_, reject) => {
        const giveUntil = (limit: number, passed: number): void => {
          answered = after(limit - passed, () => {
            // Reads begun since then share the connection too.
            if (allowed() > limit) {
              giveUntil(allowed(), limit);
              return;
            }
            silent = true;
            reject(new DOMException('The map host did not answer in time.', 'TimeoutError'));
          });
        };
        giveUntil(allowed(), 0);
      });
      let tried: Tried<T>;
      try {
        const value = await Promise.race([run(request.signal), silence]);
        tried = { verdict: verdictOf(statusOf(value) ?? 200), value };
      } catch (error) {
        const status = silent ? undefined : statusOf(error);
        const nothing = (!silent && signal?.aborted === true) || !online();
        const verdict = nothing ? 'nothing' : 'failing';
        tried = { verdict: status === undefined ? verdict : verdictOf(status), error };
        // Neither a silent request nor an answer refused half read is left to arrive.
        signal?.removeEventListener('abort', giveUp);
        request.abort();
      } finally {
        answered();
        reads.delete(read);
      }
      heard(tried.verdict, asked);
      return tried;
    };

    /** One try, once the gate lets it through. */
    const turn = async <T>(...request: Parameters<typeof once<T>>): Promise<Tried<T>> => {
      for (;;) {
        if (now() < until) throw new MapHostPaused();
        if (pauses === 0) return once(...request);
        if (probe === undefined) break;
        await unlessGivenUp(probe, request[1]);
      }
      const first = once(...request);
      probe = first.then(() => undefined);
      try {
        return await first;
      } finally {
        probe = undefined;
      }
    };

    return {
      ask: async (run, signal, statusOf = answerStatus, bytes = 0) => {
        for (let tries = 1; ; tries += 1) {
          const tried = await turn(run, signal, statusOf, bytes);
          const last = tries === FAILURES_BEFORE_PAUSE || signal?.aborted === true;
          if (tried.verdict !== 'failing' || pauses > 0 || last) {
            if ('error' in tried) throw tried.error;
            return tried.value;
          }
          await wait(RETRY_AFTER_MS * tries);
        }
      },
      get closed() {
        return now() < until;
      },
      trialOver: async () => {
        while (probe !== undefined) await probe;
      },
      found: (verdict) => {
        if (now() < until) return;
        // What the one request let through finds is what counts, once it is out.
        if (verdict === 'answered' && probe === undefined) heard(verdict, pauses);
        if (verdict !== 'answered' && online()) close(verdict);
      },
    };
  };

  const gates = new Map<string, MapHostGate>();
  return {
    gate: (url) => {
      const { origin } = new URL(url, globalThis.location?.href);
      const kept = gates.get(origin) ?? createGate();
      gates.set(origin, kept);
      return kept;
    },
    notice: {
      state: () => state,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      claim: (place) => {
        if (state === 'due') become(place);
      },
      dismiss: () => {
        if (state !== 'none' && state !== 'said') become('said');
      },
    },
  };
}

/** This page's: every reader asks through it, and the notice is shown from it. */
export const mapHosts: MapHosts = createMapHosts();
