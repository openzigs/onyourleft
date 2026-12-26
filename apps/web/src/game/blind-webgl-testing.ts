// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The canvas a `ThreeGameView` is built on in Node, where there is no GPU —
 * for `realistic-textures.test.ts` (nightly) and `belts-before-ride.test.ts`
 * (the required run).
 */

/**
 * A WebGL 2 context that draws nothing, and answers what three's
 * `WebGLRenderer` asks while it is built, prefilters a sky and binds a
 * program — #1623's review. It is not a GPU. It lets a VIEW exist in Node, so
 * the steps a view takes before it draws (`ThreeGameView.#stage`) run as a
 * ride runs them. What the GPU then draws is the browser gate's business.
 */
export function blindWebGl2(): unknown {
  const names = new Map<string, number>();
  const constant = (name: string): number => {
    let value = names.get(name);
    if (value === undefined) {
      value = 0x8000 + names.size;
      names.set(name, value);
    }
    return value;
  };
  return new Proxy(
    {},
    {
      get(_target, property) {
        if (typeof property !== 'string') return undefined;
        if (/^[A-Z0-9_]+$/.test(property)) return constant(property);
        return (...args: unknown[]): unknown => {
          switch (property) {
            case 'getParameter':
              if (args[0] === constant('VERSION')) return 'WebGL 2.0';
              if (args[0] === constant('SHADING_LANGUAGE_VERSION')) return 'WebGL GLSL ES 3.00';
              if (args[0] === constant('SCISSOR_BOX') || args[0] === constant('VIEWPORT')) {
                return new Int32Array([0, 0, 1, 1]);
              }
              return 16;
            case 'getShaderPrecisionFormat':
              return { precision: 23, rangeMin: 127, rangeMax: 127 };
            case 'getSupportedExtensions':
              return [];
            case 'getContextAttributes':
              return { alpha: false, antialias: false };
            case 'getShaderParameter':
              return true;
            case 'getProgramParameter':
              // Linked, with no active uniform or attribute to enumerate.
              return args[1] === constant('LINK_STATUS') ? true : 0;
            case 'getShaderInfoLog':
            case 'getProgramInfoLog':
              return '';
            default:
              return property.startsWith('create') ? {} : null;
          }
        };
      },
    },
  );
}

/** A canvas as `WebGLRenderer` and a view use one, holding a {@link blindWebGl2}. */
export function blindCanvas(): HTMLCanvasElement {
  const context = blindWebGl2();
  return {
    width: 1,
    height: 1,
    style: {},
    getContext: () => context,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  } as unknown as HTMLCanvasElement;
}

/**
 * A {@link blindCanvas}, and how many programs three has asked its context
 * for — #4779: what a frame that has to build one adds to the count. And the
 * text of every shader it was handed — #4644.
 */
export function programCountingCanvas(): {
  readonly canvas: HTMLCanvasElement;
  readonly programs: () => number;
  readonly sources: () => readonly string[];
} {
  const context = blindWebGl2() as Record<string, (...args: unknown[]) => unknown>;
  let programs = 0;
  const sources: string[] = [];
  const counting = new Proxy(context, {
    get(target, property, receiver): unknown {
      const answer: unknown = Reflect.get(target, property, receiver);
      if (property === 'shaderSource') {
        return (_shader: unknown, text: string): void => void sources.push(text);
      }
      if (property !== 'createProgram' || typeof answer !== 'function') return answer;
      return (...args: unknown[]): unknown => {
        programs += 1;
        return (answer as (...given: unknown[]) => unknown)(...args);
      };
    },
  });
  const canvas = { ...blindCanvas(), getContext: () => counting } as unknown as HTMLCanvasElement;
  return { canvas, programs: () => programs, sources: () => sources };
}

/**
 * A {@link blindCanvas} whose context can be lost as a browser's can, and
 * which writes down what is asked of it — #4736: how often the context was
 * given up (`WEBGL_lose_context`), and each `useProgram`, which three calls
 * with no program only when it puts a context back as a new one is
 * (`WebGLState.reset`).
 */
export function losableCanvas(): {
  readonly canvas: HTMLCanvasElement;
  readonly lost: () => number;
  readonly programs: unknown[];
} {
  const blind = blindWebGl2() as Record<string, (...args: unknown[]) => unknown>;
  let lost = 0;
  const programs: unknown[] = [];
  const context = new Proxy(blind, {
    get(target, property) {
      const asked: unknown = Reflect.get(target, property, target);
      if (property === 'getExtension') {
        return (name: string): unknown =>
          name === 'WEBGL_lose_context'
            ? {
                loseContext: (): void => {
                  lost += 1;
                },
              }
            : null;
      }
      if (property === 'useProgram') {
        return (program: unknown): void => {
          programs.push(program);
        };
      }
      return asked;
    },
  });
  return {
    canvas: { ...blindCanvas(), getContext: () => context } as unknown as HTMLCanvasElement,
    lost: () => lost,
    programs,
  };
}
