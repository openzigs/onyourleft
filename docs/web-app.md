# The copy of the app that opens in a browser: the maintainer's steps

The app is also a web page: open one address in Chrome or Edge on a computer, pair a trainer, ride.
[ADR 0123](adr/0123-a-copy-of-the-app-that-opens-in-a-browser.md) says why it is built and hosted as
it is. **Nothing is published until the steps below are done**, and only the maintainer can do them.

## Once

1. **Choose the address.** ⚠️ It is permanent: riders' rides are stored in their browser under it, and
   a page at another address cannot read them. Give it an origin of its own, not the demo's and not a
   path of the website.
2. **Make the project** in Cloudflare: *Workers & Pages*, create a Pages project by **direct
   upload**, with the production branch `main`. It cannot be changed to a Git project later, which is
   right: only the workflow publishes.
3. **Add the address** as the project's custom domain. This is the one place it is set.
4. **Redirect `<project>.pages.dev`** to it with a Bulk Redirect, and put Cloudflare Access in front
   of the preview addresses (`*.<project>.pages.dev`). A ride recorded at either would be left there.
5. **Leave Web Analytics off** for the project, and add no feature that writes a script into the page. The page's
   policy blocks one, and the privacy policy says there are no analytics.
6. **Make a Cloudflare API token** that has *Account, Cloudflare Pages: Edit* and nothing else.
7. **In this repository's settings**, make an environment called `web-app`. Let only `main` deploy
   to it, and make yourself a required reviewer. Give it:

   | Kind | Name | What it is |
   |---|---|---|
   | Secret | `CLOUDFLARE_API_TOKEN` | the token of step 6 |
   | Secret | `CLOUDFLARE_ACCOUNT_ID` | the account the project is in |
   | Variable | `OYL_WEB_APP_PROJECT` | the project's name |

8. **Approve the privacy policy's words** for this copy, and check in the dashboard how long the account can
   see its requests for: the policy says up to 7 days.

## Each release

1. Tag and release the app as usual (`apps/mobile/RELEASE.md`). The first tag that can be published
   here is the first one after this page was added.
2. Run the workflow **Browser copy release** from `main`, with
   - **tag**: the release, `vX.Y.Z`;
   - **previous**: the releases published here in the last 30 days, newest first, or `none` for the first. Their
     files are kept, so a page somebody already has open goes on working.
3. Approve the `publish` job when it asks. It ends by checking the headers on the real host.

## The first time, before telling anybody

At the real address, on a computer, in Chrome or Edge:

- the console shows no *Content Security Policy* message on Home, on a map or in a preview ride;
- About names the version you published, and its source link opens;
- the page still opens with the network off, the second time;
- pair a trainer and ride for ten minutes, save, reload, and find the ride in History.

Then open it in Safari or Firefox: Home says it cannot connect to a trainer and links both stores.

## To go back

Run the workflow again with the older release as **tag** and the newer one in **previous**. A page
takes it up on its next start, as it does any release. ⚠️ Not Cloudflare's own rollback: that puts back a site
without the files of the release you are leaving.

## Try it here

```sh
pnpm --filter @onyourleft/web run build:web-app   # writes apps/web/web-app/dist
```

`apps/web/browser/web-app.browser.spec.ts` serves that output under its own headers and rides it.
