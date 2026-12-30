# The Worker in front of the map host

It answers the map requests of the shipped apps, and nothing else, so that a day's requests stop at
the free plan's allowance: **100,000 a day for the whole Cloudflare account, starting again at
midnight UTC**. When a day's are spent, new streets and scenery stop loading until midnight UTC.
Rides carry on, and the app says so once.
[ADR 0124](../../docs/adr/0124-a-hard-daily-ceiling-on-map-requests.md) has the reasons.

**It is not in place.** Merging it changes nothing at Cloudflare; the steps below do.

## Before you start

- **Have the maintainer's word to switch it on, given now.** That ADR 0124 is accepted is not it.
- **Wait until most riders have a release with the app's half of #5060.** 0.9.0 and 0.10.0 show no
  message when the host refuses, and keep a partly read route with its gaps.
- **Look at what else runs Workers in the account** (_Workers & Pages_). Every Worker, and every
  Pages site that runs Functions, spends the same 100,000 and stops with the maps. Plain Pages files
  do not count. If something there must never stop, put it or this in a second account first.
- **Stay on the Workers Free plan.** The Paid plan has no daily stop. It can be given a monthly
  spending limit, which is looser and does not cover the bucket's own charges (ADR 0124, _What to do
  as the app grows_).

## Put it in place

1. In `apps/map-host/`, copy `wrangler.example.jsonc` to `wrangler.jsonc` (Git ignores it) and put
   in the bucket's name.
2. Deploy it: `npx wrangler@4.177.0 deploy`. It has no address yet, so nothing has changed for
   anybody.
3. In the dashboard, open the zone, then _Workers Routes_ → _Add route_. Route:
   `tiles.openzigs.com/*`. Worker: `map-host`. **Failure mode: Fail closed (block)**. ⚠️ Fail _open_
   sends every request past the ceiling straight to the bucket, to be billed. Leave the bucket's
   custom domain and its DNS record as they are: the route goes in front of them.
4. Close the other doors. In _R2_ → the bucket → _Settings_, **Public Development URL** must say
   disabled, and **Custom Domains** must list `tiles.openzigs.com` and no other. A second name there
   reaches the same bytes with no ceiling.
5. Check it, from any computer:

   ```bash
   H=https://tiles.openzigs.com
   # 206, and access-control-allow-origin: *
   curl -sD- -o /dev/null -r 0-16383 "$H/basemap-us-oyl-20261031.pmtiles"
   # 206
   curl -sD- -o /dev/null -r 0-16383 "$H/terrain-us-mapterhorn-20260911.pmtiles"
   # 200, a content-length, and NO content-encoding line: the router refuses a compressed file
   curl -sD- -o /dev/null -H 'accept-encoding: gzip, br' \
     "$H/routing/oyl-bicycle-8ccb914d362b/manifest.json"
   # 416: a whole archive. Only the Worker says this; the bucket alone would answer 200
   curl -sI -X GET --max-time 5 "$H/basemap-us-oyl-20261031.pmtiles"
   # 404
   curl -sI "$H/no-such-file"
   ```

   The 416 is the proof that the Worker is in front. If that line says 200, the route is not taking
   the requests and there is no ceiling: undo it, and look at the route's pattern and Worker again.
   Then open a map in the app, and draw a route that follows roads.

**After every later deploy**, look at the route again: it is still there, and still fails closed.
Cloudflare does not document what a deploy does to a route made by hand.

**A new map file or routing release**: add its name to `src/archives.ts` and deploy **before you
upload it**, not only before the app that names it goes out. `valhalla:upload` and
`terrain:check -- verify` read it back from the public address, where a name that is not listed
answers 404, so a good upload looks like a failed one. Those checks count toward the day too:
`valhalla:upload` asks once for every file of the release. `archives.test.ts` fails once the app names
a file that is not listed.

## Undo it

In _Workers Routes_, delete the route. The bucket's own address answers again, as it did before,
and nothing else has to change. The ceiling is gone from that moment.

## See how close a day came

_Workers & Pages_ → `map-host` → _Metrics_ shows its requests by day, for the last 32 days. For the
whole account, which is what the ceiling counts, ask the GraphQL Analytics API
(`https://api.cloudflare.com/client/v4/graphql`), with a token that may only read Account Analytics:

```graphql
query ($account: string, $day: string, $end: string) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      workersInvocationsAdaptive(
        limit: 100
        filter: { datetime_geq: $day, datetime_leq: $end }
      ) {
        sum {
          requests
        }
        dimensions {
          scriptName
        }
      }
    }
  }
}
```

`$day` and `$end` are the first and last second of a day in UTC, as `2026-12-29T00:00:00Z` and
`2026-12-29T23:59:59Z`. The day's figure is the sum
over the rows, out of 100,000. These are counts: they hold no address and no place. If ordinary days
pass **50,000**, decide what comes next (ADR 0124, _What to do as the app grows_).
