// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The hosted instance's welcome page, and its page for an address that is
 * not there** (#5114): what somebody sees who opens the server's address in a
 * browser, where a JSON error used to be.
 *
 * The welcome page is served only where the operator set
 * `OYL_INSTANCE_PROJECT_DOCUMENTS=on`: it is about the PROJECT's instance.
 * Everything on it is written here or is one of the operator's settings. It
 * reads no store, so it can tell a visitor nothing about an account or a ride,
 * and {@link notFoundPage} never repeats the address that was asked for.
 *
 * ⚠️ What it may not say:
 *
 * - no price, plan, payment link or sign-in form (ADR 0106 D-5): the account
 *   page is #3517's, and its link goes in `page.ts` §`HEADER_LINKS`;
 * - nothing that says or implies the server, group rides or races will stay
 *   free (the maintainer, 2026-12-30): there is nothing to pay *during the
 *   test*. That the app is free and open source may be said;
 * - nothing that reads as open to everybody. `docs/hosted/terms-of-service.md`
 *   §2 is by invitation, 18 or over, in the United States;
 * - nothing that says or implies this server works from an iPhone, an iPad or
 *   a browser, until it does (#1773, ADR 0123 D-7).
 *
 * ⚠️ Every sentence here is the owner's to approve.
 */

import { LEGAL_PAGE_PATH } from '../legal.ts';
import { SITE_ASSETS, SITE_SCENE } from './built.ts';
import { siteLinks, type SiteSettings } from './links.ts';
import { anchor, GET_THE_APP_ID, sitePage, SUPPORT_URL, WELCOME_PATH } from './page.ts';

/** Where the app is: `README.md`'s addresses, held to it by `site.test.ts`. */
export const APP_LINKS = {
  website: 'https://openzigs.com/on-your-left/',
  googlePlay: 'https://play.google.com/store/apps/details?id=dev.openzigs.onyourleft',
  appStore: 'https://apps.apple.com/app/on-your-left-cycling/id6840628303',
  releases: 'https://github.com/openzigs/onyourleft/releases',
} as const;

/** The welcome page, for an instance with `settings`. */
export function welcomePage(settings: SiteSettings): string {
  return sitePage({
    title: 'On Your Left',
    welcome: true,
    footer: siteLinks(settings),
    body: `<div class="band hero">
<div>
<h1>Bring your outdoor rides indoors</h1>
<p class="lead">On Your Left is a free, open-source cycling app. Import a route you have ridden, and your smart trainer follows every climb and descent.</p>
<p class="actions">${anchor({ href: APP_LINKS.googlePlay, text: 'Get it on Google Play' }, 'action')}${anchor({ href: APP_LINKS.website, text: 'About the app' }, 'action quiet')}</p>
</div>
<div class="scene" aria-hidden="true">${SITE_SCENE}<img class="logo" src="data:image/webp;base64,${SITE_ASSETS.logo}" width="512" height="408" alt=""></div>
</div>
<div class="strip">
<div class="band">
<h2>You have reached the app’s server</h2>
<p class="lead">This address is the server the On Your Left app talks to. Riders use it from the app, not from this page.</p>
<div class="cards">
<div class="panel">
<h3>What it does</h3>
<p>It keeps a copy of what a rider chooses to sync, so their other devices can have it, and it runs private rooms for riding together.</p>
</div>
<div class="panel">
<h3>It is optional</h3>
<p>The app works without it. Your rides stay on your own device, whatever happens here.</p>
</div>
<div class="panel">
<h3>How to join</h3>
<p>Joining is by invitation, and there is nothing to pay during the test. It is for people aged 18 or over in the United States. If you have an invitation, sign up in the app, on its Instance screen.</p>
</div>
</div>
</div>
</div>
<div class="band" id="${GET_THE_APP_ID}">
<h2>Get the app</h2>
<div class="cards">
<div class="panel">
<h3>Android</h3>
<p>At present, only the Android app can connect to this server.</p>
<p>${anchor({ href: APP_LINKS.googlePlay, text: 'On Your Left on Google Play' }, 'alone')}<br>${anchor({ href: APP_LINKS.releases, text: 'Direct download from GitHub' }, 'alone')}</p>
</div>
<div class="panel">
<h3>iPhone and iPad</h3>
<p>The app works on iPhone and iPad without this server, and cannot connect to it yet. The same is true of the app in a browser.</p>
<p>${anchor({ href: APP_LINKS.appStore, text: 'On Your Left on the App Store' }, 'alone')}</p>
</div>
</div>
</div>
<div class="band help">
<h2>Help</h2>
<p class="lead">To ask a question or report a problem, ${anchor({ href: SUPPORT_URL, text: 'open an issue on GitHub' })}. Issues are public, so leave out anything personal. For a private matter, the ${anchor({ href: LEGAL_PAGE_PATH, text: 'legal and contact page' })} says who to write to.</p>
</div>`,
  });
}

/** {@link notFoundPage}'s sheet: it goes to every scanner that says it is a browser, so it is small. */
export const NOT_FOUND_SHEET = 'withoutType';

/** The page for an address that is not there: it never says which address was asked for. */
export function notFoundPage(settings: SiteSettings): string {
  return sitePage({
    title: 'Page not found — On Your Left',
    sheet: NOT_FOUND_SHEET,
    footer: siteLinks(settings),
    body: `<div class="short">
<h1>There is no page here</h1>
<p>The address may have been typed wrongly, or the page may have moved.</p>
<p class="actions">${anchor({ href: WELCOME_PATH, text: 'Go to the welcome page' }, 'action')}</p>
</div>`,
  });
}

/**
 * Whether an `Accept` header is a browser's opening an address: it names
 * `text/html`, and does not refuse it or prefer JSON to it. `fetch`, `curl` and
 * the app name no type of page, so they ask for none.
 */
export function asksForAPage(accept: string | null): boolean {
  const quality = (type: string): number => {
    for (const range of (accept ?? '').split(',')) {
      const [name = '', ...parameters] = range.split(';').map((part) => part.trim().toLowerCase());
      if (name !== type) continue;
      const q = parameters.find((parameter) => parameter.startsWith('q='));
      return q === undefined ? 1 : Number(q.slice(2)) || 0;
    }
    return 0;
  };
  const html = quality('text/html');
  return html > 0 && html >= quality('application/json');
}
