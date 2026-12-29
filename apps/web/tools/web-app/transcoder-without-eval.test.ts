// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #5059: the browser copy's transcoder turns a committed texture into the same
 * bytes as the one three vendors, where no code may be made from text.
 *
 * The control is the vendored file in the same context: it throws, so the
 * context does refuse what a policy without `'unsafe-eval'` refuses.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { transcoderSource } from '../basis/transcoder-plugin';

import { MODIFIED_NOTICE, withoutGeneratedCode } from './transcoder-without-eval';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const VENDORED = readFileSync(transcoderSource(WEB, 'basis_transcoder.js'), 'utf8');
const WASM = readFileSync(transcoderSource(WEB, 'basis_transcoder.wasm'));

/** The slice of Basis Universal's `KTX2File` three's worker calls. */
interface Ktx2File {
  isValid(): boolean;
  getWidth(): number;
  getLevels(): number;
  /** The bound C++ answers a number, 0 for no. */
  startTranscoding(): number;
  getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
  transcodeImage(
    into: Uint8Array,
    level: number,
    layer: number,
    face: number,
    format: number,
    flags: number,
    channel0: number,
    channel1: number,
  ): number;
  close(): void;
  delete(): void;
}

interface Basis {
  initializeBasis(): void;
  KTX2File: new (bytes: Uint8Array) => Ktx2File;
}

/** Start `code` where `new Function` throws unless `strings`. */
async function start(code: string, strings: boolean): Promise<Basis> {
  // The host's own arrays: embind tells a `Uint8Array` apart with `instanceof`.
  const context = createContext(
    { WebAssembly, Uint8Array, ArrayBuffer, TextDecoder, console, URL },
    { codeGeneration: { strings, wasm: true } },
  );
  runInContext(`${code}\n;globalThis.BASIS_FACTORY = BASIS;`, context);
  const factory = (context as unknown as { BASIS_FACTORY: (module: object) => Promise<Basis> })
    .BASIS_FACTORY;
  const basis = await factory({ wasmBinary: WASM });
  basis.initializeBasis();
  return basis;
}

/** RGBA32, in the transcoder's own numbering: every texture can be read as it. */
const RGBA32 = 13;

/** Every level of `file`, as pixels. */
function pixels(basis: Basis, file: Uint8Array): Uint8Array[] {
  const texture = new basis.KTX2File(new Uint8Array(file));
  expect(texture.isValid()).toBe(true);
  expect(texture.startTranscoding()).toBe(1);
  const levels = Array.from({ length: texture.getLevels() }, (_, level) => {
    const into = new Uint8Array(texture.getImageTranscodedSizeInBytes(level, 0, 0, RGBA32));
    expect(texture.transcodeImage(into, level, 0, 0, RGBA32, 0, -1, -1)).toBe(1);
    return into;
  });
  texture.close();
  texture.delete();
  return levels;
}

const TEXTURES = readdirSync(join(WEB, 'public', 'realistic'))
  .filter((name) => name.endsWith('_512.ktx2'))
  .sort()
  .slice(0, 2);

/** `code` from the start of `from` up to `to`. */
function slice(code: string, from: string, to: string): string {
  const start = code.indexOf(from);
  const end = code.indexOf(to, start);
  if (start === -1 || end === -1) throw new Error(`basis_transcoder.js no longer has ${from}`);
  return code.slice(start, end);
}

/**
 * What the two rewritten functions do, called with types made here: a texture
 * calls neither with a type that needs its destructors run in one stack, nor
 * out to a JavaScript constructor, so the textures above cannot tell.
 */
