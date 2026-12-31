// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A page and a form behind `OYL_INSTANCE_ADMIN_RIDER_PAGES`, for tests
 * alone** (#5122, ADR 0130 D-2.10): there is no real one yet. Importing this
 * file adds the two rows to `ADMIN_ROUTES`, as a page's own change would.
 *
 * ⚠️ Import it before anything that imports `admin.ts`, which reads the table
 * once, as it loads. Neither row has a handler: where the dispatcher lets a
 * request through to one, the answer is the 500 of a defect, and that is how a
 * test sees that it did. When #5119 adds the first real row, this file goes.
 */

import { ADMIN_ROUTES, type AdminRoute } from './admin-routes.ts';

export const RIDER_PAGE = '/admin/rider-page-in-a-test';
export const RIDER_FORM = `${RIDER_PAGE}/change`;

(ADMIN_ROUTES as AdminRoute[]).push(
  {
    path: RIDER_PAGE,
    methods: ['GET'],
    kind: 'page',
    names: 'riders',
    loopbackOnly: true,
    riderPages: true,
  },
  {
    path: RIDER_FORM,
    methods: ['POST'],
    kind: 'action',
    names: 'riders',
    page: RIDER_PAGE,
    loopbackOnly: true,
    riderPages: true,
  },
);
