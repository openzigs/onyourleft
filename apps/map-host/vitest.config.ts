// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Vitest configuration for `@onyourleft/map-host`.
 *
 * **Imports nothing**, for the reason `packages/domain/vitest.config.ts`
 * records. `node`: its `Request`, `Response` and `Headers` are the same WHATWG
 * classes the Worker is written against.
 */
export default {
  test: {
    name: 'map-host',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
};