function callsMade(code: string): readonly unknown[] {
  const calls: unknown[] = [];
  // `undefined` is a type whose destructors go in the stack, and `null` one with none.
  const type = (name: string, ...destructor: unknown[]): object => ({
    name,
    destructorFunction: destructor.length === 0 ? null : destructor[0],
    isVoid: name === 'void',
    argPackAdvance: 8,
    toWireType: (destructors: unknown[] | null, value: unknown) => {
      calls.push(['to', name, destructors === null, typeof value]);
      destructors?.push(name);
      return `${name} wired`;
    },
    fromWireType: (value: unknown) => `${name} of ${String(value)}`,
    readValueFromPointer: (pointer: number) => pointer,
  });
  const scope = {
    calls,
    type,
    freed: (name: string) => (value: unknown) => calls.push(['free', name, value]),
    throwBindingError: (message: string) => {
      throw new Error(message);
    },
    runDestructors: (all: unknown[]) => calls.push(['run', ...all]),
    emval_returnValue: (_type: unknown, _destructors: unknown, value: unknown) => value,
    emval_addMethodCaller: (caller: unknown) => caller,
  };
  runInContext(
    `const createNamedFunction = (name, body) => body;
     ${slice(code, 'function usesDestructorStack(', 'var __embind_register_class_constructor')}
     let lookedUp = [];
     const emval_lookupTypes = () => [...lookedUp];
     const reflectConstruct = Reflect.construct;
     ${slice(code, 'var __emval_get_method_caller=', 'var __emval_get_module_property')}
     const invoker = (...given) => { calls.push(['call', ...given]); return 7; };
     const craft = (types, owner) => craftInvokerFunction('f', types, owner, invoker, 'fn', false);
     // A method of a class, its arguments freed one by one.
     calls.push(craft([type('int'), type('self', freed('self')), type('a', freed('a')), type('b')], {}).call({}, 1, 'x'));
     // The same, with a type whose destructors are run in one stack.
     calls.push(craft([type('int'), type('self'), type('a', undefined)], {}).call({}, 1));
     // A plain function, that answers nothing.
     calls.push(craft([type('void'), null, type('a', freed('a')), type('b', freed('b'))], null)(1, 2));
     try { craft([type('int'), null, type('a')], null)(); } catch (error) { calls.push(error.message); }
     // Out of C++: to a method, to a constructor and to a plain function.
     const method = function (...given) { calls.push(['method', this === undefined ? 'none' : this.id, ...given]); return 'm'; };
     class Made { constructor(...given) { calls.push(['made', ...given]); } }
     lookedUp = [type('int'), type('a'), type('b')];
     calls.push(__emval_get_method_caller(3, 0, 0)({ id: 'object' }, method, 0, 100));
     calls.push(__emval_get_method_caller(3, 0, 1)(undefined, Made, 0, 200) instanceof Made);
     lookedUp = [type('void'), type('a')];
     calls.push(__emval_get_method_caller(2, 0, 0)({ id: 'other' }, method, 0, 300));`,
    createContext({ ...scope }),
  );
  return JSON.parse(
    JSON.stringify(calls, (_key, value: unknown) => value ?? 'nothing'),
  ) as unknown[];
}

describe('the browser copy’s texture transcoder — #5059', () => {
  it('makes the same calls, in the same order, as the text it replaces', () => {
    const vendored = callsMade(VENDORED);
    // Non-vacuity: each kind of call was made.
    const kinds = vendored.filter(Array.isArray).map((call) => (call as unknown[])[0]);
    expect(new Set(kinds)).toEqual(new Set(['to', 'call', 'free', 'run', 'method', 'made']));
    expect(callsMade(withoutGeneratedCode(VENDORED))).toEqual(vendored);
  });

  it('turns committed textures into the vendored transcoder’s bytes, with no code from text', async () => {
    const vendored = await start(VENDORED, true);
    const patched = await start(withoutGeneratedCode(VENDORED), false);
    expect(TEXTURES).toHaveLength(2);
    for (const name of TEXTURES) {
      const file = readFileSync(join(WEB, 'public', 'realistic', name));
      const expected = pixels(vendored, file);
      expect(expected.length).toBeGreaterThan(1);
      expect(new Set(expected[0]).size, `${name} is not one flat colour`).toBeGreaterThan(1);
      const got = pixels(patched, file);
      expect(got).toHaveLength(expected.length);
      // `Buffer.compare` rather than `toEqual`, which would print a megabyte.
      got.forEach((level, at) => {
        expect(Buffer.compare(level, expected[at] ?? new Uint8Array()), `level ${String(at)}`).toBe(
          0,
        );
      });
    }
  });

  it('control: the vendored transcoder cannot start there', async () => {
    await expect(start(VENDORED, false)).rejects.toThrow(/code generation|Code generation/);
  });

  it('refuses a call with the wrong number of arguments, as the vendored one does', async () => {
    for (const code of [VENDORED, withoutGeneratedCode(VENDORED)]) {
      const basis = await start(code, code === VENDORED);
      const file = readFileSync(join(WEB, 'public', 'realistic', TEXTURES[0] ?? ''));
      const texture = new basis.KTX2File(new Uint8Array(file)) as unknown as {
        getWidth: (...extra: number[]) => number;
      };
      expect(texture.getWidth()).toBe(512);
      expect(() => texture.getWidth(1)).toThrow(/called with 1 arguments, expected 0/);
    }
  });

  it('says it was modified, before anything else', () => {
    expect(withoutGeneratedCode(VENDORED).startsWith(MODIFIED_NOTICE)).toBe(true);
    expect(withoutGeneratedCode(VENDORED)).not.toMatch(/newFunc\(Function/);
  });

  it('refuses a transcoder that makes its functions otherwise', () => {
    expect(() =>
      withoutGeneratedCode(VENDORED.replace('newFunc(Function,args)', 'f(args)')),
    ).toThrow(/expected exactly one/);
    expect(() =>
      withoutGeneratedCode(VENDORED.replace('newFunc(Function,params)', 'f(params)')),
    ).toThrow(/expected exactly one/);
    expect(() => withoutGeneratedCode(`${VENDORED};newFunc(Function,x)`)).toThrow(/third place/);
  });
});
