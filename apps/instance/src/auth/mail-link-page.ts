// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The page a mail's link opens in a browser** (#3509, ADR 0105 D-2.3).
 *
 * Where the operator declared that TLS ends on this machine, a recovery or
 * confirmation mail also carries an `https:` link on this origin —
 * `/app/recover#<code>` or `/app/confirm#<code>` (`recovery-mail.ts`). On a
 * phone with the app, an App Link opens the app with it. Anywhere else the
 * link opens THIS page, which:
 *
 * - **shows the code and says to type it into the app, and does nothing
 *   else.** It redeems nothing: the code is in the FRAGMENT, which a browser
 *   never sends, so the GET that opened the page carries no token, and the
 *   page posts nothing anywhere — it has no form, and its policy allows none.
 *   A mail scanner that fetches the link spends nothing either. Only the app
 *   redeems a recovery or confirmation code, inside a sealed request signed
 *   with a key of its own (ADR 0047 D-7, D-8).
 * - sends **`Referrer-Policy: no-referrer`** and **`Cache-Control:
 *   no-store`**, and **loads no third-party resource**: no font, script,
 *   image or analytics from another origin. Its one script is inline, allowed
 *   by its SHA-256 alone ({@link PAGE_SCRIPT_SHA256}), and it reads the
 *   fragment, shows it, and takes it out of the address bar and the history.
 *
 * It is served whether or not links are on: it holds nothing and changes
 * nothing, and a link mailed before an operator turned links off still opens
 * something that tells the rider what to do.
 */

import { escapeHtml, htmlPage } from '../html.ts';
import type { Route } from '../route-kit.ts';
import { CONFIRM_LINK_PATH, RECOVER_LINK_PATH } from './recovery-mail.ts';

/**
 * The page's one script, exactly as served: its SHA-256 is in the policy, so
 * a changed byte stops it running (`username-sign-in.test.ts` holds the two
 * together).
 */
export const PAGE_SCRIPT = `(function () {
  var code = location.hash.slice(1);
  var shown = document.getElementById('code');
  if (shown !== null && /^[a-z0-9-]{4,64}$/i.test(code)) shown.textContent = code;
  history.replaceState(null, '', location.pathname);
})();`;

/** The SHA-256 of {@link PAGE_SCRIPT}, base64, as a `script-src` source names it. */
export const PAGE_SCRIPT_SHA256 = '2jdKK/jMjS5TGBxv4ttt8bdDLsX1vMAlbmw++QijQf0=';

/** The page's headers: D-2.3's three, a policy that runs only its own script, and never framed. */
export const MAIL_LINK_PAGE_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy': `default-src 'none'; script-src 'sha256-${PAGE_SCRIPT_SHA256}'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

/** What each link's page says the code is for. */
const PAGES: Readonly<Record<string, { title: string; purpose: string }>> = {
  [RECOVER_LINK_PATH]: {
    title: 'Your On Your Left sign-in code',
    purpose: 'This code signs a new device in to your On Your Left account, or recovers it.',
  },
  [CONFIRM_LINK_PATH]: {
    title: 'Your On Your Left confirmation code',
    purpose: 'This code confirms the email address you gave your On Your Left account.',
  },
};

/** The page for `path`: the code is filled in by the script, from the fragment. */
export function mailLinkPage(path: string): string {
  const page = PAGES[path] ?? PAGES[RECOVER_LINK_PATH]!;
  return htmlPage(
    page.title,
    `<h1>${escapeHtml(page.title)}</h1>
<p>${escapeHtml(page.purpose)}</p>
<p>Your code: <strong id="code">not shown</strong></p>
<noscript><p>Your code is the part of this page’s address after the # sign.</p></noscript>
<p>Type it into the On Your Left app, on the device that asked for it.</p>
<p>This page does nothing else. Opening it has not signed anybody in, and it has sent the code nowhere. Never type the code into a web page.</p>
<script>${PAGE_SCRIPT}</script>`,
  );
}

/** The page as a response, with {@link MAIL_LINK_PAGE_HEADERS}. */
export function mailLinkPageResponse(path: string): Response {
  return new Response(mailLinkPage(path), { status: 200, headers: MAIL_LINK_PAGE_HEADERS });
}

/** The two link pages, as entries in the one route table (`routes.ts`). */
export const MAIL_LINK_ROUTES: readonly Route[] = [RECOVER_LINK_PATH, CONFIRM_LINK_PATH].map(
  (path): Route => ({
    method: 'GET',
    path,
    operationId: path === RECOVER_LINK_PATH ? 'getRecoverLinkPage' : 'getConfirmLinkPage',
    reaches: 'own',
    summary:
      'The page a mail’s link opens in a browser (#3509, ADR 0105 D-2.3): it shows the code from the link’s fragment and says to type it into the app, and redeems nothing — the fragment never reaches the server. `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, no third-party resource, and one inline script allowed by its hash.',
    response: { contentType: 'text/html' },
    handle: () => mailLinkPageResponse(path),
  }),
);
