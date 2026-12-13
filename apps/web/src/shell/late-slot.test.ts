// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The stand-in `main.tsx` hands `AppShell` for a port built after the first
 * paint — #4147. Read back through the stand-in, as a view reads it.
 */

import { describe, expect, it } from 'vitest';

import { LatePortNotArrived, lateSlot, lateSlots, loadOnce } from './late-slot';

/** Members as properties, so the test may take one off the port as a view's callback does. */
interface Counter {
  readonly name: string;
  readonly optional?: () => string;
  readonly count: () => number;
  readonly add: (by: number) => Promise<number>;
}

/** A port whose methods read `this`, as a class instance's do. */
class CounterPort implements Counter {
  readonly name = 'counter';
  private value = 0;

  count(): number {
    return this.value;
  }

  async add(by: number): Promise<number> {
    this.value += by;
    return Promise.resolve(this.value);
  }
}

describe('a late port stand-in — #4147', () => {
  it('forwards every read to the port it was filled with, values and methods both', async () => {
    const slot = lateSlot<Counter>('counter');
    slot.fill(new CounterPort());
    expect(slot.port.name).toBe('counter');
    expect(await slot.port.add(2)).toBe(2);
    expect(slot.port.count()).toBe(2);
  });

  it('binds a method to its port, so one passed as a callback still reads `this`', async () => {
    const slot = lateSlot<Counter>('counter');
    slot.fill(new CounterPort());
    const { add, count } = slot.port;
    await add(3);
    expect(count()).toBe(3);
  });

  it('answers the same function for a method on every read, so a callback is one function', () => {
    const slot = lateSlot<Counter>('counter');
    slot.fill(new CounterPort());
    expect(slot.port.count).toBe(slot.port.count);
  });

  it('answers what the port answers about an optional member, and its keys', () => {
    const slot = lateSlot<Counter>('counter');
    const built: Counter = {
      name: 'plain',
      count: () => 0,
      add: async () => Promise.resolve(0),
    };
    slot.fill(built);
    expect(slot.port.optional).toBeUndefined();
    expect('optional' in slot.port).toBe(false);
    expect('count' in slot.port).toBe(true);
    expect(Object.keys(slot.port)).toEqual(['name', 'count', 'add']);
    expect({ ...slot.port }.name).toBe('plain');
  });

  it('throws, naming the port, when read before it is filled', () => {
    const slot = lateSlot<Counter>('counter');
    expect(() => slot.port.count()).toThrow(LatePortNotArrived);
    expect(() => slot.port.count()).toThrow('The counter port was read before');
    expect(() => 'count' in slot.port).toThrow(LatePortNotArrived);
    expect(() => Object.keys(slot.port)).toThrow(LatePortNotArrived);
  });

  it('is not a thenable before it is filled, so a promise can resolve to it', async () => {
    const slot = lateSlot<Counter>('counter');
    const resolved = await Promise.resolve(slot.port);
    expect(resolved).toBe(slot.port);
  });

  it('cannot be written through, and refuses a second fill', () => {
    const slot = lateSlot<Counter>('counter');
    slot.fill(new CounterPort());
    expect(() => {
      (slot.port as { name: string }).name = 'other';
    }).toThrow(TypeError);
    expect(slot.port.name).toBe('counter');
    expect(() => {
      slot.fill(new CounterPort());
    }).toThrow('filled twice');
  });

  it('fills every stand-in of a set together', () => {
    const slots = lateSlots<{ readonly a: Counter; readonly b: Counter }>({ a: 'a', b: 'b' });
    expect(() => slots.ports.a.count()).toThrow('The a port');
    const a = new CounterPort();
    const b = new CounterPort();
    void b.add(5);
    slots.fill({ a, b });
    expect(slots.ports.a.count()).toBe(0);
    expect(slots.ports.b.count()).toBe(5);
  });
});

describe('a load started once — #4147', () => {
  it('answers the load under way to a second caller, and a success for good', async () => {
    let asks = 0;
    let finish: () => void = () => undefined;
    const load = loadOnce(async () => {
      asks += 1;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    const first = load();
    const second = load();
    finish();
    await Promise.all([first, second]);
    await load();
    expect(asks).toBe(1);
  });

  it('forgets a failure, so the next call asks again', async () => {
    let asks = 0;
    const load = loadOnce(async () => {
      asks += 1;
      if (asks === 1) throw new TypeError('offline');
      return Promise.resolve();
    });
    await expect(load()).rejects.toThrow('offline');
    await expect(load()).resolves.toBeUndefined();
    expect(asks).toBe(2);
  });
});
