// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Worker's entry point: `serve.ts` over the bucket the binding names.
 *
 * ⚠️ Only a default export. The runtime reads every named export of this module
 * as a handler or a class, and refuses to start on anything else.
 */

import { serveMap, type MapBucket } from './serve.ts';

export default {
  fetch: (request: Request, env: { readonly MAPS: MapBucket }): Promise<Response> =>
    serveMap(request, env.MAPS),
};
