// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A stand-in for a port whose code arrives after the first paint — #4147.
 *
 * `AppShell` is drawn once, before `late-ports.ts`' chunk has arrived, and is
 * handed every port then. A port built in that chunk cannot exist yet, so it is
 * handed this instead: an object that forwards every read to the port it is
 * filled with. Its identity is the stand-in's, for the life of the tab, so a
 * view's effect that depends on it does not run again when it is filled.
 *
 * ⚠️ **Read before it is filled, it throws {@link LatePortNotArrived}.** Nothing
 * may read one before then, and `main.tsx` is what makes that true: every view
 * that reads one is in a lazily loaded group, and every group's load waits for
 * the same chunk (`shell/lazy-view.tsx` §`viewsAlsoWaitFor`). Home is not, and
 * the one thing on it that reads one waits for `latePortsArrived` there
 * (`support/BrowserCopyNotice.tsx`, #5059). A throw is the
 * right answer to a read that breaks that rule — a stand-in that answered
 * `undefined` or `false` would tell a rider they were not connected when they
 * were. The one read that does not throw is `then`, answered `undefined` until
 * the port is filled, so a stand-in handed to `Promise.resolve` is a value and
 * not a thenable whose `then` throws.
 *
 * A method is bound to the port it came from, and the same bound function is
 * answered for as long as the port's own property is the same function, so a
 * method passed as a callback (`subscribe` to `useSyncExternalStore`) is one
 * function on every render rather than a new one.
 */

/** A stand-in was read before `late-ports.ts`' chunk filled it. */
export class LatePortNotArrived extends Error {
  constructor(name: string) {
    super(`The ${name} port was read before the code that builds it arrived.`);
    this.name = 'LatePortNotArrived';
  }
}

/** A stand-in, and the one way to fill it. */
export interface LateSlot<T extends object> {
  /** What `AppShell` is handed: every read forwards to the filled port. */
  readonly port: T;
  /** Hand over the port that was built. Once: a second fill throws. */
  fill(built: T): void;
}

/** A stand-in named `name` — the name is what {@link LatePortNotArrived} says. */
export function lateSlot<T extends object>(name: string): LateSlot<T> {
  let built: T | undefined;
  const bound = new Map<PropertyKey, { readonly from: unknown; readonly to: unknown }>();
  const arrived = (): T => {
    if (built === undefined) throw new LatePortNotArrived(name);
    return built;
  };
  const port = new Proxy({} as T, {
    get(_target, key) {
      if (built === undefined && key === 'then') return undefined;
      const target = arrived();
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      const held = bound.get(key);
      if (held?.from === value) return held.to;
      const to: unknown = (value as (...args: unknown[]) => unknown).bind(target);
      bound.set(key, { from: value, to });
      return to;
    },
    has(_target, key) {
      return Reflect.has(arrived(), key);
    },
    ownKeys() {
      return Reflect.ownKeys(arrived());
    },
    getOwnPropertyDescriptor(_target, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(arrived(), key);
      // A proxy may not report a property its (empty) target lacks as
      // non-configurable, so every one is reported configurable.
      return descriptor === undefined ? undefined : { ...descriptor, configurable: true };
    },
    set() {
      return false;
    },
    defineProperty() {
      return false;
    },
    deleteProperty() {
      return false;
    },
  });
  return {
    port,
    fill(next) {
      if (built !== undefined) throw new Error(`The ${name} port was filled twice.`);
      built = next;
    },
  };
}

/** A set of stand-ins, one per key of `T`, filled together. */
export interface LateSlots<T> {
  readonly ports: T;
  fill(built: T): void;
}

/**
 * A stand-in for each key of `T`, named by `names` — which must name every
 * key, so a port added to `T` and not here does not compile.
 */
export function lateSlots<T extends { readonly [K in keyof T]: object }>(names: {
  readonly [K in keyof T]-?: string;
}): LateSlots<T> {
  const keys = Object.keys(names) as (keyof T & string)[];
  const slots = keys.map((key) => ({ key, slot: lateSlot<T[typeof key]>(names[key]) }));
  const ports = Object.fromEntries(slots.map(({ key, slot }) => [key, slot.port])) as unknown as T;
  return {
    ports,
    fill(built) {
      for (const { key, slot } of slots) slot.fill(built[key]);
    },
  };
}

/**
 * `load`, started at most once at a time: the load under way is answered
 * while it runs, a success is answered for good, and a failure is forgotten
 * so that the next call asks again — `shell/lazy-view.tsx` §`viewGroup`'s rule, for the
 * same reason (a flaky connection must not leave the app broken until a
 * reload).
 */
export function loadOnce(load: () => Promise<void>): () => Promise<void> {
  let pending: Promise<void> | undefined;
  return async () => {
    pending ??= load().catch((cause: unknown) => {
      pending = undefined;
      throw cause;
    });
    return pending;
  };
}
