// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4709: **a ride's first frame has its programs built a slice a task**
 * (`three-renderer.ts` §`compiledInTasks`), where three's `compile` wrote
 * the source of every program of the scene in one task behind the loading
 * screen.
 *
 * What is held here is what `compile` is handed: every drawn object of the
 * scene exactly once, in the scene's own order (what reflects the sky's
 * photograph before the rest, #4761) and hidden ones too, a few at
 * a time with the scene as their target, with a task between slices, read
 * from the scene as it stands, and nothing once the view has gone. The
 * renderer is a double that writes down each call; the scene is plain
 * objects with the fields the code reads, because `three-seam.test.ts`
 * allows one file to name three. The clock is the test's.
 *
 * And since #4761 **each program's first use, done ahead of the first draw**
 * (§`FirstUses`, §`usedInTasks`): the draw did it for every program in one
 * task, which on a driver that links on the main thread is where the links
 * were waited for. Held here: each program is finished once, a slice a task.
 * The programs are doubles that write down when three would read them back.
 * And each slice of programs is sent to the graphics side as it is written.
 *
 * ⚠️ What this cannot say: that the programs are the ones one pass builds.
 * That needs a GPU: `game.browser.spec.ts` §"#2663" and §"#4709" count the
 * programs linked in a prepared view's first frame, which is none.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOADING_SLICE_MS, nextTask } from './steps';
import { compiledInTasks, FirstUses, usedInTasks } from './three-renderer';

type Scene = Parameters<typeof compiledInTasks>[1];
type Camera = Parameters<typeof compiledInTasks>[2];
type Compiler = Parameters<typeof compiledInTasks>[0];

/** A node of the double scene: a name, what three would test it by, and what is under it. */
interface Node {
  readonly name: string;
  readonly isMesh?: true;
  readonly isPoints?: true;
  readonly isLine?: true;
  readonly isSprite?: true;
  visible: boolean;
  readonly children: Node[];
  traverse(callback: (node: Node) => void): void;
}

function node(name: string, kind: Partial<Node> = {}, children: Node[] = []): Node {
  const made: Node = {
    name,
    visible: true,
    children,
    ...kind,
    traverse(callback) {
      callback(made);
      for (const child of made.children) child.traverse(callback);
    },
  };
  return made;
}

const mesh = (name: string): Node => node(name, { isMesh: true });

const CAMERA = { name: 'camera' } as unknown as Camera;

/** One call of the double's `compile`: what it was handed to prepare, and against what. */
interface Call {
  readonly prepared: string[];
  readonly target: unknown;
  readonly camera: unknown;
}

/** The test's clock, and how much of it one call of `compile` takes. */
let clock = 0;
let compileMs = 0;
let calls: Call[] = [];

const compiler: Compiler = {
  compile: ((slice: Scene, camera: Camera, target: unknown) => {
    const prepared: string[] = [];
    slice.traverse((each) => prepared.push(each.name));
    calls.push({ prepared, target, camera });
    clock += compileMs;
    return new Set();
  }) as unknown as Compiler['compile'],
};

