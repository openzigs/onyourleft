# The copy of the app that opens in a browser: the maintainer's steps

The app is also a web page: open one address in Chrome or Edge on a computer, pair a trainer, ride.
[ADR 0123](adr/0123-a-copy-of-the-app-that-opens-in-a-browser.md) says why it is built and hosted as
it is. This copy connects to no server, so rooms, sync and AI analysis are not in it
([#5094](https://github.com/openzigs/onyourleft/issues/5094)). **Nothing is published until the steps below are done**, and only the maintainer can do them.

## Once

1. **The address is `https://onyourleft.openzigs.com`**, decided on 2026-12-29
   ([#5059](https://github.com/openzigs/onyourleft/issues/5059#issuecomment-8188267367)). ⚠️ It is
   permanent: riders' rides are stored in their browser under it, and a page at another address cannot
   read them. Nothing else is served there. It had an earlier use, so remove any DNS record that use left.
2. **Make the project** in Cloudflare: *Workers & Pages*, create a Pages project by **direct
   upload**, with the production branch `main`. It cannot be changed to a Git project later, which is
   right: only you publish.
3. **Add `onyourleft.openzigs.com`** as the project's custom domain. This is the one place it is set.
4. **Redirect `<project>.pages.dev`** to it with a Bulk Redirect, and put Cloudflare Access in front
   of the preview addresses (`*.<project>.pages.dev`). A ride recorded at either would be left there.
5. **Leave Web Analytics off** for the project, and add no feature that writes a script into the page. The page's
   policy blocks one, and the privacy policy says there are no analytics.
6. **Approve the privacy policy's words** for this copy, and check in the dashboard how long the account can
   see its requests for: the policy gives no figure, because Cloudflare documents none for a Pages project.
7. **Decide on a limit at the map host**, `tiles.openzigs.com`: a Cloudflare rate limiting rule for one visitor.
   Its reads are counted and its cache absorbs none of them today (ADR 0123 D-9). Leave room for a rider: one
   route took 111 requests in a few seconds, and an open-world start 59. A rider already over the limit is told
   that the map could not be loaded, and can still ride, except in the open world, which needs the map.
   ⚠️ **A limit reached part-way through is not said on the ride screen** (ADR 0123 D-9). In a route's map it
   leaves gaps that stay, because that route is not read again. Settle
   [#5076](https://github.com/openzigs/onyourleft/issues/5076) before you set a limit.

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
   curl -sI https://onyourleft.openzigs.com/ | grep -i '^content-security-policy'
   curl -s -o /dev/null -w '%{http_code}\n' https://onyourleft.openzigs.com/_headers
   curl -s -o /dev/null -w '%{http_code}\n' https://onyourleft.openzigs.com/assets/no-such-file.js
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

⚠️ **Not every release can be gone back to.** The app will not open a database that a newer build has
changed, so its rides would stay shut, though not deleted, until a newer release is out again. The
workflow refuses a **tag** whose `SCHEMA_VERSION` is lower than that of any release in **previous**: v0.9.0 has 22 and
v0.10.0 has 24. Where it refuses, publish a new release with the fault mended instead. It can only
compare what you name, so name the release you are leaving.

## Try it here

```sh
pnpm --filter @onyourleft/web run build:web-app   # writes apps/web/web-app/dist
```

`apps/web/browser/web-app.browser.spec.ts` serves that output under its own headers and rides it.
