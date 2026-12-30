// SPDX-License-Identifier: AGPL-3.0-or-later

/** The site's assets as `assets.ts` says they are written (#5114): what the pages carry. */

import built from './built.json' with { type: 'json' };
import scene from './scene.json' with { type: 'json' };
import type { SiteAssets } from './assets.ts';

export const SITE_ASSETS: SiteAssets = built;

/** The landscape's three layers, one over the other: decoration, with no text in it. */
export const SITE_SCENE: string = scene.scene;