beforeEach(() => {
  clock = 0;
  compileMs = 0;
  calls = [];
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Every microtask queued so far, and those they queue, with no task between. */
async function microtasks(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

/** A scene of `count` meshes in a row. */
function row(count: number): Node {
  return node(
    'scene',
    {},
    Array.from({ length: count }, (_, at) => mesh(`mesh ${String(at)}`)),
  );
}

const sceneOf = (root: Node): Scene => root as unknown as Scene;

describe('a scene’s programs, prepared a slice a task — #4709', () => {
  it('hands three every drawn object once, in the scene’s order, hidden ones too, and nothing else', async () => {
    const hidden = mesh('hidden mesh');
    hidden.visible = false;
    const scene = node('scene', {}, [
      node('a lamp'),
      mesh('ground'),
      node('a group', {}, [mesh('tree'), node('points', { isPoints: true }), hidden]),
      node('a line', { isLine: true }),
      node('a sprite', { isSprite: true }),
      node('an empty group'),
    ]);
    await compiledInTasks(compiler, sceneOf(scene), CAMERA, () => false);
    expect(calls.flatMap((call) => call.prepared)).toEqual([
      'ground',
      'tree',
      'points',
      'hidden mesh',
      'a line',
      'a sprite',
    ]);
    // Against the scene itself, whose lamps, fog and environment three reads from its target.
    for (const call of calls) {
      expect(call.target).toBe(scene);
      expect(call.camera).toBe(CAMERA);
    }
  });

  it('hands over what reflects the sky’s photograph first, and the rest in the scene’s order — #4761', async () => {
    // three turns the photograph into a cube map there, and reads that
    // program back at once: the page waits for every link sent before it.
    const reflecting = (name: string, mapping: number): Node =>
      Object.assign(mesh(name), { material: { envMap: { mapping } } });
    const scene = node('scene', {}, [
      mesh('ground'),
      Object.assign(mesh('a wall'), { material: [{ envMap: null }, {}] }),
      // three's `CubeReflectionMapping`, a cube already, and its `EquirectangularReflectionMapping`.
      reflecting('a mirror', 301),
      node('a group', {}, [reflecting('the sky', 303)]),
      mesh('tree'),
    ]);
    await compiledInTasks(compiler, sceneOf(scene), CAMERA, () => false);
    expect(calls.flatMap((call) => call.prepared)).toEqual([
      'the sky',
      'ground',
      'a wall',
      'a mirror',
      'tree',
    ]);
  });

  it('hands over two at a time', async () => {
    await compiledInTasks(compiler, sceneOf(row(5)), CAMERA, () => false);
    expect(calls.map((call) => call.prepared.length)).toEqual([2, 2, 1]);
  });

  it('prepares nothing in the task it is called in', async () => {
    const done = compiledInTasks(compiler, sceneOf(row(2)), CAMERA, () => false);
    await microtasks();
    expect(calls).toEqual([]);
    await done;
    expect(calls).toHaveLength(1);
  });

  it('puts the work down once a slice is spent, and takes it up a task later', async () => {
    // A batch takes a whole slice: one batch a task.
    compileMs = LOADING_SLICE_MS;
    const done = compiledInTasks(compiler, sceneOf(row(10)), CAMERA, () => false);
    const seen: number[] = [];
    while (calls.length < 5) {
      await nextTask();
      await microtasks();
      seen.push(calls.length);
    }
    await done;
    // Never two batches with no task between them.
    const grown = seen.map((count, at) => count - (seen[at - 1] ?? 0));
    expect(Math.max(...grown)).toBe(1);
    expect(calls.flatMap((call) => call.prepared)).toHaveLength(10);
  });

  it('carries on in the same task while the slice has time left', async () => {
    // Three batches fill a slice.
    compileMs = LOADING_SLICE_MS / 3;
    const done = compiledInTasks(compiler, sceneOf(row(12)), CAMERA, () => false);
    await nextTask();
    await microtasks();
    expect(calls).toHaveLength(3);
    await done;
    expect(calls).toHaveLength(6);
  });

  it('reads the scene as it stands at each slice: what has gone is not prepared, and what has come is', async () => {
    compileMs = LOADING_SLICE_MS;
    const scene = row(24);
    const done = compiledInTasks(compiler, sceneOf(scene), CAMERA, () => false);
    while (calls.length < 1) await nextTask();
    // A rung changed while this waited: the last eight meshes are swapped for two new ones.
    scene.children.splice(16, 8, mesh('new 0'), mesh('new 1'));
    await done;
    const prepared = calls.flatMap((call) => call.prepared);
    expect(prepared).toHaveLength(18);
    expect(prepared.slice(-2)).toEqual(['new 0', 'new 1']);
    expect(prepared).not.toContain('mesh 16');
    expect(new Set(prepared).size).toBe(prepared.length);
  });

  it('prepares nothing more once the view has gone', async () => {
    compileMs = LOADING_SLICE_MS;
    let gone = false;
    const done = compiledInTasks(compiler, sceneOf(row(80)), CAMERA, () => gone);
    while (calls.length < 2) await nextTask();
    const before = calls.length;
    gone = true;
    await done;
    expect(calls.length).toBe(before);
    expect(before).toBeLessThan(10);
  });

  it('prepares nothing for a view that had gone before its first slice', async () => {
    await compiledInTasks(compiler, sceneOf(row(5)), CAMERA, () => true);
    expect(calls).toEqual([]);
  });

  it('sends what each slice wrote before the next is written, and nothing where a slice wrote none — #4761', async () => {
    compileMs = LOADING_SLICE_MS;
    const order: string[] = [];
    const writer = {
      compile: ((...given: Parameters<Compiler['compile']>) => {
        order.push('write');
        return compiler.compile(...given);
      }) as Compiler['compile'],
    };
    await compiledInTasks(
      writer,
      sceneOf(row(6)),
      CAMERA,
      () => false,
      () => order.push('send'),
    );
    expect(order).toEqual(['write', 'send', 'write', 'send', 'write', 'send']);
  });

  it('prepares nothing for a scene that draws nothing', async () => {
    await compiledInTasks(
      compiler,
      sceneOf(node('scene', {}, [node('a lamp')])),
      CAMERA,
      () => false,
    );
    expect(calls).toEqual([]);
  });
});

/** One program of the double renderer: its name, and how often three was asked to read it back. */
interface Program {
  readonly name: string;
  uses: number;
  getUniforms(): unknown;
}

/** The programs first used, in order. */
let events: string[] = [];
/** How much of the test's clock one first use takes. */
let useMs = 0;

function program(name: string): Program {
  const made: Program = {
    name,
    uses: 0,
    getUniforms() {
      made.uses += 1;
      events.push(`use ${name}`);
      clock += useMs;
      return {};
    },
  };
  return made;
}

describe('each program’s first use, ahead of the first draw — #4761', () => {
  beforeEach(() => {
    events = [];
    useMs = 0;
  });

  it('finishes each program once, the earliest written first, and answers false once none is left', () => {
    const programs = [program('a'), program('b'), program('c')];
    const uses = new FirstUses(() => programs);
    expect(uses.next()).toBe(true);
    expect(uses.next()).toBe(true);
    expect(events).toEqual(['use a', 'use b']);
    // One three wrote since, and one it disposed of: the list is read again.
    programs.splice(2, 1, program('d'));
    expect(uses.next()).toBe(true);
    expect(uses.next()).toBe(false);
    expect(uses.next()).toBe(false);
    expect(events).toEqual(['use a', 'use b', 'use d']);
    expect(programs.map((each) => each.uses)).toEqual([1, 1, 1]);
  });

  it('finishes programs until the clock passes, and one even when it already has', () => {
    useMs = 5;
    const programs = [program('a'), program('b'), program('c'), program('d')];
    const uses = new FirstUses(() => programs);
    // Twelve of the clock: a, b and c, the third one ending past it.
    expect(uses.finishedBy(clock + 12)).toBe(false);
    expect(events).toEqual(['use a', 'use b', 'use c']);
    // Already past: one more, so a spent slice still moves on. It was the last, and the next ask says so.
    expect(uses.finishedBy(clock - 1)).toBe(false);
    expect(events).toEqual(['use a', 'use b', 'use c', 'use d']);
    expect(uses.finishedBy(clock - 1)).toBe(true);
    expect(events).toHaveLength(4);
  });

  it('finishes what is left a slice a task, none in the task it is called in, and stops with the view', async () => {
    // Three first uses fill a slice.
    useMs = LOADING_SLICE_MS / 3;
    const programs = Array.from({ length: 7 }, (_, at) => program(`p${String(at)}`));
    const done = usedInTasks(new FirstUses(() => programs), () => false);
    await microtasks();
    expect(events).toEqual([]);
    await nextTask();
    await microtasks();
    expect(events).toHaveLength(3);
    await nextTask();
    await microtasks();
    expect(events).toHaveLength(6);
    await done;
    expect(events).toHaveLength(7);

    events = [];
    let gone = false;
    const more = Array.from({ length: 9 }, (_, at) => program(`q${String(at)}`));
    const stopped = usedInTasks(new FirstUses(() => more), () => gone);
    await nextTask();
    await microtasks();
    gone = true;
    await stopped;
    expect(events).toHaveLength(3);
  });
});
