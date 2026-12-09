// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The project's documents as `tools/write-documents.ts` rendered them at
 * build time (#4006, `documents.ts`): what the hosted instance serves.
 */

import built from './built.json' with { type: 'json' };
import type { BuiltDocuments } from './documents.ts';

export const BUILT_DOCUMENTS: BuiltDocuments = built;
