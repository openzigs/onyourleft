# ADR 0123: A full copy of the app opens in a browser, at a permanent address on Cloudflare Pages

- **Status**: **Proposed, 2026-12-29.** That there is to be a public copy was decided by the
  maintainer on 2026-12-29, on [#5059](https://github.com/openzigs/onyourleft/issues/5059). D-1 to
  D-8 are proposed. [The questions](#questions-for-the-maintainer) say which need an answer, with a
  recommendation for each
- **Date**: 2026-12-29
- **Deciders**: **the maintainer**, for there being a copy. The rest awaits them
- **Issue**: [#5059](https://github.com/openzigs/onyourleft/issues/5059)
- **Number**: **0123**, the next free number in the three numbering records on 2026-12-29
- **Supersedes**: nothing
- **Relates to**: [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3 (nothing starts to need an instance)
  and D-7 (no paid service); [ADR 0024](0024-offline-and-caching-posture.md) and
  [ADR 0027](0027-a-tab-left-behind-by-another-tabs-update.md) (the service worker and updates);
  [ADR 0003](0003-platform-support-matrix.md) D-7 (what a browser without Bluetooth is told);
  [ADR 0026](0026-realistic-game-world.md) D-7 (what is not precached);
  [ADR 0056](0056-the-demos-shipped-map-under-odbl.md) (the demo, which is not this)

## Context

The app reaches riders as an Android app, an iOS app and a direct download. A rider at a computer with
a trainer has none of those, and Chrome and Edge on a computer can pair a trainer. The client is a
static page already: everything that works with no instance works from a directory of files.

What is new is that riders would keep their rides at an address of ours. A browser keeps a page's
storage by its **origin**, so the address is part of where the rides are.

## Decision

### D-1: the address is permanent, is the app's alone, and is set in one place

1. **One origin, for good.** Moving the copy to another address would leave every rider's rides at the
   old one, where the new page cannot read them. An address that has been published is not changed; if it ever
   must be, the old one keeps serving the app, with a way to export.
2. **Shared with nothing.** Not with the demo, not with the website, not under a path of either. A
   page on the same origin could read the rides, and *clear this site's data* on one would delete
   the other's.
3. **Set in one place: the Pages project's custom domain.** Nothing in this repository holds the
   address or reads it: the build uses paths, the page uses its own origin, and the workflow is given a project's name by a
   variable. The name is the maintainer's to choose.
4. ⚠️ **`<project>.pages.dev` and each upload's own preview address are other origins**, and a ride
   recorded at one stays there. Riders are never given one, and the project's own is redirected to
   the real address before anybody is told of it ([`docs/web-app.md`](../web-app.md)).

### D-2: the host is Cloudflare Pages, on its free plan

Read on 2026-12-29. The build is 127 MB in about 470 files, its largest 13.8 MB.

| | Cloudflare Pages, free | GitHub Pages |
|---|---|---|
| Response headers of our own | **Yes**, a `_headers` file: 100 rules, 2,000 characters a line ([source](https://developers.cloudflare.com/pages/configuration/headers/)) | **No.** We found no setting for one in its documentation, and its users ask for one ([discussion 54257](https://github.com/orgs/community/discussions/54257)). A `<meta>` policy cannot carry `frame-ancestors`, and does not cover a worker's own script |
| Files | 20,000 a site ([source](https://developers.cloudflare.com/pages/platform/limits/)) | no number given |
| One file | 25 MiB ([source](https://developers.cloudflare.com/pages/platform/limits/)) | no number given on its limits page |
| Whole site | no number given | 1 GB ([source](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)) |
| Traffic | *"requests to static assets are free and unlimited"* ([source](https://developers.cloudflare.com/pages/functions/pricing/)) | a soft limit of 100 GB a month ([source](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)) |
| Origin | the project's own | this repository's is already the demo's, so it would need a second repository (D-1.2) |

A rider who loads the realistic world fetches up to about 80 MB once, so 100 GB is somewhere above a
thousand first visits a month. The headers decide it on their own.

**Nothing is paid for** (ADR 0036 D-7): no function runs, and the domain is one the maintainer has.

### D-3: the headers, and what each is for

`tools/web-app/pages-headers.ts` writes them, and the browser gate serves the built files under them.

- **`script-src 'self' 'wasm-unsafe-eval'` and one hash.** Scripts of this origin; WebAssembly, for the
  textures, the pose model and the router; and the inline script that picks the palette before the
  first paint, by the hash of its text, worked out from the page that was built.
- **`connect-src` names schemes, not hosts**: `https:`, `http:`, `wss:` and `ws:`. A rider types
  their instance's address, and their side camera computer's, which may be a plain `http:` address
  on their own network. A list of hosts would break both. ⚠️ So this header does **not** say where the
  app may send things. `no-network.test.ts` does, in the code, and it is unchanged.
- **`worker-src 'self' blob:`**, because the texture loader starts its workers from text it holds.
- **`style-src 'unsafe-inline'`**, because the dialog component writes a `<style>` while one is open.
- **`frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`, `frame-src 'none'`**: the app
  is in nobody's frame and holds none. A frame could lay a page of its own over a control that sets a trainer's resistance.
- **`Permissions-Policy`** refuses geolocation, the microphone, payment, USB, serial, HID and MIDI,
  which the app never asks for. Bluetooth and the camera are left to the page's own prompt.
- **`Referrer-Policy: no-referrer`**, so neither the tile host nor an instance is told the page.
- **`Cache-Control`**: a year for files whose name changes with their bytes; `no-cache` for the document and
  the service worker, which is how a new version is found. `no-transform` on both, so that the host
  does not write a script of its own into the page.

### D-4: no `'unsafe-eval'`, so the texture transcoder is rewritten in two places

One file in the build made functions out of text: `basis_transcoder.js`, which three vendors, at two
places. The maintainer admitted `'unsafe-eval'` for the demo page only (#1683), a page that holds
nothing of anybody's. This page holds rides. So in this build alone the two places are closures that
do the same (`tools/web-app/transcoder-without-eval.ts`): the build fails if either is not found word
for word, and a test compares the bytes both files make of committed textures. The file is
Apache-2.0 and says at its head that it was changed (section 4(b)). The apps, the demo and an
instance ship the file three vendors, unchanged.

### D-5: a workflow started by hand publishes a tagged release

`.github/workflows/web-app-release.yml` runs from `main` only, on `workflow_dispatch` only. It takes
a tag `vX.Y.Z` that is on `main` and names the version the app says it is there. One job builds, with
no secret; another, in the environment `web-app`, holds the Cloudflare token and runs no code of this
repository's. Being on the web is a decision each time, not something a tag does.

⚠️ **This is an exception to a standing rule, and the maintainer has to say so.** Section 5 of the
hosted deploy rules (`docs/agents/instance.md`) says that *"no workflow gains a deploy credential of
any kind, a deploy step or a hostname"*, and that it binds every change. It was written, on
2026-12-04, for the server that holds riders' data. #5059, on 2026-12-29, asks for this workflow and
for its secrets to be the maintainer's step, so the workflow is written, and it can do nothing until
the maintainer makes the project, the token and the environment. The rule's text is not changed here.

The two cases differ: these are static files that are public in this repository, on a host that is
never sent a ride. They are alike in one way that matters. Whoever holds the token can replace the
page, and a replaced page could read the rides in any browser that opens it. So the token may publish Pages
projects and nothing else, only a run from `main` can reach it, and the maintainer approves each run
(`docs/web-app.md`). The alternative that needs no exception is for the maintainer to publish the
workflow's artifact from their own computer.

### D-6: a new version never changes the app under a ride

1. **A page with a service worker** keeps the whole version it installed. A new one waits, is offered
   only when no ride is in progress, and is otherwise taken up on the next start (ADR 0024 D-3, ADR
   0027). Nothing here changes that.
2. **A page without one yet**, a first visit whose install is not finished, or one another tab
   updated, still asks the host for its own files. A static host replaces the whole site at once, so
   **each release is published with every file of the earlier ones that it does not have itself**
   (`web-app:carry-over`). The workflow builds those releases again from their tags. ⚠️ Cloudflare
   may keep an old file for a week, or not: *"Assets have a time-to-live (TTL) of one week but can
   also disappear at any time"* ([source](https://developers.cloudflare.com/pages/configuration/serving-pages/)),
   so it is not relied on.
3. **Files fetched by a lasting name** and not precached, the realistic world's and the pose model,
   are put in a directory named by a digest of what is in it, so an old page cannot be given a new
   file under a name it knows.
4. **A missing file is a 404**, with `404.html`. Without that file Pages answers with the document,
   and an old page would run HTML as a script.
5. **An install that straddles a publication is refused.** The service worker checks that the
   document it cached asks only for scripts it cached too. This one is in every build, because an instance's
   page can be replaced in the same way.

### D-7: what the page tells a rider

In this copy alone, Home says that rides are in this browser only and that clearing its browsing data
deletes them, with the way to a copy; and, in a browser with no Bluetooth, that it cannot reach a
trainer, what does work, and where the two apps are. The browser is asked to keep the storage, as it
already was (ADR 0024 D-5). About says which copy it is and its version, and links that version's source.

### D-8: what the host sees, and the privacy policy

Cloudflare answers each request for a file, so it sees an IP address, the time, the browser's type
and the file's name. A few names say something: a built-in route's stored light is fetched a stretch at a time. No ride, position or
heart rate is in any of them, no form is posted, and the app sets no cookie. The policy's words for it are in this ADR's pull request, and are not
merged without the maintainer's approval.

## Questions for the maintainer

1. **The host: Cloudflare Pages?** Recommended: yes (D-2).
2. **The two draft paragraphs of the privacy policy**, and the sentence that our Cloudflare account can
   see these requests for up to 7 days, which is what the policy says of map tiles and is **not
   checked for a Pages project**. Recommended: approve the words, and check that figure in the
   dashboard before the first publication.
3. **The token, and the exception to section 5 of the hosted deploy rules (D-5).** Recommended: yes to
   both, and one sentence in that section naming this workflow. A Cloudflare token in the GitHub environment `web-app`, with
   *Cloudflare Pages: Edit* and nothing else, reachable from `main` alone and only after the
   maintainer approves the run (a required reviewer on that environment).
4. **How many earlier releases to keep files for.** Recommended: the releases of the last 30 days.
   After a page has been open for longer than that its next view may not load, and it says so and offers a reload.
5. **Is this page the one to send riders to before it has had a ride with a real trainer?**
   Recommended: no. Publish it, ride it once at the real address, then link it.

## Consequences

- A rider at a computer opens an address, pairs a trainer and rides. No account, no install.
- The address can never move. That is the largest cost, and it starts with the first rider.
- Every rider's rides are one *clear browsing data* from gone, on a platform where people do that. The page says so.
- A fourth build to keep working. It is the product build in a mode, and the browser gate builds and rides it.
- Each publication is larger than the release, by what earlier ones had: up to 127 MB for each, far
  less where the realistic set is unchanged, and far under 20,000 files.
- A `three` that changes its transcoder stops this build until D-4's two places are looked at again.
- Whoever holds the token or the Cloudflare account can replace the page that reads the rides. A
  store's review stands between that and the apps; nothing does here.

## What would make this ADR wrong

- Cloudflare ends the free plan's unlimited static requests, or stops reading `_headers`.
- Chrome or Edge begins to clear the storage of a site not visited for some days, as Safari does, so
  that "kept in this browser" stops being true for a rider who takes a week off.
- A published release's rebuild gives other names than it first had, so that what is carried over is
  not what a page asks for. On 2026-12-29 two builds of one tree were the same byte for byte.
- An old page fails after a publication although its files are there, because of a precached file that keeps its name and
  changed. The document, icons, sounds and label glyphs do; no script does.
