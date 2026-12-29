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
   right: only you publish.
3. **Add the address** as the project's custom domain. This is the one place it is set.
4. **Redirect `<project>.pages.dev`** to it with a Bulk Redirect, and put Cloudflare Access in front
   of the preview addresses (`*.<project>.pages.dev`). A ride recorded at either would be left there.
5. **Leave Web Analytics off** for the project, and add no feature that writes a script into the page. The page's
   policy blocks one, and the privacy policy says there are no analytics.
6. **Approve the privacy policy's words** for this copy, and check in the dashboard how long the account can
   see its requests for: the policy says up to 7 days.

There is no secret to add to this repository. The workflow builds and does not upload, because no
workflow here may hold a deploy credential (`docs/agents/instance.md`, section 5). ADR 0123 D-5 asks
whether this one should be an exception, and says what it would need.

## Each release

1. Tag and release the app as usual (`apps/mobile/RELEASE.md`). The first tag that can be published
   here is the first one after this page was added.
2. Run the workflow **Browser copy release** from `main`, with
   - **tag**: the release, `vX.Y.Z`;
   - **previous**: the releases published here in the last 30 days, newest first, or `none` for the first. Their
     files are kept, so a page somebody already has open goes on working.
3. Fetch what it built, and upload it from your own computer. `<run>` is the run's number, and `<project>` the
   project's name. Wrangler opens a browser for you to sign in the first time.

   ```sh
   gh run download <run> --repo openzigs/onyourleft --name web-app --dir web-app
   npx wrangler@4.177.0 pages deploy web-app --project-name=<project> --branch=main
   ```

4. Check the headers at the real address. The first must print a `content-security-policy` line, and
   the other two must each print `404`.

   ```sh
   curl -sI https://<address>/ | grep -i '^content-security-policy'
   curl -s -o /dev/null -w '%{http_code}\n' https://<address>/_headers
   curl -s -o /dev/null -w '%{http_code}\n' https://<address>/assets/no-such-file.js
   ```

## The first time, before telling anybody

At the real address, on a computer, in Chrome or Edge:

- the console shows no *Content Security Policy* message on Home, on a map or in a preview ride;
- About names the version you published, and its source link opens;
- the page still opens with the network off, the second time;
- pair a trainer and ride for ten minutes, save, reload, and find the ride in History.

Then open it in Safari or Firefox: Home says it cannot connect to a trainer and links both stores.

## To go back

Run the workflow again with the older release as **tag** and the newer one in **previous**, and upload that. A page
takes it up on its next start, as it does any release. ⚠️ Not Cloudflare's own rollback: that puts back a site
without the files of the release you are leaving.

## Try it here

```sh
pnpm --filter @onyourleft/web run build:web-app   # writes apps/web/web-app/dist
```

`apps/web/browser/web-app.browser.spec.ts` serves that output under its own headers and rides it.
